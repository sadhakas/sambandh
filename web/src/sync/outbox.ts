import type { LocalDbOps, SqlValue } from '@/db/local';
import { deleteStatement, localTable, localUpsertStatement, toLocalRow, type LocalTable, type ServerRow } from '@/db/schema';
import { SYNC_PROTOCOL } from './protocol';

/** A queued mutation's effect on one local row, in server shape. */
export type RowEffect =
  /** Writes the whole row (creates); columns not given are null. */
  | { table: string; key: string[]; op: 'put'; row: ServerRow }
  /** Sets some columns of an existing row; no effect while the row is absent. */
  | { table: string; key: string[]; op: 'patch'; values: ServerRow }
  | { table: string; key: string[]; op: 'delete' };

export interface NewMutation {
  /** Client mutation id; generated when omitted. Retries reuse it, so the server applies it once. */
  id?: string;
  org_id: string;
  /** `sync_push` mutation type, e.g. `update_contact`. */
  type: string;
  /** The RPC's named parameters. */
  args: Record<string, unknown>;
  /** Required for every contact-scoped mutation, so access loss can discard it (§8.4). */
  contact_id: string | null;
  effects: RowEffect[];
}

export interface QueuedMutation {
  id: string;
  org_id: string;
  type: string;
  args: Record<string, unknown>;
  contact_id: string | null;
  effects: RowEffect[];
  attempts: number;
  next_attempt_at: string | null;
}

/** Server verdict on one pushed mutation. */
export interface PushOutcome {
  id: string;
  status: 'applied' | 'rejected';
  reason: string | null;
  replayed?: boolean;
}

/** A queued edit the server refused; its local effect has been undone and the user must be told (§8.4). */
export interface RejectedMutation {
  id: string;
  org_id: string;
  type: string;
  contact_id: string | null;
  reason: string;
}

type LocalRow = Record<string, SqlValue>;
type RowRef = { tbl: string; key: string };

const encodeKey = (key: readonly string[]) => JSON.stringify(key);
const where = (t: LocalTable) => t.key.map((k) => `${k} = ?`).join(' AND ');

function table(name: string): LocalTable {
  const t = localTable(name);
  if (!t || t.source !== 'sync') throw new Error(`No synced local table ${name}`);
  return t;
}

function decodeKey(t: LocalTable, key: string): string[] {
  const parts = JSON.parse(key) as string[];
  if (parts.length !== t.key.length) throw new Error(`${t.table}: key needs ${t.key.length} parts`);
  return parts;
}

function fold(t: LocalTable, base: LocalRow | null, effects: readonly RowEffect[]): LocalRow | null {
  let row = base;
  for (const e of effects) {
    if (e.op === 'delete') row = null;
    else if (e.op === 'patch') row = row && { ...row, ...toLocalRow(t, e.values) };
    else {
      const put: LocalRow = { ...Object.fromEntries(t.columns.map((c) => [c, null])), ...toLocalRow(t, e.row) };
      t.key.forEach((k, i) => (put[k] = e.key[i] ?? null));
      row = put;
    }
  }
  return row;
}

async function readRow(tx: LocalDbOps, t: LocalTable, key: readonly string[]): Promise<LocalRow | null> {
  const rows = await tx.query(`SELECT ${t.columns.join(', ')} FROM ${t.table} WHERE ${where(t)}`, key);
  return rows[0] ?? null;
}

async function writeRow(tx: LocalDbOps, t: LocalTable, key: readonly string[], row: LocalRow | null): Promise<void> {
  const s = row ? localUpsertStatement(t, row) : deleteStatement(t, key);
  await tx.run(s.sql, s.params);
}

async function readBase(tx: LocalDbOps, ref: RowRef): Promise<{ row: LocalRow | null } | undefined> {
  const [b] = await tx.query<{ row: string | null }>('SELECT row FROM outbox_base WHERE tbl = ? AND key = ?', [
    ref.tbl,
    ref.key,
  ]);
  return b && { row: b.row === null ? null : (JSON.parse(b.row) as LocalRow) };
}

