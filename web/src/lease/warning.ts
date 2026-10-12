import type { LeaseState } from './lease';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Warn this long before the lease runs out (§8.5). */
export const LEASE_WARN_MS = 3 * DAY_MS;

export interface LeaseWarning {
  /** Whole days since the last completed sync. */
  days: number;
  expiresAt: Date;
}

/** Set while an unlocked lease has less than `warnMs` left; the account then needs to sync soon. */
export function leaseWarning(state: LeaseState | null, now: number, warnMs = LEASE_WARN_MS): LeaseWarning | null {
  if (!state || state.locked) return null;
  const expiresAt = Date.parse(state.expiresAt);
  if (expiresAt - now > warnMs) return null;
  return {
    days: Math.max(0, Math.floor((now - Date.parse(state.lastSyncAt)) / DAY_MS)),
    expiresAt: new Date(expiresAt),
  };
}
