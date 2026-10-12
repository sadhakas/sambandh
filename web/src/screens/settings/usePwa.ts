import { useCallback, useSyncExternalStore } from 'react';
import type { InstallState } from '@/pwa';
import type { PushStatus } from '@/webpush';
import { useRuntime } from '@/shell';

const noSubscribe = () => () => undefined;

export function useInstallState(): InstallState {
  const { install } = useRuntime();
  const subscribe = useCallback((l: () => void) => install?.subscribe(l) ?? noSubscribe(), [install]);
  return useSyncExternalStore(subscribe, () => install?.state ?? 'manual');
}

/** The account's notification status; kept as a string so the store snapshot is stable. */
export function usePushStatus(accountId: string): PushStatus {
  const { push } = useRuntime();
  const subscribe = useCallback((l: () => void) => push?.subscribe(l) ?? noSubscribe(), [push]);
  const key = useSyncExternalStore(subscribe, () => JSON.stringify(push?.status(accountId) ?? { kind: 'unsupported' }));
  return JSON.parse(key) as PushStatus;
}
