import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { adminClient, clientFor, createUser, type TestUser } from './helpers/clients';
import { describeMatrix, FIXTURE_NAMES, fixtures, type FixtureName } from './helpers/fixtures';

interface Sent {
  id: string;
  token: string;
  user: TestUser;
}

/** Creates a fresh user and a pending invite to org A for that user's email, via the owner's RPC. */
async function inviteNewUser(args: Record<string, unknown> = {}): Promise<Sent> {
  const fx = await fixtures();
  const user = await createUser('acc');
  const id = randomUUID();
  const { data, error } = await fx.clients.owner.rpc('create_invite', {
    p_id: id,
    p_org_id: fx.orgA,
    p_email: user.email,
    p_role: 'member',
    ...args,
  });
  if (error) throw new Error(error.message);
  return { id, token: data as string, user };
}

const status = async (id: string) =>
  (await adminClient().from('invites').select('status').eq('id', id).single()).data?.status as string;
const isMember = async (orgId: string, userId: string) =>
  ((await adminClient().from('org_members').select('role').eq('org_id', orgId).eq('user_id', userId)).data ?? []).length === 1;

describe('get_invite', () => {
  it('shows inviter, org and role, and does not consume the token', async () => {
    const fx = await fixtures();
    const s = await inviteNewUser({ p_role: 'admin' });
    const c = await clientFor(s.user);
    for (let i = 0; i < 2; i++) {
      const { data, error } = await c.rpc('get_invite', { p_token: s.token });
      expect(error).toBeNull();
      expect(data).toMatchObject({
        state: 'pending',
        org_id: fx.orgA,
        org_name: 'Fixture A',
        role: 'admin',
        inviter_email: fx.users.owner.email,
        creates_org: false,
      });
    }
    expect(await status(s.id)).toBe('pending');
    expect((await c.rpc('accept_invite', { p_token: s.token })).error).toBeNull();
  });

  it('reports not_found for an unknown token', async () => {
    const fx = await fixtures();
    const { data, error } = await fx.clients.member.rpc('get_invite', { p_token: 'nope' });
    expect(error).toBeNull();
    expect(data).toEqual({ state: 'not_found' });
  });

  it('reports wrong_email without leaking org or inviter', async () => {
    const fx = await fixtures();
    const s = await inviteNewUser();
    const { data } = await fx.clients.member.rpc('get_invite', { p_token: s.token });
    expect(data).toEqual({ state: 'wrong_email', invited_email: s.user.email });
  });

  it('reports expired, used, declined and revoked', async () => {
    const fx = await fixtures();
    const expired = await inviteNewUser();
    await adminClient()
      .from('invites')
      .update({ expires_at: new Date(Date.now() - 1000).toISOString() })
      .eq('id', expired.id);
    const used = await inviteNewUser();
    const declined = await inviteNewUser();
    const revoked = await inviteNewUser();
    const uc = await clientFor(used.user);
    await uc.rpc('accept_invite', { p_token: used.token });
    const dc = await clientFor(declined.user);
    await dc.rpc('decline_invite', { p_token: declined.token });
    await fx.clients.owner.rpc('revoke_invite', { p_invite_id: revoked.id });

    const state = async (s: Sent) =>
      ((await (await clientFor(s.user)).rpc('get_invite', { p_token: s.token })).data as { state: string }).state;
    expect(await state(expired)).toBe('expired');
    expect(await state(used)).toBe('used');
    expect(await state(declined)).toBe('declined');
    expect(await state(revoked)).toBe('not_found');
  });

  it('reports a resent invite old link as not_found', async () => {
    const fx = await fixtures();
    const s = await inviteNewUser();
    const { data: fresh } = await fx.clients.owner.rpc('resend_invite', { p_invite_id: s.id });
    const c = await clientFor(s.user);
    expect(((await c.rpc('get_invite', { p_token: s.token })).data as { state: string }).state).toBe('not_found');
    expect(((await c.rpc('get_invite', { p_token: fresh as string })).data as { state: string }).state).toBe('pending');
  });

  it('reports unverified_email for a session whose email is not confirmed', async () => {
    const s = await inviteNewUser();
    const c = await clientFor(s.user);
    // Fixture mutation only: the auth API cannot un-verify an email, and a live session survives it.
    execFileSync('psql', [
      process.env.DATABASE_URL!,
      '-qc',
      `update auth.users set email_confirmed_at = null where id = '${s.user.id}'`,
    ]);
    const { data } = await c.rpc('get_invite', { p_token: s.token });
    expect((data as { state: string }).state).toBe('unverified_email');
    expect((await c.rpc('accept_invite', { p_token: s.token })).error?.message).toContain('invite_unverified_email');
    expect(await status(s.id)).toBe('pending');
  });

  describeMatrix('get_invite callable', Object.fromEntries(FIXTURE_NAMES.map((n) => [n, n !== 'anon'])) as Record<FixtureName, boolean>, async (c) => {
    const { error } = await c.rpc('get_invite', { p_token: 'x' });
    return error === null;
  });
});

