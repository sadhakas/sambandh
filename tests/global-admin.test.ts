import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { adminClient, createUser } from './helpers/clients';
import { describeMatrix, FIXTURE_NAMES, fixtures } from './helpers/fixtures';

const ALL_BUT_GA = FIXTURE_NAMES.filter((n) => n !== 'globalAdmin');

describe('global admin linking', () => {
  it('links user_id only once the email is verified', async () => {
    const admin = adminClient();
    const email = `ga-${randomUUID()}@example.test`;
    await admin.from('global_admins').insert({ email });
    const { data, error } = await admin.auth.admin.createUser({ email, password: `pw-${randomUUID()}` });
    expect(error).toBeNull();
    const id = data.user!.id;
    const linked = async () =>
      (await admin.from('global_admins').select('user_id').eq('email', email).single()).data?.user_id;
    expect(await linked()).toBeNull();
    await admin.auth.admin.updateUserById(id, { email_confirm: true });
    expect(await linked()).toBe(id);
  });

  it('does not relink an already linked admin row', async () => {
    const admin = adminClient();
    const first = await createUser('ga1');
    await admin.from('global_admins').insert({ email: first.email, user_id: first.id });
    await admin.auth.admin.updateUserById(first.id, { email: first.email, user_metadata: { x: 1 } });
    const { data } = await admin.from('global_admins').select('user_id').eq('email', first.email).single();
    expect(data?.user_id).toBe(first.id);
  });
});

describe('global admin RPCs', () => {
  describeMatrix(
    'create_org',
    { ...Object.fromEntries(FIXTURE_NAMES.map((n) => [n, false])), globalAdmin: true } as never,
    async (c) => {
      const { error } = await c.rpc('create_org', { p_id: randomUUID(), p_name: 'Probe org' });
      return error === null;
    },
  );

  describeMatrix(
    'invite_org_creator',
    { ...Object.fromEntries(FIXTURE_NAMES.map((n) => [n, false])), globalAdmin: true } as never,
    async (c, fx) => {
      const { error } = await c.rpc('invite_org_creator', {
        p_id: randomUUID(),
        p_org_id: fx.orgB,
        p_email: `creator-${randomUUID()}@example.test`,
      });
      return error === null;
    },
  );

  // Each fixture tries to promote the org admin of org A; only the global admin may. Run last so
  // the successful promotion does not disturb the other cases.
  it('promote_to_owner: denies everyone but the global admin, then allows the global admin', async () => {
    const fx = await fixtures();
    const args = { p_org_id: fx.orgA, p_user_id: fx.users.orgAdmin.id };
    for (const who of ALL_BUT_GA) {
      const { error } = await fx.clients[who].rpc('promote_to_owner', args);
      expect(error, who).not.toBeNull();
    }
    const role = async () =>
      (await adminClient().from('org_members').select('role').eq('org_id', fx.orgA).eq('user_id', fx.users.orgAdmin.id).single())
        .data?.role;
    expect(await role()).toBe('admin');
    const { error } = await fx.clients.globalAdmin.rpc('promote_to_owner', args);
    expect(error).toBeNull();
    expect(await role()).toBe('owner');
  });

  it('create_org is idempotent on the client id and rejects reuse with another name', async () => {
    const fx = await fixtures();
    const id = randomUUID();
    expect((await fx.clients.globalAdmin.rpc('create_org', { p_id: id, p_name: 'Idem' })).error).toBeNull();
    expect((await fx.clients.globalAdmin.rpc('create_org', { p_id: id, p_name: 'Idem' })).error).toBeNull();
    const { count } = await adminClient().from('orgs').select('id', { count: 'exact', head: true }).eq('id', id);
    expect(count).toBe(1);
    expect((await fx.clients.globalAdmin.rpc('create_org', { p_id: id, p_name: 'Other' })).error).not.toBeNull();
    expect((await fx.clients.globalAdmin.rpc('create_org', { p_id: randomUUID(), p_name: '  ' })).error).not.toBeNull();
  });

  it('invite_org_creator lowercases, is idempotent, and rejects duplicates, members and unknown orgs', async () => {
    const fx = await fixtures();
    const ga = fx.clients.globalAdmin;
    const orgId = randomUUID();
    await ga.rpc('create_org', { p_id: orgId, p_name: 'Creator org' });
    const id = randomUUID();
    const email = `Creator-${randomUUID()}@Example.test`;
    expect((await ga.rpc('invite_org_creator', { p_id: id, p_org_id: orgId, p_email: email })).error).toBeNull();
    expect((await ga.rpc('invite_org_creator', { p_id: id, p_org_id: orgId, p_email: email })).error).toBeNull();
    const { data } = await adminClient().from('invites').select('email, role, status').eq('org_id', orgId);
    expect(data).toEqual([{ email: email.toLowerCase(), role: 'owner', status: 'pending' }]);
    const dup = await ga.rpc('invite_org_creator', { p_id: randomUUID(), p_org_id: orgId, p_email: email.toUpperCase() });
    expect(dup.error).not.toBeNull();
    const member = await ga.rpc('invite_org_creator', {
      p_id: randomUUID(),
      p_org_id: fx.orgA,
      p_email: fx.users.member.email,
    });
    expect(member.error).not.toBeNull();
    const noOrg = await ga.rpc('invite_org_creator', { p_id: randomUUID(), p_org_id: randomUUID(), p_email: 'x@example.test' });
    expect(noOrg.error).not.toBeNull();
    const bad = await ga.rpc('invite_org_creator', { p_id: randomUUID(), p_org_id: orgId, p_email: 'not-an-email' });
    expect(bad.error).not.toBeNull();
  });

  it('promote_to_owner rejects plain members and non-members', async () => {
    const fx = await fixtures();
    const ga = fx.clients.globalAdmin;
    expect((await ga.rpc('promote_to_owner', { p_org_id: fx.orgA, p_user_id: fx.users.member.id })).error).not.toBeNull();
    expect((await ga.rpc('promote_to_owner', { p_org_id: fx.orgA, p_user_id: fx.users.otherOrg.id })).error).not.toBeNull();
  });
});

