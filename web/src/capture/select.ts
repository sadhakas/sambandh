import { isNativeApp } from '@/lib/native';
import { quickCapturePlugin } from './capacitor';
import type { QuickCapturePlugin } from './plugin';

/** The home screen widget's queue in the Android app; the PWA has no widget (§0.2). */
export function appQuickCapture(native = isNativeApp()): QuickCapturePlugin | null {
  return native ? quickCapturePlugin() : null;
}
