import type { LocalDbOps } from '@/db/local';
import type { PoolRoleChoice } from './api';
import type { OrgRoleName } from './invites';

export interface MemberEntry {
  userId: string;
  email: string;
  role: OrgRoleName;
  you: boolean;
  /** Explicit pool roles this device knows (every pool for org owners and admins). */
  pools: { poolId: string; name: string; role: PoolRoleChoice; archived: boolean }[];
}

export interface MemberList {
  myRole: OrgRoleName | null;
  owners: number;
  members: MemberEntry[];
}

const ROLE_ORDER = "CASE m.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END";

/** The org's members by role, then email (§1.4); org members read the whole list (T02). */
export async function loadMembers(db: LocalDbOps, orgId: string, userId: string): Promise<MemberList> {
  const [rows, grants] = await Promise.all([
    db.query<{ user_id: string; email: string; role: OrgRoleName }>(
      `SELECT m.user_id, CASE WHEN coalesce(m.full_name, '') <> '' THEN m.full_name || ' (' || m.email || ')' ELSE m.email END AS email, m.role FROM org_members m WHERE m.org_id = ?
       ORDER BY ${ROLE_ORDER}, m.email COLLATE NOCASE, m.user_id`,
      [orgId],
    ),
    db.query<{ user_id: string; pool_id: string; name: string; role: PoolRoleChoice; archived: number }>(
      `SELECT pm.user_id, pm.pool_id, p.name, pm.role, p.archived FROM pool_members pm
       JOIN pools p ON p.id = pm.pool_id WHERE p.org_id = ?
       ORDER BY p.name COLLATE NOCASE, p.id`,
      [orgId],
    ),
  ]);
  return {
    myRole: rows.find((r) => r.user_id === userId)?.role ?? null,
    owners: rows.filter((r) => r.role === 'owner').length,
    members: rows.map((r) => ({
      userId: r.user_id,
      email: r.email,
      role: r.role,
      you: r.user_id === userId,
      pools: grants
        .filter((g) => g.user_id === r.user_id)
        .map((g) => ({ poolId: g.pool_id, name: g.name, role: g.role, archived: g.archived === 1 })),
    })),
  };
}

/**
 * Owners remove anyone else, admins only plain members; leaving goes through `canLeaveOrg`
 * (§1.4, §1.12; `remove_org_member`). UX only: the database decides.
 */
export function canRemoveMember(myRole: OrgRoleName | null, owners: number, target: MemberEntry): boolean {
  if (target.you) return false;
  if (myRole === 'owner') return target.role !== 'owner' || owners > 1;
  return myRole === 'admin' && target.role === 'member';
}

/** The last owner of an org cannot leave it (§1.4). */
export function canLeaveOrg(myRole: OrgRoleName | null, owners: number): boolean {
  return myRole !== null && (myRole !== 'owner' || owners > 1);
}
