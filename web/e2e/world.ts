import type { Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { adminClient, anonClient, clientFor, createUser, type TestUser } from '../../tests/helpers/clients';

function must<T extends { error: { message: string } | null }>(r: T): T {
  if (r.error) throw new Error(r.error.message);
  return r;
}

export interface ShellWorld {
  user: TestUser;
  owner: SupabaseClient;
  alpha: { id: string; name: string };
  beta: { id: string; name: string };
}

/**
 * Two orgs for one user: org admin of Alpha (implicit admin on A1 and A2) and plain member of
 * Beta with editor on B1, viewer on B2 and nothing on B3. Seeded with the service role, data
 * written by the orgs' owner through the anon key.
 */
export async function shellWorld(): Promise<ShellWorld> {
  const admin = adminClient();
  const tag = randomUUID().slice(0, 8);
  const user = await createUser('shell');
  const ownerUser = await createUser('shell-owner');
  const org = async (name: string, role: string) => {
    const id = (must(await admin.from('orgs').insert({ name }).select('id').single()).data as { id: string }).id;
    must(
      await admin.from('org_members').insert([
        { org_id: id, user_id: ownerUser.id, role: 'owner' },
        { org_id: id, user_id: user.id, role },
      ]),
    );
    return { id, name };
  };
  const alpha = await org(`Alpha ${tag}`, 'admin');
  const beta = await org(`Beta ${tag}`, 'member');
  const pools = must(
    await admin
      .from('pools')
      .insert(
        [
          [alpha.id, 'A1'],
          [alpha.id, 'A2'],
          [beta.id, 'B1'],
          [beta.id, 'B2'],
          [beta.id, 'B3'],
        ].map(([org_id, name]) => ({ org_id, name })),
      )
      .select('id, name'),
  ).data as { id: string; name: string }[];
  const pool = (name: string) => pools.find((p) => p.name === name)!.id;
  const owner = await clientFor(ownerUser);
  must(await owner.rpc('set_pool_member', { p_pool_id: pool('B1'), p_user_id: user.id, p_role: 'editor' }));
  must(await owner.rpc('set_pool_member', { p_pool_id: pool('B2'), p_user_id: user.id, p_role: 'viewer' }));
  for (const [p, name] of [
    ['A1', 'Asha'],
    ['A1', 'Bala'],
    ['A2', 'Chitra'],
    ['B1', 'Dev'],
  ] as const) {
    must(await owner.rpc('create_contact', { p_id: randomUUID(), p_pool_id: pool(p), p_full_name: name }));
  }
  return { user, owner, alpha, beta };
}

/**
 * Puts a signed-in account on the device the way the app stores it (account list plus that
 * account's session), before the app loads; the sign-in screens themselves are covered in auth.spec.ts.
 */
export async function signInDevice(page: Page, user: TestUser, extra: Record<string, string> = {}): Promise<void> {
  const { data, error } = await anonClient().auth.signInWithPassword(user);
  if (error || !data.session) throw new Error(`sign-in failed: ${error?.message}`);
  const items: Record<string, string> = {
    'sambandh.accounts': JSON.stringify({ accounts: [{ id: user.id, email: user.email }], activeId: user.id }),
    [`sambandh.session.${user.id}.auth`]: JSON.stringify(data.session),
    ...extra,
  };
  await page.addInitScript((entries) => {
    if (localStorage.getItem('sambandh.accounts')) return;
    for (const [k, v] of Object.entries(entries)) localStorage.setItem(k, v);
  }, items);
}
