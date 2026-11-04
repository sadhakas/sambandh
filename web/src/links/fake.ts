import type { AppUrlListener, AppUrlPlugin } from './plugin';

export interface FakeAppUrls extends AppUrlPlugin {
  /** Android hands the running app a link. */
  open(url: string): void;
  listeners: number;
}

/** Capacitor's `App` plugin without a phone; `launchUrl` is the link the app was started with. */
export function fakeAppUrls(launchUrl?: string): FakeAppUrls {
  const listeners = new Set<(event: { url: string }) => void>();
  return {
    getLaunchUrl() {
      return Promise.resolve(launchUrl === undefined ? undefined : { url: launchUrl });
    },
    addListener(_event, listener) {
      listeners.add(listener);
      const handle: AppUrlListener = {
        remove: () => {
          listeners.delete(listener);
          return Promise.resolve();
        },
      };
      return Promise.resolve(handle);
    },
    open(url) {
      for (const l of [...listeners]) l({ url });
    },
    get listeners() {
      return listeners.size;
    },
  };
}
