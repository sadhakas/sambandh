/** Where the server sends to: a Web Push endpoint, or the app's FCM token. */
export type PushPlatform = 'web' | 'fcm';

/** A push registration of this device, as `register_push_subscription` takes it. */
export interface DeviceSubscription {
  endpoint: string;
  /** Web Push encryption keys; null for FCM, whose token needs none. */
  keys: { p256dh: string; auth: string } | null;
}

export type PushPermission = 'default' | 'granted' | 'denied';

/** How one device registers for push: the browser's `PushManager`, or FCM in the app. Faked in tests. */
export interface PushDevice {
  platform: PushPlatform;
  /** Reads the device's permission state into `permission()`; called on start and foreground. */
  sync?(): Promise<void>;
  /** Whether server push can reach this device: false in an app build without Firebase, null until known. */
  serverPush?(): boolean | null;
  permission(): PushPermission;
  requestPermission(): Promise<PushPermission>;
  current(): Promise<DeviceSubscription | null>;
  /** Registers this device, replacing a registration made for another server key. */
  subscribe(): Promise<DeviceSubscription>;
  unsubscribe(): Promise<void>;
}

function base64UrlBytes(value: string): Uint8Array<ArrayBuffer> {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(value.length / 4) * 4, '=');
  return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
}

function sameBytes(a: ArrayBuffer | null | undefined, b: Uint8Array): boolean {
  if (!a || a.byteLength !== b.length) return false;
  const view = new Uint8Array(a);
  return view.every((x, i) => x === b[i]);
}

function toDevice(sub: PushSubscription): DeviceSubscription | null {
  const { endpoint, keys } = sub.toJSON();
  if (!endpoint || !keys?.p256dh || !keys.auth) return null;
  return { endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } };
}

/** The real browser: Notification and the service worker's PushManager, subscribed with the VAPID public key. */
export function browserPushDevice(serverKey: string): PushDevice {
  const manager = async () => (await navigator.serviceWorker.ready).pushManager;
  return {
    platform: 'web',
    permission: () => Notification.permission,
    requestPermission: () => Notification.requestPermission(),
    current: async () => {
      const sub = await (await manager()).getSubscription();
      return sub ? toDevice(sub) : null;
    },
    subscribe: async () => {
      const pm = await manager();
      const key = base64UrlBytes(serverKey);
      const existing = await pm.getSubscription();
      if (existing && !sameBytes(existing.options.applicationServerKey, key)) await existing.unsubscribe();
      const sub = await pm.subscribe({ userVisibleOnly: true, applicationServerKey: key });
      const device = toDevice(sub);
      if (!device) throw new Error('subscription without keys');
      return device;
    },
    unsubscribe: async () => {
      await (await (await manager()).getSubscription())?.unsubscribe();
    },
  };
}
