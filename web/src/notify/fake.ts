import type { LocalNotifyPlugin, NativeNotification, NativeNotifyPermission } from './plugin';

/** A scheduled notification as it arrives on the native side: JSON, so `schedule.at` is a string. */
export interface ScheduledNotification extends Omit<NativeNotification, 'schedule'> {
  schedule: { at: string; allowWhileIdle: boolean };
}

export interface FakeLocalNotify extends LocalNotifyPlugin {
  permission: NativeNotifyPermission;
  /** What `requestPermissions` answers. */
  answer: NativeNotifyPermission;
  scheduled: Map<number, ScheduledNotification>;
  scheduleCalls: number;
  asked: number;
  /** The user tapped a notification the phone was holding. */
  tap(id: number): void;
}

/** The plugin as the Capacitor bridge behaves: promises only, and plain JSON across it. */
export function fakeLocalNotify(opts: { permission?: NativeNotifyPermission } = {}): FakeLocalNotify {
  type Tap = { notification: { id: number; extra?: ScheduledNotification['extra'] | null } };
  const taps: ((event: Tap) => void)[] = [];
  const json = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
  const p: FakeLocalNotify = {
    permission: opts.permission ?? 'prompt',
    answer: 'granted',
    scheduled: new Map(),
    scheduleCalls: 0,
    asked: 0,
    tap: (id) => {
      const held = p.scheduled.get(id);
      if (!held) return;
      p.scheduled.delete(id);
      for (const fn of taps) fn(json({ notification: { id, extra: held.extra } }));
    },
    checkPermissions: async () => ({ display: p.permission }),
    requestPermissions: async () => {
      p.asked += 1;
      return { display: (p.permission = p.answer) };
    },
    schedule: async (options) => {
      if (p.permission !== 'granted') throw new Error('notifications disabled');
      p.scheduleCalls += 1;
      const notifications = json(options).notifications as unknown as ScheduledNotification[];
      for (const n of notifications) p.scheduled.set(n.id, n);
      return { notifications: notifications.map((n) => ({ id: n.id })) };
    },
    cancel: async (options) => {
      for (const { id } of json(options).notifications) p.scheduled.delete(id);
    },
    getPending: async () => ({ notifications: [...p.scheduled.keys()].map((id) => ({ id })) }),
    addListener: async (_event, fn) => {
      taps.push(fn);
      return {
        remove: async () => {
          const i = taps.indexOf(fn);
          if (i >= 0) taps.splice(i, 1);
        },
      };
    },
  };
  return p;
}
