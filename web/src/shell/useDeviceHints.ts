import { useCallback, useEffect, useState } from 'react';
import { appPersonalLayer } from '@/device';

/**
 * §5.2: names from the phone's own address book, read-only and kept on the phone. Always empty
 * in the PWA, and in the app until the user has allowed contacts for an import (§5.1).
 */
export function useDeviceHints(country: string | null): (value: string) => string | null {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let live = true;
    void appPersonalLayer()
      .load()
      .then((loaded) => {
        if (live && loaded) setReady(true);
      });
    return () => {
      live = false;
    };
  }, []);

  return useCallback((value: string) => (ready ? appPersonalLayer().hint(value, country) : null), [ready, country]);
}
