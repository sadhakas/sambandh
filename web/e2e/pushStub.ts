import type { Page } from '@playwright/test';

export interface PushStubState {
  perm: 'default' | 'granted' | 'denied';
  answer: 'default' | 'granted' | 'denied';
  sub: { endpoint: string; keys: { p256dh: string; auth: string } } | null;
  key: string | null;
}

/**
 * Stands in for the browser's notification permission and push service, which headless
 * Chromium cannot reach; everything from the app's PushManager calls to the server is real.
 */
export async function stubPush(page: Page, init: Partial<PushStubState> = {}): Promise<void> {
  await page.addInitScript((start) => {
    const stored = sessionStorage.getItem('push-stub');
    const fresh: PushStubState = { perm: 'default', answer: 'granted', sub: null, key: null, ...start };
    const s = stored ? (JSON.parse(stored) as PushStubState) : fresh;
    const save = () => sessionStorage.setItem('push-stub', JSON.stringify(s));
    save();
    (window as unknown as { pushStub: PushStubState }).pushStub = s;
    const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const wrap = (sub: NonNullable<PushStubState['sub']>, key: string) => ({
      endpoint: sub.endpoint,
      options: { applicationServerKey: Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)).buffer },
      toJSON: () => ({ endpoint: sub.endpoint, keys: sub.keys }),
      unsubscribe: async () => ((s.sub = null), save(), true),
    });
    const pushManager = {
      getSubscription: async () => (s.sub && s.key ? wrap(s.sub, s.key) : null),
      subscribe: async (opts: { applicationServerKey: Uint8Array }) => {
        s.key = b64(new Uint8Array(opts.applicationServerKey));
        s.sub = {
          endpoint: `https://push.example.test/${crypto.randomUUID()}`,
          keys: { p256dh: `p-${crypto.randomUUID()}`, auth: `a-${crypto.randomUUID()}` },
        };
        save();
        return wrap(s.sub, s.key);
      },
    };
    class StubNotification {
      static get permission() {
        return s.perm;
      }
      static async requestPermission() {
        s.perm = s.answer;
        save();
        return s.perm;
      }
    }
    Object.defineProperty(window, 'Notification', { value: StubNotification, configurable: true });
    Object.defineProperty(navigator.serviceWorker, 'ready', { value: Promise.resolve({ pushManager }), configurable: true });
  }, init);
}

export const pushStub = (page: Page) => page.evaluate(() => (window as unknown as { pushStub: PushStubState }).pushStub);
