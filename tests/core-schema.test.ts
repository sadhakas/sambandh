import { beforeAll, describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { adminClient, anonClient, clientFor, createUser, type TestUser } from './helpers/clients';

type Who = 'ga' | 'owner' | 'admin' | 'member' | 'viewer' | 'editor' | 'padmin' | 'other' | 'removed';

const users = {} as Record<Who, TestUser>;
const clients = {} as Record<Who, SupabaseClient>;
let orgA: string;
let orgB: string;
let poolA1: string;
let poolA2: string;
let poolB1: string;

const ORG_A_MEMBERS: Who[] = ['owner', 'admin', 'member', 'viewer', 'editor', 'padmin'];

async function ok<T>(p: PromiseLike<{ data: T; error: { message: string } | null }>): Promise<NonNullable<T>> {
  const { data, error } = await p;
  if (error || data === null) throw new Error(`seed failed: ${error?.message}`);
  return data as NonNullable<T>;
}

beforeAll(async () => {
  const admin = adminClient();
  const all: Who[] = ['ga', 'owner', 'admin', 'member', 'viewer', 'editor', 'padmin', 'other', 'removed'];
  for (const w of all) {
    users[w] = await createUser(w);
    clients[w] = await clientFor(users[w]);
  }
  const email = users.ga.email;
  await ok(admin.from('global_admins').insert({ email, user_id: users.ga.id }).select());

  orgA = (await ok(admin.from('orgs').insert({ name: 'A' }).select('id').single())).id;
  orgB = (await ok(admin.from('orgs').insert({ name: 'B' }).select('id').single())).id;
  const roleOf: Partial<Record<Who, string>> = { owner: 'owner', admin: 'admin' };
  await ok(
    admin
      .from('org_members')
      .insert(ORG_A_MEMBERS.map((w) => ({ org_id: orgA, user_id: users[w].id, role: roleOf[w] ?? 'member' })))
      .select(),
  );
  await ok(admin.from('org_members').insert({ org_id: orgB, user_id: users.other.id, role: 'owner' }).select());

  const pools = await ok(
    admin
      .from('pools')
      .insert([
        { org_id: orgA, name: 'A1' },
        { org_id: orgA, name: 'A2' },
        { org_id: orgB, name: 'B1' },
      ])
      .select('id, name'),
  );
  const byName = (n: string) => pools.find((p) => p.name === n)!.id as string;
  poolA1 = byName('A1');
  poolA2 = byName('A2');
  poolB1 = byName('B1');
  await ok(
    admin
      .from('pool_members')
      .insert([
        { pool_id: poolA1, user_id: users.viewer.id, role: 'viewer' },
        { pool_id: poolA1, user_id: users.editor.id, role: 'editor' },
        { pool_id: poolA1, user_id: users.padmin.id, role: 'admin' },
        // removed member kept a stale pool row but is no longer an org member
        { pool_id: poolA1, user_id: users.removed.id, role: 'editor' },
      ])
      .select(),
  );
});

async function ids(c: SupabaseClient, table: string, col: string): Promise<string[]> {
  const { data, error } = await c.from(table).select(col);
  if (error) throw new Error(error.message);
  return (data as unknown as Record<string, string>[]).map((r) => r[col]!).sort();
}

describe('orgs read', () => {
  const allowed: Who[] = ORG_A_MEMBERS;
  for (const w of allowed) {
    it(`${w} sees own org only`, async () => {
      expect(await ids(clients[w], 'orgs', 'id')).toEqual([orgA]);
    });
  }
  for (const w of ['ga', 'removed'] as Who[]) {
    it(`${w} sees no orgs`, async () => {
      expect(await ids(clients[w], 'orgs', 'id')).toEqual([]);
    });
  }
  it('other-org user sees only their org', async () => {
    expect(await ids(clients.other, 'orgs', 'id')).toEqual([orgB]);
  });
  it('anon is denied', async () => {
    const { data, error } = await anonClient().from('orgs').select('id');
    expect(error !== null || (data ?? []).length === 0).toBe(true);
  });
});

describe('pools read', () => {
  for (const w of ORG_A_MEMBERS) {
    it(`${w} sees all org A pools, none of org B`, async () => {
      expect(await ids(clients[w], 'pools', 'id')).toEqual([poolA1, poolA2].sort());
    });
  }
  it('other-org user sees only org B pool', async () => {
    expect(await ids(clients.other, 'pools', 'id')).toEqual([poolB1]);
  });
  for (const w of ['ga', 'removed'] as Who[]) {
    it(`${w} sees no pools`, async () => {
      expect(await ids(clients[w], 'pools', 'id')).toEqual([]);
    });
  }
  it('anon is denied', async () => {
    const { data, error } = await anonClient().from('pools').select('id');
    expect(error !== null || (data ?? []).length === 0).toBe(true);
  });
});

describe('org_members read', () => {
  for (const w of ORG_A_MEMBERS) {
    it(`${w} sees org A members only`, async () => {
      const got = await ids(clients[w], 'org_members', 'user_id');
      expect(got).toEqual(ORG_A_MEMBERS.map((m) => users[m].id).sort());
    });
  }
  it('other-org user sees only org B members', async () => {
    expect(await ids(clients.other, 'org_members', 'user_id')).toEqual([users.other.id]);
  });
  for (const w of ['ga', 'removed'] as Who[]) {
    it(`${w} sees no members`, async () => {
      expect(await ids(clients[w], 'org_members', 'user_id')).toEqual([]);
    });
  }
});

describe('pool_members read', () => {
  const poolA1Members = ['viewer', 'editor', 'padmin', 'removed'].map((w) => users[w as Who]?.id);
  for (const w of ['owner', 'admin'] as Who[]) {
    it(`${w} (implicit pool admin) sees pool A1 and A2 members`, async () => {
      const { data } = await clients[w].from('pool_members').select('pool_id');
      expect(new Set((data ?? []).map((r) => r.pool_id))).toEqual(new Set([poolA1]));
      expect((data ?? []).length).toBe(poolA1Members.length);
    });
  }
  for (const w of ['viewer', 'editor', 'padmin'] as Who[]) {
    it(`${w} sees members of their pool`, async () => {
      const { data } = await clients[w].from('pool_members').select('pool_id');
      expect((data ?? []).length).toBe(poolA1Members.length);
    });
  }
  it('org member without pool role sees none', async () => {
    expect(await ids(clients.member, 'pool_members', 'user_id')).toEqual([]);
  });
  it('other-org user sees none', async () => {
    expect(await ids(clients.other, 'pool_members', 'user_id')).toEqual([]);
  });
  it('removed member and global admin see none', async () => {
    expect(await ids(clients.removed, 'pool_members', 'user_id')).toEqual([]);
    expect(await ids(clients.ga, 'pool_members', 'user_id')).toEqual([]);
  });
  it('anon is denied', async () => {
    const { data, error } = await anonClient().from('pool_members').select('user_id');
    expect(error !== null || (data ?? []).length === 0).toBe(true);
  });
});

describe('global_admins read', () => {
  it('global admin sees only own row', async () => {
    const { data } = await clients.ga.from('global_admins').select('email');
    expect(data).toEqual([{ email: users.ga.email }]);
  });
  for (const w of ['owner', 'member', 'other', 'removed'] as Who[]) {
    it(`${w} sees nothing`, async () => {
      const { data } = await clients[w].from('global_admins').select('email');
      expect(data).toEqual([]);
    });
  }
  it('anon is denied', async () => {
    const { data, error } = await anonClient().from('global_admins').select('email');
    expect(error !== null || (data ?? []).length === 0).toBe(true);
  });
});

describe('direct writes are denied (writes go through RPCs)', () => {
  const tables: [string, Record<string, unknown>][] = [
    ['orgs', { name: 'evil' }],
    ['pools', { name: 'evil' }],
    ['global_admins', { email: 'evil@example.test' }],
  ];
  for (const w of ['owner', 'admin', 'padmin', 'ga'] as Who[]) {
    for (const [t, row] of tables) {
      it(`${w} cannot insert into ${t}`, async () => {
        const payload = t === 'pools' ? { ...row, org_id: orgA } : row;
        const { error } = await clients[w].from(t).insert(payload);
        expect(error).not.toBeNull();
      });
    }
    it(`${w} cannot grant themselves org role`, async () => {
      const { error } = await clients[w]
        .from('org_members')
        .insert({ org_id: orgB, user_id: users[w].id, role: 'owner' });
      expect(error).not.toBeNull();
    });
  }
  it('owner cannot update org name', async () => {
    await clients.owner.from('orgs').update({ name: 'x' }).eq('id', orgA);
    const { data } = await adminClient().from('orgs').select('name').eq('id', orgA).single();
    expect(data?.name).toBe('A');
  });
});

describe('helper functions', () => {
  it('anon cannot call helpers', async () => {
    const { error } = await anonClient().rpc('is_global_admin');
    expect(error).not.toBeNull();
  });
  it('is_global_admin true only for the linked admin', async () => {
    expect((await clients.ga.rpc('is_global_admin')).data).toBe(true);
    expect((await clients.owner.rpc('is_global_admin')).data).toBe(false);
  });
  it('org_role reflects membership', async () => {
    expect((await clients.owner.rpc('org_role', { p_org_id: orgA })).data).toBe('owner');
    expect((await clients.member.rpc('org_role', { p_org_id: orgA })).data).toBe('member');
    expect((await clients.other.rpc('org_role', { p_org_id: orgA })).data).toBeNull();
  });
  it('pool_role is implicit admin for org owner/admin, explicit otherwise, null across orgs', async () => {
    expect((await clients.owner.rpc('pool_role', { p_pool_id: poolA2 })).data).toBe('admin');
    expect((await clients.admin.rpc('pool_role', { p_pool_id: poolA2 })).data).toBe('admin');
    expect((await clients.viewer.rpc('pool_role', { p_pool_id: poolA1 })).data).toBe('viewer');
    expect((await clients.viewer.rpc('pool_role', { p_pool_id: poolA2 })).data).toBeNull();
    expect((await clients.member.rpc('pool_role', { p_pool_id: poolA1 })).data).toBeNull();
    expect((await clients.other.rpc('pool_role', { p_pool_id: poolA1 })).data).toBeNull();
    expect((await clients.removed.rpc('pool_role', { p_pool_id: poolA1 })).data).toBeNull();
    expect((await clients.ga.rpc('pool_role', { p_pool_id: poolA1 })).data).toBeNull();
  });
  it('seeded global admin email exists', async () => {
    const { data } = await adminClient().from('global_admins').select('email').eq('email', 'sadhakashq@gmail.com');
    expect(data).toHaveLength(1);
  });
});
