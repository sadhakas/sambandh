import type { SqlValue, Statement } from '@/db/local';
import type { LocalTable } from './entities';

export type ServerRow = Record<string, unknown>;

function toSql(t: LocalTable, col: string, v: unknown): SqlValue {
  if (v === undefined) return null;
  if (t.json.includes(col)) return JSON.stringify(v);
  if (v === null) return null;
  if (t.bool.includes(col)) return v ? 1 : 0;
  if (typeof v === 'string' || typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  throw new Error(`${t.table}.${col}: unsupported value ${JSON.stringify(v)}`);
}

/** Insert-or-update by key; keeps local rowids (and so FTS rows) stable. */
export function upsertStatement(t: LocalTable, row: ServerRow): Statement {
  const cols = t.columns.join(', ');
  const marks = t.columns.map(() => '?').join(', ');
  const updates = t.columns.filter((c) => !t.key.includes(c)).map((c) => `${c} = excluded.${c}`);
  const conflict = updates.length ? `DO UPDATE SET ${updates.join(', ')}` : 'DO NOTHING';
  return {
    sql: `INSERT INTO ${t.table} (${cols}) VALUES (${marks}) ON CONFLICT (${t.key.join(', ')}) ${conflict}`,
    params: t.columns.map((c) => toSql(t, c, row[c])),
  };
}

export function deleteStatement(t: LocalTable, key: readonly string[]): Statement {
  if (key.length !== t.key.length) throw new Error(`${t.table}: key needs ${t.key.length} parts, got ${key.length}`);
  return { sql: `DELETE FROM ${t.table} WHERE ${t.key.map((k) => `${k} = ?`).join(' AND ')}`, params: key };
}
