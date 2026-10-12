import type { FormField } from '@/contacts';
import type { FieldValue } from '@/mutations';

export type Parsed<T> = { value: T } | { problem: string };

/** Cells holding several values: tags, phones, emails, multi-select labels. */
export function splitList(cell: string): string[] {
  return cell
    .split(/[;,\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const isEmail = (v: string) => EMAIL.test(v);

/** A phone needs at least three digits; the server keeps the text as written (§3.8). */
export const isPhone = (v: string) => (v.match(/\d/g)?.length ?? 0) >= 3;

const TRUE = ['yes', 'y', 'true', 't', '1', 'on', 'x'];
const FALSE = ['no', 'n', 'false', 'f', '0', 'off'];

function isDate(v: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v);
}

const fold = (s: string) => s.trim().toLocaleLowerCase();

function option(field: FormField, label: string) {
  return field.options.find((o) => !o.archived && fold(o.label) === fold(label));
}

/**
 * A custom field value from a CSV cell, in its stored form (§4.1): select cells name an option
 * by its label (any case), multi-select cells list labels split on `;` or `,`. A blank cell is
 * no value. Checks mirror the server's, so a row that passes here is not refused there.
 */
export function parseFieldCell(field: FormField, cell: string): Parsed<FieldValue | null> {
  const v = cell.trim();
  if (v === '') return { value: null };
  const bad = (what: string) => ({ problem: `${field.name}: “${v}” ${what}` });
  switch (field.type) {
    case 'number': {
      const n = Number(v.replace(/\s/g, ''));
      return Number.isFinite(n) ? { value: n } : bad('is not a number');
    }
    case 'boolean':
      if (TRUE.includes(v.toLowerCase())) return { value: true };
      if (FALSE.includes(v.toLowerCase())) return { value: false };
      return bad('is not yes or no');
    case 'date':
      return isDate(v) ? { value: v } : bad('is not a date (use YYYY-MM-DD)');
    case 'email':
      return isEmail(v) ? { value: v } : bad('is not an email address');
    case 'select': {
      const o = option(field, v);
      return o ? { value: o.id } : bad('is not one of its options');
    }
    case 'multi_select': {
      const whole = option(field, v);
      if (whole) return { value: [whole.id] };
      const ids: string[] = [];
      for (const label of splitList(v)) {
        const o = option(field, label);
        if (!o) return { problem: `${field.name}: “${label}” is not one of its options` };
        if (!ids.includes(o.id)) ids.push(o.id);
      }
      return { value: ids.length > 0 ? ids : null };
    }
    default:
      return { value: v };
  }
}