describe('accept_invite', () => {
  it('adds the member with the invited role and pre-assigned pool roles, consuming the invite', async () => {
    const fx = await fixtures();
    const s = await inviteNewUser({
      p_role: 'admin',
      p_pool_roles: [{ pool_id: fx.poolA1, role: 'editor' }],
    });
    const c = await clientFor(s.user);
    const { data, error } = await c.rpc('accept_invite', { p_token: s.token });
    expect(error).toBeNull();
    expect(data).toBe(fx.orgA);
    const m = await adminClient().from('org_members').select('role').eq('org_id', fx.orgA).eq('user_id', s.user.id).single();
    expect(m.data?.role).toBe('admin');
    const pm = await adminClient().from('pool_members').select('role').eq('pool_id', fx.poolA1).eq('user_id', s.user.id).single();
    expect(pm.data?.role).toBe('editor');
    expect(await status(s.id)).toBe('accepted');
    const { data: orgs } = await c.from('orgs').select('id');
    expect(orgs?.map((o) => o.id)).toEqual([fx.orgA]);
  });

  it('rejects reuse of the token', async () => {
    const s = await inviteNewUser();
    const c = await clientFor(s.user);
    expect((await c.rpc('accept_invite', { p_token: s.token })).error).toBeNull();
    const again = await c.rpc('accept_invite', { p_token: s.token });
    expect(again.error?.message).toContain('invite_used');
    const { count } = await adminClient()
      .from('org_members')
      .select('user_id', { count: 'exact', head: true })
      .eq('user_id', s.user.id);
    expect(count).toBe(1);
  });

  it('rejects the wrong account and leaves the invite pending', async () => {
    const fx = await fixtures();
    const s = await inviteNewUser();
    const { error } = await fx.clients.otherOrg.rpc('accept_invite', { p_token: s.token });
    expect(error?.message).toContain('invite_wrong_email');
    expect(await isMember(fx.orgA, fx.users.otherOrg.id)).toBe(false);
    expect(await status(s.id)).toBe('pending');
  });

  it('rejects anon', async () => {
    const fx = await fixtures();
    const s = await inviteNewUser();
    const { error } = await fx.clients.anon.rpc('accept_invite', { p_token: s.token });
    expect(error).not.toBeNull();
    expect(await status(s.id)).toBe('pending');
  });

  it('rejects an expired invite', async () => {
    const s = await inviteNewUser();
    await adminClient()
      .from('invites')
      .update({ expires_at: new Date(Date.now() - 1000).toISOString() })
      .eq('id', s.id);
    const c = await clientFor(s.user);
    expect((await c.rpc('accept_invite', { p_token: s.token })).error?.message).toContain('invite_expired');
    expect(await isMember((await fixtures()).orgA, s.user.id)).toBe(false);
  });

  it('rejects a declined, revoked and unknown token', async () => {
    const fx = await fixtures();
    const d = await inviteNewUser();
    const dc = await clientFor(d.user);
    expect((await dc.rpc('decline_invite', { p_token: d.token })).error).toBeNull();
    expect((await dc.rpc('accept_invite', { p_token: d.token })).error?.message).toContain('invite_declined');
    const r = await inviteNewUser();
    await fx.clients.owner.rpc('revoke_invite', { p_invite_id: r.id });
    const rc = await clientFor(r.user);
    expect((await rc.rpc('accept_invite', { p_token: r.token })).error?.message).toContain('invite_not_found');
    expect((await rc.rpc('accept_invite', { p_token: 'bogus' })).error?.message).toContain('invite_not_found');
  });

  it('old link is dead after resend; new link works', async () => {
    const fx = await fixtures();
    const s = await inviteNewUser();
    const { data: fresh } = await fx.clients.owner.rpc('resend_invite', { p_invite_id: s.id });
    const c = await clientFor(s.user);
    expect((await c.rpc('accept_invite', { p_token: s.token })).error?.message).toContain('invite_not_found');
    expect((await c.rpc('accept_invite', { p_token: fresh as string })).error).toBeNull();
  });

  it('a resent lapsed invite can be accepted', async () => {
    const fx = await fixtures();
    const s = await inviteNewUser();
    await adminClient()
      .from('invites')
      .update({ expires_at: new Date(Date.now() - 1000).toISOString() })
      .eq('id', s.id);
    const { data: fresh } = await fx.clients.owner.rpc('resend_invite', { p_invite_id: s.id });
    const c = await clientFor(s.user);
    expect((await c.rpc('accept_invite', { p_token: fresh as string })).error).toBeNull();
  });

  it('same email can join several orgs (1.5)', async () => {
    const fx = await fixtures();
    const s = await inviteNewUser();
    const id2 = randomUUID();
    const second = await fx.clients.otherOrg.rpc('create_invite', {
      p_id: id2,
      p_org_id: fx.orgB,
      p_email: s.user.email,
      p_role: 'member',
    });
    const c = await clientFor(s.user);
    expect((await c.rpc('accept_invite', { p_token: s.token })).error).toBeNull();
    expect((await c.rpc('accept_invite', { p_token: second.data as string })).error).toBeNull();
    const { data } = await c.from('orgs').select('id');
    expect(data?.map((o) => o.id).sort()).toEqual([fx.orgA, fx.orgB].sort());
  });

  it('concurrent accepts apply once', async () => {
    const s = await inviteNewUser();
    const c = await clientFor(s.user);
    const results = await Promise.all([1, 2, 3].map(() => c.rpc('accept_invite', { p_token: s.token })));
    expect(results.filter((r) => r.error === null)).toHaveLength(1);
  });

  it('org-creator invite makes the accepter the first owner', async () => {
    const fx = await fixtures();
    const orgId = randomUUID();
    expect((await fx.clients.globalAdmin.rpc('create_org', { p_id: orgId, p_name: 'Fresh Org' })).error).toBeNull();
    const user = await createUser('creator');
    const inviteId = randomUUID();
    expect(
      (await fx.clients.globalAdmin.rpc('invite_org_creator', { p_id: inviteId, p_org_id: orgId, p_email: user.email })).error,
    ).toBeNull();
    const { data: token, error } = await fx.clients.globalAdmin.rpc('resend_invite', { p_invite_id: inviteId });
    expect(error).toBeNull();
    const c = await clientFor(user);
    const info = await c.rpc('get_invite', { p_token: token as string });
    expect(info.data).toMatchObject({ state: 'pending', role: 'owner', creates_org: true });
    expect((await c.rpc('accept_invite', { p_token: token as string })).error).toBeNull();
    const m = await adminClient().from('org_members').select('role').eq('org_id', orgId);
    expect(m.data).toEqual([{ role: 'owner' }]);
  });
});

