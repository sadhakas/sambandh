import type { KvStore } from '@/auth/kv';
import type { SyncErrorCode } from '@/sync/errors';

export type UpdatePart = 'web' | 'native' | 'protocol';

/** The server's answer to `check_version`. */
export interface VersionVerdict {
  ok: boolean;
  required: UpdatePart[];
  minWebVersion: string;
  minProtocol: number;
  maxProtocol: number;
}

/** Asks the server about this build. Throws a `SyncError` when it cannot be reached. */
export type VersionCheck = () => Promise<VersionVerdict>;

export interface GateState {
  /** `unknown` until the first answer; sync may run meanwhile, the server still enforces (§9.2). */
  status: 'unknown' | 'ok' | 'update_required';
  required: UpdatePart[];
  minWebVersion: string | null;
  /** Device time of the last answer from the server. */
  checkedAt: string | null;
}

export interface VersionGateOptions {
  /** This build; a stored block applies only to the build that recorded it. */
  appVersion: string;
  check: VersionCheck;
  /** Keeps a block across restarts so an old build stays blocked offline. */
  store: KvStore;
  now?: () => Date;
}

const KEY = 'sambandh.version.block';

interface StoredBlock {
  appVersion: string;
  required: UpdatePart[];
  minWebVersion: string | null;
}

const FROM_SYNC: Partial<Record<SyncErrorCode, UpdatePart>> = {
  client_too_old: 'web',
  native_too_old: 'native',
  unsupported_protocol: 'protocol',
};

/**
 * The minimum-version gate (§9.1): `check` runs at start and on foreground, sync failures
 * that mean "too old" close it, and only a passing check opens it again. While closed,
 * nothing syncs and queued edits stay in the outbox (§9.2). App-wide, not per account.
 */
export class VersionGate {
  private readonly listeners = new Set<(s: GateState) => void>();
  private current: GateState = { status: 'unknown', required: [], minWebVersion: null, checkedAt: null };
  private inflight: Promise<GateState> | null = null;

  /** Calls `check_version`; a call during a check joins it. Unreachable server: state unchanged. */
  check(): Promise<GateState> {
    this.inflight ??= this.run().finally(() => (this.inflight = null));
    return this.inflight;
  }

  constructor(private readonly opts: VersionGateOptions) {
    const stored = this.read();
    if (stored) this.current = { ...this.current, status: 'update_required', required: stored.required, minWebVersion: stored.minWebVersion };
  }

  get state(): GateState {
    return this.current;
  }

  blocked(): boolean {
    return this.current.status === 'update_required';
  }

  subscribe(listener: (s: GateState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  report(code: SyncErrorCode): void {
    const part = FROM_SYNC[code];
    if (!part) return;
    const required = this.blocked() ? this.current.required : [];
    if (required.includes(part)) return;
    this.block([...required, part], this.current.minWebVersion, this.current.checkedAt);
  }

  private async run(): Promise<GateState> {
    let verdict: VersionVerdict;
    try {
      verdict = await this.opts.check();
    } catch {
      return this.current;
    }
    const checkedAt = (this.opts.now?.() ?? new Date()).toISOString();
    if (verdict.ok) {
      this.opts.store.removeItem(KEY);
      this.set({ status: 'ok', required: [], minWebVersion: verdict.minWebVersion, checkedAt });
    } else {
      this.block(verdict.required, verdict.minWebVersion, checkedAt);
    }
    return this.current;
  }

  private block(required: UpdatePart[], minWebVersion: string | null, checkedAt: string | null): void {
    const stored: StoredBlock = { appVersion: this.opts.appVersion, required, minWebVersion };
    this.opts.store.setItem(KEY, JSON.stringify(stored));
    this.set({ status: 'update_required', required, minWebVersion, checkedAt });
  }

  private read(): StoredBlock | null {
    const raw = this.opts.store.getItem(KEY);
    if (!raw) return null;
    try {
      const b = JSON.parse(raw) as StoredBlock;
      return b.appVersion === this.opts.appVersion ? b : null;
    } catch {
      return null;
    }
  }

  private set(next: GateState): void {
    this.current = next;
    for (const l of this.listeners) l(next);
  }
}
