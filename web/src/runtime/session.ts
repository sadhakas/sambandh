import type { Account } from '@/auth';
import type { KvStore } from '@/auth/kv';
import type { LocalDb } from '@/db/local';
import type { AccountLease } from '@/lease';
import type { MutationContext } from '@/mutations';
import type { MatchMarks } from '@/matching';
import { SyncError, type LiveState, type LiveSync, type PullEngine, type PullEvent, type PushEngine, type PushEvent } from '@/sync';
import { discardedText, orgRemovedText, rejectedSummary, rejectedText } from './messages';
import type { Notices } from './notices';
import { readSelection, writeSelection, type Selection } from './selection';
import { accountLockName, type Release, type TabLock } from './tabLock';

/** The parts of an account's sync and online stack the shell uses (`accountSync` in the app). */
export interface SessionSync {
  live: Pick<LiveSync, 'start' | 'stop' | 'state' | 'subscribe' | 'request' | 'resume'>;
  pull: Pick<PullEngine, 'subscribe'>;
  push: Pick<PushEngine, 'subscribe'>;
  /** Match marks (§3.8), online RPCs of this account. */
  marks?: Pick<MatchMarks, 'notSamePerson' | 'ignoreValue'>;
  /** A short-lived link to a contact photo in storage, read with this account's session. */
  photoUrl?: (path: string) => Promise<string | null>;
}

export type SyncFactory = (accountId: string, db: LocalDb, onSynced: (startedAt: Date) => void) => SessionSync;

export type SessionStatus =
  /** Waiting for the lease check and the local db. */
  | 'starting'
  /** The account is open in another tab; this tab waits for it. */
  | 'busy'
  | 'ready'
  | 'failed';

export interface SessionState {
  status: SessionStatus;
  /** Lease ran out (§8.5): no data is shown until a sync completes. */
  locked: boolean;
  live: LiveState;
  /** Share of the current pull already applied, when its size is known. */
  progress: number | null;
  /** Bumped whenever local data may have changed; screens re-query on it. */
  version: number;
  selection: Selection;
}

export interface AccountSessionOptions {
  account: Account;
  /** Opens (or returns) the account's migrated local db. */
  db: () => Promise<LocalDb>;
  /** Closes it, so the tab lock is only released once the files are free. */
  closeDb: () => Promise<void>;
  sync: SyncFactory;
  lease: AccountLease;
  /** The lease guard's check; must finish before data is shown or sync starts. */
  checkLease: () => Promise<unknown>;
  tabLock: TabLock;
  notices: Notices;
  store: KvStore;
}

const IDLE: LiveState = {
  network: 'online',
  realtime: 'disconnected',
  syncing: false,
  lastSyncAt: null,
  error: null,
  updateRequired: false,
};

/** At most this many refused edits get a notice each; more are summed up in one. */
const REJECTED_ONE_BY_ONE = 3;

interface Progress {
  start: number;
  cursor: number;
  head: number;
}

/**
 * The active account in this tab: holds the account's tab lock, runs the lease check, opens
 * its local db, runs its sync and turns sync events into notices and data-changed signals.
 */
export class AccountSession {
  private current: SessionState;
  private readonly listeners = new Set<() => void>();
  private readonly abort = new AbortController();
  private chain: Promise<void> = Promise.resolve();
  private stopped = false;
  private release: Release | null = null;
  private db: LocalDb | null = null;
  private sync: SessionSync | null = null;
  private unsubs: (() => void)[] = [];
  private readonly progress = new Map<string, Progress>();
  private orgNames = new Map<string, string>();
  private readonly unlistenLease: () => void;

  constructor(private readonly opts: AccountSessionOptions) {
    this.current = {
      status: 'starting',
      locked: this.leaseLocked(),
      live: IDLE,
      progress: null,
      version: 0,
      selection: readSelection(opts.store, opts.account.id),
    };
    this.unlistenLease = opts.lease.subscribe((id) => {
      if (id === this.accountId) this.set({ locked: this.leaseLocked() });
    });
  }

  get account(): Account {
    return this.opts.account;
  }

  get accountId(): string {
    return this.opts.account.id;
  }

  get state(): SessionState {
    return this.current;
  }

