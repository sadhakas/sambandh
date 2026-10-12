import type { SupabaseClient } from '@supabase/supabase-js';
import { AdminError, adminError } from '@/admin';
import { parsePlatformOrgs, type PlatformOrg } from './orgs';

/** Orgs per page of the console list; the server allows at most 200. */
export const ORG_PAGE = 50;

/**
 * The global admin console (§1.3, §1.10): online RPCs, each gated by the database to the
 * global admin. The global admin has no org data on the device, so nothing here is synced.
 */
export interface PlatformApi {
  isGlobalAdmin(): Promise<boolean>;
  /** Newest first; `search` matches part of the org name literally. */
  listOrgs(search: string, limit?: number): Promise<PlatformOrg[]>;
  /** Retry-safe on the client id while the name stays the same. */
  createOrg(id: string, name: string): Promise<void>;
  /** Creates the owner-role invite and returns its link token (invites are not emailed). */
  inviteCreator(id: string, orgId: string, email: string): Promise<string>;
  /** Issues a new link (the old one stops working) and returns its token. */
  resendInvite(inviteId: string): Promise<string>;
  revokeInvite(inviteId: string): Promise<void>;
  /** Org admins only; an owner already is one. */
  promoteOwner(orgId: string, userId: string): Promise<void>;
}

export function supabasePlatform(client: SupabaseClient): PlatformApi {
  const rpc = async (fn: string, args?: Record<string, unknown>): Promise<unknown> => {
    let res: Awaited<ReturnType<typeof client.rpc>>;
    try {
      res = await client.rpc(fn, args);
    } catch {
      throw new AdminError('offline');
    }
    if (res.error) throw adminError(res.error);
    return res.data;
  };
  const token = (data: unknown): string => {
    if (typeof data !== 'string') throw new AdminError('server');
    return data;
  };

  return {
    async isGlobalAdmin() {
      return (await rpc('is_global_admin')) === true;
    },
    async listOrgs(search, limit = ORG_PAGE) {
      return parsePlatformOrgs(await rpc('global_admin_orgs', { p_search: search.trim(), p_limit: limit }));
    },
    async createOrg(id, name) {
      if (!name.trim()) throw new AdminError('invalid_name');
      await rpc('create_org', { p_id: id, p_name: name.trim() });
    },
    async inviteCreator(id, orgId, email) {
      await rpc('invite_org_creator', { p_id: id, p_org_id: orgId, p_email: email.trim() });
      // The creator invite starts without a link; asking for one is what makes it usable.
      return token(await rpc('resend_invite', { p_invite_id: id }));
    },
    async resendInvite(inviteId) {
      return token(await rpc('resend_invite', { p_invite_id: inviteId }));
    },
    async revokeInvite(inviteId) {
      await rpc('revoke_invite', { p_invite_id: inviteId });
    },
    async promoteOwner(orgId, userId) {
      await rpc('promote_to_owner', { p_org_id: orgId, p_user_id: userId });
    },
  };
}
