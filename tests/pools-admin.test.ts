import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { adminClient, createUser } from './helpers/clients';
import { describeMatrix, fixtures } from './helpers/fixtures';

const poolRow = async (id: string) =>
  (await adminClient().from('pools').select('*').eq('id', id).maybeSingle()).data;
const poolRole = async (poolId: string, userId: string) =>
  (await adminClient().from('pool_members').select('role').eq('pool_id', poolId).eq('user_id', userId).maybeSingle()).data?.role ?? null;

async function newPool(orgId: string): Promise<string> {
  const id = randomUUID();
  const { error } = await adminClient().from('pools').insert({ id, org_id: orgId, name: 'tmp' });
  if (error) throw new Error(error.message);
  return id;
}

describe('create_pool', () => {
  describeMatrix(
    'create_pool in org A',
    { globalAdmin: false, owner: true, orgAdmin: true, member: false, poolViewer: false, poolEditor: false, poolAdmin: false, otherOrg: false, invited: false, removed: false, anon: false },
    async (client, fx) => {
      const id = randomUUID();
      const { error } = await client.rpc('create_pool', { p_id: id, p_org_id: fx.orgA, p_name: 'New' });
      const created = (await poolRow(id)) !== null;
      expect(created).toBe(error === null);
      return error === null;
    },
  );

  it('is idempotent on the client id and rejects an id owned by another org', async () => {
    const fx = await fixtures();
    const id = randomUUID();
    const args = { p_id: id, p_org_id: fx.orgA, p_name: 'Once', p_description: 'd', p_color: '#112233' };
    expect((await fx.clients.owner.rpc('create_pool', args)).error).toBeNull();
    expect((await fx.clients.owner.rpc('create_pool', args)).error).toBeNull();
    const rows = (await adminClient().from('pools').select('id').eq('id', id)).data ?? [];
    expect(rows).toHaveLength(1);
    expect(await poolRow(id)).toMatchObject({ name: 'Once', description: 'd', color: '#112233', archived: false });
    const steal = await fx.clients.otherOrg.rpc('create_pool', { ...args, p_org_id: fx.orgB });
    expect(steal.error?.code).toBe('42501');
  });

  it('rejects a blank name', async () => {
    const fx = await fixtures();
    const { error } = await fx.clients.owner.rpc('create_pool', { p_id: randomUUID(), p_org_id: fx.orgA, p_name: '  ' });
    expect(error).not.toBeNull();
  });
});

describe('update_pool', () => {
  describeMatrix(
    'update_pool in org A',
    { globalAdmin: false, owner: true, orgAdmin: true, member: false, poolViewer: false, poolEditor: false, poolAdmin: false, otherOrg: false, invited: false, removed: false, anon: false },
    async (client, fx, who) => {
      const id = await newPool(fx.orgA);
      const name = `renamed-${who}`;
      const { error } = await client.rpc('update_pool', { p_pool_id: id, p_name: name, p_color: '#abcdef' });
      expect((await poolRow(id))?.name === name).toBe(error === null);
      return error === null;
    },
  );

  it('keeps fields passed as null', async () => {
    const fx = await fixtures();
    const id = await newPool(fx.orgA);
    expect((await fx.clients.orgAdmin.rpc('update_pool', { p_pool_id: id, p_description: 'only desc' })).error).toBeNull();
    expect(await poolRow(id)).toMatchObject({ name: 'tmp', description: 'only desc' });
  });
});

describe('set_pool_archived', () => {
  describeMatrix(
    'archive a pool in org A',
    { globalAdmin: false, owner: true, orgAdmin: true, member: false, poolViewer: false, poolEditor: false, poolAdmin: false, otherOrg: false, invited: false, removed: false, anon: false },
    async (client, fx) => {
      const id = await newPool(fx.orgA);
      const { error } = await client.rpc('set_pool_archived', { p_pool_id: id, p_archived: true });
      expect((await poolRow(id))?.archived).toBe(error === null);
      return error === null;
    },
  );

  it('restores, and has no delete path', async () => {
    const fx = await fixtures();
    const id = await newPool(fx.orgA);
    await fx.clients.owner.rpc('set_pool_archived', { p_pool_id: id, p_archived: true });
    expect((await fx.clients.owner.rpc('set_pool_archived', { p_pool_id: id, p_archived: false })).error).toBeNull();
    expect((await poolRow(id))?.archived).toBe(false);
    await fx.clients.owner.from('pools').delete().eq('id', id);
    expect(await poolRow(id)).not.toBeNull();
  });
});

