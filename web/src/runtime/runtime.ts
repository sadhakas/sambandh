import type { AppLock } from '@/applock';
import type { Account, AccountManager } from '@/auth';
import type { QuickCaptures } from '@/capture';
import type { KvStore } from '@/auth/kv';
import { LeaseGuard, type AccountLease } from '@/lease';
import type { ReminderNotifications } from '@/notify';
import type { InstallPrompt } from '@/pwa';
import type { AppDownload, BuildUpdates, ForegroundTarget, GateState, VersionGate } from '@/version';
import type { DevicePush } from '@/push';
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
  /** A newer APK to download and install (§0.3); always null in the PWA. */
  appUpdate: AppDownload | null;
}

export interface AppRuntimeOptions {
  store: KvStore;
  manager: AccountManager;
  gate: VersionGate;
  /** New builds: the service worker in the PWA, signed bundles and the APK in the Android app. */
  sw?: BuildUpdates;
  lease: AccountLease;
  sync: SyncFactory;
  tabLock: TabLock;
  /** Foreground signal (the document, plus the Android activity's state in the app): catch up sync and re-check the lease. */
  target?: ForegroundTarget;
  /** Starts version and build checks (`watchVersion`); returns a stop function. */
  watchVersion?: () => () => void;
  /** Checks the account's session with the server; a revoked one is purged (§1.9). */
  verify?: (accountId: string) => Promise<unknown>;
  /** How this device installs the app (§0.2). */
  install?: InstallPrompt;
  /** Push per account (§6.5): Web Push in the browser, FCM in the app. */
  push?: DevicePush;
  /** The phone's own reminder alarms (§0.2); absent in the PWA. */
  notifications?: ReminderNotifications;
  /** Optional device-wide app lock (§8.5). */
  appLock?: AppLock;
  /** The home screen widget's captures (§0.2); absent in the PWA. */
  captures?: QuickCaptures;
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
      appUpdate: opts.sw?.state.app ?? null,
    };
  }

  get manager(): AccountManager {
    return this.opts.manager;
  }

  get install(): InstallPrompt | undefined {
    return this.opts.install;
  }

  get push(): DevicePush | undefined {
    return this.opts.push;
  }

  get lease(): AccountLease {
    return this.opts.lease;
  }

  get appLock(): AppLock | undefined {
    return this.opts.appLock;
  }

  get captures(): QuickCaptures | undefined {
    return this.opts.captures;
  }

  /** The foreground signal this build uses; screens that wait for a return watch it too (§6.3). */
  get foreground(): ForegroundTarget | undefined {
    return this.opts.target;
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
    const { manager, gate, sw, target, install, appLock } = this.opts;
    const onVisibility = () => {
      if (target?.visibilityState !== 'visible') return;
      this.current.session?.resume();
      this.refreshPush();
    };
    target?.addEventListener('visibilitychange', onVisibility);
    // This build got far enough to run: a bundle on trial is kept rather than rolled back.
    void sw?.confirm?.();
    void this.opts.notifications?.start();
    this.stops = [
      manager.subscribe(() => this.onAccounts()),
      gate.subscribe((g) => this.set({ gate: g })),
      sw?.subscribe((s) => this.set({ updateAvailable: s.available, appUpdate: s.app ?? null })) ?? (() => undefined),
      () => target?.removeEventListener('visibilitychange', onVisibility),
      this.opts.watchVersion?.() ?? (() => undefined),
      install?.start() ?? (() => undefined),
      () => void this.opts.notifications?.stop(),
      (target && appLock?.watch(target)) || (() => undefined),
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
   * Its push registration is removed while the session can still do it.
   */
  signOut(id: string): Promise<void> {
    const session = this.current.session;
    const out = async () => {
      await this.opts.push?.release(id);
      // The alarms on the phone are the active account's; the next account schedules its own.
      if (this.current.active?.id === id) await this.opts.notifications?.clear();
      await this.opts.manager.signOut(id);
    };
    return session?.accountId === id && session.opened ? session.suspendFor(out) : out();
  }

  /** Signs out of every account on this device, one after the other (forgotten app lock PIN). */
  async signOutAll(): Promise<void> {
    for (const { id } of this.opts.manager.accounts()) await this.signOut(id);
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

  /** Downloads the newer APK and hands it to Android's installer (§0.3); queued edits stay in the local db. */
  installAppUpdate(): Promise<void> {
    return this.opts.sw?.installApp?.() ?? Promise.resolve();
  }

  private onAccounts(): void {
    if (!this.started) return;
    const { manager } = this.opts;
    void this.opts.push?.reconcile(manager.accounts().map((a) => a.id));
    // The lock guards the accounts on the device; with none left there is nothing to guard.
    if (manager.accounts().length === 0) this.opts.appLock?.clear();
    const active = manager.active();
    this.opts.captures?.setAccounts(active?.id ?? null, manager.accounts().map((a) => a.id));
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
    this.refreshPush();
  }

  private refreshPush(): void {
    const active = this.current.active;
    if (active) void this.opts.push?.refresh(active.id);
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
      notifications: this.opts.notifications,
      captures: this.opts.captures,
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
