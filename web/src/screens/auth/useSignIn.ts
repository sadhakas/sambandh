import { useCallback, useState, useSyncExternalStore } from 'react';
import { useRuntime } from '@/shell';
import { SignInController, type AuthViewState } from './controller';

/** One sign-in attempt for the lifetime of the screen. */
export function useSignIn(): { controller: SignInController; state: AuthViewState } {
  const { manager } = useRuntime();
  const [controller] = useState(
    () => new SignInController({ flow: manager.beginSignIn(), setPassword: (id, pw) => manager.setPassword(id, pw) }),
  );
  const subscribe = useCallback((l: () => void) => controller.subscribe(l), [controller]);
  const state = useSyncExternalStore(subscribe, () => controller.state);
  return { controller, state };
}