describe('set_pool_member', () => {
  describeMatrix(
    'set_pool_member on pool A2 (no explicit members)',
    { globalAdmin: false, owner: true, orgAdmin: true, member: false, poolViewer: false, poolEditor: false, poolAdmin: false, otherOrg: false, invited: false, removed: false, anon: false },
    async (client, fx) => {
      const u = await createUser('pm');
      await adminClient().from('org_members').insert({ org_id: fx.orgA, user_id: u.id });
      const { error } = await client.rpc('set_pool_member', { p_pool_id: fx.poolA2, p_user_id: u.id, p_role: 'editor' });
      expect((await poolRole(fx.poolA2, u.id)) === 'editor').toBe(error === null);
      return error === null;
    },
  );

  describeMatrix(
    'set_pool_member on pool A1 (pool admin is explicit there)',
    { globalAdmin: false, owner: true, orgAdmin: true, member: false, poolViewer: false, poolEditor: false, poolAdmin: true, otherOrg: false, invited: false, removed: false, anon: false },
    async (client, fx) => {
      const u = await createUser('pm');
      await adminClient().from('org_members').insert({ org_id: fx.orgA, user_id: u.id });
      const { error } = await client.rpc('set_pool_member', { p_pool_id: fx.poolA1, p_user_id: u.id, p_role: 'viewer' });
      expect((await poolRole(fx.poolA1, u.id)) === 'viewer').toBe(error === null);
      return error === null;
    },
  );

  it('changes an existing role', async () => {
    const fx = await fixtures();
    const r = await fx.clients.poolAdmin.rpc('set_pool_member', { p_pool_id: fx.poolA1, p_user_id: fx.users.poolViewer.id, p_role: 'editor' });
    expect(r.error).toBeNull();
    expect(await poolRole(fx.poolA1, fx.users.poolViewer.id)).toBe('editor');
    await fx.clients.poolAdmin.rpc('set_pool_member', { p_pool_id: fx.poolA1, p_user_id: fx.users.poolViewer.id, p_role: 'viewer' });
  });

  it('requires the target to be an org member of the same org', async () => {
    const fx = await fixtures();
    for (const target of [fx.users.otherOrg, fx.users.invited, fx.users.removed]) {
      const { error } = await fx.clients.owner.rpc('set_pool_member', { p_pool_id: fx.poolA2, p_user_id: target.id, p_role: 'viewer' });
      expect(error?.message).toBe('not_org_member');
      expect(await poolRole(fx.poolA2, target.id)).toBeNull();
    }
  });

  it('cannot reach a pool in another org even for an org-B owner', async () => {
    const fx = await fixtures();
    const { error } = await fx.clients.otherOrg.rpc('set_pool_member', { p_pool_id: fx.poolA2, p_user_id: fx.users.otherOrg.id, p_role: 'viewer' });
    expect(error?.code).toBe('42501');
  });

  it('is refused on an archived pool', async () => {
    const fx = await fixtures();
    const id = await newPool(fx.orgA);
    await fx.clients.owner.rpc('set_pool_archived', { p_pool_id: id, p_archived: true });
    const { error } = await fx.clients.owner.rpc('set_pool_member', { p_pool_id: id, p_user_id: fx.users.member.id, p_role: 'viewer' });
    expect(error?.message).toBe('pool_archived');
  });
});

describe('remove_pool_member', () => {
  describeMatrix(
    'remove_pool_member on pool A1',
    { globalAdmin: false, owner: true, orgAdmin: true, member: false, poolViewer: false, poolEditor: false, poolAdmin: true, otherOrg: false, invited: false, removed: false, anon: false },
    async (client, fx) => {
      const u = await createUser('rm');
      await adminClient().from('org_members').insert({ org_id: fx.orgA, user_id: u.id });
      await adminClient().from('pool_members').insert({ pool_id: fx.poolA1, user_id: u.id, role: 'viewer' });
      const { error } = await client.rpc('remove_pool_member', { p_pool_id: fx.poolA1, p_user_id: u.id });
      expect((await poolRole(fx.poolA1, u.id)) === null).toBe(error === null);
      return error === null;
    },
  );
});

describe('list_pools', () => {
  it('returns the caller role and the implicit marker', async () => {
    const fx = await fixtures();
    const byName = async (who: keyof typeof fx.clients) => {
      const { data, error } = await fx.clients[who].rpc('list_pools', { p_org_id: fx.orgA });
      expect(error).toBeNull();
      return Object.fromEntries((data as { id: string; my_role: string | null; role_implicit: boolean }[]).map((p) => [p.id, p]));
    };
    const owner = await byName('owner');
    expect(owner[fx.poolA1]).toMatchObject({ my_role: 'admin', role_implicit: true });
    expect(owner[fx.poolA2]).toMatchObject({ my_role: 'admin', role_implicit: true });
    const editor = await byName('poolEditor');
    expect(editor[fx.poolA1]).toMatchObject({ my_role: 'editor', role_implicit: false });
    expect(editor[fx.poolA2]).toMatchObject({ my_role: null, role_implicit: false });
    const member = await byName('member');
    expect(member[fx.poolA1]).toMatchObject({ my_role: null });
    expect(Object.keys(member)).toContain(fx.poolA2);
  });

  for (const who of ['globalAdmin', 'otherOrg', 'invited', 'removed', 'anon'] as const) {
    it(`returns nothing or errors for ${who}`, async () => {
      const fx = await fixtures();
      const { data, error } = await fx.clients[who].rpc('list_pools', { p_org_id: fx.orgA });
      expect(error ? [] : data).toEqual([]);
    });
  }
});

describe('pool tables stay write-protected', () => {
  it('denies direct writes to pools and pool_members', async () => {
    const fx = await fixtures();
    const c = fx.clients.owner;
    expect((await c.from('pools').insert({ org_id: fx.orgA, name: 'x' })).error).not.toBeNull();
    expect((await c.from('pool_members').insert({ pool_id: fx.poolA2, user_id: fx.users.member.id })).error).not.toBeNull();
  });
});
