import { accountKvPrefix } from '@/auth/registry';
import type { KvStore } from '@/auth/kv';

/** A device that has not synced an account for this long locks and wipes it (§8.5). */
export const LEASE_MS = 14 * 24 * 60 * 60 * 1000;

export interface LeaseState {
  /** Device time the last completed sync started, or when the lease began. */
  lastSyncAt: string;
  expiresAt: string;
  /** Locked accounts show no data until a sync completes again. */
  locked: boolean;
}

export interface AccountLeaseOptions {
  store: KvStore;
  now?: () => number;
  ttlMs?: number;
}

interface Stored {
  lastSyncAt: number;
  lockedAt: number | null;
  /** False between locking and the wipe finishing, so an interrupted wipe is redone. */
  wiped: boolean;
}

const key = (id: string) => `${accountKvPrefix(id)}lease`;

/**
 * Per-account record of the last successful sync on this device (§8.5), kept in the kv store
 * so it survives the wipe and restarts. Uses the device clock: moving it back extends the lease.
 */
export class AccountLease {
  private readonly listeners = new Set<(id: string) => void>();

  constructor(private readonly opts: AccountLeaseOptions) {}

  get ttlMs(): number {
    return this.opts.ttlMs ?? LEASE_MS;
  }

  now(): number {
    return this.opts.now?.() ?? Date.now();
  }

  subscribe(listener: (id: string) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Starts the lease of an account first seen on this device; no-op if it has one. */
  begin(id: string): void {
    if (!this.read(id)) this.write(id, { lastSyncAt: this.now(), lockedAt: null, wiped: false });
  }

  state(id: string): LeaseState | null {
    const s = this.read(id);
    if (!s) return null;
    return {
      lastSyncAt: new Date(s.lastSyncAt).toISOString(),
      expiresAt: new Date(s.lastSyncAt + this.ttlMs).toISOString(),
      locked: s.lockedAt !== null,
    };
  }

  /** Expiry time of an unlocked lease, null when locked or unknown. */
  expiresAt(id: string): number | null {
    const s = this.read(id);
    return s && s.lockedAt === null ? s.lastSyncAt + this.ttlMs : null;
  }

  expired(id: string): boolean {
    const at = this.expiresAt(id);
    return at !== null && this.now() >= at;
  }

  /**
   * Renews the lease after a completed sync that started at `startedAt`, unlocking a locked
   * account. Ignored when that sync started before the lock, or when the lease had already
   * run out: the data on the device is wiped first and the next sync unlocks it.
   */
  synced(id: string, startedAt: Date): void {
    const s = this.read(id);
    const at = startedAt.getTime();
    if (!s) return this.write(id, { lastSyncAt: at, lockedAt: null, wiped: false });
    if (s.lockedAt !== null ? at < s.lockedAt || !s.wiped : at >= s.lastSyncAt + this.ttlMs) return;
    this.write(id, { lastSyncAt: Math.max(s.lastSyncAt, at), lockedAt: null, wiped: false });
  }

  lock(id: string): void {
    const s = this.read(id);
    if (!s || s.lockedAt !== null) return;
    this.write(id, { ...s, lockedAt: this.now(), wiped: false });
  }

  /** Locked but the local data may still be on the device. */
  needsWipe(id: string): boolean {
    const s = this.read(id);
    return !!s && s.lockedAt !== null && !s.wiped;
  }

  wiped(id: string): void {
    const s = this.read(id);
    if (s && s.lockedAt !== null) this.write(id, { ...s, wiped: true });
  }

  private read(id: string): Stored | null {
    const raw = this.opts.store.getItem(key(id));
    if (!raw) return null;
    try {
      const s = JSON.parse(raw) as Partial<Stored>;
      if (typeof s.lastSyncAt !== 'number') return null;
      return {
        lastSyncAt: s.lastSyncAt,
        lockedAt: typeof s.lockedAt === 'number' ? s.lockedAt : null,
        wiped: s.wiped === true,
      };
    } catch {
      return null;
    }
  }

  private write(id: string, s: Stored): void {
    this.opts.store.setItem(key(id), JSON.stringify(s));
    for (const l of this.listeners) l(id);
  }
}
