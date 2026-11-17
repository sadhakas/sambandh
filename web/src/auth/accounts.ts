import type { Session, SupabaseClient } from '@supabase/supabase-js';
import type { LocalDb, LocalDbDriver } from '@/db/local';
import { migrateLocalSchema } from '@/db/schema';
import type { AuthClientFactory } from './client';
import { AuthFlowError, flowError, isRevoked } from './errors';
import { prefixedKv, type KvStore } from './kv';
import { accountDbName, accountKvPrefix, readRegistry, sessionPrefix, sessionStorageKey, writeRegistry, type Account, type RegistryState } from './registry';
import { SignInFlow } from './signIn';

export interface AccountManagerOptions {
  /** Holds the account list and each account's session under its own prefix. */
  store: KvStore;
  driver: LocalDbDriver;
  createClient: AuthClientFactory;
  /** Where magic, confirmation and reset links should land. */
  redirectTo?: string;
}

export type VerifyResult = 'ok' | 'revoked' | 'unreachable';

interface Live {
  client: SupabaseClient;
  unsubscribe: () => void;
}

/**
 * Signed-in accounts on this device (§1.9). Each account has its own Supabase session,
 * session storage and local database; sign-out and revocation remove only that account.
 */
export class AccountManager {
  private state: RegistryState;
  private readonly live = new Map<string, Live>();
  private readonly dbs = new Map<string, Promise<LocalDb>>();
  private readonly purging = new Map<string, Promise<void>>();
  private readonly listeners = new Set<() => void>();

  constructor(private readonly opts: AccountManagerOptions) {
    this.state = readRegistry(opts.store);
  }

  accounts(): readonly Account[] {
    return this.state.accounts;
  }

  active(): Account | null {
    return this.state.accounts.find((a) => a.id === this.state.activeId) ?? null;
  }

  /** Called after any change to the account list or the active account. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  switchTo(id: string): void {
    this.require(id);
    if (this.state.activeId === id) return;
    this.commit({ ...this.state, activeId: id });
  }

  /** Starts signing in a new or existing account; success adds it and makes it active. */
  beginSignIn(): SignInFlow {
    return new SignInFlow(this.opts.createClient(null), (s) => this.adopt(s), this.opts.redirectTo);
  }

  /** A client with no session, for what may be read before signing in (an invite's summary). */
  anonClient(): SupabaseClient {
    return this.opts.createClient(null);
  }

  client(id: string): SupabaseClient {
    this.require(id);
    return this.liveFor(id).client;
  }

  /** The account's local database, opened and migrated on first use. */
  db(id: string): Promise<LocalDb> {
    this.require(id);
    let db = this.dbs.get(id);
    if (!db) {
      db = (async () => {
        const handle = await this.opts.driver.open(accountDbName(id));
        await migrateLocalSchema(handle);
        return handle;
      })();
      db.catch(() => this.dbs.delete(id));
      this.dbs.set(id, db);
    }
    return db;
  }

  async setPassword(id: string, password: string): Promise<void> {
    const { error } = await this.client(id).auth.updateUser({ password });
    if (error) throw flowError(error, 'invalid_credentials');
  }

  /** Ends this device's session (other devices stay signed in) and purges the account. */
  async signOut(id: string): Promise<void> {
    if (!this.known(id)) return;
    const live = this.live.get(id);
    live?.unsubscribe();
    try {
      await (live ?? this.liveFor(id)).client.auth.signOut({ scope: 'local' });
    } catch {
      // Offline: the local session and data still go.
    }
    await this.purge(id);
  }

  /** Checks the session with the server and purges the account if it was revoked. */
  async verify(id: string): Promise<VerifyResult> {
    const auth = this.client(id).auth;
    const session = await auth.getSession();
    if (session.error) return this.settle(id, isRevoked(session.error));
    if (!session.data.session) return this.settle(id, true);
    const user = await auth.getUser();
    if (user.error) return this.settle(id, isRevoked(user.error));
    return 'ok';
  }

