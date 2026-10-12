import type { LocalDbOps } from '@/db/local';
import { memberNames } from '@/contacts/people';
import { AdminError } from './errors';
import type { PoolRoleChoice, PoolRoleGrant } from './api';

export type OrgRoleName = 'owner' | 'admin' | 'member';
/** Roles an org owner or admin may invite with; owner is granted only by the global admin (§1.4). */
export type InviteRoleChoice = 'member' | 'admin';
export type InviteStatus = 'pending' | 'accepted' | 'declined' | 'expired' | 'revoked';

export interface InviteEntry {
  id: string;
  email: string;
  role: OrgRoleName;
  /** A lapsed pending invite already reads as expired (`list_invites`). */
  status: InviteStatus;
  poolRoles: PoolRoleGrant[];
  invitedBy: string | null;
  createdAt: string;
  expiresAt: string;
}

const ROLES: readonly OrgRoleName[] = ['owner', 'admin', 'member'];
const STATUSES: readonly InviteStatus[] = ['pending', 'accepted', 'declined', 'expired', 'revoked'];
const POOL_ROLES: readonly PoolRoleChoice[] = ['viewer', 'editor', 'admin'];

export function parseInvites(data: unknown): InviteEntry[] {
  if (!Array.isArray(data)) throw new AdminError('server');
  return data.map((value) => {
    const r = (value ?? {}) as Record<string, unknown>;
    const role = ROLES.find((x) => x === r.role);
    const status = STATUSES.find((x) => x === r.status);
    if (typeof r.id !== 'string' || typeof r.email !== 'string' || !role || !status) throw new AdminError('server');
    const grants = Array.isArray(r.pool_roles) ? (r.pool_roles as Record<string, unknown>[]) : [];
    return {
      id: r.id,
      email: r.email,
      role,
      status,
      poolRoles: grants.flatMap((g) => {
        const poolRole = POOL_ROLES.find((x) => x === g.role);
        return typeof g.pool_id === 'string' && poolRole ? [{ poolId: g.pool_id, role: poolRole }] : [];
      }),
      invitedBy: typeof r.invited_by === 'string' ? r.invited_by : null,
      createdAt: typeof r.created_at === 'string' ? r.created_at : '',
      expiresAt: typeof r.expires_at === 'string' ? r.expires_at : '',
    };
  });
}

export function inviteRoles(myRole: string | null): InviteRoleChoice[] {
  return myRole === 'owner' || myRole === 'admin' ? ['member', 'admin'] : [];
}

/**
 * What the invite list offers (UX only; the server checks again). Org-creator invites belong
 * to the global admin (§1.10), so org owners and admins can neither resend nor revoke them.
 */
export function inviteActions(invite: InviteEntry): { resend: boolean; revoke: boolean } {
  if (invite.role === 'owner') return { resend: false, revoke: false };
  return { resend: invite.status === 'pending' || invite.status === 'expired', revoke: invite.status === 'pending' };
}

export interface InviteForm {
  /** Active pools of the org, which an invite can pre-assign. */
  pools: { id: string; name: string }[];
  poolName: (id: string) => string;
  /** Names inviters like timeline authors. */
  name: (userId: string) => string;
}

export async function loadInviteForm(db: LocalDbOps, orgId: string, userId: string): Promise<InviteForm> {
  const [pools, name] = await Promise.all([
    db.query<{ id: string; name: string; archived: number }>(
      'SELECT id, name, archived FROM pools WHERE org_id = ? ORDER BY name COLLATE NOCASE, id',
      [orgId],
    ),
    memberNames(db, orgId, userId),
  ]);
  const names = new Map(pools.map((p) => [p.id, p.name]));
  return {
    pools: pools.filter((p) => p.archived === 0).map(({ id, name }) => ({ id, name })),
    poolName: (id) => names.get(id) ?? 'Removed pool',
    name,
  };
}
