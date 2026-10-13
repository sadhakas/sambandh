import type { AppStateListener, AppStatePlugin } from './plugin';

export interface FakeAppState extends AppStatePlugin {
  /** Moves the app to the background or back, as Android's activity lifecycle does. */
  setActive(active: boolean): void;
  listeners: number;
}

/** Capacitor's `App` plugin without a phone. */
export function fakeAppState(): FakeAppState {
  const listeners = new Set<(state: { isActive: boolean }) => void>();
  let active = true;
  return {
    addListener(_event, listener) {
      listeners.add(listener);
      const handle: AppStateListener = {
        remove: () => {
          listeners.delete(listener);
          return Promise.resolve();
        },
      };
      return Promise.resolve(handle);
    },
    setActive(next) {
      if (next === active) return;
      active = next;
      for (const l of [...listeners]) l({ isActive: active });
    },
    get listeners() {
      return listeners.size;
    },
  };
}
