import type { PlannedNotification } from './plan';
import type { LocalNotifyPlugin, NativeNotifyPermission } from './plugin';

export type NotifyPermission = 'default' | 'granted' | 'denied';

/** Alarms on this device, behind the plugin: the whole platform surface the scheduler uses. */
export interface LocalNotifier {
  permission(): Promise<NotifyPermission>;
  request(): Promise<NotifyPermission>;
  /** The ids the phone still holds. */
  pending(): Promise<number[]>;
  schedule(items: readonly PlannedNotification[]): Promise<void>;
  cancel(ids: readonly number[]): Promise<void>;
  /** The app path of a tapped notification; returns a function that stops listening. */
  onOpen(fn: (url: string | null) => void): Promise<() => Promise<void>>;
}

const permissionOf = (state: NativeNotifyPermission): NotifyPermission =>
  state === 'granted' ? 'granted' : state === 'denied' ? 'denied' : 'default';

export function capacitorNotifier(plugin: LocalNotifyPlugin): LocalNotifier {
  return {
    permission: async () => permissionOf((await plugin.checkPermissions()).display),
    request: async () => permissionOf((await plugin.requestPermissions()).display),
    pending: async () => (await plugin.getPending()).notifications.map((n) => n.id),
    schedule: async (items) => {
      await plugin.schedule({
        notifications: items.map((p) => ({
          id: p.id,
          title: p.title,
          body: p.body,
          schedule: { at: new Date(p.at), allowWhileIdle: true },
          isExactNotification: false,
          extra: { reminderId: p.reminderId, url: `/contacts/${p.contactId}` },
        })),
      });
    },
    cancel: async (ids) => {
      await plugin.cancel({ notifications: ids.map((id) => ({ id })) });
    },
    onOpen: async (fn) => {
      const listener = await plugin.addListener('localNotificationActionPerformed', (e) => fn(e.notification.extra?.url ?? null));
      return () => listener.remove();
    },
  };
}
