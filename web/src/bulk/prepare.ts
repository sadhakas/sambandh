import { loadFormSchema, type FormField } from '@/contacts';
import type { LocalDbOps } from '@/db/local';
import { normaliseEmail, normalisePhone } from '@/matching';
import type { FieldValue } from '@/mutations';
import type { CsvTable } from './csv';
import { targetFieldId, type ImportTarget } from './mapping';
import { isEmail, isPhone, parseFieldCell, splitList } from './values';

/** At most this many data rows per file, the size the app is built for. */
export const MAX_IMPORT_ROWS = 10_000;

export interface ImportSchema {
  /** Live custom fields of the org with their options. */
  fields: readonly FormField[];
  levels: readonly { id: string; name: string }[];
  /** The org's default country, for matching national phone numbers (§3.8). */
  country: string | null;
}

/** One contact as the file gives it, before ids are assigned. */
export interface ImportValues {
  fullName: string;
  address: string;
  sourceRef: string | null;
  phones: string[];
  emails: string[];
  tags: string[];
  levelId: string | null;
  fields: { fieldId: string; value: FieldValue }[];
}

export type ImportMatch =
  /** Same phone or email as a contact of the org held on this device. */
  | { kind: 'existing'; contactId: string; name: string }
  /** Same phone or email as an earlier row of the file. */
  | { kind: 'file'; row: number }
  | null;

export interface PreparedRow {
  /** Row number as a spreadsheet shows it: the header is row 1 (blank lines are not counted). */
  row: number;
  values: ImportValues;
  /** Why the row cannot be imported; empty when it can. */
  problems: string[];
  /** A likely duplicate; the server decides (§5.5). */
  match: ImportMatch;
}

export interface ImportPreview {
  rows: PreparedRow[];
  ready: number;
  withProblems: number;
  /** Ready rows that look like duplicates. */
  matches: number;
}

export type MatchIndex = Map<string, { contactId: string; name: string }>;

/**
 * Normalised phones and emails of the org's contacts on this device, archived included, since
 * the server matches those too (§5.5). It cannot see contacts outside the account's pools.
 */
export async function loadMatchIndex(db: LocalDbOps, orgId: string, country: string | null): Promise<MatchIndex> {
  const rows = await db.query<{ kind: string; value: string; normalised: string | null; contact_id: string; full_name: string }>(
    `SELECT 'phone' AS kind, p.value, p.normalised, c.id AS contact_id, c.full_name
       FROM contact_phones p JOIN contacts c ON c.id = p.contact_id WHERE c.org_id = :org
     UNION ALL
     SELECT 'email', e.value, e.normalised, c.id, c.full_name
       FROM contact_emails e JOIN contacts c ON c.id = e.contact_id WHERE c.org_id = :org
     ORDER BY 4, 1`,
    { ':org': orgId },
  );
  const index: MatchIndex = new Map();
  for (const r of rows) {
    const k = r.normalised ?? (r.kind === 'phone' ? normalisePhone(r.value, country) : normaliseEmail(r.value));
    if (k && !index.has(k)) index.set(k, { contactId: r.contact_id, name: r.full_name });
  }
  return index;
}

export interface ImportSetup {
  schema: ImportSchema;
  /** Active pools of the org this account may import into (UX only, §7.1). */
  pools: readonly { id: string; name: string }[];
  index: MatchIndex;
}

export async function loadImportSetup(db: LocalDbOps, orgId: string): Promise<ImportSetup> {
  const [form, [org]] = await Promise.all([
    loadFormSchema(db, orgId),
    db.query<{ default_country: string | null }>('SELECT default_country FROM orgs WHERE id = ?', [orgId]),
  ]);
  const country = org?.default_country ?? null;
  return {
    schema: { fields: form.fields, levels: form.levels, country },
    pools: form.pools,
    index: await loadMatchIndex(db, orgId, country),
  };
}

