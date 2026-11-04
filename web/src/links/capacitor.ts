import { App } from '@capacitor/app';
import type { AppUrlPlugin } from './plugin';

/** Capacitor's own `App` plugin, registered natively by `cap sync`. */
export function capacitorAppUrls(): AppUrlPlugin {
  return App;
}
