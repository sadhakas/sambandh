import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import type { LeaseState } from '@/lease';
import { useRuntime } from './context';

/** An account's lease on this device (§8.5), kept as a string so the store snapshot is stable. */
export function useLeaseState(accountId: string): LeaseState | null {
  const { lease } = useRuntime();
  const subscribe = useCallback((l: () => void) => lease.subscribe(l), [lease]);
  const key = useSyncExternalStore(subscribe, () => JSON.stringify(lease.state(accountId)));
  return JSON.parse(key) as LeaseState | null;
}

/** The lease clock, refreshed every `intervalMs`. */
export function useLeaseNow(intervalMs = 60_000): number {
  const { lease } = useRuntime();
  const [now, setNow] = useState(() => lease.now());
  useEffect(() => {
    const t = setInterval(() => setNow(lease.now()), intervalMs);
    return () => clearInterval(t);
  }, [lease, intervalMs]);
  return now;
}
