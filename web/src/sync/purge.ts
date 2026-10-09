import type { LocalDbOps } from '@/db/local';
import { LOCAL_TABLES } from '@/db/schema';
import { orgStream } from './cursor';
import { dropOrphanBases } from './outbox';

/** An unsynced local edit dropped because its data left the account's view (§8.4). */
export interface DiscardedMutation {
  id: string;
  org_id: string;
  type: string;
  contact_id: string | null;
}

const CONTACT_CHILDREN = LOCAL_TABLES.filter(
  (t) => t.source === 'sync' && t.table !== 'contacts' && (t.columns as readonly string[]).includes('contact_id'),
).map((t) => t.table);

const ORG_TABLES = LOCAL_TABLES.filter((t) => (t.columns as readonly string[]).includes('org_id')).map((t) => t.table);

const marks = (n: number) => Array.from({ length: n }, () => '?').join(', ');

async function takeOutbox(tx: LocalDbOps, where: string, params: readonly string[]): Promise<DiscardedMutation[]> {
  const rows = await tx.query<{ id: string; org_id: string; type: string; contact_id: string | null }>(
    `SELECT id, org_id, type, contact_id FROM outbox WHERE ${where} ORDER BY ord`,
    params,
  );
  await tx.run(`DELETE FROM outbox WHERE ${where}`, params);
  await dropOrphanBases(tx);
  return rows.map((r) => ({ id: r.id, org_id: r.org_id, type: r.type, contact_id: r.contact_id }));
}

/**
 * Removes contacts the account lost access to, with every child row (including children that
 * arrived before their contact), match marks naming them and queued edits to them.
 */
export async function purgeContacts(tx: LocalDbOps, ids: readonly string[]): Promise<DiscardedMutation[]> {
  if (ids.length === 0) return [];
  const list = marks(ids.length);
  const discarded = await takeOutbox(tx, `contact_id IN (${list})`, ids);
  await tx.batch([
    { sql: `DELETE FROM match_marks WHERE contact_a IN (${list}) OR contact_b IN (${list})`, params: [...ids, ...ids] },
    { sql: `DELETE FROM contacts WHERE id IN (${list})`, params: ids },
    ...CONTACT_CHILDREN.map((t) => ({ sql: `DELETE FROM ${t} WHERE contact_id IN (${list})`, params: ids })),
  ]);
  return discarded;
}

/** Removes everything this account holds for an org it no longer belongs to. */
export async function wipeOrg(tx: LocalDbOps, org: string): Promise<DiscardedMutation[]> {
  const discarded = await takeOutbox(tx, 'org_id = ?', [org]);
  const contacts = 'SELECT id FROM contacts WHERE org_id = ?';
  await tx.batch([
    { sql: `DELETE FROM match_marks WHERE contact_a IN (${contacts}) OR contact_b IN (${contacts})`, params: [org, org] },
    { sql: 'DELETE FROM pool_members WHERE pool_id IN (SELECT id FROM pools WHERE org_id = ?)', params: [org] },
    ...ORG_TABLES.map((t) => ({ sql: `DELETE FROM ${t} WHERE org_id = ?`, params: [org] })),
    { sql: 'DELETE FROM my_pool_roles WHERE org_id = ?', params: [org] },
    { sql: 'DELETE FROM orgs WHERE id = ?', params: [org] },
    { sql: 'DELETE FROM sync_cursor WHERE stream = ?', params: [orgStream(org)] },
  ]);
  return discarded;
}