async function writeBase(tx: LocalDbOps, ref: RowRef, row: LocalRow | null): Promise<void> {
  await tx.run(
    `INSERT INTO outbox_base (tbl, key, row) VALUES (?, ?, ?)
     ON CONFLICT (tbl, key) DO UPDATE SET row = excluded.row`,
    [ref.tbl, ref.key, row && JSON.stringify(row)],
  );
}

const touches = (ref: RowRef) => (e: RowEffect) => e.table === ref.tbl && encodeKey(e.key) === ref.key;

async function pendingEffects(tx: LocalDbOps, ref: RowRef): Promise<RowEffect[]> {
  const rows = await tx.query<{ effects: string }>(
    `SELECT o.effects FROM outbox o JOIN outbox_rows r ON r.mutation_id = o.id
     WHERE r.tbl = ? AND r.key = ? ORDER BY o.ord`,
    [ref.tbl, ref.key],
  );
  return rows.flatMap((r) => (JSON.parse(r.effects) as RowEffect[]).filter(touches(ref)));
}

/** Re-derives a row as its server base plus the pending effects; drops the base once nothing is pending. */
async function recompute(tx: LocalDbOps, ref: RowRef): Promise<void> {
  const base = await readBase(tx, ref);
  if (!base) return;
  const t = table(ref.tbl);
  const effects = await pendingEffects(tx, ref);
  await writeRow(tx, t, decodeKey(t, ref.key), fold(t, base.row, effects));
  if (effects.length === 0) await tx.run('DELETE FROM outbox_base WHERE tbl = ? AND key = ?', [ref.tbl, ref.key]);
}

function refsOf(effects: readonly RowEffect[]): RowRef[] {
  const seen = new Map<string, RowRef>();
  for (const e of effects) {
    const ref = { tbl: table(e.table).table, key: encodeKey(e.key) };
    seen.set(`${ref.tbl} ${ref.key}`, ref);
  }
  return [...seen.values()];
}

/**
 * Writes a mutation locally and queues it for push, inside the caller's transaction (§3.4).
 * The first pending edit of a row records the row's server state as its base.
 */
export async function enqueue(tx: LocalDbOps, m: NewMutation, now: Date = new Date()): Promise<string> {
  const id = m.id ?? crypto.randomUUID();
  const refs = refsOf(m.effects);
  for (const ref of refs) {
    if (await readBase(tx, ref)) continue;
    const t = table(ref.tbl);
    await writeBase(tx, ref, await readRow(tx, t, decodeKey(t, ref.key)));
  }
  await tx.run(
    'INSERT INTO outbox (id, org_id, type, args, contact_id, created_at, effects, protocol) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [id, m.org_id, m.type, JSON.stringify(m.args), m.contact_id, now.toISOString(), JSON.stringify(m.effects), SYNC_PROTOCOL],
  );
  await tx.batch(
    refs.map((r) => ({ sql: 'INSERT INTO outbox_rows (mutation_id, tbl, key) VALUES (?, ?, ?)', params: [id, r.tbl, r.key] })),
  );
  for (const ref of refs) await recompute(tx, ref);
  return id;
}

/**
 * After a pull wrote server rows: rows with pending edits take the delivered state as their
 * new base and get the pending effects re-applied on top.
 */
export async function rebase(tx: LocalDbOps, rows: readonly { table: string; key: readonly string[] }[]): Promise<void> {
  const bases = await tx.query<{ tbl: string; key: string }>('SELECT tbl, key FROM outbox_base');
  if (bases.length === 0) return;
  const pending = new Set(bases.map((b) => `${b.tbl} ${b.key}`));
  const done = new Set<string>();
  for (const r of rows) {
    const ref = { tbl: r.table, key: encodeKey(r.key) };
    const id = `${ref.tbl} ${ref.key}`;
    if (!pending.has(id) || done.has(id)) continue;
    done.add(id);
    const t = table(ref.tbl);
    await writeBase(tx, ref, await readRow(tx, t, r.key));
    await recompute(tx, ref);
  }
}

