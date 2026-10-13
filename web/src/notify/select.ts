import { isNativeApp } from '@/lib/native';
import { localNotifyPlugin } from './capacitor';
import { capacitorNotifier, type LocalNotifier } from './notifier';

/** Alarms on the phone in the Android app; the PWA has none and waits for push (§0.2). */
export function appNotifier(native = isNativeApp()): LocalNotifier | null {
  return native ? capacitorNotifier(localNotifyPlugin()) : null;
}
