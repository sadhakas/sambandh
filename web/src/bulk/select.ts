import type { LocalDbOps } from '@/db/local';
import type { FieldValue } from '@/mutations';

/** One change applied to every selected contact (§5.4). */
export type BulkChange =
  | { kind: 'level'; levelId: string | null }
  /** `replace` sets exactly these tags (removing others); otherwise they are added. */
  | { kind: 'tags'; tags: string[]; replace: boolean }
  | { kind: 'field'; fieldId: string; value: FieldValue | null };

/** What a bulk change would do to the selection, from this device's data (the server decides). */
export interface BulkCounts {
  selected: number;
  /** Not editable by this account, or archived: the server skips them. */
  notEditable: number;
  /** Already as asked. */
  unchanged: number;
  /** Changed without touching a value they hold (empty level or field, tags only added). */
  fill: number;
  /** Hold a different value that would be replaced or cleared; needs confirmation. */
  replace: number;
}

type Row = { id: string; archived: number; can_edit: number; level_id: string | null; tags: string | null; value: string | null };

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function parseJson(text: string | null): unknown {
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export async function bulkCounts(db: LocalDbOps, contactIds: readonly string[], change: BulkChange): Promise<BulkCounts> {
  const rows = await db.query<Row>(
    `SELECT c.id, c.archived, c.level_id,
       EXISTS (SELECT 1 FROM contact_pools cp JOIN my_pool_roles m ON m.pool_id = cp.pool_id
               WHERE cp.contact_id = c.id AND m.role IN ('editor', 'admin')) AS can_edit,
       (SELECT json_group_array(t.tag) FROM contact_tags t WHERE t.contact_id = c.id) AS tags,
       (SELECT v.value FROM contact_field_values v WHERE v.contact_id = c.id AND v.field_id = :field) AS value
     FROM contacts c WHERE c.id IN (SELECT value FROM json_each(:ids))`,
    { ':ids': JSON.stringify([...new Set(contactIds)]), ':field': change.kind === 'field' ? change.fieldId : null },
  );
  const counts: BulkCounts = { selected: new Set(contactIds).size, notEditable: 0, unchanged: 0, fill: 0, replace: 0 };
  // Selected contacts no longer on the device count as not editable, as the server skips them.
  counts.notEditable = counts.selected - rows.length;
  for (const r of rows) {
    if (r.archived === 1 || r.can_edit !== 1) {
      counts.notEditable++;
      continue;
    }
    let outcome: 'unchanged' | 'fill' | 'replace';
    if (change.kind === 'level') {
      outcome = r.level_id === change.levelId ? 'unchanged' : r.level_id === null ? 'fill' : 'replace';
    } else if (change.kind === 'field') {
      const current = parseJson(r.value);
      const want = change.value;
      outcome = current === null ? (want === null ? 'unchanged' : 'fill') : same(current, want) ? 'unchanged' : 'replace';
    } else {
      const current = (parseJson(r.tags) as string[] | null) ?? [];
      const missing = change.tags.some((t) => !current.includes(t));
      const extra = change.replace && current.some((t) => !change.tags.includes(t));
      outcome = extra ? 'replace' : missing ? 'fill' : 'unchanged';
    }
    counts[outcome]++;
  }
  return counts;
}

/** Tags as the server stores them in a bulk change: trimmed, blanks dropped, each once. */
export function cleanTags(tags: readonly string[]): string[] {
  return [...new Set(tags.map((t) => t.trim()).filter(Boolean))];
}
