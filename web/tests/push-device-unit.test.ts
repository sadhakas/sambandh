import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { memoryKv, type KvStore } from '@/auth';
import { pushErrorText } from '@/runtime';
import {
  DevicePush,
  PushError,
  appPushDevice,
  nativePushDevice,
  pushSupport,
  supabasePush,
  type DeviceSubscription,
  type PushApi,
  type PushDevice,
  type PushPermission,
  type PushRegistration,
  type PushSupport,
} from '@/push';
import { fakeFirebaseStatus, fakeNativePush } from '@/push/fake';

const A = 'a0000000-0000-4000-8000-000000000001';
const B = 'b0000000-0000-4000-8000-000000000002';
const KEY = 'BElTZXJ2ZXJLZXk';

const sub = (n: number): DeviceSubscription => ({
  endpoint: `https://push.test/endpoint-${n}`,
  keys: { p256dh: `p256dh-${n}`, auth: `auth-${n}` },
});

interface FakeDevice extends PushDevice {
  perm: PushPermission;
  answer: PushPermission;
  sub: DeviceSubscription | null;
  subscribed: number;
  unsubscribed: number;
  failSubscribe: boolean;
}

function fakeDevice(perm: PushPermission = 'default'): FakeDevice {
  let n = 0;
  const d: FakeDevice = {
    platform: 'web',
    perm,
    answer: 'granted',
    sub: null,
    subscribed: 0,
    unsubscribed: 0,
    failSubscribe: false,
    permission: () => d.perm,
    requestPermission: async () => (d.perm = d.answer),
    current: async () => d.sub,
    subscribe: async () => {
      if (d.failSubscribe) throw new Error('push service error');
      d.subscribed++;
      return (d.sub = sub(++n));
    },
    unsubscribe: async () => {
      d.unsubscribed++;
      d.sub = null;
    },
  };
  return d;
}

interface FakeServer {
  rows: Map<string, PushRegistration & { user: string }>;
  offline: boolean;
  calls: string[];
  api: (user: string) => PushApi;
}

/** Behaves like migration 44: one row per user and device, an endpoint has one owner. */
function fakeServer(): FakeServer {
  const s: FakeServer = {
    rows: new Map(),
    offline: false,
    calls: [],
    api: (user) => ({
      register: async (r) => {
        s.calls.push(`register ${user} ${r.id}`);
        if (s.offline) throw new PushError('offline');
        for (const [id, row] of s.rows) if (row.endpoint === r.endpoint && row.user !== user) s.rows.delete(id);
        for (const [id, row] of s.rows) if (row.user === user && row.deviceId === r.deviceId) s.rows.delete(id);
        s.rows.set(r.id, { ...r, user });
      },
      remove: async (id) => {
        s.calls.push(`remove ${user} ${id}`);
        if (s.offline) throw new PushError('offline');
        if (s.rows.get(id)?.user === user) s.rows.delete(id);
      },
    }),
  };
  return s;
}

function setup(opts: { support?: PushSupport; perm?: PushPermission; store?: KvStore; device?: PushDevice } = {}) {
  const store = opts.store ?? memoryKv();
  const device = opts.device ?? fakeDevice(opts.perm);
  const server = fakeServer();
  let n = 0;
  const push = new DevicePush({
    store,
    device,
    api: server.api,
    support: opts.support ?? 'available',
    newId: () => `id-${++n}`,
  });
  return { store, device: device as FakeDevice, server, push };
}

describe('pushSupport', () => {
  const env = (ua: string, o: { standalone?: boolean; hasPush?: boolean; key?: string | null; platform?: string; touch?: number } = {}) => ({
    navigator: { userAgent: ua, platform: o.platform ?? 'Linux', maxTouchPoints: o.touch ?? 0, standalone: o.standalone },
    matchMedia: () => ({ matches: false }),
    hasPush: o.hasPush ?? true,
    serverKey: o.key === undefined ? KEY : o.key,
  });
  const android = 'Mozilla/5.0 (Linux; Android 14) Chrome/130 Mobile';
  const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1';

  it('is available on Android and desktop browsers with push and a server key', () => {
    expect(pushSupport(env(android))).toBe('available');
    expect(pushSupport(env('Mozilla/5.0 (X11; Linux x86_64) Chrome/130'))).toBe('available');
  });

  it('needs the Home Screen app on iPhone and iPad (§0.2), even where Safari has push', () => {
    expect(pushSupport(env(iphone, { hasPush: false }))).toBe('install_first');
    expect(pushSupport(env(iphone, { hasPush: true }))).toBe('install_first');
    expect(pushSupport(env('Mozilla/5.0 (Macintosh) Safari/605', { platform: 'MacIntel', touch: 5 }))).toBe('install_first');
    expect(pushSupport(env(iphone, { standalone: true }))).toBe('available');
  });

  it('says when the browser has no push or the server has no key', () => {
    expect(pushSupport(env(android, { hasPush: false }))).toBe('unsupported');
    expect(pushSupport(env(android, { key: null }))).toBe('not_configured');
  });
});

