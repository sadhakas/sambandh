import type { ReactNode } from 'react';
import { LockScreen } from './LockScreen';
import { useAppLockState } from './useAppLock';

/** Renders the app only while the app lock is open. */
export function AppLockGate({ children }: { children: ReactNode }) {
  const { locked } = useAppLockState();
  return locked ? <LockScreen /> : children;
}