  /** Deletes this account's local database and session and forgets it. Other accounts are untouched. */
  purge(id: string): Promise<void> {
    const running = this.purging.get(id);
    if (running) return running;
    if (!this.known(id)) return Promise.resolve();
    const done = this.doPurge(id).finally(() => this.purging.delete(id));
    this.purging.set(id, done);
    return done;
  }

  /**
   * Deletes this account's local database but keeps the account and its session, so it can
   * sync again from scratch (lease expiry, §8.5). Stop the account's sync before calling;
   * the next `db(id)` opens a fresh, empty database.
   */
  async reset(id: string): Promise<void> {
    this.require(id);
    await this.closeDb(id);
    await this.opts.driver.destroy(accountDbName(id));
  }

  /** Closes the account's local database if open (e.g. when another account becomes active). */
  async closeDb(id: string): Promise<void> {
    const db = this.dbs.get(id);
    this.dbs.delete(id);
    await (await db?.catch(() => null))?.close();
  }

  /** Stops timers and closes databases without removing anything. */
  async close(): Promise<void> {
    for (const live of this.live.values()) {
      live.unsubscribe();
      await live.client.auth.stopAutoRefresh();
    }
    this.live.clear();
    const dbs = [...this.dbs.values()];
    this.dbs.clear();
    await Promise.all(dbs.map(async (p) => (await p.catch(() => null))?.close()));
  }

  private async doPurge(id: string): Promise<void> {
    const live = this.live.get(id);
    this.live.delete(id);
    live?.unsubscribe();
    await live?.client.auth.stopAutoRefresh();
    const db = this.dbs.get(id);
    this.dbs.delete(id);
    await (await db?.catch(() => null))?.close();
    await this.opts.driver.destroy(accountDbName(id));
    prefixedKv(this.opts.store, sessionPrefix(id)).clear();
    prefixedKv(this.opts.store, accountKvPrefix(id)).clear();
    const accounts = this.state.accounts.filter((a) => a.id !== id);
    const activeId = this.state.activeId === id ? (accounts[0]?.id ?? null) : this.state.activeId;
    this.commit({ accounts, activeId });
  }

  private async adopt(session: Session): Promise<Account> {
    const { id, email } = session.user;
    if (!email) throw new AuthFlowError('invalid_credentials');
    await this.purging.get(id);
    const { client } = this.liveFor(id);
    const { error } = await client.auth.setSession({
      access_token: session.access_token,
      refresh_token: session.refresh_token,
    });
    if (error) throw flowError(error, 'invalid_credentials');
    const account: Account = { id, email: email.toLowerCase() };
    const others = this.state.accounts.filter((a) => a.id !== id);
    this.commit({ accounts: [...others, account], activeId: id });
    return account;
  }

  private liveFor(id: string): Live {
    let live = this.live.get(id);
    if (!live) {
      const client = this.opts.createClient({ store: this.opts.store, key: sessionStorageKey(id) });
      const { data } = client.auth.onAuthStateChange((event) => {
        // Fired when a refresh is rejected for good (session revoked or user deleted).
        if (event === 'SIGNED_OUT') setTimeout(() => void this.purge(id), 0);
      });
      live = { client, unsubscribe: () => data.subscription.unsubscribe() };
      this.live.set(id, live);
    }
    return live;
  }

  private async settle(id: string, revoked: boolean): Promise<VerifyResult> {
    if (!revoked) return 'unreachable';
    await this.purge(id);
    return 'revoked';
  }

  private known(id: string): boolean {
    return this.state.accounts.some((a) => a.id === id);
  }

  private require(id: string): void {
    if (!this.known(id) || this.purging.has(id)) throw new Error(`Unknown account ${id}`);
  }

  private commit(state: RegistryState): void {
    this.state = state;
    writeRegistry(this.opts.store, state);
    for (const listener of this.listeners) listener();
  }
}
