import { useState } from 'react';
import { tick } from '@/lib/haptics';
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
    /** The call that reverses this one; offered as Undo on the notice. */
    undo?: (api: AdminApi) => Promise<unknown>,
  ): Promise<{ value: T } | undefined> => {
    setBusy(true);
    try {
      const value = synced ? await session.adminChange(call) : await session.adminCall(call);
      tick();
      if (done) {
        notices.push({
          kind: 'info',
          text: done,
          ...(undo && {
            ttlMs: 5_000,
            action: {
              label: 'Undo',
              run: () =>
                void (synced ? session.adminChange(undo) : session.adminCall(undo)).catch((e: unknown) =>
                  notices.push({ kind: 'error', text: adminErrorText(what, e) }),
                ),
            },
          }),
        });
      }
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
