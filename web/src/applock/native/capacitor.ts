import { registerPlugin } from '@capacitor/core';
import type { BiometricPlugin } from './plugin';

/** Must match `@CapacitorPlugin(name = ...)` in `BiometricPlugin.java`. */
export const BIOMETRIC_PLUGIN = 'SambandhBiometric';

export function capacitorBiometric(): BiometricPlugin {
  return registerPlugin<BiometricPlugin>(BIOMETRIC_PLUGIN);
}
