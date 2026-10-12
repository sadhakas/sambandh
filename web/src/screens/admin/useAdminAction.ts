import { useState } from 'react';
import type { AdminApi } from '@/admin';
import { adminErrorText } from '@/runtime';
import { useRuntime, useSession } from '@/shell';

/**
 * Runs an online org admin call; a failure becomes a notice. Changes to members and pools wait
 * for the sync that brings them; invite calls (`synced: false`) do not. Resolves to the result,
 * or undefined when it failed.
 */
export function useAdminAction() {
  const { session } = useSession();
  const { notices } = useRuntime();
  const [busy, setBusy] = useState(false);
  const run = async <T>(
    what: string,
    call: (api: AdminApi) => Promise<T>,
    done?: string,
    synced = true,
  ): Promise<{ value: T } | undefined> => {
    setBusy(true);
    try {
      const value = synced ? await session.adminChange(call) : await session.adminCall(call);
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

/** Admin changes need the server; the screens say so instead of failing on each tap. */
export function useOnline(): boolean {
  const { state } = useSession();
  return state.live.network !== 'offline';
}