describe('global_admin_orgs (console listing, §1.10)', () => {
  describeMatrix(
    'global_admin_orgs',
    { ...Object.fromEntries(FIXTURE_NAMES.map((n) => [n, false])), globalAdmin: true } as never,
    async (c) => {
      const { error } = await c.rpc('global_admin_orgs', { p_search: '', p_limit: 1 });
      return error === null;
    },
  );

  it('lists an org with its owners and admins and its creator invites, never plain members or pools', async () => {
    const fx = await fixtures();
    const ga = fx.clients.globalAdmin;
    const tag = randomUUID().slice(0, 8);
    const orgId = randomUUID();
    expect((await ga.rpc('create_org', { p_id: orgId, p_name: `Console ${tag}` })).error).toBeNull();
    const inviteId = randomUUID();
    const email = `creator-${tag}@example.test`;
    expect((await ga.rpc('invite_org_creator', { p_id: inviteId, p_org_id: orgId, p_email: email })).error).toBeNull();
    const [owner, admin, member] = await Promise.all([createUser('ga-o'), createUser('ga-a'), createUser('ga-m')]);
    const { error } = await adminClient().from('org_members').insert([
      { org_id: orgId, user_id: owner.id, role: 'owner' },
      { org_id: orgId, user_id: admin.id, role: 'admin' },
      { org_id: orgId, user_id: member.id, role: 'member' },
    ]);
    expect(error).toBeNull();
    const { data, error: listError } = await ga.rpc('global_admin_orgs', { p_search: tag, p_limit: 50 });
    expect(listError).toBeNull();
    expect(data).toHaveLength(1);
    const row = (data as Record<string, unknown>[])[0]!;
    expect(Object.keys(row).sort()).toEqual(['admins', 'created_at', 'creator_invites', 'id', 'name']);
    expect(row.id).toBe(orgId);
    expect(row.name).toBe(`Console ${tag}`);
    expect(row.admins).toEqual([
      { user_id: owner.id, email: owner.email, role: 'owner' },
      { user_id: admin.id, email: admin.email, role: 'admin' },
    ]);
    const invites = row.creator_invites as Record<string, unknown>[];
    expect(invites.map((i) => [i.id, i.email, i.status])).toEqual([[inviteId, email, 'pending']]);
  });

  it('reports a lapsed creator invite as expired, matches the name literally, and caps the page', async () => {
    const fx = await fixtures();
    const ga = fx.clients.globalAdmin;
    const tag = randomUUID().slice(0, 8);
    const orgId = randomUUID();
    await ga.rpc('create_org', { p_id: orgId, p_name: `100%_${tag}` });
    const inviteId = randomUUID();
    await ga.rpc('invite_org_creator', { p_id: inviteId, p_org_id: orgId, p_email: `late-${tag}@example.test` });
    await adminClient().from('invites').update({ expires_at: new Date(Date.now() - 1000).toISOString() }).eq('id', inviteId);
    const found = await ga.rpc('global_admin_orgs', { p_search: `0%_${tag}`, p_limit: 5 });
    expect((found.data as { creator_invites: { status: string }[] }[]).map((r) => r.creator_invites[0]?.status)).toEqual(['expired']);
    const literal = await ga.rpc('global_admin_orgs', { p_search: `1__%${tag}`, p_limit: 5 });
    expect(literal.data).toEqual([]);
    expect((await ga.rpc('global_admin_orgs', { p_search: '', p_limit: 2 })).data).toHaveLength(2);
    expect((await ga.rpc('global_admin_orgs', { p_search: '', p_limit: 201 })).error).not.toBeNull();
    expect((await ga.rpc('global_admin_orgs', { p_search: '', p_limit: 0 })).error).not.toBeNull();
  });
});

describe('global admin has no implicit org data access', () => {
  const tables = ['orgs', 'org_members', 'pools', 'pool_members', 'invites'] as const;
  for (const table of tables) {
    it(`reads no rows from ${table}`, async () => {
      const fx = await fixtures();
      const { data, error } = await fx.clients.globalAdmin.from(table).select('*');
      if (error) expect(error.code).toBe('42501');
      else expect(data).toEqual([]);
    });
  }

  it('cannot read orgs it just created, nor write to org tables directly', async () => {
    const fx = await fixtures();
    const ga = fx.clients.globalAdmin;
    const id = randomUUID();
    await ga.rpc('create_org', { p_id: id, p_name: 'Hidden' });
    const { data } = await ga.from('orgs').select('id').eq('id', id);
    expect(data ?? []).toEqual([]);
    expect((await ga.from('org_members').insert({ org_id: fx.orgA, user_id: fx.users.globalAdmin.id })).error).not.toBeNull();
    expect((await ga.from('pools').insert({ org_id: fx.orgA, name: 'x' })).error).not.toBeNull();
  });
});
