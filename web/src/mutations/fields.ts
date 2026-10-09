import type { LocalDbOps } from '@/db/local';
import { fail } from './errors';

/** A custom field value as stored (§4.1): select holds an option id, multi-select an array of them. */
export type FieldValue = string | number | boolean | string[];

const STRING_TYPES: readonly string[] = ['text', 'date', 'phone', 'email', 'url'];

async function liveOption(db: LocalDbOps, fieldId: string, v: unknown): Promise<boolean> {
  if (typeof v !== 'string') return false;
  const rows = await db.query('SELECT 1 FROM field_options WHERE id = ? AND field_id = ? AND archived = 0', [v, fieldId]);
  return rows.length > 0;
}

/** Mirrors the server's field value check (`assert_field_value`) against local definitions. */
export async function checkFieldValue(db: LocalDbOps, orgId: string, fieldId: string, value: FieldValue | null) {
  const [f] = await db.query<{ type: string; archived: number }>(
    'SELECT type, archived FROM field_definitions WHERE id = ? AND org_id = ?',
    [fieldId, orgId],
  );
  if (!f) fail('invalid_field');
  if (value === null) return;
  if (f.archived) fail('field_archived');
  const ok =
    f.type === 'number'
      ? typeof value === 'number' && Number.isFinite(value)
      : f.type === 'boolean'
        ? typeof value === 'boolean'
        : STRING_TYPES.includes(f.type)
          ? typeof value === 'string' && (f.type !== 'date' || /^\d{4}-\d{2}-\d{2}$/.test(value))
          : f.type === 'select'
            ? await liveOption(db, fieldId, value)
            : f.type === 'multi_select'
              ? Array.isArray(value) && (await everyAsync(value, (v) => liveOption(db, fieldId, v)))
              : true;
  if (!ok) fail('invalid_value');
}

async function everyAsync<T>(items: readonly T[], test: (t: T) => Promise<boolean>): Promise<boolean> {
  for (const i of items) if (!(await test(i))) return false;
  return true;
}