describe('DevicePush', () => {
  it('asks for permission, subscribes the browser and registers it for the account', async () => {
    const { push, device, server, store } = setup();
    expect(push.status(A)).toEqual({ kind: 'off' });
    await push.enable(A);
    expect(device.perm).toBe('granted');
    expect(device.subscribed).toBe(1);
    const row = server.rows.get('id-2')!;
    expect(row).toEqual({ id: 'id-2', deviceId: 'id-1', user: A, platform: 'web', ...sub(1) });
    expect(push.status(A)).toEqual({ kind: 'on' });
    expect(JSON.parse(store.getItem('sambandh.push')!)).toEqual({ accountId: A, id: 'id-2', endpoint: sub(1).endpoint });
    expect(store.getItem('sambandh.device')).toBe('id-1');
  });

  it('turning on again reuses the id and the browser subscription', async () => {
    const { push, device, server } = setup({ perm: 'granted' });
    await push.enable(A);
    await push.enable(A);
    expect(device.subscribed).toBe(1);
    expect([...server.rows.keys()]).toEqual(['id-2']);
    expect(server.calls).toEqual(['register a0000000-0000-4000-8000-000000000001 id-2', 'register a0000000-0000-4000-8000-000000000001 id-2']);
  });

  it('a refused or blocked permission registers nothing', async () => {
    const { push, device, server } = setup();
    device.answer = 'denied';
    await expect(push.enable(A)).rejects.toEqual(new PushError('denied'));
    expect(push.status(A)).toEqual({ kind: 'blocked' });
    expect(device.subscribed).toBe(0);
    expect(server.calls).toEqual([]);

    const dismissed = setup();
    dismissed.device.answer = 'default';
    await expect(dismissed.push.enable(A)).rejects.toEqual(new PushError('denied'));
    expect(dismissed.push.status(A)).toEqual({ kind: 'off' });
  });

  it('cannot turn on where push is not available', async () => {
    for (const support of ['unsupported', 'install_first', 'not_configured'] as const) {
      const { push, server } = setup({ support });
      expect(push.status(A)).toEqual({ kind: support });
      await expect(push.enable(A)).rejects.toEqual(new PushError(support));
      expect(server.calls).toEqual([]);
    }
  });

  it('a browser that cannot subscribe or a server that cannot be reached leaves it off', async () => {
    const failing = setup({ perm: 'granted' });
    failing.device.failSubscribe = true;
    await expect(failing.push.enable(A)).rejects.toEqual(new PushError('failed'));
    expect(failing.push.status(A)).toEqual({ kind: 'off' });

    const offline = setup({ perm: 'granted' });
    offline.server.offline = true;
    await expect(offline.push.enable(A)).rejects.toEqual(new PushError('offline'));
    expect(offline.push.status(A)).toEqual({ kind: 'off' });
  });

  it('one account at a time: turning on for a second account moves the endpoint to it', async () => {
    const { push, server, device } = setup({ perm: 'granted' });
    await push.enable(A);
    await push.enable(B);
    expect(device.subscribed).toBe(1);
    expect(push.status(A)).toEqual({ kind: 'other_account', accountId: B });
    expect(push.status(B)).toEqual({ kind: 'on' });
    expect([...server.rows.values()].map((r) => [r.id, r.user, r.endpoint])).toEqual([['id-3', B, sub(1).endpoint]]);
    // Turning off from the account that no longer holds it does nothing.
    await push.disable(A);
    expect(push.status(B)).toEqual({ kind: 'on' });
    expect(server.calls.filter((c) => c.startsWith('remove'))).toEqual([]);
  });

  it('turning off removes the server row and the browser subscription; offline it stays on', async () => {
    const { push, server, device } = setup({ perm: 'granted' });
    await push.enable(A);
    server.offline = true;
    await expect(push.disable(A)).rejects.toEqual(new PushError('offline'));
    expect(push.status(A)).toEqual({ kind: 'on' });
    expect(device.sub).not.toBeNull();

    server.offline = false;
    await push.disable(A);
    expect(server.rows.size).toBe(0);
    expect(device.sub).toBeNull();
    expect(push.status(A)).toEqual({ kind: 'off' });
  });

  it('sign-out releases the account even offline: the browser subscription goes, so the endpoint dies', async () => {
    const { push, server, device } = setup({ perm: 'granted' });
    await push.enable(A);
    server.offline = true;
    await push.release(A);
    expect(server.calls.at(-1)).toBe(`remove ${A} id-2`);
    expect(device.unsubscribed).toBe(1);
    expect(push.status(A)).toEqual({ kind: 'off' });

    const other = setup({ perm: 'granted' });
    await other.push.enable(A);
    await other.push.release(B);
    expect(other.push.status(A)).toEqual({ kind: 'on' });
    expect(other.device.unsubscribed).toBe(0);
  });

  it('an account that left the device (revoked, purged) stops being notified', async () => {
    const { push, device } = setup({ perm: 'granted' });
    await push.enable(A);
    await push.reconcile([A, B]);
    expect(push.status(A)).toEqual({ kind: 'on' });
    await push.reconcile([B]);
    expect(device.unsubscribed).toBe(1);
    expect(push.status(B)).toEqual({ kind: 'off' });
  });

  it('refresh registers a subscription the browser replaced under the same id', async () => {
    const { push, server, device, store } = setup({ perm: 'granted' });
    await push.enable(A);
    device.sub = sub(7);
    await push.refresh(A);
    expect(server.rows.get('id-2')?.endpoint).toBe(sub(7).endpoint);
    expect(JSON.parse(store.getItem('sambandh.push')!).endpoint).toBe(sub(7).endpoint);

    device.sub = null;
    await push.refresh(A);
    expect(device.subscribed).toBe(2);
    expect(server.rows.get('id-2')?.endpoint).toBe(sub(2).endpoint);
    const calls = server.calls.length;
    await push.refresh(A);
    await push.refresh(B);
    expect(server.calls.length).toBe(calls);
  });

  it('refresh follows a permission taken back in the browser settings', async () => {
    const { push, server, device } = setup({ perm: 'granted' });
    await push.enable(A);
    device.perm = 'denied';
    await push.refresh(A);
    expect(server.rows.size).toBe(0);
    expect(push.status(A)).toEqual({ kind: 'blocked' });
    device.perm = 'default';
    expect(push.status(A)).toEqual({ kind: 'off' });
  });

  it('a failed refresh is retried later and never throws', async () => {
    const { push, server, device } = setup({ perm: 'granted' });
    await push.enable(A);
    device.sub = sub(9);
    server.offline = true;
    await expect(push.refresh(A)).resolves.toBeUndefined();
    expect(push.status(A)).toEqual({ kind: 'on' });
    server.offline = false;
    await push.refresh(A);
    expect(server.rows.get('id-2')?.endpoint).toBe(sub(9).endpoint);
  });

  it('tells listeners after each change', async () => {
    const { push } = setup({ perm: 'granted' });
    const seen = vi.fn();
    push.subscribe(seen);
    await push.enable(A);
    expect(seen).toHaveBeenCalled();
  });
});

