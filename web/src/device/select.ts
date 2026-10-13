import { contactPickerSupport, type PickerEnv } from '@/bulk';
import { isNativeApp } from '@/lib/native';
import { deviceAddressBook, type DeviceAddressBook } from './book';
import { capacitorContacts } from './capacitor';
import { DevicePersonalLayer } from './personal';

/**
 * Where "Add from phone" gets its contacts (§0.2, §5.1): the phone's own address book inside
 * the Android app, the browser's Contact Picker in the PWA, nothing on iPhone and iPad.
 */
export type PhoneImportMode = 'native' | 'picker' | 'ios' | 'unsupported';

export function phoneImportMode(env?: PickerEnv, native = isNativeApp()): PhoneImportMode {
  if (native) return 'native';
  const support = contactPickerSupport(env);
  return support === 'available' ? 'picker' : support;
}

/** The phone's address book, or null in the PWA, which has none. */
export function appAddressBook(): DeviceAddressBook | null {
  return isNativeApp() ? deviceAddressBook(capacitorContacts()) : null;
}

let layer: DevicePersonalLayer | null = null;

/** One personal layer for the app: the phone is read at most once per run (§5.2). */
export function appPersonalLayer(): DevicePersonalLayer {
  return (layer ??= new DevicePersonalLayer(appAddressBook()));
}
