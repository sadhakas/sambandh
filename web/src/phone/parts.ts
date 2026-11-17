import { COUNTRY_CALLING_CODES, type CallingCode } from '@/matching/countries';

export interface PhoneParts {
  /** Calling code digits, e.g. "91". */
  countryCode: string;
  /** National number without trunk prefix, e.g. "9876543210". */
  national: string;
}

// Postgres btrim(text) strips spaces only.
const btrim = (v: string) => v.replace(/^ +| +$/g, '');

const BY_ISO: [string, CallingCode][] = Object.entries(COUNTRY_CALLING_CODES).sort(([a], [b]) => (a < b ? -1 : 1));
const CODES = new Set(BY_ISO.map(([, c]) => c.calling_code));

/**
 * Calling code and national number of a phone as typed, mirroring the server's `phone_parts`
 * (SPEC §3.1, §3.8): `+` and `00` numbers are international; anything else is read in `country`,
 * with its trunk prefix or a bare calling code removed. Null when it cannot be read.
 */
export function phoneParts(value: string | null | undefined, country: string | null | undefined): PhoneParts | null {
  const trimmed = btrim(value ?? '');
  let digits = trimmed.replace(/[^0-9]/g, '');
  if (digits === '') return null;
  const intl = trimmed.startsWith('+') ? digits : digits.startsWith('00') ? digits.slice(2) : null;
  let countryCode: string;
  let national: string;
  if (intl !== null) {
    const code = [3, 2, 1].map((n) => intl.slice(0, n)).find((c) => CODES.has(c));
    if (!code) return null;
    countryCode = code;
    national = intl.slice(code.length);
    // "+44 (0)20 …": a trunk prefix written after the calling code
    const trunk = BY_ISO.map(([, c]) => c).find(
      (c) =>
        c.calling_code === code &&
        c.trunk_prefix !== null &&
        national.startsWith(c.trunk_prefix) &&
        national.length - c.trunk_prefix.length >= c.min_length,
    )?.trunk_prefix;
    if (trunk) national = national.slice(trunk.length);
  } else {
    const cc = country ? COUNTRY_CALLING_CODES[country.toUpperCase()] : undefined;
    if (!cc) return null;
    if (cc.trunk_prefix !== null && digits.startsWith(cc.trunk_prefix)) {
      digits = digits.slice(cc.trunk_prefix.length);
    } else if (
      digits.length > cc.max_length &&
      digits.startsWith(cc.calling_code) &&
      digits.length - cc.calling_code.length >= cc.min_length
    ) {
      digits = digits.slice(cc.calling_code.length);
    }
    countryCode = cc.calling_code;
    national = digits;
  }
  const length = countryCode.length + national.length;
  if (length < 8 || length > 15 || national === '') return null;
  return { countryCode, national };
}

/** E.164 form, or null when the value cannot be normalised (such numbers never match). */
export function normalisePhone(value: string | null | undefined, country: string | null | undefined): string | null {
  const p = phoneParts(value, country);
  return p ? `+${p.countryCode}${p.national}` : null;
}