describe('supabasePush', () => {
  const client = (error: { message: string; code?: string } | null) => {
    const rpc = vi.fn(async () => ({ data: null, error }));
    return { rpc, api: supabasePush({ rpc } as unknown as SupabaseClient) };
  };

  it('calls register_push_subscription and remove_push_subscription with the web platform and keys', async () => {
    const { rpc, api } = client(null);
    await api.register({ id: 'i', deviceId: 'd', platform: 'web', ...sub(1) });
    await api.remove('i');
    expect(rpc.mock.calls).toEqual([
      ['register_push_subscription', { p_id: 'i', p_platform: 'web', p_device_id: 'd', p_endpoint: sub(1).endpoint, p_keys: sub(1).keys }],
      ['remove_push_subscription', { p_id: 'i' }],
    ]);
  });

  it('registers an FCM token under the fcm platform, with no keys', async () => {
    const { rpc, api } = client(null);
    await api.register({ id: 'i', deviceId: 'd', platform: 'fcm', endpoint: 'fcm-token-1', keys: null });
    expect(rpc.mock.calls).toEqual([
      ['register_push_subscription', { p_id: 'i', p_platform: 'fcm', p_device_id: 'd', p_endpoint: 'fcm-token-1', p_keys: null }],
    ]);
  });

  it('maps refusals and transport errors', async () => {
    await expect(client({ message: 'forbidden', code: '42501' }).api.remove('i')).rejects.toEqual(new PushError('forbidden'));
    await expect(client({ message: 'TypeError: Failed to fetch', code: '' }).api.remove('i')).rejects.toEqual(new PushError('offline'));
    await expect(client({ message: 'invalid_subscription', code: '22023' }).api.remove('i')).rejects.toEqual(new PushError('failed'));
  });

  it('error texts say what to do', () => {
    expect(pushErrorText('Turning notifications on', new PushError('denied'))).toBe(
      'Turning notifications on failed: notifications are not allowed for this site; allow them in the browser’s site settings.',
    );
    expect(pushErrorText('Turning notifications off', new PushError('offline'))).toBe(
      'Turning notifications off failed: it needs a connection. Try again when you are online.',
    );
    expect(pushErrorText('Turning notifications on', new Error('x'))).toContain('did not accept it');
  });
});

