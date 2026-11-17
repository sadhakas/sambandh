import { useEffect, useSyncExternalStore } from 'react';
import { deferred } from '@/runtime';

/** Keys of deferred actions still waiting for their Undo to run out: hide these from lists. */
export function usePendingKeys(): ReadonlySet<string> {
  return useSyncExternalStore(deferred.subscribe, () => deferred.keys);
}

/** Commits waiting actions when the page is hidden or closed, so none is lost with the tab. */
export function useFlushDeferredOnLeave(): void {
  useEffect(() => {
    const flush = () => {
      if (document.visibilityState === 'hidden') deferred.flush();
    };
    const leave = () => deferred.flush();
    document.addEventListener('visibilitychange', flush);
    window.addEventListener('pagehide', leave);
    return () => {
      document.removeEventListener('visibilitychange', flush);
      window.removeEventListener('pagehide', leave);
    };
  }, []);
}
