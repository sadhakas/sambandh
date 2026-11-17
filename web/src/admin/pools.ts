import type { LocalDbOps } from '@/db/local';
import type { PoolRoleChoice } from './api';
import type { OrgRoleName } from './invites';

export interface PoolSummary {
  id: string;
  name: string;
  description: string;
  color: string;
  archived: boolean;
  /** Explicit members this device knows. */
  members: number;
  myRole: PoolRoleChoice | null;
}

export interface PoolList {
  /** Org owners and admins manage every pool (§2.4); pool admins only the pools they administer. */
  manageAll: boolean;
  pools: PoolSummary[];
}

export async function orgRole(db: LocalDbOps, orgId: string, userId: string): Promise<OrgRoleName | null> {
  const [row] = await db.query<{ role: OrgRoleName }>('SELECT role FROM org_members WHERE org_id = ? AND user_id = ?', [orgId, userId]);
  return row?.role ?? null;
}

export const isOrgAdmin = (role: OrgRoleName | null) => role === 'owner' || role === 'admin';

/** Pools this account can manage, active first, by name. */
export async function loadPools(db: LocalDbOps, orgId: string, userId: string): Promise<PoolList> {
  const manageAll = isOrgAdmin(await orgRole(db, orgId, userId));
  const rows = await db.query<Omit<PoolSummary, 'archived'> & { archived: number }>(
    `SELECT p.id, p.name, p.description, p.color, p.archived, r.role AS myRole,
       (SELECT count(*) FROM pool_members pm WHERE pm.pool_id = p.id) AS members
     FROM pools p LEFT JOIN my_pool_roles r ON r.pool_id = p.id
     WHERE p.org_id = ? AND (? OR r.role = 'admin')
     ORDER BY p.archived, p.name COLLATE NOCASE, p.id`,
    [orgId, manageAll ? 1 : 0],
  );
  return { manageAll, pools: rows.map((r) => ({ ...r, archived: r.archived === 1 })) };
}

export interface PoolMemberEntry {
  userId: string;
  email: string;
  role: PoolRoleChoice;
  orgRole: OrgRoleName | null;
}

export interface PoolAdmin {
  pool: { id: string; orgId: string; name: string; description: string; color: string; archived: boolean };
  /** Name, description, colour and archive: org owners and admins (§2.4, §2.6). */
  editSettings: boolean;
  /** Add, remove and set roles: pool admins, explicit or implicit (§1.4, §2.2); not on an archived pool. */
  manageMembers: boolean;
  members: PoolMemberEntry[];
  /** Org owners and admins, admins of every pool through their org role (§2.5). */
  implicit: { userId: string; email: string; role: OrgRoleName }[];
  /** Plain org members not yet in the pool. */
  candidates: { userId: string; email: string }[];
}

/** A pool and its members, or null when the pool is not on this device or the account holds no role on it. */
export async function loadPoolAdmin(db: LocalDbOps, poolId: string, userId: string): Promise<PoolAdmin | null> {
  const [pool] = await db.query<{ id: string; org_id: string; name: string; description: string; color: string; archived: number }>(
    'SELECT id, org_id, name, description, color, archived FROM pools WHERE id = ?',
    [poolId],
  );
  if (!pool) return null;
  const [mine] = await db.query<{ role: PoolRoleChoice }>('SELECT role FROM my_pool_roles WHERE pool_id = ?', [poolId]);
  if (!mine) return null;
  const myOrgRole = await orgRole(db, pool.org_id, userId);
  const [members, orgMembers] = await Promise.all([
    db.query<{ user_id: string; email: string | null; role: PoolRoleChoice; org_role: OrgRoleName | null }>(
      `SELECT pm.user_id, CASE WHEN coalesce(m.full_name, '') <> '' THEN m.full_name || ' (' || m.email || ')' ELSE m.email END AS email, pm.role, m.role AS org_role FROM pool_members pm
       LEFT JOIN org_members m ON m.org_id = ? AND m.user_id = pm.user_id
       WHERE pm.pool_id = ? ORDER BY m.email COLLATE NOCASE, pm.user_id`,
      [pool.org_id, poolId],
    ),
    db.query<{ user_id: string; email: string; role: OrgRoleName }>(
      `SELECT m.user_id, CASE WHEN coalesce(m.full_name, '') <> '' THEN m.full_name || ' (' || m.email || ')' ELSE m.email END AS email, m.role FROM org_members m WHERE m.org_id = ?
       ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, m.email COLLATE NOCASE, m.user_id`,
      [pool.org_id],
    ),
  ]);
  const inPool = new Set(members.map((m) => m.user_id));
  return {
    pool: {
      id: pool.id,
      orgId: pool.org_id,
      name: pool.name,
      description: pool.description,
      color: pool.color,
      archived: pool.archived === 1,
    },
    editSettings: isOrgAdmin(myOrgRole),
    manageMembers: mine.role === 'admin' && pool.archived === 0,
    members: members.map((m) => ({ userId: m.user_id, email: m.email ?? 'Unknown member', role: m.role, orgRole: m.org_role })),
    implicit: orgMembers.filter((m) => isOrgAdmin(m.role)).map((m) => ({ userId: m.user_id, email: m.email, role: m.role })),
    candidates: orgMembers.filter((m) => m.role === 'member' && !inPool.has(m.user_id)).map((m) => ({ userId: m.user_id, email: m.email })),
  };
}
