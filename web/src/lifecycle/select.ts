import { isNativeApp } from '@/lib/native';
import type { ForegroundTarget } from '@/version';
import { capacitorAppState } from './capacitor';
import { AppForeground } from './foreground';

/**
 * The foreground signal for this build: the document alone in the PWA, the document and the
 * Android activity's own state in the app. It lives as long as the page does.
 */
export function appForeground(page: ForegroundTarget = document, native = isNativeApp()): ForegroundTarget {
  if (!native) return page;
  const foreground = new AppForeground(page, capacitorAppState());
  foreground.start();
  return foreground;
}
