import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { adminClient, clientFor, createUser, type TestUser } from '../../tests/helpers/clients';
import { signInDevice } from './world';

function must<T extends { error: { message: string } | null }>(r: T): T {
  if (r.error) throw new Error(r.error.message);
  return r;
}

type Who = 'owner' | 'admin' | 'poolAdmin' | 'member';

interface AdminWorld {
  org: { id: string; name: string };
  users: Record<Who, TestUser>;
  owner: SupabaseClient;
  students: string;
}

/**
 * One org: the owner, an org admin, a plain member who is admin of Students, and a plain member
 * with no pool role. Membership seeded with the service role, pools made by the owner through the anon key.
 */
async function adminWorld(): Promise<AdminWorld> {
  const service = adminClient();
  const [ownerUser, admin, poolAdmin, member] = await Promise.all([
    createUser('ui-adm-owner'),
    createUser('ui-adm-admin'),
    createUser('ui-adm-pooladmin'),
    createUser('ui-adm-member'),
  ]);
  const name = `Seva ${randomUUID().slice(0, 8)}`;
  const id = (must(await service.from('orgs').insert({ name }).select('id').single()).data as { id: string }).id;
  must(
    await service.from('org_members').insert([
      { org_id: id, user_id: ownerUser.id, role: 'owner' },
      { org_id: id, user_id: admin.id, role: 'admin' },
      { org_id: id, user_id: poolAdmin.id, role: 'member' },
      { org_id: id, user_id: member.id, role: 'member' },
    ]),
  );
  const owner = await clientFor(ownerUser);
  const students = randomUUID();
  must(await owner.rpc('create_pool', { p_id: students, p_org_id: id, p_name: 'Students', p_description: 'School pupils' }));
  must(await owner.rpc('set_pool_member', { p_pool_id: students, p_user_id: poolAdmin.id, p_role: 'admin' }));
  return { org: { id, name }, users: { owner: ownerUser, admin, poolAdmin, member }, owner, students };
}

const synced = (page: Page) =>
  expect(page.getByTestId('sync-status')).toHaveAttribute('data-state', 'synced', { timeout: 60_000 });
const notices = (page: Page) => page.getByRole('region', { name: 'Notices' });
const LATER = { timeout: 30_000 };

async function fits(page: Page, width: number) {
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
}

async function open(page: Page, user: TestUser, path: string) {
  await signInDevice(page, user);
  await page.goto(path);
  await synced(page);
}

async function orgMembers(owner: SupabaseClient, org: string) {
  return (must(await owner.from('org_members').select('user_id, role').eq('org_id', org)).data ?? []) as { user_id: string; role: string }[];
}

async function poolMembers(owner: SupabaseClient, pool: string) {
  return (must(await owner.from('pool_members').select('user_id, role').eq('pool_id', pool)).data ?? []) as { user_id: string; role: string }[];
}

async function invites(owner: SupabaseClient, org: string) {
  return (must(await owner.rpc('list_invites', { p_org_id: org })).data ?? []) as { id: string; email: string; status: string; role: string }[];
}

