import type { ForegroundTarget } from '@/version/watch';
import type { AccountLease } from './lease';

export interface LeaseGuardOptions {
  lease: AccountLease;
  /** Ids of the accounts signed in on this device. */
  accounts: () => readonly string[];
  /**
   * Deletes the account's local data, keeping the account and session: stop its sync,
   * `AccountManager.reset(id)`, then restart sync on the fresh db so it can reconnect.
   */
  wipe: (id: string) => Promise<void>;
  /** Checks again whenever the app comes to the foreground. */
  target?: ForegroundTarget;
}

/** Longest single timer; a later expiry is reached by re-arming. */
const MAX_TIMER_MS = 24 * 60 * 60 * 1000;

/**
 * Enforces the 14-day lease (§8.5) for every account on the device: an account whose last
 * sync is too old is locked, then its local data is wiped. `check` must finish before an
 * account's data is shown or its sync starts. While started it re-checks at the next expiry
 * and on every foreground.
 */
export class LeaseGuard {
  private inflight: Promise<string[]> | null = null;
  private again = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private unlisten: (() => void) | null = null;
  private started = false;

  constructor(private readonly opts: LeaseGuardOptions) {}

  /** Locks and wipes every expired account; returns the ids wiped by this call. A call during a check queues one more. */
  check(): Promise<string[]> {
    if (this.inflight) {
      this.again = true;
      return this.inflight;
    }
    this.inflight = this.run().finally(() => {
      this.inflight = null;
      this.arm();
    });
    return this.inflight;
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    const unsubscribe = this.opts.lease.subscribe(() => this.arm());
    const target = this.opts.target;
    const onVisibility = () => {
      if (target?.visibilityState === 'visible') this.checkQuietly();
    };
    target?.addEventListener('visibilitychange', onVisibility);
    this.unlisten = () => {
      unsubscribe();
      target?.removeEventListener('visibilitychange', onVisibility);
    };
    this.checkQuietly();
  }

  stop(): void {
    this.started = false;
    this.unlisten?.();
    this.unlisten = null;
    this.clearTimer();
  }

  private async run(): Promise<string[]> {
    const { lease } = this.opts;
    const wiped: string[] = [];
    let failure: unknown = null;
    do {
      this.again = false;
      for (const id of this.opts.accounts()) {
        lease.begin(id);
        if (lease.expired(id)) lease.lock(id);
        if (!lease.needsWipe(id)) continue;
        try {
          await this.opts.wipe(id);
        } catch (e) {
          // Stays locked and is wiped again by the next check; other accounts still go.
          failure ??= e;
          continue;
        }
        lease.wiped(id);
        wiped.push(id);
      }
    } while (this.again);
    if (failure) throw failure;
    return wiped;
  }

  /** Sets one timer for the earliest expiry among unlocked accounts. */
  private arm(): void {
    this.clearTimer();
    if (!this.started || this.inflight) return;
    const { lease } = this.opts;
    const next = Math.min(...this.opts.accounts().map((id) => lease.expiresAt(id) ?? Infinity));
    if (next === Infinity) return;
    const delay = Math.min(Math.max(next - lease.now(), 0), MAX_TIMER_MS);
    this.timer = setTimeout(() => {
      this.timer = null;
      this.checkQuietly();
    }, delay);
  }

  /** A failed wipe leaves the account locked and is retried by the next check (foreground, restart). */
  private checkQuietly(): void {
    this.check().catch(() => undefined);
  }

  private clearTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}
