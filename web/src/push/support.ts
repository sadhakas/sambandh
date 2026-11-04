import { isIos, isStandalone, type PlatformEnv } from '@/pwa/platform';

/**
 * §0.2, §6.5: Web Push on Android and desktop browsers; on iPhone and iPad only once installed
 * to the Home Screen; and only when the server has a push key (the sender is server-side).
 * `local_only`: an Android app build without Firebase; nothing comes from the server, and the
 * notification permission serves the phone's own reminder alarms.
 */
export type PushSupport = 'available' | 'install_first' | 'unsupported' | 'not_configured' | 'local_only';

export interface PushEnv extends PlatformEnv {
  hasPush: boolean;
  serverKey: string | null;
}

export function pushSupport(env: PushEnv): PushSupport {
  if (isIos(env) && !isStandalone(env)) return 'install_first';
  if (!env.hasPush) return 'unsupported';
  return env.serverKey ? 'available' : 'not_configured';
}

export const browserHasPush = (): boolean =>
  typeof Notification !== 'undefined' && 'serviceWorker' in navigator && typeof PushManager !== 'undefined';

/**
 * §0.2: the Android app uses FCM, which needs no VAPID key and no install step. Whether the build
 * has Firebase is learnt on the device (`serverPush`), and `DevicePush` then reports `local_only`.
 */
export const nativePushSupport = (): PushSupport => 'available';