test('the owner removes a member, invites a pasted list with a role and pool, resends and revokes, and the link joins', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });
  const w = await adminWorld();
  const asha = await createUser('ui-adm-asha');
  const bala = `ui-adm-bala-${randomUUID()}@example.test`;
  await open(page, w.users.owner, '/contacts');

  await page.getByRole('link', { name: 'Organisation' }).click();
  await expect(page).toHaveURL(/\/org\/members$/);
  const members = page.getByRole('list', { name: 'Members' });
  await expect(members.getByRole('listitem')).toHaveCount(4);
  await expect(members.getByRole('listitem', { name: w.users.owner.email })).toContainText('(you)');
  await expect(members.getByRole('listitem', { name: w.users.poolAdmin.email })).toContainText('Students: admin');
  // The only owner cannot leave or remove themselves.
  await expect(members.getByRole('listitem', { name: w.users.owner.email }).getByRole('button')).toHaveCount(0);
  await expect(members.getByRole('listitem', { name: w.users.owner.email })).toContainText('You are the only owner');

  const memberRow = members.getByRole('listitem', { name: w.users.member.email });
  await memberRow.getByRole('button', { name: 'Remove' }).click();
  await expect(memberRow.getByRole('group', { name: `Remove ${w.users.member.email} from ${w.org.name}?` })).toBeVisible();
  await memberRow.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(notices(page)).toContainText(`${w.users.member.email} was removed from ${w.org.name}.`, LATER);
  await expect(members.getByRole('listitem')).toHaveCount(3, LATER);
  expect((await orgMembers(w.owner, w.org.id)).map((m) => m.user_id)).not.toContain(w.users.member.id);
  await fits(page, 390);

  await page.getByRole('link', { name: 'Invites' }).click();
  await page.getByLabel('Emails').fill(`Asha Rao <${asha.email.toUpperCase()}>, nobody`);
  await expect(page.getByRole('alert')).toContainText('Not an email: nobody');
  await expect(page.getByRole('button', { name: 'Send 1 invite' }).or(page.getByRole('button', { name: 'Send invite' }))).toBeDisabled();
  await page.getByLabel('Emails').fill(`Asha Rao <${asha.email.toUpperCase()}>, ${bala}\n${w.users.admin.email}`);
  await page.getByLabel('Role', { exact: true }).selectOption('admin');
  await page.getByLabel('Role in Students').selectOption('editor');
  await page.getByRole('button', { name: 'Send 3 invites' }).click();

  const results = page.getByRole('region', { name: 'Invite results' });
  await expect(results.getByRole('status')).toHaveText('2 invited, 1 not invited.', LATER);
  await expect(results.getByRole('listitem', { name: `Result for ${w.users.admin.email}` })).toContainText(
    'Already a member of this organisation.',
  );
  const firstLink = await results.getByLabel(`Invite link for ${asha.email}`).inputValue();
  expect(firstLink).toMatch(/\/invite#token=/);
  await expect(results.getByRole('link', { name: `Email link to ${bala}` })).toHaveAttribute('href', new RegExp(`^mailto:`));
  await expect(page.getByLabel('Emails')).toHaveValue(w.users.admin.email);
  await fits(page, 390);

  const list = page.getByRole('list', { name: 'Invite list' });
  const ashaInvite = list.getByRole('listitem', { name: `Invite for ${asha.email}` });
  await expect(ashaInvite).toContainText('pending', LATER);
  await expect(ashaInvite).toContainText('admin');
  await expect(ashaInvite).toContainText('Pools: Students (editor)');
  await expect(ashaInvite).toContainText('Invited by You');

  await ashaInvite.getByRole('button', { name: 'Resend' }).click();
  await expect(notices(page)).toContainText(`New link for ${asha.email}. The old link no longer works.`, LATER);
  const resent = await ashaInvite.getByLabel(`Invite link for ${asha.email}`).inputValue();
  expect(resent).not.toBe(firstLink);

  const balaInvite = list.getByRole('listitem', { name: `Invite for ${bala}` });
  await balaInvite.getByRole('button', { name: 'Revoke' }).click();
  await balaInvite.getByRole('button', { name: 'Revoke', exact: true }).click();
  await expect(balaInvite).toContainText('revoked', LATER);
  await expect(balaInvite.getByRole('button')).toHaveCount(0);
  await page.getByLabel('Show invites').selectOption('pending');
  await expect(list.getByRole('listitem')).toHaveCount(1);
  expect((await invites(w.owner, w.org.id)).map((i) => [i.email, i.status, i.role]).sort()).toEqual(
    [
      [asha.email.toLowerCase(), 'pending', 'admin'],
      [bala, 'revoked', 'admin'],
    ].sort(),
  );

  // The old link is dead; the resent one joins with the invited role and pool.
  const invitee = await browser.newPage();
  await signInDevice(invitee, asha);
  await invitee.goto(new URL(firstLink).pathname + new URL(firstLink).hash);
  await expect(invitee.getByRole('heading', { name: 'Invite not found' })).toBeVisible();
  await invitee.goto(new URL(resent).pathname + new URL(resent).hash);
  await invitee.getByRole('button', { name: 'Accept' }).click();
  await expect(notices(invitee)).toContainText(`You joined ${w.org.name}.`, LATER);
  expect(await orgMembers(w.owner, w.org.id)).toContainEqual({ user_id: asha.id, role: 'admin' });
  expect(await poolMembers(w.owner, w.students)).toContainEqual({ user_id: asha.id, role: 'editor' });
  await invitee.close();

  await page.reload();
  await synced(page);
  await expect(list.getByRole('listitem', { name: `Invite for ${asha.email}` })).toContainText('accepted', LATER);
});

