import type { SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { adminClient, clientFor, createUser, type TestUser } from '../../tests/helpers/clients';
import { AdminError, supabaseAdmin } from '@/admin';
import { supabasePlatform, type PlatformApi, type PlatformOrg } from '@/platform';

function must<T extends { error: { message: string } | null }>(r: T): T {
  if (r.error) throw new Error(r.error.message);
  return r;
}

/** A global admin made with the service role (fixture seeding only); every call below uses the anon key. */
async function globalAdmin(): Promise<{ user: TestUser; api: PlatformApi }> {
  const user = await createUser('pf-ga');
  must(await adminClient().from('global_admins').insert({ email: user.email, user_id: user.id }));
  return { user, api: supabasePlatform(await clientFor(user)) };
}

async function accept(client: SupabaseClient, token: string): Promise<void> {
  must(await client.rpc('accept_invite', { p_token: token }));
}

describe('global admin console against the backend', () => {
  let ga: PlatformApi;
  let stranger: PlatformApi;
  const tag = randomUUID().slice(0, 8);

  beforeAll(async () => {
    ga = (await globalAdmin()).api;
    stranger = supabasePlatform(await clientFor(await createUser('pf-stranger')));
  });

  const find = async (orgId: string): Promise<PlatformOrg | undefined> => (await ga.listOrgs(tag)).find((o) => o.id === orgId);

  it('knows who the global admin is; everyone else is refused the console', async () => {
    expect(await ga.isGlobalAdmin()).toBe(true);
    expect(await stranger.isGlobalAdmin()).toBe(false);
    await expect(stranger.listOrgs('')).rejects.toEqual(new AdminError('forbidden'));
    await expect(stranger.createOrg(randomUUID(), 'Nope')).rejects.toEqual(new AdminError('forbidden'));
  });

  it('creates an org, invites its creator who becomes owner, then promotes an org admin to owner', async () => {
    const orgId = randomUUID();
    await ga.createOrg(orgId, `Seva ${tag}`);
    await ga.createOrg(orgId, `Seva ${tag}`);
    await expect(ga.createOrg(orgId, `Other ${tag}`)).rejects.toEqual(new AdminError('id_in_use'));
    expect(await find(orgId)).toMatchObject({ name: `Seva ${tag}`, admins: [], creatorInvites: [] });

    const creator = await createUser('pf-creator');
    const inviteId = randomUUID();
    const token = await ga.inviteCreator(inviteId, orgId, creator.email);
    expect((await find(orgId))?.creatorInvites).toMatchObject([{ id: inviteId, email: creator.email, status: 'pending' }]);
    const creatorClient = await clientFor(creator);
    await accept(creatorClient, token);
    let org = await find(orgId);
    expect(org?.admins).toEqual([{ userId: creator.id, email: creator.email, role: 'owner' }]);
    expect(org?.creatorInvites[0]?.status).toBe('accepted');
    await expect(ga.resendInvite(inviteId)).rejects.toEqual(new AdminError('cannot_resend'));

    const [admin, member] = await Promise.all([createUser('pf-admin'), createUser('pf-member')]);
    const ownerApi = supabaseAdmin(creatorClient);
    const [adminInvite] = await ownerApi.invite({ orgId, emails: [admin.email], role: 'admin', poolRoles: [] });
    const [memberInvite] = await ownerApi.invite({ orgId, emails: [member.email], role: 'member', poolRoles: [] });
    await accept(await clientFor(admin), adminInvite!.token!);
    await accept(await clientFor(member), memberInvite!.token!);
    org = await find(orgId);
    expect(org?.admins.map((a) => [a.email, a.role])).toEqual([
      [creator.email, 'owner'],
      [admin.email, 'admin'],
    ]);
    await expect(ga.promoteOwner(orgId, member.id)).rejects.toEqual(new AdminError('not_promotable'));
    await expect(ga.promoteOwner(orgId, randomUUID())).rejects.toEqual(new AdminError('not_found'));
    await ga.promoteOwner(orgId, admin.id);
    expect((await find(orgId))?.admins.map((a) => a.role)).toEqual(['owner', 'owner']);
  });

  it('resends a creator invite with a new link, refuses a second pending one, and revokes', async () => {
    const orgId = randomUUID();
    await ga.createOrg(orgId, `Kendra ${tag}`);
    const email = `pf-late-${tag}@example.test`;
    const inviteId = randomUUID();
    const first = await ga.inviteCreator(inviteId, orgId, email);
    // A retry of the same invite (lost answer) gives a fresh link for the same invite.
    const retried = await ga.inviteCreator(inviteId, orgId, email);
    const resent = await ga.resendInvite(inviteId);
    expect(new Set([first, retried, resent]).size).toBe(3);
    await expect(ga.inviteCreator(randomUUID(), orgId, email)).rejects.toEqual(new AdminError('pending_invite'));
    await expect(ga.inviteCreator(randomUUID(), randomUUID(), email)).rejects.toEqual(new AdminError('org_not_found'));
    await ga.revokeInvite(inviteId);
    expect((await find(orgId))?.creatorInvites.map((i) => i.status)).toEqual(['revoked']);
    await expect(ga.resendInvite(inviteId)).rejects.toEqual(new AdminError('cannot_resend'));
  });
});
