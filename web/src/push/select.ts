import { isNativeApp } from '@/lib/native';
import { firebaseStatusPlugin, nativePushPlugin } from './capacitor';
import { browserPushDevice, type PushDevice } from './device';
import { nativePushDevice } from './native';
import { nativePushSupport, pushSupport, type PushEnv, type PushSupport } from './support';

/**
 * How this build receives push (§0.2): FCM through the Capacitor plugin inside the Android app,
 * Web Push through the service worker in the browser.
 */
export function appPushDevice(env: PushEnv, native = isNativeApp()): { device: PushDevice; support: PushSupport } {
  if (native) return { device: nativePushDevice(nativePushPlugin(), firebaseStatusPlugin()), support: nativePushSupport() };
  return { device: browserPushDevice(env.serverKey ?? ''), support: pushSupport(env) };
}
