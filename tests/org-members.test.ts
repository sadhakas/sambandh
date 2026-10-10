import { describe, expect, it } from 'vitest';
import { adminClient, clientFor, createUser, type TestUser } from './helpers/clients';
import { fixtures } from './helpers/fixtures';

type Role = 'owner' | 'admin' | 'member';

async function addMember(orgId: string, role: Role = 'member', poolId?: string): Promise<TestUser> {
  const admin = adminClient();
  const user = await createUser('mem');
  const a = await admin.from('org_members').insert({ org_id: orgId, user_id: user.id, role });
  if (a.error) throw new Error(a.error.message);
  if (poolId) {
    const p = await admin.from('pool_members').insert({ pool_id: poolId, user_id: user.id, role: 'editor' });
    if (p.error) throw new Error(p.error.message);
  }
  return user;
}

const isMember = async (orgId: string, userId: string) =>
  ((await adminClient().from('org_members').select('user_id').eq('org_id', orgId).eq('user_id', userId)).data ?? []).length === 1;
const poolRows = async (userId: string) =>
  (await adminClient().from('pool_members').select('pool_id').eq('user_id', userId)).data ?? [];

describe('remove_org_member', () => {
  it('lets an owner remove a member, purging pool roles and recording a former member', async () => {
    const fx = await fixtures();
    const u = await addMember(fx.orgA, 'member', fx.poolA1);
    const { error } = await fx.clients.owner.rpc('remove_org_member', { p_org_id: fx.orgA, p_user_id: u.id });
    expect(error).toBeNull();
    expect(await isMember(fx.orgA, u.id)).toBe(false);
    expect(await poolRows(u.id)).toEqual([]);
    const former = await fx.clients.member.from('former_members').select('user_id, email').eq('user_id', u.id);
    expect(former.data).toEqual([{ user_id: u.id, email: u.email }]);
  });

  it('lets an admin remove a member but not an admin or owner', async () => {
    const fx = await fixtures();
    const m = await addMember(fx.orgA);
    const a = await addMember(fx.orgA, 'admin');
    expect((await fx.clients.orgAdmin.rpc('remove_org_member', { p_org_id: fx.orgA, p_user_id: a.id })).error?.code).toBe('42501');
    expect((await fx.clients.orgAdmin.rpc('remove_org_member', { p_org_id: fx.orgA, p_user_id: fx.users.owner.id })).error?.code).toBe('42501');
    expect(await isMember(fx.orgA, a.id)).toBe(true);
    expect((await fx.clients.orgAdmin.rpc('remove_org_member', { p_org_id: fx.orgA, p_user_id: m.id })).error).toBeNull();
    expect(await isMember(fx.orgA, m.id)).toBe(false);
  });

  it('lets an owner remove an admin', async () => {
    const fx = await fixtures();
    const a = await addMember(fx.orgA, 'admin');
    expect((await fx.clients.owner.rpc('remove_org_member', { p_org_id: fx.orgA, p_user_id: a.id })).error).toBeNull();
    expect(await isMember(fx.orgA, a.id)).toBe(false);
  });

  for (const who of ['globalAdmin', 'member', 'poolViewer', 'poolEditor', 'poolAdmin', 'otherOrg', 'invited', 'removed', 'anon'] as const) {
    it(`denies ${who}`, async () => {
      const fx = await fixtures();
      const u = await addMember(fx.orgA);
      const { error } = await fx.clients[who].rpc('remove_org_member', { p_org_id: fx.orgA, p_user_id: u.id });
      expect(error).not.toBeNull();
      expect(await isMember(fx.orgA, u.id)).toBe(true);
    });
  }

  it('rejects removing yourself and unknown members', async () => {
    const fx = await fixtures();
    expect((await fx.clients.owner.rpc('remove_org_member', { p_org_id: fx.orgA, p_user_id: fx.users.owner.id })).error?.code).toBe('22023');
    const stranger = await createUser('x');
    expect((await fx.clients.owner.rpc('remove_org_member', { p_org_id: fx.orgA, p_user_id: stranger.id })).error?.code).toBe('P0002');
  });

  it('cannot remove a member of another org', async () => {
    const fx = await fixtures();
    const { error } = await fx.clients.owner.rpc('remove_org_member', { p_org_id: fx.orgB, p_user_id: fx.users.otherOrg.id });
    expect(error?.code).toBe('42501');
    expect(await isMember(fx.orgB, fx.users.otherOrg.id)).toBe(true);
  });
});

