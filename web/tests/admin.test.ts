import type { SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { adminClient, clientFor, createUser, type TestUser } from '../../tests/helpers/clients';
import { AdminError, loadMembers, loadPoolAdmin, loadPools, supabaseAdmin, type AdminApi } from '@/admin';
import { memoryDriver } from '@/db/local/memory';
import { migrateLocalSchema } from '@/db/schema';
import { PullEngine, supabaseTransport } from '@/sync';

function must<T extends { error: { message: string } | null }>(r: T): T {
  if (r.error) throw new Error(r.error.message);
  return r;
}

interface World {
  org: string;
  pool: string;
  users: Record<'owner' | 'admin' | 'poolAdmin' | 'member', TestUser>;
  clients: Record<'owner' | 'admin' | 'poolAdmin' | 'member', SupabaseClient>;
  api: Record<'owner' | 'admin' | 'poolAdmin' | 'member', AdminApi>;
}

/** One org: an owner, an org admin, a plain member who is admin of pool Students, and a plain member. */
async function world(): Promise<World> {
  const service = adminClient();
  const [owner, admin, poolAdmin, member] = await Promise.all([
    createUser('adm-owner'),
    createUser('adm-admin'),
    createUser('adm-pooladmin'),
    createUser('adm-member'),
  ]);
  const org = (must(await service.from('orgs').insert({ name: `Admin ${randomUUID().slice(0, 8)}` }).select('id').single()).data as {
    id: string;
  }).id;
  must(
    await service.from('org_members').insert([
      { org_id: org, user_id: owner.id, role: 'owner' },
      { org_id: org, user_id: admin.id, role: 'admin' },
      { org_id: org, user_id: poolAdmin.id, role: 'member' },
      { org_id: org, user_id: member.id, role: 'member' },
    ]),
  );
  const users = { owner, admin, poolAdmin, member };
  const entries = await Promise.all(Object.entries(users).map(async ([k, u]) => [k, await clientFor(u)] as const));
  const clients = Object.fromEntries(entries) as World['clients'];
  const api = Object.fromEntries(entries.map(([k, c]) => [k, supabaseAdmin(c)])) as World['api'];
  const pool = randomUUID();
  await api.owner.createPool({ id: pool, orgId: org, name: 'Students', description: 'School', color: '#ff0000' });
  await api.owner.setPoolMember(pool, poolAdmin.id, 'admin');
  return { org, pool, users, clients, api };
}

async function device(client: SupabaseClient) {
  const db = await memoryDriver().open(`admin-${randomUUID()}`);
  await migrateLocalSchema(db);
  const pull = new PullEngine({ db, transport: supabaseTransport(client, { clientVersion: '0.0.0' }) });
  return { db, pull };
}

describe('org admin against the backend', () => {
  let w: World;
  beforeAll(async () => {
    w = await world();
  });

  it('invites a pasted list with a role and pre-assigned pool, reporting each refused email, then lists, resends and revokes', async () => {
    const fresh = `adm-new-${randomUUID()}@example.test`;
    const results = await w.api.owner.invite({
      orgId: w.org,
      emails: [fresh, w.users.member.email, 'not-an-email'],
      role: 'admin',
      poolRoles: [{ poolId: w.pool, role: 'editor' }],
    });
    expect(results.map((r) => [r.email, r.error, typeof r.token])).toEqual([
      [fresh, null, 'string'],
      [w.users.member.email, 'already_member', 'object'],
      ['not-an-email', 'invalid_email', 'object'],
    ]);
    const again = await w.api.admin.invite({ orgId: w.org, emails: [fresh], role: 'member', poolRoles: [] });
    expect(again[0]!.error).toBe('pending_invite');

    const listed = await w.api.admin.listInvites(w.org);
    const invite = listed.find((i) => i.email === fresh)!;
    expect(invite).toMatchObject({ id: results[0]!.id, role: 'admin', status: 'pending', invitedBy: w.users.owner.id });
    expect(invite.poolRoles).toEqual([{ poolId: w.pool, role: 'editor' }]);

    const token = await w.api.admin.resendInvite(invite.id);
    expect(token).not.toBe(results[0]!.token);
    await w.api.admin.revokeInvite(invite.id);
    expect((await w.api.owner.listInvites(w.org)).find((i) => i.id === invite.id)!.status).toBe('revoked');
    await expect(w.api.owner.resendInvite(invite.id)).rejects.toEqual(new AdminError('cannot_resend'));
  });

  it('the database refuses invites and removals beyond the caller role (§1.4)', async () => {
    await expect(w.api.member.listInvites(w.org)).rejects.toEqual(new AdminError('forbidden'));
    await expect(w.api.poolAdmin.invite({ orgId: w.org, emails: ['x@example.test'], role: 'member', poolRoles: [] })).rejects.toEqual(
      new AdminError('forbidden'),
    );
    await expect(w.api.admin.invite({ orgId: w.org, emails: ['x@example.test'], role: 'owner' as 'admin', poolRoles: [] })).rejects.toEqual(
      new AdminError('role_not_allowed'),
    );
    await expect(w.api.admin.removeMember(w.org, w.users.owner.id)).rejects.toEqual(new AdminError('forbidden'));
    await expect(w.api.owner.leaveOrg(w.org)).rejects.toEqual(new AdminError('last_owner'));
  });

  it('pool admins manage members of their pool, org admins manage pools, and the device sees each change after a pull', async () => {
    const poolAdminDevice = await device(w.clients.poolAdmin);
    await poolAdminDevice.pull.sync();
    expect((await loadPools(poolAdminDevice.db, w.org, w.users.poolAdmin.id)).pools.map((p) => p.name)).toEqual(['Students']);
    const before = await loadPoolAdmin(poolAdminDevice.db, w.pool, w.users.poolAdmin.id);
    expect(before!.manageMembers).toBe(true);
    expect(before!.editSettings).toBe(false);
    expect(before!.candidates.map((c) => c.userId)).toEqual([w.users.member.id]);

    await w.api.poolAdmin.setPoolMember(w.pool, w.users.member.id, 'viewer');
    await w.api.poolAdmin.setPoolMember(w.pool, w.users.member.id, 'editor');
    await poolAdminDevice.pull.sync();
    const after = await loadPoolAdmin(poolAdminDevice.db, w.pool, w.users.poolAdmin.id);
    expect(after!.members.map((m) => [m.userId, m.role])).toContainEqual([w.users.member.id, 'editor']);
    expect(after!.candidates).toEqual([]);

    await expect(w.api.poolAdmin.updatePool(w.pool, { name: 'Pupils' })).rejects.toEqual(new AdminError('forbidden'));
    await w.api.admin.updatePool(w.pool, { name: 'Pupils', description: 'Class 5', color: '#00ff00' });
    await w.api.poolAdmin.removePoolMember(w.pool, w.users.member.id);
    await poolAdminDevice.pull.sync();
    const renamed = await loadPoolAdmin(poolAdminDevice.db, w.pool, w.users.poolAdmin.id);
    expect(renamed!.pool).toMatchObject({ name: 'Pupils', description: 'Class 5', color: '#00ff00' });
    expect(renamed!.members.map((m) => m.userId)).not.toContain(w.users.member.id);

    await w.api.admin.setPoolArchived(w.pool, true);
    await expect(w.api.poolAdmin.setPoolMember(w.pool, w.users.member.id, 'viewer')).rejects.toEqual(new AdminError('pool_archived'));
    await w.api.admin.setPoolArchived(w.pool, false);
    const stranger = await createUser('adm-stranger');
    await expect(w.api.poolAdmin.setPoolMember(w.pool, stranger.id, 'viewer')).rejects.toEqual(new AdminError('not_org_member'));
  });

  it('an org admin removes a plain member, and the removed member is gone from the owner device after a pull', async () => {
    const extra = await createUser('adm-extra');
    must(await adminClient().from('org_members').insert({ org_id: w.org, user_id: extra.id, role: 'member' }));
    const ownerDevice = await device(w.clients.owner);
    await ownerDevice.pull.sync();
    expect((await loadMembers(ownerDevice.db, w.org, w.users.owner.id)).members.map((m) => m.userId)).toContain(extra.id);
    await w.api.admin.removeMember(w.org, extra.id);
    await expect(w.api.admin.removeMember(w.org, extra.id)).rejects.toEqual(new AdminError('not_found'));
    await ownerDevice.pull.sync();
    const { members, owners, myRole } = await loadMembers(ownerDevice.db, w.org, w.users.owner.id);
    expect(members.map((m) => m.userId)).not.toContain(extra.id);
    expect(owners).toBe(1);
    expect(myRole).toBe('owner');
  });

  it('creating a pool again with the same id changes nothing', async () => {
    const id = randomUUID();
    await w.api.owner.createPool({ id, orgId: w.org, name: 'Volunteers', description: '', color: '#123456' });
    await w.api.owner.createPool({ id, orgId: w.org, name: 'Volunteers', description: '', color: '#123456' });
    const ownerDevice = await device(w.clients.owner);
    await ownerDevice.pull.sync();
    expect((await loadPools(ownerDevice.db, w.org, w.users.owner.id)).pools.filter((p) => p.id === id)).toHaveLength(1);
  });
});
