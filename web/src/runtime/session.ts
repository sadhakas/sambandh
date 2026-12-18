import { AdminError, type AdminApi } from '@/admin';
import type { Account } from '@/auth';
import type { KvStore } from '@/auth/kv';
import type { PhotoTransport } from '@/contacts';
import type { LocalDb } from '@/db/local';
import type { AccountLease } from '@/lease';
import type { PlatformApi } from '@/platform';
import { editableContact, logCall, MutationError, type MutationContext } from '@/mutations';
import type { MatchMarks } from '@/matching';
import type { QuickCaptures } from '@/capture';
import type { ReminderNotifications } from '@/notify';
import { SyncError, type LiveState, type LiveSync, type PullEngine, type PullEvent, type PushEngine, type PushEvent } from '@/sync';
import { discardedText, orgRemovedText, rejectedSummary, rejectedText } from './messages';
import type { Notices } from './notices';
import { readFormGroups, writeFormGroups } from './formGroups';
import { readGlobalAdmin, writeGlobalAdmin } from './globalAdmin';
import { readListView, writeListView, type ListView } from './listView';
import { readPendingCall, writePendingCall, type PendingCall } from './pendingCall';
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
  /** Photo uploads and changes (online RPCs, not pushable). */
  photos?: PhotoTransport;
  /** Org administration: invites, members, pools (online RPCs, not pushable). */
  admin?: AdminApi;
  /** The global admin console (online RPCs, gated by the database). */
  platform?: PlatformApi;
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
  /** A call to log (§6.3); `waiting` while this tab has not seen the user come back from it. */
  pendingCall: (PendingCall & { waiting: boolean }) | null;
  /** The server said this account is the global admin (§1.3); shows the console. UX only. */
  globalAdmin: boolean;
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
  /** The phone's reminder alarms (§0.2); absent in the PWA, which has none. */
  notifications?: ReminderNotifications;
  /** What the home screen widget took down (§0.2); absent in the PWA, which has no widget. */
  captures?: QuickCaptures;
}

const IDLE: LiveState = {
  network: 'online',
  realtime: 'disconnected',
  syncing: false,
  lastSyncAt: null,
  error: null,
  updateRequired: false,
};

/** How long a photo save waits for one sync that puts a new contact on the server. */
const SYNC_WAIT_MS = 20_000;
const SYNC_TRIES = 3;

/** A call left pending by an earlier run of the app is asked about at once. */
function pendingAtStart(store: KvStore, accountId: string): SessionState['pendingCall'] {
  const call = readPendingCall(store, accountId);
  return call && { ...call, waiting: false };
}

/** Local changes come in bursts (a sync, a bulk edit); the phone's alarms follow once they settle. */
const NOTIFY_SETTLE_MS = 1_500;

