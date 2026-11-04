import { App } from '@capacitor/app';
import type { BackButtonPlugin } from './plugin';

/** Capacitor's own `App` plugin, registered natively by `cap sync`. */
export function capacitorBackButton(): BackButtonPlugin {
  return App;
}
