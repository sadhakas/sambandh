import { useState } from 'react';
import { tick } from '@/lib/haptics';
import type { MutationContext } from '@/mutations';
import { actionErrorText, deferred, type NoticeAction } from '@/runtime';
import { useRuntime, useSession } from '@/shell';

/**
 * Runs a local-first action. It answers at once: `done` is shown when it worked (with `undo`
 * when the action can be reversed), a refused precheck becomes an error notice. Resolves to
 * whether it succeeded.
 */
export function useAction() {
  const { session } = useSession();
  const { notices } = useRuntime();
  const [busy, setBusy] = useState(false);
  const run = async (
    type: string,
    action: (ctx: MutationContext) => Promise<unknown>,
    done?: string,
    undo?: (ctx: MutationContext) => Promise<unknown>,
  ): Promise<boolean> => {
    const ctx = session.mutationContext();
    if (!ctx) return false;
    setBusy(true);
    try {
      await action(ctx);
      tick();
      if (done) {
        const back: NoticeAction | undefined = undo && {
          label: 'Undo',
          run: () => void undo(ctx).catch((e: unknown) => notices.push({ kind: 'error', text: actionErrorText(type, e) })),
        };
        notices.push({ kind: 'info', text: done, ...(back && { action: back, ttlMs: UNDO_MS }) });
      }
      return true;
    } catch (e) {
      notices.push({ kind: 'error', text: actionErrorText(type, e) });
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, run };
}

/** How long an Undo stays on offer. */
export const UNDO_MS = 5_000;

/**
 * For actions the server cannot reverse: the screen hides `key` at once (see `usePendingKeys`),
 * a notice offers Undo, and `commit` runs when the offer runs out or the page is left.
 */
export function useDeferredAction() {
  const { notices } = useRuntime();
  return (key: string, text: string, commit: () => void) => {
    tick();
    deferred.schedule(key, commit, UNDO_MS);
    notices.push({ kind: 'info', text, ttlMs: UNDO_MS, action: { label: 'Undo', run: () => deferred.cancel(key) } });
  };
}
