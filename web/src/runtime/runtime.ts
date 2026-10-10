import type { Account, AccountManager } from '@/auth';
import type { KvStore } from '@/auth/kv';
import { LeaseGuard, type AccountLease } from '@/lease';
import type { ForegroundTarget, GateState, ServiceWorkerUpdates, VersionGate } from '@/version';
import { Notices } from './notices';
import { writeSelection } from './selection';
import { AccountSession, type SyncFactory } from './session';
import type { TabLock } from './tabLock';

export interface AppSnapshot {
  accounts: readonly Account[];
  active: Account | null;
  /** The active account's session in this tab; null when no account is signed in. */
  session: AccountSession | null;
  gate: GateState;
  /** A new build is waiting (§0.3 "Update available, reload"). */
  updateAvailable: boolean;
}

export interface AppRuntimeOptions {
  store: KvStore;
  manager: AccountManager;
  gate: VersionGate;
  sw?: ServiceWorkerUpdates;
  lease: AccountLease;
  sync: SyncFactory;
  tabLock: TabLock;
  /** Foreground signal (`document`): catch up sync and re-check the lease. */
  target?: ForegroundTarget;
  /** Starts version and build checks (`watchVersion`); returns a stop function. */
  watchVersion?: () => () => void;
  /** Checks the account's session with the server; a revoked one is purged (§1.9). */
  verify?: (accountId: string) => Promise<unknown>;
}

/**
 * Everything the app shell runs outside React: the account list, the active account's
 * session, the version gate, service-worker updates, the lease guard and the notices.
 */
export class AppRuntime {
  readonly notices = new Notices();
  readonly guard: LeaseGuard;
  private current: AppSnapshot;
  private readonly listeners = new Set<() => void>();
  private stops: (() => void)[] = [];
  private started = false;

  constructor(private readonly opts: AppRuntimeOptions) {
    this.guard = new LeaseGuard({
      lease: opts.lease,
      accounts: () => opts.manager.accounts().map((a) => a.id),
      wipe: (id) => this.wipe(id),
      target: opts.target,
    });
    this.current = {
      accounts: opts.manager.accounts(),
      active: null,
      session: null,
      gate: opts.gate.state,
      updateAvailable: opts.sw?.state.available ?? false,
    };
  }

  get manager(): AccountManager {
    return this.opts.manager;
  }

  get snapshot(): AppSnapshot {
    return this.current;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    const { manager, gate, sw, target } = this.opts;
    const onVisibility = () => {
      if (target?.visibilityState === 'visible') this.current.session?.resume();
    };
    target?.addEventListener('visibilitychange', onVisibility);
    this.stops = [
      manager.subscribe(() => this.onAccounts()),
      gate.subscribe((g) => this.set({ gate: g })),
      sw?.subscribe((s) => this.set({ updateAvailable: s.available })) ?? (() => undefined),
      () => target?.removeEventListener('visibilitychange', onVisibility),
      this.opts.watchVersion?.() ?? (() => undefined),
    ];
    this.guard.start();
    this.onAccounts();
  }

  async stop(): Promise<void> {
    this.started = false;
    for (const s of this.stops) s();
    this.stops = [];
    this.guard.stop();
    const session = this.current.session;
    this.set({ session: null, active: null });
    await session?.stop();
  }

  /**
   * Signs the account out on this device and purges only its data (§1.9). The active
   * account's sync is stopped and its db let go first; the next account then opens.
   */
  signOut(id: string): Promise<void> {
    const session = this.current.session;
    const out = () => this.opts.manager.signOut(id);
    return session?.accountId === id && session.opened ? session.suspendFor(out) : out();
  }

  /** The account joined an org (invite accepted, §1.8): show that org and sync now so it arrives. */
  joinedOrg(accountId: string, orgId: string): void {
    const selection = { orgId, poolId: null };
    const session = this.current.session;
    if (session?.accountId !== accountId) return writeSelection(this.opts.store, accountId, selection);
    session.select(selection);
    session.resume();
  }

  /** Reloads into the waiting build; local data and queued edits stay in the local db. */
  applyUpdate(): Promise<void> {
    return this.opts.sw?.apply() ?? Promise.resolve(location.reload());
  }

  private onAccounts(): void {
    if (!this.started) return;
    const { manager } = this.opts;
    const active = manager.active();
    const previous = this.current.session;
    if (previous?.accountId === active?.id) {
      this.set({ accounts: manager.accounts(), active });
      return;
    }
    const session = active ? this.createSession(active) : null;
    this.set({ accounts: manager.accounts(), active, session });
    void previous?.stop();
    if (!session || !active) return;
    void session.start();
    void this.opts.verify?.(active.id).catch(() => undefined);
  }

  private createSession(account: Account): AccountSession {
    return new AccountSession({
      account,
      db: () => this.opts.manager.db(account.id),
      closeDb: () => this.opts.manager.closeDb(account.id),
      sync: this.opts.sync,
      lease: this.opts.lease,
      checkLease: () => this.guard.check(),
      tabLock: this.opts.tabLock,
      notices: this.notices,
      store: this.opts.store,
    });
  }

  /** Lease expiry (§8.5): the active account stops syncing while its db is deleted, then starts fresh. */
  private wipe(id: string): Promise<void> {
    const session = this.current.session;
    const reset = () => this.opts.manager.reset(id);
    return session?.accountId === id && session.opened ? session.suspendFor(reset) : reset();
  }

  private set(patch: Partial<AppSnapshot>): void {
    this.current = { ...this.current, ...patch };
    for (const l of this.listeners) l();
  }
}
