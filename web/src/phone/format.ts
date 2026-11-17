import { COUNTRY_CALLING_CODES } from '@/matching/countries';
import { phoneParts, type PhoneParts } from './parts';

/** National digits in readable groups: 10 digits as 5 5, otherwise threes with a longer tail. */
export function groupDigits(national: string): string {
  const n = national.length;
  if (n <= 4) return national;
  if (n === 10) return `${national.slice(0, 5)} ${national.slice(5)}`;
  if (n === 8) return `${national.slice(0, 4)} ${national.slice(4)}`;
  const groups: string[] = [];
  let rest = national;
  while (rest.length > 4) {
    groups.push(rest.slice(0, 3));
    rest = rest.slice(3);
  }
  // Never leave a lone digit at the end.
  if (rest.length === 1 && groups.length > 0) rest = groups.pop()! + rest;
  return [...groups, rest].join(' ');
}

export const formatParts = (p: PhoneParts): string => `+${p.countryCode} ${groupDigits(p.national)}`;

/** A phone as shown and stored: "+91 98765 43210" when it can be read, else as typed. */
export function formatPhone(value: string, country: string | null | undefined): string {
  const p = phoneParts(value, country);
  return p ? formatParts(p) : value.trim();
}

/** The country to preselect for a calling code: `prefer` when it has that code, else the first by ISO. */
export function countryForCode(code: string, prefer?: string | null): string | null {
  const iso = prefer?.toUpperCase();
  if (iso && COUNTRY_CALLING_CODES[iso]?.calling_code === code) return iso;
  // +1 and +7 are shared; the largest country is the sensible default.
  if (code === '1') return 'US';
  if (code === '7') return 'RU';
  return Object.keys(COUNTRY_CALLING_CODES).sort().find((k) => COUNTRY_CALLING_CODES[k]!.calling_code === code) ?? null;
}

export interface PhoneEntry {
  /** ISO country of the picker; null when no country is known yet. */
  country: string | null;
  /** What the number box shows. */
  national: string;
}

/**
 * Splits typed or pasted text for the country picker and number box. A number that names its
 * country (`+`, `00`, or the calling code in front) switches the picker; anything else keeps it.
 */
export function readPhoneEntry(text: string, country: string | null): PhoneEntry {
  const p = phoneParts(text, country);
  if (!p) return { country, national: text.replace(/[^0-9 ]/g, '').replace(/ +/g, ' ').trimStart() };
  return { country: countryForCode(p.countryCode, country), national: groupDigits(p.national) };
}

/** The value saved for a picker and number box: international when readable, else the digits typed. */
export function entryValue(entry: PhoneEntry): string {
  const typed = entry.national.trim();
  if (typed === '') return '';
  const p = phoneParts(typed, entry.country);
  return p ? formatParts(p) : typed;
}

/** `tel:` target: the E.164 form when known, else the digits as typed. */
export function telHref(value: string, normalised: string | null): string {
  return `tel:${normalised ?? value.replace(/(?!^\+)[^0-9]/g, '')}`;
}

/** WhatsApp chat link; null when the number has no international form. */
export function whatsappHref(normalised: string | null): string | null {
  return normalised ? `https://wa.me/${normalised.replace(/\D/g, '')}` : null;
}
