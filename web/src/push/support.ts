import { isIos, isStandalone, type PlatformEnv } from '@/pwa/platform';

/**
 * §0.2, §6.5: Web Push on Android and desktop browsers; on iPhone and iPad only once installed
 * to the Home Screen; and only when the server has a push key (the sender is server-side).
 */
export type PushSupport = 'available' | 'install_first' | 'unsupported' | 'not_configured';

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
 * §0.2: the Android app uses FCM, which needs no VAPID key and no install step. A build without
 * Firebase configuration registers no token; that shows up as a failure when it is turned on.
 */
export const nativePushSupport = (): PushSupport => 'available';