describe('nativePushDevice (Android, FCM)', () => {
  it('registers for FCM and hands the token back as the endpoint, with no keys', async () => {
    const plugin = fakeNativePush({ permission: 'granted' });
    const device = nativePushDevice(plugin, fakeFirebaseStatus());
    expect(device.platform).toBe('fcm');
    await device.sync?.();
    expect(device.permission()).toBe('granted');
    expect(await device.current()).toBeNull();
    expect(await device.subscribe()).toEqual({ endpoint: 'fcm-token-1', keys: null });
    expect(plugin.registered).toBe(1);
    expect(await device.current()).toEqual({ endpoint: 'fcm-token-1', keys: null });
  });

  it('asks for the notification permission and reads a refusal back', async () => {
    const plugin = fakeNativePush();
    const device = nativePushDevice(plugin, fakeFirebaseStatus());
    await device.sync?.();
    expect(device.permission()).toBe('default');
    plugin.answer = 'denied';
    expect(await device.requestPermission()).toBe('denied');
    expect(device.permission()).toBe('denied');
  });

  it('an FCM registration error fails the registration instead of hanging', async () => {
    const plugin = fakeNativePush({ permission: 'granted', token: null });
    const device = nativePushDevice(plugin, fakeFirebaseStatus());
    await expect(device.subscribe()).rejects.toThrow('SERVICE_NOT_AVAILABLE');
    expect(await device.current()).toBeNull();
  });

  it('a registration the phone refuses outright fails at once, not after the wait', async () => {
    const plugin = fakeNativePush({ permission: 'denied' });
    const device = nativePushDevice(plugin, fakeFirebaseStatus());
    await expect(device.subscribe()).rejects.toThrow('permission denied');
  });

  it('follows a token FCM replaced on its own', async () => {
    const plugin = fakeNativePush({ permission: 'granted' });
    const device = nativePushDevice(plugin, fakeFirebaseStatus());
    await device.subscribe();
    plugin.rotate('fcm-token-2');
    expect(await device.current()).toEqual({ endpoint: 'fcm-token-2', keys: null });
  });

  it('unsubscribing deletes the token, so the endpoint the server holds stops receiving', async () => {
    const plugin = fakeNativePush({ permission: 'granted' });
    const device = nativePushDevice(plugin, fakeFirebaseStatus());
    await device.subscribe();
    await device.unsubscribe();
    expect(plugin.unregistered).toBe(1);
    expect(await device.current()).toBeNull();
  });

  it('turns on for an account through the same DevicePush as the browser', async () => {
    const plugin = fakeNativePush();
    const { push, server } = setup({ device: nativePushDevice(plugin, fakeFirebaseStatus()) });
    await push.enable(A);
    expect(push.status(A)).toEqual({ kind: 'on' });
    expect([...server.rows.values()].map((r) => [r.platform, r.endpoint, r.keys])).toEqual([['fcm', 'fcm-token-1', null]]);
  });

  it('refresh follows a notification permission taken back in the Android settings', async () => {
    const plugin = fakeNativePush();
    const { push } = setup({ device: nativePushDevice(plugin, fakeFirebaseStatus()) });
    await push.enable(A);
    plugin.permission = 'denied';
    await push.refresh(A);
    expect(push.status(A)).toEqual({ kind: 'blocked' });
  });
});

