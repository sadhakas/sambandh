import type { LocalDb } from '@/db/local';

export type PoolRoleName = 'viewer' | 'editor' | 'admin';

export interface PoolEntry {
  id: string;
  name: string;
  color: string | null;
  role: PoolRoleName;
  /** Held through the org owner or admin role (§2.5). */
  implicit: boolean;
  /** "admin (org)" for an implicit role (§2.3). */
  label: string;
}

export interface OrgEntry {
  id: string;
  name: string;
  /** This account's org role; null until the membership rows arrived. */
  role: string | null;
  /** Pools this account holds a role on, by name. Archived pools are left out. */
  pools: PoolEntry[];
}

export function roleLabel(role: string, implicit: boolean): string {
  return implicit ? `${role} (org)` : role;
}

/** The account's orgs and the pools it can switch to, read from the local db. */
export async function loadOrgs(db: LocalDb, userId: string): Promise<OrgEntry[]> {
  const orgs = await db.query<{ id: string; name: string; role: string | null }>(
    `SELECT o.id, o.name, m.role FROM orgs o
     LEFT JOIN org_members m ON m.org_id = o.id AND m.user_id = ?
     ORDER BY o.name COLLATE NOCASE, o.id`,
    [userId],
  );
  const pools = await db.query<{
    id: string;
    org_id: string;
    name: string | null;
    color: string | null;
    role: PoolRoleName;
    implicit: number;
  }>(
    `SELECT r.pool_id AS id, r.org_id, p.name, p.color, r.role, r.implicit FROM my_pool_roles r
     LEFT JOIN pools p ON p.id = r.pool_id
     WHERE coalesce(p.archived, 0) = 0
     ORDER BY p.name COLLATE NOCASE, r.pool_id`,
  );
  return orgs.map((o) => ({
    ...o,
    pools: pools
      .filter((p) => p.org_id === o.id)
      .map((p) => ({
        id: p.id,
        name: p.name ?? 'Pool',
        color: p.color,
        role: p.role,
        implicit: p.implicit === 1,
        label: roleLabel(p.role, p.implicit === 1),
      })),
  }));
}
