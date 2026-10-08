import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { adminClient, anonClient, clientFor, createUser, type TestUser } from './clients';

export const FIXTURE_NAMES = [
  'globalAdmin',
  'owner',
  'orgAdmin',
  'member',
  'poolViewer',
  'poolEditor',
  'poolAdmin',
  'otherOrg',
  'invited',
  'removed',
  'anon',
] as const;
export type FixtureName = (typeof FIXTURE_NAMES)[number];

export interface Fixtures {
  users: Record<Exclude<FixtureName, 'anon'>, TestUser>;
  clients: Record<FixtureName, SupabaseClient>;
  orgA: string;
  orgB: string;
  /** Org A pools. poolA1 holds the explicit viewer/editor/admin roles; poolA2 has no explicit members. */
  poolA1: string;
  poolA2: string;
  poolB1: string;
}

async function ok<T>(p: PromiseLike<{ data: T; error: { message: string } | null }>): Promise<NonNullable<T>> {
  const { data, error } = await p;
  if (error || data === null) throw new Error(`fixture seed failed: ${error?.message}`);
  return data as NonNullable<T>;
}

/**
 * Seeds two orgs and one user per Appendix A role via the service role.
 * `invited` is an authenticated user with no membership anywhere (the invites table arrives in T06,
 * which should attach a pending invite to this user). `removed` was an org A member and pool A1
 * editor; the org row is gone but the stale pool row stays.
 */
export async function seedFixtures(): Promise<Fixtures> {
  const admin = adminClient();
  const names = FIXTURE_NAMES.filter((n): n is Exclude<FixtureName, 'anon'> => n !== 'anon');
  const users = {} as Fixtures['users'];
  const clients = { anon: anonClient() } as Fixtures['clients'];
  for (const n of names) {
    users[n] = await createUser(n.toLowerCase());
    clients[n] = await clientFor(users[n]);
  }

  await ok(admin.from('global_admins').insert({ email: users.globalAdmin.email, user_id: users.globalAdmin.id }).select());

  const orgA = (await ok(admin.from('orgs').insert({ name: 'Fixture A' }).select('id').single())).id as string;
  const orgB = (await ok(admin.from('orgs').insert({ name: 'Fixture B' }).select('id').single())).id as string;
  const inA: [Exclude<FixtureName, 'anon'>, string][] = [
    ['owner', 'owner'],
    ['orgAdmin', 'admin'],
    ['member', 'member'],
    ['poolViewer', 'member'],
    ['poolEditor', 'member'],
    ['poolAdmin', 'member'],
  ];
  await ok(
    admin
      .from('org_members')
      .insert([
        ...inA.map(([n, role]) => ({ org_id: orgA, user_id: users[n].id, role })),
        { org_id: orgB, user_id: users.otherOrg.id, role: 'owner' },
      ])
      .select(),
  );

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
  const poolId = (name: string) => pools.find((p) => p.name === name)!.id as string;
  const poolA1 = poolId('A1');
  await ok(
    admin
      .from('pool_members')
      .insert([
        { pool_id: poolA1, user_id: users.poolViewer.id, role: 'viewer' },
        { pool_id: poolA1, user_id: users.poolEditor.id, role: 'editor' },
        { pool_id: poolA1, user_id: users.poolAdmin.id, role: 'admin' },
        { pool_id: poolA1, user_id: users.removed.id, role: 'editor' },
      ])
      .select(),
  );

  return { users, clients, orgA, orgB, poolA1, poolA2: poolId('A2'), poolB1: poolId('B1') };
}

let cached: Promise<Fixtures> | undefined;
/** Per test file (vitest isolates module state per file), seeded once. */
export function fixtures(): Promise<Fixtures> {
  cached ??= seedFixtures();
  return cached;
}

/**
 * Registers one test per fixture. `expected` must name every fixture, so a matrix cannot silently skip a role.
 * The probe returns true when the action was allowed / the data was visible.
 */
export function describeMatrix(
  title: string,
  expected: Record<FixtureName, boolean>,
  probe: (client: SupabaseClient, fx: Fixtures, who: FixtureName) => Promise<boolean>,
): void {
  describe(title, () => {
    for (const who of FIXTURE_NAMES) {
      const allow = expected[who];
      it(`${allow ? 'allows' : 'denies'} ${who}`, async () => {
        const fx = await fixtures();
        expect(await probe(fx.clients[who], fx, who)).toBe(allow);
      });
    }
  });
}