export const emptyValues = (): ImportValues => ({
  fullName: '',
  address: '',
  sourceRef: null,
  phones: [],
  emails: [],
  tags: [],
  levelId: null,
  fields: [],
});

function rowValues(cells: readonly string[], mapping: readonly ImportTarget[], schema: ImportSchema) {
  const values = emptyValues();
  const problems: string[] = [];
  const names: string[] = [];
  mapping.forEach((target, i) => {
    const cell = (cells[i] ?? '').trim();
    if (target === 'skip' || cell === '') return;
    const fieldId = targetFieldId(target);
    if (fieldId) {
      const field = schema.fields.find((f) => f.id === fieldId);
      if (!field) return;
      const parsed = parseFieldCell(field, cell);
      if ('problem' in parsed) problems.push(parsed.problem);
      else if (parsed.value !== null) values.fields.push({ fieldId, value: parsed.value });
      return;
    }
    switch (target) {
      case 'full_name':
        names.push(cell);
        break;
      case 'address':
        values.address = cell;
        break;
      case 'source_ref':
        values.sourceRef = cell;
        break;
      case 'tags':
        for (const t of splitList(cell)) if (!values.tags.includes(t)) values.tags.push(t);
        break;
      case 'phone':
        for (const p of splitList(cell)) {
          if (!isPhone(p)) problems.push(`“${p}” is not a phone number`);
          else if (!values.phones.includes(p)) values.phones.push(p);
        }
        break;
      case 'email':
        for (const e of splitList(cell)) {
          if (!isEmail(e)) problems.push(`“${e}” is not an email address`);
          else if (!values.emails.some((x) => x.toLowerCase() === e.toLowerCase())) values.emails.push(e);
        }
        break;
      case 'level': {
        const level = schema.levels.find((l) => l.name.trim().toLocaleLowerCase() === cell.toLocaleLowerCase());
        if (level) values.levelId = level.id;
        else problems.push(`There is no level “${cell}”`);
        break;
      }
    }
  });
  values.fullName = names.join(' ');
  if (!values.fullName) problems.unshift('The name is missing');
  return { values, problems };
}

function matchKeys(values: ImportValues, country: string | null): string[] {
  return [
    ...values.phones.map((p) => normalisePhone(p, country)),
    ...values.emails.map((e) => normaliseEmail(e)),
  ].filter((k): k is string => k !== null);
}

/** Rows read from a file or a picker, before their likely duplicates are found. */
export interface ReadRow {
  row: number;
  values: ImportValues;
  problems: string[];
}

/** Marks each ready row's likely duplicate: a contact on this device, or an earlier row. */
export function findMatches(read: readonly ReadRow[], schema: ImportSchema, index: MatchIndex): ImportPreview {
  const seen = new Map<string, number>();
  let ready = 0;
  let matches = 0;
  const rows = read.map(({ row, values, problems }): PreparedRow => {
    let match: ImportMatch = null;
    if (problems.length === 0) {
      ready++;
      // Two values of one row that normalise alike do not make it a duplicate of itself.
      const keys = new Set(matchKeys(values, schema.country));
      for (const k of keys) {
        const existing = index.get(k);
        const earlier = seen.get(k);
        match ??= existing
          ? { kind: 'existing', ...existing }
          : earlier !== undefined
            ? { kind: 'file', row: earlier }
            : null;
      }
      for (const k of keys) if (!seen.has(k)) seen.set(k, row);
      if (match) matches++;
    }
    return { row, values, problems, match };
  });
  return { rows, ready, withProblems: rows.length - ready, matches };
}

/** Every row of the file read through the mapping, with its problems and likely duplicate. */
export function prepareImport(
  table: CsvTable,
  mapping: readonly ImportTarget[],
  schema: ImportSchema,
  index: MatchIndex,
): ImportPreview {
  return findMatches(
    table.rows.map((cells, i) => ({ row: i + 2, ...rowValues(cells, mapping, schema) })),
    schema,
    index,
  );
}
