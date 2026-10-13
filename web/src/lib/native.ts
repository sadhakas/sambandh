import { Capacitor } from '@capacitor/core';

/** True inside the Capacitor Android app, false in the PWA (§0.2). */
export function isNativeApp(): boolean {
  return Capacitor.isNativePlatform();
}
