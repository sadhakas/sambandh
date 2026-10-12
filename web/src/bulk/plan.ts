import type { FieldValue } from '@/mutations';
import type { PreparedRow } from './prepare';

/** `import_contacts` takes at most this many rows per call. */
export const IMPORT_BATCH = 1000;
/** The bulk functions take at most this many contacts per call. */
export const BULK_BATCH = 500;

/** A row as `import_contacts` takes it; every id is made on the device (§5.5). */
export interface ImportRow {
  id: string;
  full_name: string;
  address: string;
  source_ref?: string;
  phones: { id: string; value: string; label: string }[];
  emails: { id: string; value: string; label: string }[];
  tags: string[];
  level_id: string | null;
  fields: { field_id: string; value: FieldValue }[];
}

export interface ImportBatch {
  /** The batch id: sending the batch again returns its first report and creates nothing new. */
  id: string;
  rows: ImportRow[];
  /** The file row of each import row. */
  fileRows: number[];
}

export interface ImportRequest {
  poolId: string;
  /** Add contacts that match a row to the pool (§5.5); their values are never overwritten. */
  addExisting: boolean;
  batches: ImportBatch[];
}

const channel = (value: string) => ({ id: crypto.randomUUID(), value, label: '' });

/**
 * The rows without problems, with client ids, in batches. Made once per Import press and kept,
 * so pressing Import again after a lost answer resends the same ids and batch ids.
 */
export function planImport(rows: readonly PreparedRow[], poolId: string, addExisting: boolean): ImportRequest {
  const ready = rows.filter((r) => r.problems.length === 0);
  const batches: ImportBatch[] = [];
  for (let i = 0; i < ready.length; i += IMPORT_BATCH) {
    const part = ready.slice(i, i + IMPORT_BATCH);
    batches.push({
      id: crypto.randomUUID(),
      fileRows: part.map((r) => r.row),
      rows: part.map(({ values: v }) => ({
        id: crypto.randomUUID(),
        full_name: v.fullName,
        address: v.address,
        ...(v.sourceRef ? { source_ref: v.sourceRef } : {}),
        phones: v.phones.map(channel),
        emails: v.emails.map(channel),
        tags: v.tags,
        level_id: v.levelId,
        fields: v.fields.map((f) => ({ field_id: f.fieldId, value: f.value })),
      })),
    });
  }
  return { poolId, addExisting, batches };
}

export type ImportRowStatus = 'created' | 'skipped' | 'invalid';

/** One row of the server's report. */
export interface ImportReportRow {
  /** Row number in the file. */
  row: number;
  name: string;
  status: ImportRowStatus;
  /** `duplicate`, or why the server refused the row. */
  reason: string | null;
  /** The existing contact the row matched, when this account can read it. */
  matchedContactId: string | null;
  addedToPool: boolean;
}

export interface ImportReport {
  created: number;
  skipped: number;
  invalid: number;
  addedToPool: number;
  rows: ImportReportRow[];
}

export const emptyReport = (): ImportReport => ({ created: 0, skipped: 0, invalid: 0, addedToPool: 0, rows: [] });

/** Adds one batch's server answer to the report; null if the answer is not the expected shape. */
export function addBatchReport(report: ImportReport, batch: ImportBatch, data: unknown): ImportReport | null {
  if (!data || typeof data !== 'object' || !Array.isArray((data as { rows?: unknown }).rows)) return null;
  const d = data as { created?: unknown; skipped?: unknown; invalid?: unknown; added_to_pool?: unknown; rows: unknown[] };
  const num = (v: unknown) => (typeof v === 'number' ? v : 0);
  const rows: ImportReportRow[] = [];
  for (const r of d.rows) {
    const x = (r ?? {}) as { index?: unknown; status?: unknown; reason?: unknown; matched_contact_id?: unknown; added_to_pool?: unknown };
    const i = typeof x.index === 'number' ? x.index - 1 : -1;
    const sent = batch.rows[i];
    const status = x.status;
    if (!sent || (status !== 'created' && status !== 'skipped' && status !== 'invalid')) return null;
    rows.push({
      row: batch.fileRows[i]!,
      name: sent.full_name,
      status,
      reason: typeof x.reason === 'string' ? x.reason : null,
      matchedContactId: typeof x.matched_contact_id === 'string' ? x.matched_contact_id : null,
      addedToPool: x.added_to_pool === true,
    });
  }
  return {
    created: report.created + num(d.created),
    skipped: report.skipped + num(d.skipped),
    invalid: report.invalid + num(d.invalid),
    addedToPool: report.addedToPool + num(d.added_to_pool),
    rows: [...report.rows, ...rows],
  };
}

/** A bulk change to many contacts (§5.4), split into calls of at most BULK_BATCH contacts. */
export interface BulkRequest {
  /** One operation id per part, made once so a retry applies nothing twice. */
  parts: { id: string; contactIds: string[] }[];
  /** Replace values the contacts already hold (asked for first, §5.4). */
  overwrite: boolean;
}

export function planBulk(contactIds: readonly string[], overwrite: boolean): BulkRequest {
  const parts: BulkRequest['parts'] = [];
  for (let i = 0; i < contactIds.length; i += BULK_BATCH) {
    parts.push({ id: crypto.randomUUID(), contactIds: contactIds.slice(i, i + BULK_BATCH) });
  }
  return { parts, overwrite };
}

export interface BulkResult {
  /** Contacts changed. */
  applied: number;
  /** Contacts left as they were: not editable, archived, already holding the value, or kept. */
  skipped: number;
  /** Of the skipped, those kept because they held a value and replacing was not asked for. */
  kept: number;
}

export function addBulkResult(total: BulkResult, data: unknown): BulkResult | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as { applied?: unknown; skipped?: unknown; skipped_existing?: unknown };
  if (typeof d.applied !== 'number' || typeof d.skipped !== 'number' || typeof d.skipped_existing !== 'number') return null;
  return { applied: total.applied + d.applied, skipped: total.skipped + d.skipped, kept: total.kept + d.skipped_existing };
}
