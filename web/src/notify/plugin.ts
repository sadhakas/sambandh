/**
 * The Capacitor local notifications plugin as this app uses it (`@capacitor/local-notifications`):
 * the POST_NOTIFICATIONS permission, alarms at a date, and the tap that opens the app. Only JSON
 * crosses the bridge (`schedule.at` goes over as an ISO string).
 */
export type NativeNotifyPermission = 'prompt' | 'prompt-with-rationale' | 'granted' | 'denied';

export interface NativeNotifyPermissionStatus {
  display: NativeNotifyPermission;
}

/** What the app stores on a scheduled notification; the tap reads `url` back. */
export interface NotificationExtra {
  reminderId: string;
  url: string;
}

export interface NativeNotification {
  id: number;
  title: string;
  body: string;
  schedule: { at: Date; allowWhileIdle: boolean };
  /**
   * Inexact on purpose: an exact alarm would send the user to the Android "Alarms & reminders"
   * settings screen from a background reschedule. A reminder may fire late in Doze instead.
   */
  isExactNotification: false;
  extra: NotificationExtra;
}

export interface NotifyListener {
  remove(): Promise<void>;
}

export interface LocalNotifyPlugin {
  checkPermissions(): Promise<NativeNotifyPermissionStatus>;
  requestPermissions(): Promise<NativeNotifyPermissionStatus>;
  schedule(options: { notifications: NativeNotification[] }): Promise<{ notifications: { id: number }[] }>;
  cancel(options: { notifications: { id: number }[] }): Promise<void>;
  getPending(): Promise<{ notifications: { id: number }[] }>;
  addListener(
    event: 'localNotificationActionPerformed',
    fn: (event: { notification: { id: number; extra?: Partial<NotificationExtra> | null } }) => void,
  ): Promise<NotifyListener>;
}
