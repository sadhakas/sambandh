/** Capacitor's permission states; a rationale prompt is still a prompt to us. */
export type WirePermission = 'granted' | 'denied' | 'prompt' | 'prompt-with-rationale';
export type DevicePermission = 'granted' | 'denied' | 'prompt';

/** One contact of the phone's own address book, as the bridge hands it over (JSON only). */
export interface DeviceContactRecord {
  /** The device's contact id: stable while the app runs, never sent anywhere. */
  id: string;
  name: string;
  phones: string[];
  emails: string[];
  addresses: string[];
}

/**
 * The phone's address book (§5.1, §5.2). Implemented in Java by the `SambandhContacts`
 * Capacitor plugin (`android/app/src/main/java/app/sambandh/contacts/`) and in tests by
 * `fakeDeviceContacts`. `READ_CONTACTS` is asked for by `requestPermission` alone, which the
 * app calls only when the user starts an import; `read` refuses without it.
 */
export interface DeviceContactsPlugin {
  checkPermission(): Promise<{ contacts: WirePermission }>;
  requestPermission(): Promise<{ contacts: WirePermission }>;
  read(): Promise<{ contacts: DeviceContactRecord[] }>;
}
