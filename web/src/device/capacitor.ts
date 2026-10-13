import { registerPlugin } from '@capacitor/core';
import type { DeviceContactsPlugin } from './plugin';

/** Must match `@CapacitorPlugin(name = ...)` in `DeviceContactsPlugin.java`. */
export const DEVICE_CONTACTS_PLUGIN = 'SambandhContacts';

export function capacitorContacts(): DeviceContactsPlugin {
  return registerPlugin<DeviceContactsPlugin>(DEVICE_CONTACTS_PLUGIN);
}
