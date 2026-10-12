import { useState } from 'react';
import type { PlatformApi } from '@/platform';
import { adminErrorText } from '@/runtime';
import { useRuntime, useSession } from '@/shell';

/** Runs an online console call; a failure becomes a notice. Resolves to the result, or undefined when it failed. */
export function usePlatformAction() {
  const { session } = useSession();
  const { notices } = useRuntime();
  const [busy, setBusy] = useState(false);
  const run = async <T>(what: string, call: (api: PlatformApi) => Promise<T>, done?: string): Promise<{ value: T } | undefined> => {
    setBusy(true);
    try {
      const value = await session.platformCall(call);
      if (done) notices.push({ kind: 'info', text: done });
      return { value };
    } catch (e) {
      notices.push({ kind: 'error', text: adminErrorText(what, e) });
      return undefined;
    } finally {
      setBusy(false);
    }
  };
  return { busy, run };
}