test('the owner creates, edits and archives a pool and manages its members', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  const w = await adminWorld();
  await open(page, w.users.owner, '/org/pools');

  await page.getByRole('button', { name: 'New pool' }).click();
  const form = page.getByRole('form', { name: 'New pool' });
  await form.getByLabel('Name').fill('Alumni');
  await form.getByLabel('Description').fill('Past students');
  await form.getByLabel('Colour').fill('#16a34a');
  await form.getByRole('button', { name: 'Create pool' }).click();
  await expect(notices(page)).toContainText('Pool Alumni created.', LATER);
  const pools = page.getByRole('list', { name: 'Pools' });
  await expect(pools.getByRole('link')).toHaveCount(2, LATER);
  await pools.getByRole('link', { name: /Alumni/ }).click();
  await expect(page.getByRole('heading', { name: 'Alumni' })).toBeVisible();
  const alumni = (must(await w.owner.from('pools').select('id, description, color').eq('org_id', w.org.id).eq('name', 'Alumni').single())
    .data ?? {}) as { id: string; description: string; color: string };
  expect(alumni).toMatchObject({ description: 'Past students', color: '#16a34a' });

  const settings = page.getByRole('form', { name: 'Pool settings' });
  await settings.getByLabel('Name').fill('Alumni 2026');
  await settings.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('heading', { name: 'Alumni 2026' })).toBeVisible(LATER);

  const add = page.getByRole('form', { name: 'Add a member' });
  await add.getByLabel('Org member').selectOption({ label: w.users.member.email });
  await add.getByLabel('Role for the new member').selectOption('viewer');
  await add.getByRole('button', { name: 'Add' }).click();
  const poolMembersList = page.getByRole('list', { name: 'Pool members' });
  const row = poolMembersList.getByRole('listitem', { name: w.users.member.email });
  await expect(row.getByLabel(`Role of ${w.users.member.email}`)).toHaveValue('viewer', LATER);
  await row.getByLabel(`Role of ${w.users.member.email}`).selectOption('editor');
  await expect(notices(page)).toContainText(`${w.users.member.email} is now editor.`, LATER);
  await expect.poll(() => poolMembers(w.owner, alumni.id)).toEqual([{ user_id: w.users.member.id, role: 'editor' }]);
  await expect(page.getByRole('list', { name: 'Org admins' })).toContainText(`${w.users.admin.email} · admin (org, admin)`);

  await row.getByRole('button', { name: 'Remove' }).click();
  await row.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(poolMembersList).toHaveCount(0, LATER);
  expect(await poolMembers(w.owner, alumni.id)).toEqual([]);

  await page.getByRole('button', { name: 'Archive pool' }).click();
  await page.getByRole('button', { name: 'Archive', exact: true }).click();
  await expect(page.getByText('This pool is archived. Restore it to change its members.')).toBeVisible(LATER);
  await expect(page.getByRole('form', { name: 'Add a member' })).toHaveCount(0);
  expect((must(await w.owner.from('pools').select('name, archived').eq('id', alumni.id).single()).data ?? {}) as object).toEqual({
    name: 'Alumni 2026',
    archived: true,
  });
  await page.getByRole('link', { name: 'All pools' }).click();
  await expect(pools.getByRole('listitem').last()).toContainText('archived');
});