describe('an Android app build without Firebase (no google-services.json)', () => {
  function noFirebase(o: { permission?: 'prompt' | 'granted' | 'denied' } = {}) {
    const firebase = fakeFirebaseStatus(false);
    const plugin = fakeNativePush({ permission: o.permission ?? 'prompt', firebase });
    return { firebase, plugin, device: nativePushDevice(plugin, firebase) };
  }

  it('never calls register() or unregister(), which would crash the app', async () => {
    const { plugin, device } = noFirebase({ permission: 'granted' });
    await device.sync?.();
    expect(device.serverPush?.()).toBe(false);
    await expect(device.subscribe()).rejects.toThrow('no Firebase configuration');
    await device.unsubscribe();
    expect([plugin.crashes, plugin.registered, plugin.unregistered]).toEqual([0, 0, 0]);
  });

  it('turning notifications on asks for the permission the phone’s own alarms need, and registers nothing', async () => {
    const { plugin, device } = noFirebase();
    const { push, server } = setup({ device });
    await push.refresh(A);
    expect(push.status(A)).toEqual({ kind: 'off' });
    await push.enable(A);
    expect(plugin.permission).toBe('granted');
    expect(push.status(A)).toEqual({ kind: 'local_only' });
    expect(server.rows.size).toBe(0);
    expect(plugin.crashes).toBe(0);
  });

  it('learns it while turning on, when no start-up check has run yet', async () => {
    const { plugin, device } = noFirebase();
    const { push, server } = setup({ device });
    await push.enable(A);
    expect(push.status(A)).toEqual({ kind: 'local_only' });
    expect(server.rows.size).toBe(0);
    expect(plugin.crashes).toBe(0);
  });

  it('a refused permission is blocked, as with Firebase', async () => {
    const { plugin, device } = noFirebase();
    plugin.answer = 'denied';
    const { push } = setup({ device });
    await push.refresh(A);
    await expect(push.enable(A)).rejects.toMatchObject({ code: 'denied' });
    expect(push.status(A)).toEqual({ kind: 'blocked' });
  });

  it('counts a check that fails (an older APK without the check) as no Firebase', async () => {
    const plugin = fakeNativePush({ permission: 'granted' });
    const device = nativePushDevice(plugin, { status: () => Promise.reject(new Error('not implemented')) });
    await device.sync?.();
    expect(device.serverPush?.()).toBe(false);
    await expect(device.subscribe()).rejects.toThrow('no Firebase configuration');
    expect(plugin.registered).toBe(0);
  });

  it('with Firebase, the same device registers as before', async () => {
    const plugin = fakeNativePush({ permission: 'granted' });
    const device = nativePushDevice(plugin, fakeFirebaseStatus(true));
    await device.sync?.();
    expect(device.serverPush?.()).toBe(true);
    expect(await device.subscribe()).toEqual({ endpoint: 'fcm-token-1', keys: null });
  });
});

describe('appPushDevice', () => {
  const webEnv = () => ({
    navigator: { userAgent: 'Mozilla/5.0 (Linux; Android 14) Chrome/130 Mobile', platform: 'Linux', maxTouchPoints: 0 },
    matchMedia: () => ({ matches: false }),
    hasPush: true,
  });

  it('uses FCM in the app and Web Push in the browser', () => {
    expect(appPushDevice({ ...webEnv(), serverKey: KEY }, true).device.platform).toBe('fcm');
    expect(appPushDevice({ ...webEnv(), serverKey: KEY }, true).support).toBe('available');
    const web = appPushDevice({ ...webEnv(), serverKey: KEY }, false);
    expect(web.device.platform).toBe('web');
    expect(web.support).toBe('available');
    expect(appPushDevice({ ...webEnv(), serverKey: null }, false).support).toBe('not_configured');
  });
});
