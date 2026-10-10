import { useState } from 'react';
import type { MutationContext } from '@/mutations';
import { actionErrorText } from '@/runtime';
import { useRuntime, useSession } from '@/shell';

/** Runs a local-first action; a refused precheck becomes a notice. Resolves to whether it succeeded. */
export function useAction() {
  const { session } = useSession();
  const { notices } = useRuntime();
  const [busy, setBusy] = useState(false);
  const run = async (type: string, action: (ctx: MutationContext) => Promise<unknown>): Promise<boolean> => {
    const ctx = session.mutationContext();
    if (!ctx) return false;
    setBusy(true);
    try {
      await action(ctx);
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