test('a pool admin manages only their pool members; an org admin removes plain members only; a member only reads', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const w = await adminWorld();

  const poolAdmin = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await open(poolAdmin, w.users.poolAdmin, '/org');
  await expect(poolAdmin.getByRole('link', { name: 'Invites' })).toHaveCount(0);
  await expect(poolAdmin.getByRole('list', { name: 'Members' }).getByRole('button', { name: 'Remove' })).toHaveCount(0);
  await expect(poolAdmin.getByRole('button', { name: 'Leave organisation' })).toBeVisible();
  await poolAdmin.getByRole('link', { name: 'Pools' }).click();
  await expect(poolAdmin.getByRole('list', { name: 'Pools' }).getByRole('link')).toHaveCount(1);
  await expect(poolAdmin.getByRole('button', { name: 'New pool' })).toHaveCount(0);
  await poolAdmin.getByRole('link', { name: /Students/ }).click();
  await expect(poolAdmin.getByRole('form', { name: 'Pool settings' })).toHaveCount(0);
  await expect(poolAdmin.getByRole('button', { name: 'Archive pool' })).toHaveCount(0);
  const add = poolAdmin.getByRole('form', { name: 'Add a member' });
  await add.getByLabel('Org member').focus();
  await poolAdmin.keyboard.press('ArrowDown');
  await add.getByLabel('Org member').selectOption({ label: w.users.member.email });
  await add.getByRole('button', { name: 'Add' }).click();
  await expect(poolAdmin.getByRole('list', { name: 'Pool members' }).getByRole('listitem', { name: w.users.member.email })).toBeVisible(LATER);
  expect(await poolMembers(w.owner, w.students)).toContainEqual({ user_id: w.users.member.id, role: 'viewer' });
  await fits(poolAdmin, 390);
  await poolAdmin.close();

  const admin = await browser.newPage();
  await open(admin, w.users.admin, '/org/members');
  const list = admin.getByRole('list', { name: 'Members' });
  await expect(list.getByRole('listitem', { name: w.users.owner.email }).getByRole('button')).toHaveCount(0);
  await expect(list.getByRole('listitem', { name: w.users.poolAdmin.email }).getByRole('button', { name: 'Remove' })).toBeVisible();
  await admin.getByRole('link', { name: 'Invites' }).click();
  await expect(admin.getByLabel('Role', { exact: true }).locator('option')).toHaveText(['member', 'admin (manages pools, fields and invites)']);
  await admin.close();

  const member = await browser.newPage();
  await open(member, w.users.member, '/org');
  await expect(member.getByRole('list', { name: 'Members' }).getByRole('listitem')).toHaveCount(4);
  await expect(member.getByRole('link', { name: 'Pools' })).toHaveCount(0);
  await expect(member.getByRole('link', { name: 'Invites' })).toHaveCount(0);
  await expect(member.getByRole('list', { name: 'Members' }).getByRole('button', { name: 'Remove' })).toHaveCount(0);
  await member.close();
});

test('offline, invites and member changes say they need a connection', async ({ page, context }) => {
  const w = await adminWorld();
  await open(page, w.users.owner, '/org/invites');
  await expect(page.getByRole('list', { name: 'Invite list' }).or(page.getByText('No invites yet'))).toBeVisible(LATER);
  await context.setOffline(true);
  await expect(page.getByText('You are offline. Invites need a connection.')).toBeVisible();
  await page.getByLabel('Emails').fill('someone@example.test');
  await expect(page.getByRole('button', { name: 'Send invite' })).toBeDisabled();
  await page.getByRole('link', { name: 'Members' }).click();
  await expect(page.getByText('You are offline. Removing members and leaving need a connection.')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Members' }).getByRole('button', { name: 'Remove' }).first()).toBeDisabled();
  await context.setOffline(false);
  await expect(page.getByRole('list', { name: 'Members' }).getByRole('button', { name: 'Remove' }).first()).toBeEnabled(LATER);
});
