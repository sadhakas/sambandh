import type { SupabaseClient } from '@supabase/supabase-js';
import { contactBulkApi, type ContactBulkApi } from './bulkApi';
import { AdminError, adminError, messageCode, type AdminErrorCode } from './errors';
import { parseInvites, type InviteEntry, type InviteRoleChoice } from './invites';
import { checkName, orgSettingsApi, type OrgSettingsApi, type Rpc } from './settingsApi';

export type PoolRoleChoice = 'viewer' | 'editor' | 'admin';

export interface PoolRoleGrant {
  poolId: string;
  role: PoolRoleChoice;
}

export interface InviteRequest {
  orgId: string;
  emails: readonly string[];
  role: InviteRoleChoice;
  /** Pool roles the invitee gets on accepting (§1.7). */
  poolRoles: readonly PoolRoleGrant[];
}

export interface InviteResult {
  id: string;
  email: string;
  /** The link token, shown once; null when this email was refused. */
  token: string | null;
  error: AdminErrorCode | null;
}

export interface NewPool {
  id: string;
  orgId: string;
  name: string;
  description: string;
  color: string;
}

export interface PoolChanges {
  name?: string;
  description?: string;
  color?: string;
}

/**
 * Org administration (§1.4, §1.6, §1.7, §1.12, §2.2, §2.4). These are online RPCs, not
 * pushable mutations; the database decides who may call them.
 */
export interface AdminApi extends OrgSettingsApi, ContactBulkApi {
  listInvites(orgId: string): Promise<InviteEntry[]>;
  /** One invite per email, sent in batches; per-email refusals are results, not errors. */
  invite(request: InviteRequest): Promise<InviteResult[]>;
  /** Issues a new link (the old one stops working) and returns its token. */
  resendInvite(inviteId: string): Promise<string>;
  revokeInvite(inviteId: string): Promise<void>;
  removeMember(orgId: string, userId: string): Promise<void>;
  leaveOrg(orgId: string): Promise<void>;
  createPool(pool: NewPool): Promise<void>;
  updatePool(poolId: string, changes: PoolChanges): Promise<void>;
  setPoolArchived(poolId: string, archived: boolean): Promise<void>;
  setPoolMember(poolId: string, userId: string, role: PoolRoleChoice): Promise<void>;
  removePoolMember(poolId: string, userId: string): Promise<void>;
  /** This account's full name (§1.13); null until one is set. */
  profileName(): Promise<string | null>;
  setProfileName(fullName: string): Promise<void>;
  /** Moves contacts from one pool of the org to another (Appendix A); returns how many moved. */
  moveContacts(contactIds: readonly string[], fromPool: string, toPool: string): Promise<number>;
  /** Permanently erases an archived contact (§3.3); org owners only. */
  purgeContact(contactId: string): Promise<void>;
}

/** `create_invites` takes at most this many emails per call. */
export const INVITE_BATCH = 200;

export function supabaseAdmin(client: SupabaseClient): AdminApi {
  const rpc: Rpc = async (fn, args) => {
    let res: Awaited<ReturnType<typeof client.rpc>>;
    try {
      res = await client.rpc(fn, args);
    } catch {
      throw new AdminError('offline');
    }
    if (res.error) throw adminError(res.error);
    return res.data;
  };

  async function inviteBatch(req: InviteRequest, emails: readonly string[]): Promise<InviteResult[]> {
    const items = emails.map((email) => ({ id: crypto.randomUUID(), email }));
    const data = await rpc('create_invites', {
      p_org_id: req.orgId,
      p_role: req.role,
      p_items: items,
      p_pool_roles: req.poolRoles.map((g) => ({ pool_id: g.poolId, role: g.role })),
    });
    if (!Array.isArray(data) || data.length !== items.length) throw new AdminError('server');
    return items.map((item, i) => {
      const row = data[i] as { token?: unknown; error?: unknown };
      const token = typeof row.token === 'string' ? row.token : null;
      const error = typeof row.error === 'string' ? (messageCode(row.error) ?? 'server') : token ? null : 'server';
      return { id: item.id, email: item.email, token: error ? null : token, error };
    });
  }

  return {
    ...orgSettingsApi(rpc),
    ...contactBulkApi(rpc),
    async listInvites(orgId) {
      return parseInvites(await rpc('list_invites', { p_org_id: orgId }));
    },
    async invite(req) {
      const results: InviteResult[] = [];
      for (let i = 0; i < req.emails.length; i += INVITE_BATCH) {
        results.push(...(await inviteBatch(req, req.emails.slice(i, i + INVITE_BATCH))));
      }
      return results;
    },
    async resendInvite(inviteId) {
      const token = await rpc('resend_invite', { p_invite_id: inviteId });
      if (typeof token !== 'string') throw new AdminError('server');
      return token;
    },
    async revokeInvite(inviteId) {
      await rpc('revoke_invite', { p_invite_id: inviteId });
    },
    async removeMember(orgId, userId) {
      await rpc('remove_org_member', { p_org_id: orgId, p_user_id: userId });
    },
    async leaveOrg(orgId) {
      await rpc('leave_org', { p_org_id: orgId });
    },
    async createPool(pool) {
      await rpc('create_pool', {
        p_id: pool.id,
        p_org_id: pool.orgId,
        p_name: checkName(pool.name),
        p_description: pool.description,
        p_color: pool.color,
      });
    },
    async updatePool(poolId, changes) {
      await rpc('update_pool', {
        p_pool_id: poolId,
        p_name: checkName(changes.name) ?? null,
        p_description: changes.description ?? null,
        p_color: changes.color ?? null,
      });
    },
    async setPoolArchived(poolId, archived) {
      await rpc('set_pool_archived', { p_pool_id: poolId, p_archived: archived });
    },
    async setPoolMember(poolId, userId, role) {
      await rpc('set_pool_member', { p_pool_id: poolId, p_user_id: userId, p_role: role });
    },
    async removePoolMember(poolId, userId) {
      await rpc('remove_pool_member', { p_pool_id: poolId, p_user_id: userId });
    },
    async profileName() {
      const res = await Promise.resolve(client.from('profiles').select('full_name').maybeSingle()).catch(() => null);
      if (!res) throw new AdminError('offline');
      if (res.error) throw adminError(res.error);
      const name = (res.data as { full_name?: unknown } | null)?.full_name;
      return typeof name === 'string' ? name : null;
    },
    async setProfileName(fullName) {
      await rpc('set_my_profile', { p_full_name: fullName });
    },
    async moveContacts(contactIds, fromPool, toPool) {
      const moved = await rpc('move_contacts', { p_contact_ids: [...contactIds], p_from_pool: fromPool, p_to_pool: toPool });
      return typeof moved === 'number' ? moved : 0;
    },
    async purgeContact(contactId) {
      await rpc('purge_contact', { p_contact_id: contactId });
    },
  };
}
