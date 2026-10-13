import type { NativePushPermission, NativePushPlugin } from './plugin';

type Event = 'registration' | 'registrationError';

export interface FakeNativePush extends NativePushPlugin {
  permission: NativePushPermission;
  /** What `requestPermissions` answers. */
  answer: NativePushPermission;
  /** The token FCM hands back, or null to fail the registration. */
  token: string | null;
  registered: number;
  unregistered: number;
  /** FCM replaced the token on its own (app reinstall, data cleared). */
  rotate(token: string): void;
}

/**
 * The Capacitor push plugin as the bridge behaves: promises only, listeners called with plain
 * JSON, and the token arriving after `register()` resolves rather than from it.
 */
export function fakeNativePush(opts: { permission?: NativePushPermission; token?: string | null } = {}): FakeNativePush {
  const listeners = new Map<Event, ((payload: unknown) => void)[]>();
  const emit = (event: Event, payload: unknown) => {
    for (const fn of listeners.get(event) ?? []) fn(JSON.parse(JSON.stringify(payload)) as unknown);
  };
  const p: FakeNativePush = {
    permission: opts.permission ?? 'prompt',
    answer: 'granted',
    token: opts.token === undefined ? 'fcm-token-1' : opts.token,
    registered: 0,
    unregistered: 0,
    rotate: (token) => {
      p.token = token;
      emit('registration', { value: token });
    },
    checkPermissions: async () => ({ receive: p.permission }),
    requestPermissions: async () => ({ receive: (p.permission = p.answer) }),
    register: async () => {
      p.registered += 1;
      if (p.permission !== 'granted') throw new Error('permission denied');
      // The real plugin answers through the listeners, after register() resolved.
      queueMicrotask(() =>
        p.token ? emit('registration', { value: p.token }) : emit('registrationError', { error: 'SERVICE_NOT_AVAILABLE' }),
      );
    },
    unregister: async () => {
      p.unregistered += 1;
    },
    addListener: async (event: Event, fn: (payload: never) => void) => {
      const list = listeners.get(event) ?? [];
      list.push(fn as (payload: unknown) => void);
      listeners.set(event, list);
      return { remove: async () => void listeners.set(event, (listeners.get(event) ?? []).filter((f) => f !== fn)) };
    },
  };
  return p;
}