/** Drops bases no queued mutation refers to any more (after queued edits were discarded). */
export async function dropOrphanBases(tx: LocalDbOps): Promise<void> {
  await tx.run(
    `DELETE FROM outbox_base WHERE NOT EXISTS
       (SELECT 1 FROM outbox_rows r WHERE r.tbl = outbox_base.tbl AND r.key = outbox_base.key)`,
  );
}

/**
 * Records the server's verdict on a pushed mutation and removes it from the queue.
 * Applied: its effect becomes part of the base (unless a replay, whose result a pull may
 * already hold). Rejected: its local effect is undone, leaving later pending edits in place.
 */
export async function settle(tx: LocalDbOps, outcome: PushOutcome): Promise<RejectedMutation | null> {
  const [m] = await tx.query<{ org_id: string; type: string; contact_id: string | null; effects: string }>(
    'SELECT org_id, type, contact_id, effects FROM outbox WHERE id = ?',
    [outcome.id],
  );
  if (!m) return null;
  const effects = JSON.parse(m.effects) as RowEffect[];
  const refs = refsOf(effects);
  if (outcome.status === 'applied' && !outcome.replayed) {
    for (const ref of refs) {
      const base = await readBase(tx, ref);
      if (base) await writeBase(tx, ref, fold(table(ref.tbl), base.row, effects.filter(touches(ref))));
    }
  }
  await tx.run('DELETE FROM outbox WHERE id = ?', [outcome.id]);
  for (const ref of refs) await recompute(tx, ref);
  if (outcome.status === 'applied') return null;
  return { id: outcome.id, org_id: m.org_id, type: m.type, contact_id: m.contact_id, reason: outcome.reason ?? 'rejected' };
}

/** The first `limit` queued mutations of an org, in push order. */
export async function queued(tx: LocalDbOps, org: string, limit: number): Promise<QueuedMutation[]> {
  const rows = await tx.query<{
    id: string;
    org_id: string;
    type: string;
    args: string;
    contact_id: string | null;
    effects: string;
    attempts: number;
    next_attempt_at: string | null;
  }>(
    `SELECT id, org_id, type, args, contact_id, effects, attempts, next_attempt_at
     FROM outbox WHERE org_id = ? ORDER BY ord LIMIT ?`,
    [org, limit],
  );
  return rows.map((r) => ({
    ...r,
    args: JSON.parse(r.args) as Record<string, unknown>,
    effects: JSON.parse(r.effects) as RowEffect[],
  }));
}

/** Orgs with queued mutations, oldest first. */
export async function queuedOrgs(tx: LocalDbOps): Promise<string[]> {
  const rows = await tx.query<{ org_id: string }>(
    'SELECT org_id FROM outbox GROUP BY org_id ORDER BY min(ord)',
  );
  return rows.map((r) => r.org_id);
}

/** Records a failed attempt (network or server) and when to try these mutations again. */
export async function deferMutations(
  tx: LocalDbOps,
  ids: readonly string[],
  error: string,
  nextAttemptAt: Date,
): Promise<void> {
  if (ids.length === 0) return;
  await tx.run(
    `UPDATE outbox SET attempts = attempts + 1, next_attempt_at = ?, last_error = ?
     WHERE id IN (${ids.map(() => '?').join(', ')})`,
    [nextAttemptAt.toISOString(), error, ...ids],
  );
}

/** When the earliest deferred mutation may be sent again, or null if none is waiting. */
export async function nextAttemptAt(tx: LocalDbOps): Promise<Date | null> {
  const [row] = await tx.query<{ at: string | null }>('SELECT min(next_attempt_at) AS at FROM outbox');
  return row?.at ? new Date(row.at) : null;
}

/** Makes every deferred mutation due now (the network came back); attempt counts are kept. */
export async function retryNow(tx: LocalDbOps): Promise<void> {
  await tx.run('UPDATE outbox SET next_attempt_at = NULL WHERE next_attempt_at IS NOT NULL');
}
