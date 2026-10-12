/** A push subscription of this browser, as `register_push_subscription` takes it. */
export interface DeviceSubscription {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export type PushPermission = 'default' | 'granted' | 'denied';

/** The browser's notification permission and push subscription (`PushManager`), faked in tests. */
export interface PushDevice {
  permission(): PushPermission;
  requestPermission(): Promise<PushPermission>;
  current(): Promise<DeviceSubscription | null>;
  /** Subscribes with the server's public key, replacing a subscription made with another key. */
  subscribe(serverKey: string): Promise<DeviceSubscription>;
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

/** The real browser: Notification and the service worker's PushManager. */
export function browserPushDevice(): PushDevice {
  const manager = async () => (await navigator.serviceWorker.ready).pushManager;
  return {
    permission: () => Notification.permission,
    requestPermission: () => Notification.requestPermission(),
    current: async () => {
      const sub = await (await manager()).getSubscription();
      return sub ? toDevice(sub) : null;
    },
    subscribe: async (serverKey) => {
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
