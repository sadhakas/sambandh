import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { adminClient } from './helpers/clients';
import { describeMatrix, FIXTURE_NAMES, fixtures, type FixtureName } from './helpers/fixtures';

const email = (p = 'inv') => `${p}-${randomUUID()}@example.test`;
const only = (...allowed: FixtureName[]) =>
  Object.fromEntries(FIXTURE_NAMES.map((n) => [n, allowed.includes(n)])) as Record<FixtureName, boolean>;

async function invite(who: FixtureName, args: Record<string, unknown> = {}) {
  const fx = await fixtures();
  const params = { p_id: randomUUID(), p_org_id: fx.orgA, p_email: email(), p_role: 'member', ...args };
  const res = await fx.clients[who].rpc('create_invite', params);
  return { ...res, id: params.p_id as string, email: params.p_email as string };
}

const row = async (id: string) =>
  (await adminClient().from('invites').select('*').eq('id', id).single()).data as Record<string, unknown>;

describe('create_invite: role matrix', () => {
  describeMatrix('member invite in org A', only('owner', 'orgAdmin'), async (c, fx) => {
    const { error } = await c.rpc('create_invite', {
      p_id: randomUUID(),
      p_org_id: fx.orgA,
      p_email: email(),
      p_role: 'member',
    });
    return error === null;
  });

  describeMatrix('admin invite in org A', only('owner', 'orgAdmin'), async (c, fx) => {
    const { error } = await c.rpc('create_invite', {
      p_id: randomUUID(),
      p_org_id: fx.orgA,
      p_email: email(),
      p_role: 'admin',
    });
    return error === null;
  });

  describeMatrix('owner invite is never allowed', only(), async (c, fx) => {
    const { error } = await c.rpc('create_invite', {
      p_id: randomUUID(),
      p_org_id: fx.orgA,
      p_email: email(),
      p_role: 'owner',
    });
    return error === null;
  });

  describeMatrix('cross-org: org B owner may not invite into org A', only(), async (c, fx, who) => {
    if (who === 'otherOrg') {
      const { error } = await c.rpc('create_invite', {
        p_id: randomUUID(),
        p_org_id: fx.orgA,
        p_email: email(),
        p_role: 'member',
      });
      return error === null;
    }
    return false;
  });

  it('stores lowercased email, a hash (not the token), inviter, 7-day expiry', async () => {
    const fx = await fixtures();
    const mixed = `  Mixed-${randomUUID()}@Example.TEST `;
    const res = await invite('owner', { p_email: mixed });
    expect(res.error).toBeNull();
    const token = res.data as string;
    const r = await row(res.id);
    expect(r.email).toBe(mixed.trim().toLowerCase());
    expect(r.status).toBe('pending');
    expect(r.invited_by).toBe(fx.users.owner.id);
    expect(JSON.stringify(r)).not.toContain(token);
    const days = (Date.parse(r.expires_at as string) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(6.9);
    expect(days).toBeLessThanOrEqual(7);
  });

  it('is idempotent on the client id; reuse with other arguments is rejected', async () => {
    const first = await invite('orgAdmin');
    expect(first.error).toBeNull();
    const fx = await fixtures();
    const again = await fx.clients.orgAdmin.rpc('create_invite', {
      p_id: first.id,
      p_org_id: fx.orgA,
      p_email: first.email,
      p_role: 'member',
    });
    expect(again.error).toBeNull();
    const { count } = await adminClient().from('invites').select('id', { count: 'exact', head: true }).eq('id', first.id);
    expect(count).toBe(1);
    const other = await fx.clients.orgAdmin.rpc('create_invite', {
      p_id: first.id,
      p_org_id: fx.orgA,
      p_email: email(),
      p_role: 'member',
    });
    expect(other.error).not.toBeNull();
  });

  it('rejects an existing member (any case) and a duplicate pending invite', async () => {
    const fx = await fixtures();
    const m = await invite('owner', { p_email: fx.users.member.email.toUpperCase() });
    expect(m.error).not.toBeNull();
    const first = await invite('owner');
    expect(first.error).toBeNull();
    const dup = await invite('orgAdmin', { p_email: first.email.toUpperCase() });
    expect(dup.error).not.toBeNull();
  });

  it('allows the same email in a different org (1.5)', async () => {
    const fx = await fixtures();
    const e = email();
    expect((await invite('owner', { p_email: e })).error).toBeNull();
    const { error } = await fx.clients.otherOrg.rpc('create_invite', {
      p_id: randomUUID(),
      p_org_id: fx.orgB,
      p_email: e,
      p_role: 'member',
    });
    expect(error).toBeNull();
  });

  it('allows a new invite once the earlier pending one has lapsed', async () => {
    const first = await invite('owner');
    await adminClient()
      .from('invites')
      .update({ expires_at: new Date(Date.now() - 1000).toISOString() })
      .eq('id', first.id);
    const second = await invite('owner', { p_email: first.email });
    expect(second.error).toBeNull();
    expect((await row(first.id)).status).toBe('expired');
  });

  it('rejects malformed emails', async () => {
    expect((await invite('owner', { p_email: 'not-an-email' })).error).not.toBeNull();
  });

  it('pre-assigns pool roles, validates them against the org', async () => {
    const fx = await fixtures();
    const ok = await invite('orgAdmin', {
      p_pool_roles: [
        { pool_id: fx.poolA1, role: 'editor' },
        { pool_id: fx.poolA2, role: 'viewer' },
      ],
    });
    expect(ok.error).toBeNull();
    expect((await row(ok.id)).pool_roles).toEqual([
      { pool_id: fx.poolA1, role: 'editor' },
      { pool_id: fx.poolA2, role: 'viewer' },
    ]);
    const foreign = await invite('orgAdmin', { p_pool_roles: [{ pool_id: fx.poolB1, role: 'viewer' }] });
    expect(foreign.error).not.toBeNull();
    const badRole = await invite('orgAdmin', { p_pool_roles: [{ pool_id: fx.poolA1, role: 'owner' }] });
    expect(badRole.error).not.toBeNull();
    const notArray = await invite('orgAdmin', { p_pool_roles: { pool_id: fx.poolA1 } });
    expect(notArray.error).not.toBeNull();
  });
});

describe('create_invites (bulk)', () => {
  it('creates many, reports per-item failures, is retry-safe', async () => {
    const fx = await fixtures();
    const good = [1, 2, 3].map(() => ({ id: randomUUID(), email: email('bulk') }));
    const items = [
      ...good,
      { id: randomUUID(), email: fx.users.member.email },
      { id: randomUUID(), email: 'bad' },
      { id: randomUUID(), email: good[0]!.email.toUpperCase() },
    ];
    const args = { p_org_id: fx.orgA, p_role: 'member', p_items: items };
    const res = await fx.clients.owner.rpc('create_invites', args);
    expect(res.error).toBeNull();
    const out = res.data as { id: string; email: string; token: string | null; error: string | null }[];
    expect(out).toHaveLength(6);
    expect(out.slice(0, 3).every((r) => r.token && !r.error)).toBe(true);
    expect(out.slice(3).every((r) => !r.token && r.error)).toBe(true);

    const retry = await fx.clients.owner.rpc('create_invites', args);
    const again = retry.data as typeof out;
    expect(again.slice(0, 3).every((r) => r.token && !r.error)).toBe(true);
    const { count } = await adminClient()
      .from('invites')
      .select('id', { count: 'exact', head: true })
      .in('id', good.map((g) => g.id));
    expect(count).toBe(3);
  });

  describeMatrix('role matrix', only('owner', 'orgAdmin'), async (c, fx) => {
    const { error } = await c.rpc('create_invites', {
      p_org_id: fx.orgA,
      p_role: 'member',
      p_items: [{ id: randomUUID(), email: email('bulk') }],
    });
    return error === null;
  });

  it('rejects owner role and non-array input', async () => {
    const fx = await fixtures();
    const item = [{ id: randomUUID(), email: email() }];
    expect((await fx.clients.owner.rpc('create_invites', { p_org_id: fx.orgA, p_role: 'owner', p_items: item })).error).not.toBeNull();
    expect((await fx.clients.owner.rpc('create_invites', { p_org_id: fx.orgA, p_role: 'member', p_items: {} })).error).not.toBeNull();
  });
});

describe('resend_invite', () => {
  describeMatrix('role matrix', only('owner', 'orgAdmin'), async (c, fx) => {
    const id = randomUUID();
    await adminClient().from('invites').insert({ id, org_id: fx.orgA, email: email('rs') });
    const { error } = await c.rpc('resend_invite', { p_invite_id: id });
    return error === null;
  });

  it('issues a new token, invalidates the old one, resets expiry', async () => {
    const created = await invite('owner');
    const oldHash = (await row(created.id)).token_hash;
    await adminClient()
      .from('invites')
      .update({ expires_at: new Date(Date.now() + 3600_000).toISOString() })
      .eq('id', created.id);
    const fx = await fixtures();
    const res = await fx.clients.orgAdmin.rpc('resend_invite', { p_invite_id: created.id });
    expect(res.error).toBeNull();
    expect(res.data).not.toBe(created.data);
    const r = await row(created.id);
    expect(r.token_hash).not.toEqual(oldHash);
    expect(Date.parse(r.expires_at as string) - Date.now()).toBeGreaterThan(6.9 * 86_400_000);
  });

  it('revives an expired invite but not revoked, declined or accepted ones', async () => {
    const fx = await fixtures();
    const admin = adminClient();
    const make = async (status: string) => {
      const id = randomUUID();
      await admin.from('invites').insert({ id, org_id: fx.orgA, email: email('st'), status });
      return id;
    };
    const expired = await make('expired');
    expect((await fx.clients.owner.rpc('resend_invite', { p_invite_id: expired })).error).toBeNull();
    expect((await row(expired)).status).toBe('pending');
    for (const s of ['revoked', 'declined', 'accepted']) {
      const id = await make(s);
      expect((await fx.clients.owner.rpc('resend_invite', { p_invite_id: id })).error, s).not.toBeNull();
    }
  });

  it('cannot resend an invite of another org, or an unknown one', async () => {
    const fx = await fixtures();
    const created = await invite('owner');
    expect((await fx.clients.otherOrg.rpc('resend_invite', { p_invite_id: created.id })).error).not.toBeNull();
    expect((await fx.clients.owner.rpc('resend_invite', { p_invite_id: randomUUID() })).error).not.toBeNull();
  });

  it('org-creator (owner) invites: only the global admin may resend or revoke', async () => {
    const fx = await fixtures();
    const id = randomUUID();
    const r = await fx.clients.globalAdmin.rpc('invite_org_creator', { p_id: id, p_org_id: fx.orgA, p_email: email('oc') });
    expect(r.error).toBeNull();
    for (const who of ['owner', 'orgAdmin', 'member', 'otherOrg'] as const) {
      expect((await fx.clients[who].rpc('resend_invite', { p_invite_id: id })).error, who).not.toBeNull();
      expect((await fx.clients[who].rpc('revoke_invite', { p_invite_id: id })).error, who).not.toBeNull();
    }
    expect((await fx.clients.globalAdmin.rpc('resend_invite', { p_invite_id: id })).error).toBeNull();
    expect((await fx.clients.globalAdmin.rpc('revoke_invite', { p_invite_id: id })).error).toBeNull();
    expect((await row(id)).status).toBe('revoked');
  });

  it('rejects when the invitee has meanwhile become a member', async () => {
    const fx = await fixtures();
    const created = await invite('owner', { p_email: fx.users.otherOrg.email });
    expect(created.error).toBeNull();
    await adminClient().from('org_members').insert({ org_id: fx.orgA, user_id: fx.users.otherOrg.id });
    expect((await fx.clients.owner.rpc('resend_invite', { p_invite_id: created.id })).error).not.toBeNull();
    await adminClient().from('org_members').delete().eq('org_id', fx.orgA).eq('user_id', fx.users.otherOrg.id);
  });
});

describe('revoke_invite', () => {
  describeMatrix('role matrix', only('owner', 'orgAdmin'), async (c, fx) => {
    const id = randomUUID();
    await adminClient().from('invites').insert({ id, org_id: fx.orgA, email: email('rv') });
    const { error } = await c.rpc('revoke_invite', { p_invite_id: id });
    return error === null;
  });

  it('revokes a pending invite, clears the token, is idempotent, and closes signup', async () => {
    const fx = await fixtures();
    const created = await invite('owner');
    expect((await fx.clients.owner.rpc('revoke_invite', { p_invite_id: created.id })).error).toBeNull();
    const r = await row(created.id);
    expect(r.status).toBe('revoked');
    expect(r.token_hash).toBeNull();
    expect((await fx.clients.owner.rpc('revoke_invite', { p_invite_id: created.id })).error).toBeNull();
    const hook = await adminClient().rpc('before_user_created_hook', { event: { user: { email: created.email } } });
    expect(JSON.stringify(hook.data)).toContain('error');
  });

  it('refuses accepted and declined invites; frees the slot for a new invite', async () => {
    const fx = await fixtures();
    const admin = adminClient();
    for (const s of ['accepted', 'declined']) {
      const id = randomUUID();
      await admin.from('invites').insert({ id, org_id: fx.orgA, email: email('rv'), status: s });
      expect((await fx.clients.owner.rpc('revoke_invite', { p_invite_id: id })).error, s).not.toBeNull();
    }
    const created = await invite('owner');
    await fx.clients.owner.rpc('revoke_invite', { p_invite_id: created.id });
    expect((await invite('owner', { p_email: created.email })).error).toBeNull();
  });

  it('cannot revoke across orgs', async () => {
    const fx = await fixtures();
    const created = await invite('owner');
    expect((await fx.clients.otherOrg.rpc('revoke_invite', { p_invite_id: created.id })).error).not.toBeNull();
    expect((await row(created.id)).status).toBe('pending');
  });
});

describe('list_invites', () => {
  describeMatrix('org A list', only('owner', 'orgAdmin'), async (c, fx) => {
    const { error } = await c.rpc('list_invites', { p_org_id: fx.orgA });
    return error === null;
  });

  it('lists only the requested org, shows lapsed pending invites as expired, hides token data', async () => {
    const fx = await fixtures();
    const a = await invite('owner');
    const lapsed = await invite('owner');
    await adminClient()
      .from('invites')
      .update({ expires_at: new Date(Date.now() - 1000).toISOString() })
      .eq('id', lapsed.id);
    await fx.clients.otherOrg.rpc('create_invite', {
      p_id: randomUUID(),
      p_org_id: fx.orgB,
      p_email: email('b'),
      p_role: 'member',
    });
    const { data, error } = await fx.clients.orgAdmin.rpc('list_invites', { p_org_id: fx.orgA });
    expect(error).toBeNull();
    const list = data as { id: string; status: string }[];
    expect(list.find((i) => i.id === a.id)?.status).toBe('pending');
    expect(list.find((i) => i.id === lapsed.id)?.status).toBe('expired');
    expect(JSON.stringify(list)).not.toContain('token');
    const orgB = await adminClient().from('invites').select('id').eq('org_id', fx.orgB);
    const bIds = new Set((orgB.data ?? []).map((r) => r.id as string));
    expect(list.some((i) => bIds.has(i.id))).toBe(false);
  });

  it('is not readable directly from the table by anyone', async () => {
    const fx = await fixtures();
    for (const who of FIXTURE_NAMES) {
      const { data } = await fx.clients[who].from('invites').select('id');
      expect(data ?? [], who).toHaveLength(0);
    }
  });
});

describe('anon', () => {
  it('cannot call any invite RPC', async () => {
    const fx = await fixtures();
    const c = fx.clients.anon;
    const calls = [
      c.rpc('create_invite', { p_id: randomUUID(), p_org_id: fx.orgA, p_email: email(), p_role: 'member' }),
      c.rpc('create_invites', { p_org_id: fx.orgA, p_role: 'member', p_items: [] }),
      c.rpc('resend_invite', { p_invite_id: randomUUID() }),
      c.rpc('revoke_invite', { p_invite_id: randomUUID() }),
      c.rpc('list_invites', { p_org_id: fx.orgA }),
    ];
    for (const r of await Promise.all(calls)) expect(r.error).not.toBeNull();
  });
});