/** At most this many refused edits get a notice each; more are summed up in one. */
const REJECTED_ONE_BY_ONE = 3;
/** How often pull progress may refresh the screens during a sync. */
const PROGRESS_REFRESH_MS = 2_000;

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
  private progressTouchedAt = 0;
  private orgNames = new Map<string, string>();
  private globalAdminChecked = false;
  private notifyTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly unlistenLease: () => void;

  constructor(private readonly opts: AccountSessionOptions) {
    this.current = {
      status: 'starting',
      locked: this.leaseLocked(),
      live: IDLE,
      progress: null,
      version: 0,
      selection: readSelection(opts.store, opts.account.id),
      pendingCall: pendingAtStart(opts.store, opts.account.id),
      globalAdmin: readGlobalAdmin(opts.store, opts.account.id),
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

  /**
   * Stores or removes a contact's photo (§3.1). Needs a connection; a contact created offline
   * is first synced, since its photo can only be stored once the server holds the contact.
   * The new photo arrives through the next pull.
   */
  async setPhoto(contactId: string, photo: Blob | null): Promise<void> {
    const sync = this.sync;
    const db = this.db;
    if (!sync?.photos || !db || this.current.live.network === 'offline') throw new SyncError('offline');
    const access = await editableContact(db, contactId);
    await this.untilOnServer(db, contactId);
    const [row] = await db.query<{ photo_path: string | null }>('SELECT photo_path FROM contacts WHERE id = ?', [contactId]);
    const old = row?.photo_path ?? null;
    const path = photo ? await sync.photos.upload(access.orgId, contactId, photo) : null;
    await sync.photos.set(contactId, path);
    // The contact no longer points at it; a failed delete only leaves an unused object.
    if (old && old !== path) await sync.photos.remove(old).catch(() => undefined);
    sync.live.request();
  }

  /** An org admin call whose result is not synced data (invites live on the server only). */
  async adminCall<T>(call: (api: AdminApi) => Promise<T>): Promise<T> {
    return call(this.adminApi());
  }

  /**
   * An org admin change (§1.7, §2.2, §2.4): needs a connection. Members and pools reach the
   * device through sync, so the change is followed by one before the screens refresh.
   */
  async adminChange<T>(call: (api: AdminApi) => Promise<T>): Promise<T> {
    const result = await call(this.adminApi());
    await this.nextSync();
    this.touch();
    return result;
  }

  /** A global admin console call (§1.10): needs a connection; nothing it returns is synced. */
  async platformCall<T>(call: (api: PlatformApi) => Promise<T>): Promise<T> {
    const api = this.sync?.platform;
    if (!api || this.current.live.network === 'offline') throw new AdminError('offline');
    return call(api);
  }

  /** Chips last chosen on the entry form in an org (§4.3), on this device. */
  formGroups(orgId: string): string[] {
    return readFormGroups(this.opts.store, this.accountId, orgId);
  }

  setFormGroups(orgId: string, groupIds: readonly string[]): void {
    writeFormGroups(this.opts.store, this.accountId, orgId, groupIds);
  }

  /** What the contact rows show in an org (§3.6), on this device. */
  listView(orgId: string): ListView {
    return readListView(this.opts.store, this.accountId, orgId);
  }

  setListView(orgId: string, view: ListView): void {
    writeListView(this.opts.store, this.accountId, orgId, view);
  }

  /**
   * Call was tapped (§6.3): the attempt goes on the timeline at once. It is remembered in
   * synchronous storage first, so a kill before the local write finishes still logs it on the
   * next start, and the bar offering an outcome survives too.
   */
  startCall(contactId: string, phone: string, channel: PendingCall['channel'] = 'phone'): void {
    const call: PendingCall = { contactId, phone, startedAt: new Date().toISOString(), entryId: crypto.randomUUID(), channel };
    writePendingCall(this.opts.store, this.accountId, call);
    this.set({ pendingCall: { ...call, waiting: true } });
    void this.logPendingCall();
  }

  /** Writes the pending call's timeline entry unless it is already there. */
  async logPendingCall(): Promise<void> {
    const call = this.current.pendingCall;
    const ctx = this.mutationContext();
    if (!call || !ctx) return;
    try {
      const rows = await ctx.db.query('SELECT 1 FROM timeline_entries WHERE id = ?', [call.entryId]);
      if (rows.length > 0) return;
      await logCall(ctx, call.contactId, { id: call.entryId, channel: call.channel, occurredAt: new Date(call.startedAt) });
    } catch {
      // The contact left this device (or is archived): there is nothing to log the call on.
      this.endCall();
    }
  }

  /** The user came back from the dialer: time to offer an outcome. */
  callReturned(): void {
    const call = this.current.pendingCall;
    if (call?.waiting) this.set({ pendingCall: { ...call, waiting: false } });
  }

  /** The outcome bar was used or dismissed. */
  endCall(): void {
    writePendingCall(this.opts.store, this.accountId, null);
    this.set({ pendingCall: null });
  }

  /** The app came to the foreground. */
  resume(): void {
    this.sync?.live.resume();
    this.drainCaptures();
  }

  /** Captures saved from the home screen become contacts as soon as the db is open. */
  private drainCaptures(): void {
    const ctx = this.mutationContext();
    if (ctx) void this.opts.captures?.drain({ accountId: this.accountId, ctx, scope: this.current.selection });
  }

  select(selection: Selection): void {
    writeSelection(this.opts.store, this.accountId, selection);
    this.set({ selection });
  }

  /** Tells the screens that local data changed. */
  touch(): void {
    this.set({ version: this.current.version + 1 });
    this.renotify();
  }

  /** Reschedules the phone's reminder alarms once the current burst of changes has settled. */
  private renotify(): void {
    if (!this.opts.notifications || this.notifyTimer) return;
    this.notifyTimer = setTimeout(() => {
      this.notifyTimer = null;
      const db = this.db;
      if (db) void this.opts.notifications?.refresh(db, this.accountId);
    }, NOTIFY_SETTLE_MS);
  }

  private adminApi(): AdminApi {
    const api = this.sync?.admin;
    if (!api || this.current.live.network === 'offline') throw new AdminError('offline');
    return api;
  }

  private async untilOnServer(db: LocalDb, contactId: string): Promise<void> {
    for (let i = 0; ; i++) {
      const [c] = await db.query<{ created_at: string | null }>('SELECT created_at FROM contacts WHERE id = ?', [contactId]);
      if (!c) throw new MutationError('not_found');
      // created_at is written by the server only: set means the contact is stored there.
      if (c.created_at) return;
      if (i === SYNC_TRIES) throw new SyncError('offline');
      await this.nextSync();
    }
  }

  /** Asks for a sync and waits until one finished or failed (or a timeout). */
  private nextSync(): Promise<void> {
    const before = this.current.live.lastSyncAt;
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        unsubscribe();
        resolve();
      };
      const timer = setTimeout(done, SYNC_WAIT_MS);
      const unsubscribe = this.subscribe(() => {
        const live = this.current.live;
        if (live.lastSyncAt !== before || (live.error !== null && !live.syncing) || this.sync === null) done();
      });
      this.sync?.live.request();
    });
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
    void this.logPendingCall();
    this.drainCaptures();
    void this.opts.notifications?.refresh(db, this.accountId);
    sync.live.start();
  }

  private detach(): void {
    if (this.notifyTimer) clearTimeout(this.notifyTimer);
    this.notifyTimer = null;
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
    if (synced) {
      void this.loadOrgNames();
      void this.checkGlobalAdmin();
    }
  }

  /** Asks the server once per session, after the first completed sync (so it is online). */
  private async checkGlobalAdmin(): Promise<void> {
    const api = this.sync?.platform;
    if (this.globalAdminChecked || !api) return;
    this.globalAdminChecked = true;
    let value: boolean;
    try {
      value = await api.isGlobalAdmin();
    } catch {
      this.globalAdminChecked = false;
      return;
    }
    if (this.stopped) return;
    writeGlobalAdmin(this.opts.store, this.accountId, value);
    if (value !== this.current.globalAdmin) this.set({ globalAdmin: value });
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
      // Screens re-read on each refresh, in the same worker the next page waits for: during a
      // long first sync refresh only now and then; the end of the sync refreshes anyway.
      const now = Date.now();
      if (now - this.progressTouchedAt >= PROGRESS_REFRESH_MS) {
        this.progressTouchedAt = now;
        this.touch();
      }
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
