import { registerPlugin } from '@capacitor/core';
import type { UpdaterPlugin } from './plugin';

/** Must match `@CapacitorPlugin(name = ...)` in `UpdaterPlugin.java`. */
export const UPDATER_PLUGIN = 'SambandhUpdater';

export function capacitorUpdater(): UpdaterPlugin {
  return registerPlugin<UpdaterPlugin>(UPDATER_PLUGIN);
}
