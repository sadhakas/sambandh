import type { FormField } from '@/contacts';

/**
 * Where a CSV column goes (§5.3): a standard field, a level, a custom field by id, or nowhere.
 * Name, phone, email and tag columns may repeat (first and last name columns are joined; each
 * phone or email column adds a number or address); every other target takes one column.
 */
export type ImportTarget =
  | 'skip'
  | 'full_name'
  | 'phone'
  | 'email'
  | 'address'
  | 'tags'
  | 'level'
  | 'source_ref'
  | `field:${string}`;

export const REPEATABLE: readonly ImportTarget[] = ['full_name', 'phone', 'email', 'tags'];

export const STANDARD_TARGETS: readonly { target: ImportTarget; label: string }[] = [
  { target: 'full_name', label: 'Name' },
  { target: 'phone', label: 'Phone' },
  { target: 'email', label: 'Email' },
  { target: 'address', label: 'Address' },
  { target: 'tags', label: 'Tags' },
  { target: 'level', label: 'Level' },
  { target: 'source_ref', label: 'Source reference' },
];

export const fieldTarget = (fieldId: string): ImportTarget => `field:${fieldId}`;

export function targetFieldId(target: ImportTarget): string | null {
  return target.startsWith('field:') ? target.slice('field:'.length) : null;
}

const key = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

const GUESSES: [ImportTarget, RegExp][] = [
  ['full_name', /^(name|fullname|contactname|displayname|firstname|givenname|lastname|surname|familyname|middlename)$/],
  ['email', /(email|^mail$)/],
  ['phone', /(phone|mobile|^cell|^tel|whatsapp)/],
  ['address', /(address|street|location)/],
  ['tags', /^(tags?|labels?|categor(y|ies))$/],
  ['level', /^(level|stage|status)$/],
  ['source_ref', /^(source|sourceref|sourcereference|reference|ref|externalid)$/],
];

/** A first mapping from the headers: custom field names first, then common header names. */
export function guessMapping(headers: readonly string[], fields: readonly FormField[]): ImportTarget[] {
  const taken = new Set<ImportTarget>();
  return headers.map((h) => {
    const k = key(h);
    const field = fields.find((f) => key(f.name) === k);
    const guess = field ? fieldTarget(field.id) : (GUESSES.find(([, re]) => re.test(k))?.[0] ?? 'skip');
    if (guess === 'skip' || (taken.has(guess) && !REPEATABLE.includes(guess))) return 'skip';
    taken.add(guess);
    return guess;
  });
}

/** Sets one column's target; a single-column target moves off the column that had it. */
export function setTarget(mapping: readonly ImportTarget[], column: number, target: ImportTarget): ImportTarget[] {
  return mapping.map((t, i) => {
    if (i === column) return target;
    if (t === target && !REPEATABLE.includes(target)) return 'skip';
    return t;
  });
}

/** What keeps the mapping from being used, or null. */
export function mappingProblem(mapping: readonly ImportTarget[]): string | null {
  if (!mapping.includes('full_name')) return 'Choose the column that holds the name.';
  return null;
}
