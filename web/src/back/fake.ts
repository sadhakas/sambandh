import type { BackButtonListener, BackButtonPlugin } from './plugin';

export interface FakeBackButton extends BackButtonPlugin {
  /** The back gesture, with whether the WebView has history to go back to. */
  press(canGoBack: boolean): void;
  minimized: number;
  listeners: number;
}

/** Capacitor's `App` plugin without a phone. */
export function fakeBackButton(): FakeBackButton {
  const listeners = new Set<(event: { canGoBack: boolean }) => void>();
  const fake: FakeBackButton = {
    minimized: 0,
    addListener(_event, listener) {
      listeners.add(listener);
      const handle: BackButtonListener = {
        remove: () => {
          listeners.delete(listener);
          return Promise.resolve();
        },
      };
      return Promise.resolve(handle);
    },
    minimizeApp() {
      fake.minimized += 1;
      return Promise.resolve();
    },
    press(canGoBack) {
      for (const l of [...listeners]) l({ canGoBack });
    },
    get listeners() {
      return listeners.size;
    },
  };
  return fake;
}
