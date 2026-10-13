import { App } from '@capacitor/app';
import type { AppStatePlugin } from './plugin';

/** Capacitor's own `App` plugin, registered natively by `cap sync`. */
export function capacitorAppState(): AppStatePlugin {
  return App;
}