  /** True once the db is open and sync runs (a lease wipe must then go through `suspendFor`). */
  get opened(): boolean {
    return this.db !== null;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  start(): Promise<void> {
    return this.serial(() => this.open());
  }

  /** Stops sync, closes the account's db and releases the tab lock. */
  stop(): Promise<void> {
    this.stopped = true;
    this.abort.abort();
    this.unlistenLease();
    return this.serial(async () => {
      const opened = this.opened;
      this.detach();
      if (opened) await this.opts.closeDb().catch(() => undefined);
      this.release?.();
      this.release = null;
    });
  }

  /** Stops sync and lets go of the db while `wipe` runs (lease expiry), then reopens a fresh one. */
  suspendFor(wipe: () => Promise<void>): Promise<void> {
    return this.serial(async () => {
      this.detach();
      this.set({ status: 'starting', live: IDLE, progress: null });
      await wipe();
      if (!this.stopped) await this.attach();
    });
  }

  /** The open local db, or null while starting, busy or wiping. */
  database(): LocalDb | null {
    return this.db;
  }

  /** For the mutation API: queued edits trigger a sync and refresh the screens. */
  mutationContext(): MutationContext | null {
    if (!this.db) return null;
    return {
      db: this.db,
      userId: this.accountId,
      onQueued: () => {
        this.sync?.live.request();
        this.touch();
      },
    };
  }

  /** "Not the same person" (§3.8): needs a connection; the marks stream then refreshes the screens. */
  async notSamePerson(contactA: string, contactB: string): Promise<void> {
    const marks = this.sync?.marks ?? noMarks();
    await marks.notSamePerson(contactA, contactB);
    this.touch();
  }

  /** "Ignore for matching" for a shared phone or inbox (§3.8). */
  async ignoreForMatching(value: string): Promise<void> {
    const marks = this.sync?.marks ?? noMarks();
    await marks.ignoreValue(value);
    this.touch();
  }

  /** A link to show a contact photo, or null (offline, no access, no online stack). */
  async photoUrl(path: string): Promise<string | null> {
    return (await this.sync?.photoUrl?.(path).catch(() => null)) ?? null;
  }

  /** The app came to the foreground. */
  resume(): void {
    this.sync?.live.resume();
  }

  select(selection: Selection): void {
    writeSelection(this.opts.store, this.accountId, selection);
    this.set({ selection });
  }

  /** Tells the screens that local data changed. */
  touch(): void {
    this.set({ version: this.current.version + 1 });
  }

  private serial(step: () => Promise<void>): Promise<void> {
    const next = this.chain.then(step);
    this.chain = next.catch(() => undefined);
    return next;
  }

  private async open(): Promise<void> {
    if (this.stopped) return;
    const name = accountLockName(this.accountId);
    let release = await this.opts.tabLock.tryAcquire(name);
    if (!release) {
      this.set({ status: 'busy' });
      try {
        release = await this.opts.tabLock.acquire(name, this.abort.signal);
      } catch {
        return;
      }
    }
    if (this.stopped) return release();
    this.release = release;
    this.set({ status: 'starting' });
    // A failed wipe leaves the account locked; the locked screen covers it and the guard retries.
    await this.opts.checkLease().catch(() => undefined);
    if (!this.stopped) await this.attach();
  }

  private async attach(): Promise<void> {
    let db: LocalDb;
    try {
      db = await this.opts.db();
    } catch {
      this.set({ status: 'failed' });
      this.opts.notices.push({ kind: 'error', text: 'Could not open the data on this device. Reload to try again.' });
      return;
    }
    const sync = this.opts.sync(this.accountId, db, (startedAt) => this.opts.lease.synced(this.accountId, startedAt));
    this.db = db;
    this.sync = sync;
    this.unsubs = [
      sync.live.subscribe((live) => this.onLive(live)),
      sync.pull.subscribe((e) => this.onPull(e)),
      sync.push.subscribe((e) => this.onPush(e)),
    ];
    await this.loadOrgNames();
    this.set({ status: 'ready', live: sync.live.state, version: this.current.version + 1 });
    sync.live.start();
  }

  private detach(): void {
    for (const u of this.unsubs) u();
    this.unsubs = [];
    this.sync?.live.stop();
    this.sync = null;
    this.db = null;
    this.progress.clear();
  }

  private onLive(live: LiveState): void {
    const synced = live.lastSyncAt !== this.current.live.lastSyncAt;
    if (!live.syncing) this.progress.clear();
    this.set({
      live,
      progress: live.syncing ? this.current.progress : null,
      version: synced ? this.current.version + 1 : this.current.version,
    });
    if (synced) void this.loadOrgNames();
  }

  private onPull(e: PullEvent): void {
    if (e.type === 'progress') {
      this.progress.set(e.stream, { start: e.start, cursor: e.cursor, head: e.head });
      let done = 0;
      let total = 0;
      for (const p of this.progress.values()) {
        done += Math.max(0, p.cursor - p.start);
        total += Math.max(0, p.head - p.start);
      }
      this.set({ progress: total > 0 ? Math.min(1, done / total) : null });
      this.touch();
    } else if (e.type === 'discarded') {
      this.opts.notices.push({ kind: 'warning', text: discardedText(e.mutations) });
      this.touch();
    } else {
      this.opts.notices.push({ kind: 'warning', text: orgRemovedText(this.orgNames.get(e.org) ?? null) });
      this.touch();
    }
  }

  private onPush(e: PushEvent): void {
    if (e.type !== 'rejected' || e.mutations.length === 0) return;
    this.touch();
    if (e.mutations.length > REJECTED_ONE_BY_ONE) {
      this.opts.notices.push({ kind: 'error', text: rejectedSummary(e.mutations.length) });
      return;
    }
    const db = this.db;
    void (async () => {
      for (const m of e.mutations) {
        const name = m.contact_id && db ? await contactName(db, m.contact_id) : null;
        this.opts.notices.push({ kind: 'error', text: rejectedText(m, name) });
      }
    })();
  }

  /** Org names survive here after a wipe, so the removal notice can name the org. */
  private async loadOrgNames(): Promise<void> {
    const db = this.db;
    if (!db) return;
    try {
      const rows = await db.query<{ id: string; name: string }>('SELECT id, name FROM orgs');
      for (const r of rows) this.orgNames.set(r.id, r.name);
    } catch {
      // Db closed by a wipe or sign-out meanwhile.
    }
  }

  private leaseLocked(): boolean {
    return this.opts.lease.state(this.accountId)?.locked ?? false;
  }

  private set(patch: Partial<SessionState>): void {
    this.current = { ...this.current, ...patch };
    for (const l of this.listeners) l();
  }
}

function noMarks(): never {
  throw new SyncError('offline');
}

async function contactName(db: LocalDb, id: string): Promise<string | null> {
  try {
    const [row] = await db.query<{ full_name: string }>('SELECT full_name FROM contacts WHERE id = ?', [id]);
    return row?.full_name ?? null;
  } catch {
    return null;
  }
}