describe('leave_org', () => {
  it('lets a member leave and drops their pool roles', async () => {
    const fx = await fixtures();
    const u = await addMember(fx.orgA, 'member', fx.poolA1);
    const c = await clientFor(u);
    expect((await c.rpc('leave_org', { p_org_id: fx.orgA })).error).toBeNull();
    expect(await isMember(fx.orgA, u.id)).toBe(false);
    expect(await poolRows(u.id)).toEqual([]);
    expect((await c.from('pools').select('id').eq('org_id', fx.orgA)).data).toEqual([]);
    expect((await c.from('former_members').select('user_id')).data).toEqual([]);
  });

  it('blocks the last owner from leaving, and allows it once another owner exists', async () => {
    const admin = adminClient();
    const org = (await admin.from('orgs').insert({ name: 'Solo' }).select('id').single()).data!.id as string;
    const o1 = await addMember(org, 'owner');
    const c1 = await clientFor(o1);
    expect((await c1.rpc('leave_org', { p_org_id: org })).error?.code).toBe('23514');
    expect(await isMember(org, o1.id)).toBe(true);
    const o2 = await addMember(org, 'owner');
    expect((await c1.rpc('leave_org', { p_org_id: org })).error).toBeNull();
    expect((await (await clientFor(o2)).rpc('leave_org', { p_org_id: org })).error?.code).toBe('23514');
  });

  it('blocks removing the last owner via remove_org_member', async () => {
    const admin = adminClient();
    const org = (await admin.from('orgs').insert({ name: 'Solo2' }).select('id').single()).data!.id as string;
    const o1 = await addMember(org, 'owner');
    const a = await addMember(org, 'admin');
    expect((await (await clientFor(a)).rpc('remove_org_member', { p_org_id: org, p_user_id: o1.id })).error?.code).toBe('42501');
    expect(await isMember(org, o1.id)).toBe(true);
  });

  for (const who of ['globalAdmin', 'otherOrg', 'invited', 'removed', 'anon'] as const) {
    it(`denies ${who} leaving an org they are not in`, async () => {
      const fx = await fixtures();
      const { error } = await fx.clients[who].rpc('leave_org', { p_org_id: fx.orgA });
      expect(error).not.toBeNull();
    });
  }
});

describe('several orgs, one email', () => {
  it('removal from one org leaves the other org and its pools untouched', async () => {
    const fx = await fixtures();
    const u = await addMember(fx.orgA, 'member', fx.poolA1);
    const admin = adminClient();
    await admin.from('org_members').insert({ org_id: fx.orgB, user_id: u.id, role: 'member' });
    await admin.from('pool_members').insert({ pool_id: fx.poolB1, user_id: u.id, role: 'viewer' });
    expect((await fx.clients.owner.rpc('remove_org_member', { p_org_id: fx.orgA, p_user_id: u.id })).error).toBeNull();
    expect(await isMember(fx.orgB, u.id)).toBe(true);
    expect((await poolRows(u.id)).map((r) => r.pool_id)).toEqual([fx.poolB1]);
    const c = await clientFor(u);
    expect((await c.from('pools').select('id')).data?.map((p) => p.id)).toEqual([fx.poolB1]);
    expect((await c.from('former_members').select('org_id')).data).toEqual([]);
  });

  it('keeps former-member records invisible to other orgs', async () => {
    const fx = await fixtures();
    const u = await addMember(fx.orgA);
    await fx.clients.owner.rpc('remove_org_member', { p_org_id: fx.orgA, p_user_id: u.id });
    expect((await fx.clients.otherOrg.from('former_members').select('user_id').eq('user_id', u.id)).data).toEqual([]);
    expect((await fx.clients.globalAdmin.from('former_members').select('user_id').eq('user_id', u.id)).data).toEqual([]);
    expect((await fx.clients.anon.from('former_members').select('user_id')).error).not.toBeNull();
  });

  it('denies direct writes to former_members', async () => {
    const fx = await fixtures();
    const r = await fx.clients.owner.from('former_members').insert({ org_id: fx.orgA, user_id: fx.users.owner.id, email: 'x@y.z' });
    expect(r.error).not.toBeNull();
  });
});

describe('member emails', () => {
  it('shows each member email, written by the database, to members of the same org only', async () => {
    const fx = await fixtures();
    const u = await addMember(fx.orgA, 'member', fx.poolA1);
    const read = async (c: typeof fx.clients.owner) =>
      (await c.from('org_members').select('user_id, email').eq('org_id', fx.orgA).eq('user_id', u.id)).data;
    expect(await read(fx.clients.poolViewer)).toEqual([{ user_id: u.id, email: u.email }]);
    expect(await read(fx.clients.owner)).toEqual([{ user_id: u.id, email: u.email }]);
    expect(await read(fx.clients.otherOrg)).toEqual([]);
    expect(await read(fx.clients.globalAdmin)).toEqual([]);
    expect((await fx.clients.anon.from('org_members').select('email')).error).not.toBeNull();
  });

  it('ignores a supplied email and follows a changed account email', async () => {
    const fx = await fixtures();
    const admin = adminClient();
    const u = await createUser('mail');
    const ins = await admin.from('org_members').insert({ org_id: fx.orgA, user_id: u.id, role: 'member', email: 'fake@example.test' });
    expect(ins.error).toBeNull();
    const email = async () =>
      (await admin.from('org_members').select('email').eq('org_id', fx.orgA).eq('user_id', u.id).single()).data?.email;
    expect(await email()).toBe(u.email);
    const next = `renamed-${u.id}@example.test`;
    expect((await admin.auth.admin.updateUserById(u.id, { email: next, email_confirm: true })).error).toBeNull();
    expect(await email()).toBe(next);
    expect((await fx.clients.owner.from('org_members').update({ email: 'x@y.z' }).eq('user_id', u.id)).error).not.toBeNull();
  });
});
