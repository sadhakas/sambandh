import type { LocalDb } from '@/db/local';
import { SyncError, type SyncErrorCode } from './errors';
import type { NetworkMonitor } from './network';
import { nextAttemptAt, retryNow } from './outbox';
import type { ChannelStatus, RealtimeSource } from './realtime';

export interface LiveState {
  /** Offline when the device has no network or the server could not be reached. */
  network: 'online' | 'offline';
  /** Connected when every topic is subscribed; pings may be missed while connecting. */
  realtime: 'connected' | 'connecting' | 'disconnected';
  syncing: boolean;
  /** Device time of the last sync that completed. */
  lastSyncAt: string | null;
  /** Code of the last failed sync, null after a success. */
  error: SyncErrorCode | null;
  /** Sync is stopped until this build is updated (§9.1); queued edits are kept. */
  updateRequired: boolean;
}

/** Decides whether this build may sync at all (the version gate, §9.1). */
export interface SyncGate {
  blocked(): boolean;
  /** Told about sync failures; the too-old and protocol ones close it. */
  report(code: SyncErrorCode): void;
  subscribe(listener: () => void): () => void;
}

export interface LiveSyncOptions {
  db: LocalDb;
  /** One push-then-pull run, normally `SyncRunner.run`. */
  run: () => Promise<unknown>;
  realtime: RealtimeSource;
  network: NetworkMonitor;
  /** Delay that gathers a burst of pings or edits into one run. */
  debounceMs?: number;
  /** Sync interval for changes that are never broadcast: reminders and access loss (T22). */
  pollMs?: number;
  /** Delay before retry `n` (1-based) of a failed sync or channel. */
  retryMs?: (n: number) => number;
  /** While blocked nothing syncs; when it opens again sync resumes at once. */
  gate?: SyncGate;
  /** Told after every completed sync with the time it started, e.g. to renew the lease (§8.5). */
  onSynced?: (startedAt: Date) => void;
}

/** Errors that need a new app version: retrying cannot help, the version gate takes over (§9.2). */
const FATAL: readonly SyncErrorCode[] = ['client_too_old', 'native_too_old', 'unsupported_protocol'];

export const defaultRetryMs = (n: number) => Math.min(1_000 * 2 ** (n - 1), 60_000);

interface Topic {
  close: (() => void) | null;
  subscribed: boolean;
  failures: number;
  reopen: ReturnType<typeof setTimeout> | null;
}

/**
 * Keeps one account's local db current while the app is open (§8.2): subscribes to the
 * private org and pool topics, syncs after pings, local edits, reconnects and on a poll
 * interval, and tracks online and offline state. All syncing goes through `run`.
 */
export class LiveSync {
  private readonly listeners = new Set<(s: LiveState) => void>();
  private readonly topics = new Map<string, Topic>();
  private current: LiveState = {
    network: 'offline',
    realtime: 'disconnected',
    syncing: false,
    lastSyncAt: null,
    error: null,
    updateRequired: false,
  };
  private started = false;
  private unlisten: (() => void) | null = null;
  private unlistenGate: (() => void) | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private dueAt = Infinity;
  private running = false;
  private again = false;
  private failures = 0;
  private halted = false;

  constructor(private readonly opts: LiveSyncOptions) {}

  get state(): LiveState {
    return this.current;
  }

