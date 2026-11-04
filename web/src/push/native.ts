import type { DeviceSubscription, PushDevice, PushPermission } from './device';
import type { FirebaseStatusPlugin, NativePushPermission, NativePushPlugin } from './plugin';

/** How long the app waits for FCM to hand back a token before it calls the registration failed. */
const TOKEN_WAIT_MS = 20_000;

const permissionOf = (state: NativePushPermission): PushPermission =>
  state === 'granted' ? 'granted' : state === 'denied' ? 'denied' : 'default';

/**
 * The Android app's push registration (§0.2, §6.5): the FCM token is the endpoint and there are no
 * encryption keys. A build without Firebase configuration (no google-services.json) crashes inside
 * the plugin's `register()` and `unregister()`, so it never calls them and reports `serverPush()`
 * false; the notification permission still works, and the phone's own alarms need nothing more.
 */
export function nativePushDevice(plugin: NativePushPlugin, firebase: FirebaseStatusPlugin): PushDevice {
  let permission: PushPermission = 'default';
  let token: string | null = null;
  let listening: Promise<void> | null = null;
  let waiters: { resolve: (token: string) => void; reject: (e: Error) => void }[] = [];
  let configured: boolean | null = null;

  // A failed check counts as no Firebase: the safe answer is never to call register().
  const hasFirebase = async (): Promise<boolean> =>
    (configured ??= await firebase.status().then(
      (s) => s.configured === true,
      () => false,
    ));

  const settle = (run: (w: (typeof waiters)[number]) => void) => {
    const pending = waiters;
    waiters = [];
    for (const w of pending) run(w);
  };

  const listen = () =>
    (listening ??= (async () => {
      await plugin.addListener('registration', (t) => {
        token = t.value;
        settle((w) => w.resolve(t.value));
      });
      await plugin.addListener('registrationError', (e) => {
        settle((w) => w.reject(new Error(e.error)));
      });
    })());

  return {
    platform: 'fcm',
    sync: async () => {
      permission = permissionOf((await plugin.checkPermissions()).receive);
      await hasFirebase();
    },
    serverPush: () => configured,
    permission: () => permission,
    requestPermission: async () => (permission = permissionOf((await plugin.requestPermissions()).receive)),
    current: async () => (token ? { endpoint: token, keys: null } : null),
    subscribe: async (): Promise<DeviceSubscription> => {
      if (!(await hasFirebase())) throw new Error('this build has no Firebase configuration');
      await listen();
      const waited = new Promise<string>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('registration timed out')), TOKEN_WAIT_MS);
        waiters.push({
          resolve: (value) => {
            clearTimeout(timer);
            resolve(value);
          },
          reject: (error) => {
            clearTimeout(timer);
            reject(error);
          },
        });
      });
      // Held by the waiter below until FCM answers; a failed register() settles it at once.
      void waited.catch(() => undefined);
      try {
        await plugin.register();
      } catch (e) {
        settle((w) => w.reject(e as Error));
        throw e;
      }
      return { endpoint: await waited, keys: null };
    },
    unsubscribe: async () => {
      token = null;
      if (await hasFirebase()) await plugin.unregister();
    },
  };
}
