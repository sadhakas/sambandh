import { COUNTRY_CALLING_CODES } from './countries';

// Postgres btrim(text) strips spaces only.
const btrim = (v: string) => v.replace(/^ +| +$/g, '');

/**
 * E.164 form of a phone number, mirroring the server's `normalise_phone` (§3.8): `+` and `00`
 * numbers are international; anything else needs the org's default country. Null when the
 * value cannot be normalised (such numbers never match).
 */
export function normalisePhone(value: string | null | undefined, country: string | null | undefined): string | null {
  const trimmed = btrim(value ?? '');
  let digits = trimmed.replace(/[^0-9]/g, '');
  if (digits === '') return null;
  let result: string;
  if (trimmed.startsWith('+')) {
    result = digits;
  } else if (digits.startsWith('00')) {
    result = digits.slice(2);
  } else {
    const cc = country ? COUNTRY_CALLING_CODES[country.toUpperCase()] : undefined;
    if (!cc) return null;
    if (cc.trunk_prefix !== null && digits.startsWith(cc.trunk_prefix)) digits = digits.slice(cc.trunk_prefix.length);
    result = cc.calling_code + digits;
  }
  if (result.length < 8 || result.length > 15 || result.startsWith('0')) return null;
  return `+${result}`;
}

/** Lowercased email, mirroring the server's `normalise_email`. */
export function normaliseEmail(value: string | null | undefined): string | null {
  return btrim(value ?? '').toLowerCase() || null;
}