  subscribe(listener: (s: LiveState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    this.unlisten = this.opts.network.subscribe((online) => (online ? this.onOnline() : this.onOffline()));
    this.unlistenGate = this.opts.gate?.subscribe(() => this.onGate()) ?? null;
    if (this.opts.gate?.blocked()) this.set({ updateRequired: true });
    if (this.opts.network.online()) this.onOnline(0);
    else this.onOffline();
  }

  stop(): void {
    if (!this.started) return;
    this.started = false;
    this.unlisten?.();
    this.unlisten = null;
    this.unlistenGate?.();
    this.unlistenGate = null;
    this.clearTimer();
    this.closeAll();
    this.set({ realtime: 'disconnected' });
  }

  /** Asks for a sync soon, e.g. after a local edit was queued (`MutationContext.onQueued`). */
  request(): void {
    this.schedule(this.opts.debounceMs ?? 250);
  }

  /** The app came to the foreground: catch up at once. */
  resume(): void {
    this.request();
  }

  private online(): boolean {
    return this.started && this.opts.network.online();
  }

  private set(patch: Partial<LiveState>): void {
    this.current = { ...this.current, ...patch };
    for (const l of this.listeners) l(this.current);
  }

  private onOnline(delay = this.opts.debounceMs ?? 250): void {
    if (!this.started) return;
    this.failures = 0;
    this.set({ network: 'online' });
    void (async () => {
      // Back online: queued edits go now instead of waiting out their backoff.
      await this.opts.db.transaction((tx) => retryNow(tx));
      await this.refreshTopics();
    })().catch(() => undefined);
    this.schedule(delay, true);
  }

  private onGate(): void {
    if (this.opts.gate?.blocked()) {
      this.clearTimer();
      this.set({ updateRequired: true });
    } else if (this.current.updateRequired) {
      this.set({ updateRequired: false });
      this.schedule(0, true);
    }
  }

  private onOffline(): void {
    this.clearTimer();
    this.closeAll();
    this.set({ network: 'offline', realtime: 'disconnected' });
  }

  /** Runs after `delay` unless an earlier run is already scheduled. */
  private schedule(delay: number, force = false): void {
    if (!this.online() || (this.halted && !force)) return;
    const at = Date.now() + delay;
    if (this.timer && at >= this.dueAt) return;
    this.clearTimer();
    this.dueAt = at;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.dueAt = Infinity;
      void this.execute();
    }, delay);
  }

  private clearTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.dueAt = Infinity;
  }

  private async execute(): Promise<void> {
    if (this.running) {
      this.again = true;
      return;
    }
    if (this.opts.gate?.blocked()) {
      this.halted = true;
      this.set({ updateRequired: true });
      return;
    }
    this.running = true;
    this.halted = false;
    this.set({ syncing: true });
    let next = this.opts.pollMs ?? 60_000;
    const startedAt = new Date();
    try {
      await this.opts.run();
      this.failures = 0;
      this.opts.onSynced?.(startedAt);
      this.set({ syncing: false, error: null, lastSyncAt: new Date().toISOString(), network: 'online' });
      await this.refreshTopics();
      const due = await nextAttemptAt(this.opts.db);
      if (due && due.getTime() > Date.now()) next = Math.min(next, due.getTime() - Date.now());
    } catch (e) {
      const code: SyncErrorCode = e instanceof SyncError ? e.code : 'server';
      this.halted = FATAL.includes(code);
      this.opts.gate?.report(code);
      this.failures++;
      this.set({ syncing: false, error: code, ...(code === 'offline' && { network: 'offline' as const }) });
      next = (this.opts.retryMs ?? defaultRetryMs)(this.failures);
    } finally {
      this.running = false;
    }
    if (this.halted) return;
    if (this.again) {
      this.again = false;
      this.request();
    }
    this.schedule(next);
  }

  /** Subscribes to `org:<id>` for every org and `pool:<id>` for every pool with a role (T22). */
  private async refreshTopics(): Promise<void> {
    const rows = await this.opts.db.query<{ topic: string }>(
      "SELECT 'org:' || id AS topic FROM orgs UNION SELECT 'pool:' || pool_id FROM my_pool_roles",
    );
    if (!this.online()) return;
    const wanted = new Set(rows.map((r) => r.topic));
    for (const [topic, t] of this.topics) {
      if (wanted.has(topic)) continue;
      this.closeTopic(t);
      this.topics.delete(topic);
    }
    for (const topic of wanted) {
      if (this.topics.has(topic)) continue;
      const t: Topic = { close: null, subscribed: false, failures: 0, reopen: null };
      this.topics.set(topic, t);
      this.open(topic, t);
    }
    this.updateRealtime();
  }

  private open(topic: string, t: Topic): void {
    t.close = this.opts.realtime.channel(topic, {
      ping: () => this.request(),
      status: (s) => this.onStatus(topic, t, s),
    });
  }

  private onStatus(topic: string, t: Topic, s: ChannelStatus): void {
    if (this.topics.get(topic) !== t) return;
    if (s === 'subscribed') {
      t.subscribed = true;
      t.failures = 0;
      this.updateRealtime();
      // Pings sent while the channel was not joined are lost: catch up with a pull.
      this.request();
      return;
    }
    t.subscribed = false;
    this.closeTopic(t);
    t.failures++;
    t.reopen = setTimeout(
      () => {
        t.reopen = null;
        if (this.online() && this.topics.get(topic) === t) this.open(topic, t);
      },
      (this.opts.retryMs ?? defaultRetryMs)(t.failures),
    );
    this.updateRealtime();
  }

  private closeTopic(t: Topic): void {
    t.close?.();
    t.close = null;
    if (t.reopen) clearTimeout(t.reopen);
    t.reopen = null;
  }

  private closeAll(): void {
    for (const t of this.topics.values()) this.closeTopic(t);
    this.topics.clear();
  }

  private updateRealtime(): void {
    if (!this.online()) return this.set({ realtime: 'disconnected' });
    const all = [...this.topics.values()].every((t) => t.subscribed);
    this.set({ realtime: all ? 'connected' : 'connecting' });
  }
}
