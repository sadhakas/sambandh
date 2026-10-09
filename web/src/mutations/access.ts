import type { LocalDbOps } from '@/db/local';
import { fail } from './errors';

export type PoolRole = 'viewer' | 'editor' | 'admin';

const EDIT: readonly string[] = ['editor', 'admin'];

/*
 * UX prechecks from locally synced role data (§7.1): they give immediate feedback and decide
 * which actions to offer, but the database decides. A wrong local answer is corrected by the
 * server's reject (undone and reported) or by the next membership refresh.
 */

export async function poolRole(db: LocalDbOps, poolId: string): Promise<PoolRole | null> {
  const [r] = await db.query<{ role: PoolRole }>('SELECT role FROM my_pool_roles WHERE pool_id = ?', [poolId]);
  return r?.role ?? null;
}

export interface ContactAccess {
  id: string;
  orgId: string;
  archived: boolean;
  /** Editor or admin in any pool holding the contact (§3.2). */
  canEdit: boolean;
  /** Pool admin (explicit or implicit) of a pool holding the contact (§6.7). */
  isPoolAdmin: boolean;
  pools: string[];
}

/** What this account may do with a locally held contact; null if it is not held. */
export async function contactAccess(db: LocalDbOps, contactId: string): Promise<ContactAccess | null> {
  const [c] = await db.query<{ org_id: string; archived: number }>(
    'SELECT org_id, archived FROM contacts WHERE id = ?',
    [contactId],
  );
  if (!c) return null;
  const pools = await db.query<{ pool_id: string; role: string | null }>(
    `SELECT cp.pool_id, r.role FROM contact_pools cp LEFT JOIN my_pool_roles r ON r.pool_id = cp.pool_id
     WHERE cp.contact_id = ? ORDER BY cp.pool_id`,
    [contactId],
  );
  return {
    id: contactId,
    orgId: c.org_id,
    archived: c.archived === 1,
    canEdit: pools.some((p) => p.role !== null && EDIT.includes(p.role)),
    isPoolAdmin: pools.some((p) => p.role === 'admin'),
    pools: pools.map((p) => p.pool_id),
  };
}

export async function canCreateIn(db: LocalDbOps, poolId: string): Promise<boolean> {
  const role = await poolRole(db, poolId);
  return role !== null && EDIT.includes(role);
}

export async function readableContact(db: LocalDbOps, contactId: string): Promise<ContactAccess> {
  return (await contactAccess(db, contactId)) ?? fail('not_found');
}

/** Contact edits need editor or admin in a holding pool and an active contact. */
export async function editableContact(db: LocalDbOps, contactId: string): Promise<ContactAccess> {
  const a = await readableContact(db, contactId);
  if (!a.canEdit) fail('forbidden');
  if (a.archived) fail('contact_archived');
  return a;
}

/** Timeline and reminder writes need read access and an active contact. */
export async function activeContact(db: LocalDbOps, contactId: string): Promise<ContactAccess> {
  const a = await readableContact(db, contactId);
  if (a.archived) fail('contact_archived');
  return a;
}
