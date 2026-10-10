import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { supabaseInvites } from '@/invites';
import { useRuntime } from '@/shell';
import { InviteController, type InviteViewState } from './controller';

/** One invite controller per token for the lifetime of the screen. */
export function useInvite(token: string | null): { controller: InviteController; state: InviteViewState } {
  const runtime = useRuntime();
  const [controller] = useState(() => {
    const { manager } = runtime;
    return new InviteController(
      {
        accounts: () => manager.accounts(),
        active: () => manager.active(),
        subscribe: (l) => manager.subscribe(l),
        api: (id) => supabaseInvites(manager.client(id)),
        switchTo: (id) => manager.switchTo(id),
        joined: (id, orgId) => runtime.joinedOrg(id, orgId),
      },
      token,
    );
  });
  useEffect(() => controller.start(), [controller]);
  const subscribe = useCallback((l: () => void) => controller.subscribe(l), [controller]);
  const state = useSyncExternalStore(subscribe, () => controller.state);
  return { controller, state };
}
