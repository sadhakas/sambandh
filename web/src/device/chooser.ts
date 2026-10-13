import type { PickedContact } from '@/bulk';
import type { DeviceContact } from './book';

const digitsOf = (value: string) => value.replace(/[^0-9]/g, '');

/**
 * The phone's list filtered as the user types: the name, any email, or the digits of any
 * number however either side is punctuated. Order is kept, so the list never jumps about.
 */
export function searchDeviceContacts(list: readonly DeviceContact[], query: string): DeviceContact[] {
  const text = query.trim().toLowerCase();
  if (!text) return [...list];
  const digits = digitsOf(text);
  return list.filter(
    (c) =>
      c.name.toLowerCase().includes(text) ||
      c.emails.some((e) => e.toLowerCase().includes(text)) ||
      (digits !== '' && c.phones.some((p) => digitsOf(p).includes(digits))),
  );
}

/** The line under the name in the chooser: enough to tell two people of one name apart. */
export function deviceContactLine(c: DeviceContact): string {
  return [c.phones[0] ?? '', c.emails[0] ?? ''].filter(Boolean).join(' · ');
}

/**
 * The chosen contacts in the shape the Contact Picker returns, so the native import runs
 * through the same preview, duplicate and upload path as the PWA (§5.1, §5.5).
 */
export function chosenDeviceContacts(list: readonly DeviceContact[], chosen: ReadonlySet<string>): PickedContact[] {
  return list
    .filter((c) => chosen.has(c.id))
    .map((c) => ({
      name: [c.name],
      tel: [...c.phones],
      email: [...c.emails],
      address: c.address ? [{ addressLine: [c.address] }] : [],
    }));
}
