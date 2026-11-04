import { isNativeApp } from '@/lib/native';
import { BackButton } from './back';
import { capacitorBackButton } from './capacitor';

/** The back gesture is the Android app's to handle; in the PWA the browser handles it. */
export function appBackButton(native = isNativeApp()): BackButton | null {
  return native ? new BackButton(capacitorBackButton()) : null;
}