describe('decline_invite', () => {
  it('declines without creating membership, and does not allow accept afterwards', async () => {
    const fx = await fixtures();
    const s = await inviteNewUser();
    const c = await clientFor(s.user);
    expect((await c.rpc('decline_invite', { p_token: s.token })).error).toBeNull();
    expect(await status(s.id)).toBe('declined');
    expect(await isMember(fx.orgA, s.user.id)).toBe(false);
    expect((await c.rpc('decline_invite', { p_token: s.token })).error?.message).toContain('invite_declined');
  });

  it('rejects wrong account, anon and used invites', async () => {
    const fx = await fixtures();
    const s = await inviteNewUser();
    expect((await fx.clients.member.rpc('decline_invite', { p_token: s.token })).error?.message).toContain('invite_wrong_email');
    expect((await fx.clients.anon.rpc('decline_invite', { p_token: s.token })).error).not.toBeNull();
    expect(await status(s.id)).toBe('pending');
    const c = await clientFor(s.user);
    await c.rpc('accept_invite', { p_token: s.token });
    expect((await c.rpc('decline_invite', { p_token: s.token })).error?.message).toContain('invite_used');
    expect(await status(s.id)).toBe('accepted');
  });
});

describe('last owner protection', () => {
  async function org(owners: number) {
    const admin = adminClient();
    const { data: o } = await admin.from('orgs').insert({ name: 'Guard' }).select('id').single();
    const orgId = o!.id as string;
    const users = [];
    for (let i = 0; i < owners; i++) {
      const u = await createUser('own');
      users.push(u);
      await admin.from('org_members').insert({ org_id: orgId, user_id: u.id, role: 'owner' });
    }
    return { orgId, users, admin };
  }

  it('blocks removing or demoting the sole owner', async () => {
    const { orgId, users, admin } = await org(1);
    const del = await admin.from('org_members').delete().eq('org_id', orgId).eq('user_id', users[0]!.id);
    expect(del.error?.message).toContain('last owner');
    const demote = await admin.from('org_members').update({ role: 'admin' }).eq('org_id', orgId).eq('user_id', users[0]!.id);
    expect(demote.error?.message).toContain('last owner');
    const { data } = await admin.from('org_members').select('role').eq('org_id', orgId);
    expect(data).toEqual([{ role: 'owner' }]);
  });

  it('allows removing or demoting an owner when another remains, then blocks the survivor', async () => {
    const { orgId, users, admin } = await org(2);
    expect((await admin.from('org_members').update({ role: 'admin' }).eq('org_id', orgId).eq('user_id', users[0]!.id)).error).toBeNull();
    expect((await admin.from('org_members').delete().eq('org_id', orgId).eq('user_id', users[1]!.id)).error).not.toBeNull();
    expect((await admin.from('org_members').update({ role: 'owner' }).eq('org_id', orgId).eq('user_id', users[0]!.id)).error).toBeNull();
    expect((await admin.from('org_members').delete().eq('org_id', orgId).eq('user_id', users[1]!.id)).error).toBeNull();
  });

  it('does not block deleting the whole org, and non-owners are unaffected', async () => {
    const { orgId, admin } = await org(1);
    const u = await createUser('adm');
    await admin.from('org_members').insert({ org_id: orgId, user_id: u.id, role: 'admin' });
    expect((await admin.from('org_members').delete().eq('org_id', orgId).eq('user_id', u.id)).error).toBeNull();
    expect((await admin.from('orgs').delete().eq('id', orgId)).error).toBeNull();
  });

  it('clients cannot write org_members at all', async () => {
    const fx = await fixtures();
    const del = await fx.clients.owner.from('org_members').delete().eq('org_id', fx.orgA).eq('user_id', fx.users.owner.id);
    expect(del.error ?? (del.count === 0 ? null : 'deleted')).not.toBe('deleted');
    expect(await isMember(fx.orgA, fx.users.owner.id)).toBe(true);
  });
});
