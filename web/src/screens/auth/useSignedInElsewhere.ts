import { useEffect } from 'react';
import { REGISTRY_KEY } from '@/auth';

/**
 * The emailed link usually opens in another tab. When that tab signs in, this one, still
 * waiting for a code, moves on to `path` with a full load so it picks the new account up.
 */
export function useSignedInElsewhere(waiting: boolean, path: string): void {
  useEffect(() => {
    if (!waiting) return;
    const onStorage = (e: StorageEvent) => {
      if (e.key === REGISTRY_KEY && e.newValue && e.newValue !== e.oldValue) window.location.replace(path);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [waiting, path]);
}
