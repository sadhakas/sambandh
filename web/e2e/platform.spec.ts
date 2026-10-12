import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { adminClient, clientFor, createUser, type TestUser } from '../../tests/helpers/clients';
import { signInDevice } from './world';

function must<T extends { error: { message: string } | null }>(r: T): T {
  if (r.error) throw new Error(r.error.message);
  return r;
}

const LATER = { timeout: 30_000 };
const notices = (page: Page) => page.getByRole('region', { name: 'Notices' });

/** A global admin seeded with the service role; the console then works through the anon key. */
async function globalAdmin(): Promise<TestUser> {
  const user = await createUser('ui-ga');
  must(await adminClient().from('global_admins').insert({ email: user.email, user_id: user.id }));
  return user;
}

async function open(page: Page, user: TestUser, path: string) {
  await signInDevice(page, user);
  await page.goto(path);
  await expect(page.getByTestId('sync-status')).toHaveAttribute('data-state', 'synced', { timeout: 60_000 });
}

const tokenOf = (link: string) => new URLSearchParams(link.split('#')[1] ?? '').get('token') ?? '';

async function serverOrg(name: string) {
  const org = must(await adminClient().from('orgs').select('id').eq('name', name).single()).data as { id: string };
  const members = (must(await adminClient().from('org_members').select('user_id, role').eq('org_id', org.id)).data ?? []) as {
    user_id: string;
    role: string;
  }[];
  return { id: org.id, members };
}

test('the global admin creates an org, invites its creator, resends and revokes, and makes an org admin owner', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });
  const ga = await globalAdmin();
  const creator = await createUser('ui-ga-creator');
  const admin = await createUser('ui-ga-admin');
  const name = `Platform ${randomUUID().slice(0, 8)}`;
  await open(page, ga, '/contacts');

  await page.getByRole('link', { name: 'Platform' }).click();
  await expect(page).toHaveURL(/\/platform$/);
  await expect(page.getByRole('button', { name: 'Create' })).toBeDisabled();
  await page.getByLabel('Name').fill(`  ${name} `);
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(notices(page)).toContainText(`${name} was created. Invite its creator below.`, LATER);
  await expect(page.getByRole('searchbox', { name: 'Search organisations' })).toHaveValue(name);
  const card = page.getByRole('listitem', { name: name, exact: true });
  await expect(card).toContainText('No one yet.', LATER);
  const org = await serverOrg(name);
  expect(org.members).toEqual([]);

  const email = card.getByLabel('Invite creator (becomes owner)');
  await email.fill('not an email');
  await expect(card.getByText('Enter one email address.')).toBeVisible();
  await expect(card.getByRole('button', { name: 'Invite' })).toBeDisabled();
  await email.fill(creator.email);
  await card.getByRole('button', { name: 'Invite' }).click();
  await expect(notices(page)).toContainText(`Invited ${creator.email}. Hand them the link below`, LATER);
  const invite = card.getByRole('listitem', { name: `Creator invite for ${creator.email}` });
  const link = await invite.getByLabel(`Invite link for ${creator.email}`).inputValue();
  expect(link).toMatch(/\/invite#token=/);
  await expect(invite).toContainText('pending', LATER);

  await invite.getByRole('button', { name: `Resend invite to ${creator.email}` }).click();
  await expect(notices(page)).toContainText(`New link for ${creator.email}. The old link no longer works.`, LATER);
  await expect(invite.getByLabel(`Invite link for ${creator.email}`)).not.toHaveValue(link);
  await expect(card.getByLabel(`Invite link for ${creator.email}`)).toHaveCount(1);
  const resent = await invite.getByLabel(`Invite link for ${creator.email}`).inputValue();
  const creatorClient = await clientFor(creator);
  expect((await creatorClient.rpc('accept_invite', { p_token: tokenOf(link) })).error).not.toBeNull();
  must(await creatorClient.rpc('accept_invite', { p_token: tokenOf(resent) }));

  await page.getByRole('button', { name: 'Search' }).click();
  const admins = card.getByRole('list', { name: `Owners and admins of ${name}` });
  await expect(admins.getByRole('listitem', { name: creator.email })).toContainText('owner', LATER);
  await expect(invite).toContainText('accepted');
  await expect(invite.getByRole('button')).toHaveCount(0);

  const late = `ui-ga-late-${randomUUID()}@example.test`;
  await email.fill(late);
  await card.getByRole('button', { name: 'Invite' }).click();
  const lateInvite = card.getByRole('listitem', { name: `Creator invite for ${late}` });
  await expect(lateInvite).toContainText('pending', LATER);
  await lateInvite.getByRole('button', { name: `Revoke invite to ${late}` }).click();
  await lateInvite.getByRole('button', { name: 'Revoke', exact: true }).click();
  await expect(notices(page)).toContainText(`The invite for ${late} was revoked.`, LATER);
  await expect(lateInvite).toContainText('revoked', LATER);

  must(await adminClient().from('org_members').insert({ org_id: org.id, user_id: admin.id, role: 'admin' }));
  await page.getByRole('button', { name: 'Search' }).click();
  const adminRow = admins.getByRole('listitem', { name: admin.email });
  await expect(adminRow).toContainText('admin', LATER);
  await expect(admins.getByRole('listitem', { name: creator.email }).getByRole('button')).toHaveCount(0);
  await adminRow.getByRole('button', { name: 'Make owner' }).click();
  await expect(adminRow.getByRole('group', { name: `Make ${admin.email} an owner of ${name}?` })).toBeVisible();
  await adminRow.getByRole('button', { name: 'Make owner' }).press('Enter');
  await expect(notices(page)).toContainText(`${admin.email} is now an owner of ${name}.`, LATER);
  await expect(adminRow).toContainText('owner', LATER);
  await expect(adminRow.getByRole('button')).toHaveCount(0);
  expect((await serverOrg(name)).members.find((m) => m.user_id === admin.id)?.role).toBe('owner');
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('offline the console says it needs a connection; others get no Platform link and the screen refuses them', async ({ page, context, browser }) => {
  const ga = await globalAdmin();
  await open(page, ga, '/platform');
  await expect(page.getByRole('list', { name: 'Organisation list' })).toBeVisible(LATER);
  await context.setOffline(true);
  await expect(page.getByText('You are offline. The platform console needs a connection.')).toBeVisible();
  await page.getByLabel('Name').fill('Offline org');
  await expect(page.getByRole('button', { name: 'Create' })).toBeDisabled();
  await context.setOffline(false);
  await expect(page.getByRole('button', { name: 'Create' })).toBeEnabled(LATER);

  const other = await browser.newPage();
  await open(other, await createUser('ui-not-ga'), '/platform');
  await expect(other.getByText('Only the global admin can open this')).toBeVisible();
  await expect(other.getByRole('link', { name: 'Platform' })).toHaveCount(0);
  await other.close();
});
