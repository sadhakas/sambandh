import { isNativeApp } from '@/lib/native';
import { browserAuthenticator } from './deviceKey';
import { capacitorBiometric } from './native/capacitor';
import { nativeUnlock } from './native/biometric';
import { webauthnUnlock, type DeviceUnlock } from './unlock';

/**
 * The second way into the app lock on this build (§0.2): the phone's fingerprint or face in
 * the Android app, the browser's platform authenticator in the PWA.
 */
export function appDeviceUnlock(native = isNativeApp()): DeviceUnlock {
  return native ? nativeUnlock(capacitorBiometric()) : webauthnUnlock(browserAuthenticator());
}
