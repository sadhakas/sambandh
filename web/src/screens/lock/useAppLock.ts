import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import type { AppLockState } from '@/applock';
import { useRuntime } from '@/shell';

const noSubscribe = () => () => undefined;
const OFF: AppLockState = {
  enabled: false,
  locked: false,
  deviceKey: false,
  relockMs: 0,
  failures: 0,
  waitUntil: null,
};

export function useAppLockState(): AppLockState {
  const { appLock } = useRuntime();
  const subscribe = useCallback((l: () => void) => appLock?.subscribe(l) ?? noSubscribe(), [appLock]);
  return useSyncExternalStore(subscribe, () => appLock?.state ?? OFF);
}

/** True when this device can unlock with its own check (platform authenticator, fingerprint or face). */
export function useDeviceKeyAvailable(): boolean {
  const { appLock } = useRuntime();
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    let live = true;
    void appLock?.deviceUnlock?.available().then((a) => live && setAvailable(a));
    return () => {
      live = false;
    };
  }, [appLock]);
  return available;
}

/** The current time, ticking every second while `until` is in the future. */
export function useNowUntil(until: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (until === null) return;
    const tick = () => {
      setNow(Date.now());
      if (Date.now() >= until) clearInterval(t);
    };
    const first = setTimeout(tick, 0);
    const t = setInterval(tick, 1000);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [until]);
  return now;
}
