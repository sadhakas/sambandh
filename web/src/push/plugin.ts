/**
 * The Capacitor push plugin as this app uses it (`@capacitor/push-notifications`): the POST_NOTIFICATIONS
 * permission, FCM registration and the token it hands back. Only JSON crosses the bridge.
 */
export type NativePushPermission = 'prompt' | 'prompt-with-rationale' | 'granted' | 'denied';

export interface NativePushPermissionStatus {
  receive: NativePushPermission;
}

export interface NativePushListener {
  remove(): Promise<void>;
}

export interface NativePushPlugin {
  checkPermissions(): Promise<NativePushPermissionStatus>;
  requestPermissions(): Promise<NativePushPermissionStatus>;
  /** Asks FCM for a token; it arrives through the `registration` listener, or fails through `registrationError`. */
  register(): Promise<void>;
  /** Deletes the FCM token, so the endpoint the server holds stops receiving. */
  unregister(): Promise<void>;
  addListener(event: 'registration', fn: (token: { value: string }) => void): Promise<NativePushListener>;
  addListener(event: 'registrationError', fn: (error: { error: string }) => void): Promise<NativePushListener>;
}

/**
 * The app's own `SambandhFirebase` check (app.sambandh.push.FirebaseStatusPlugin): whether this
 * build carries a Firebase configuration. Without one, `register()` and `unregister()` above crash
 * the app instead of failing, so they are never called.
 */
export interface FirebaseStatusPlugin {
  status(): Promise<{ configured: boolean }>;
}
