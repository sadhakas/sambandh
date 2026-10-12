import { emptyValues, findMatches, type ImportPreview, type ImportSchema, type MatchIndex, type ReadRow } from './prepare';
import { isEmail, isPhone } from './values';

/** One contact as the Contact Picker returns it; every property may be missing or empty. */
export interface PickedContact {
  name?: string[];
  tel?: string[];
  email?: string[];
  address?: PickedAddress[];
}

export interface PickedAddress {
  addressLine?: string[];
  city?: string;
  region?: string;
  postalCode?: string;
  country?: string;
}

type PickerProperty = 'name' | 'tel' | 'email' | 'address';

/** The Contact Picker API (`navigator.contacts`), not yet in the DOM typings. */
export interface ContactsManager {
  getProperties(): Promise<string[]>;
  select(properties: PickerProperty[], options: { multiple: boolean }): Promise<PickedContact[]>;
}

export interface PickerEnv {
  navigator: { userAgent: string; platform: string; maxTouchPoints: number; contacts?: ContactsManager };
}

/**
 * §0.2, §5.1: the Contact Picker is offered where the browser has it, never on iPhone or iPad
 * (CSV import there), even when Safari's experimental picker is switched on.
 */
export type PickerSupport = 'available' | 'ios' | 'unsupported';

const browserEnv = (): PickerEnv => ({ navigator: navigator as PickerEnv['navigator'] });

export function contactPickerSupport(env: PickerEnv = browserEnv()): PickerSupport {
  const nav = env.navigator;
  const ios = /iPhone|iPad|iPod/.test(nav.userAgent) || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1);
  if (ios) return 'ios';
  return typeof nav.contacts?.select === 'function' ? 'available' : 'unsupported';
}

/** The photo is never asked for: only what a contact row holds. */
const WANTED: PickerProperty[] = ['name', 'tel', 'email', 'address'];

/** Opens the picker for several contacts; an empty list when the user closes it. Needs a tap. */
export async function pickPhoneContacts(env: PickerEnv = browserEnv()): Promise<PickedContact[]> {
  const contacts = env.navigator.contacts;
  if (contactPickerSupport(env) !== 'available' || !contacts) throw new Error('This browser cannot open your phone’s contacts.');
  try {
    const offered = await contacts.getProperties();
    return await contacts.select(
      WANTED.filter((p) => offered.includes(p)),
      { multiple: true },
    );
  } catch {
    throw new Error('Your phone’s contacts could not be opened. Try again.');
  }
}

const clean = (list: readonly string[] | undefined) => (list ?? []).map((s) => s.trim()).filter(Boolean);

function formatAddress(a: PickedAddress | undefined): string {
  if (!a) return '';
  return clean([...(a.addressLine ?? []), a.city ?? '', a.region ?? '', a.postalCode ?? '', a.country ?? '']).join(', ');
}

function readPicked(c: PickedContact, row: number): ReadRow {
  const values = emptyValues();
  const problems: string[] = [];
  values.fullName = clean(c.name)[0] ?? '';
  values.address = formatAddress(c.address?.[0]);
  for (const p of clean(c.tel)) {
    if (!isPhone(p)) problems.push(`“${p}” is not a phone number`);
    else if (!values.phones.includes(p)) values.phones.push(p);
  }
  for (const e of clean(c.email)) {
    if (!isEmail(e)) problems.push(`“${e}” is not an email address`);
    else if (!values.emails.some((x) => x.toLowerCase() === e.toLowerCase())) values.emails.push(e);
  }
  if (!values.fullName) problems.unshift('The name is missing');
  return { row, values, problems };
}

/** The picked contacts as import rows, numbered from 1 in the order picked (§5.1, §5.5). */
export function preparePicked(picked: readonly PickedContact[], schema: ImportSchema, index: MatchIndex): ImportPreview {
  return findMatches(
    picked.map((c, i) => readPicked(c, i + 1)),
    schema,
    index,
  );
}
