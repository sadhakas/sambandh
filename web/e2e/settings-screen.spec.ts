import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { adminClient, clientFor, createUser, type TestUser } from '../../tests/helpers/clients';
import { signInDevice } from './world';

function must<T extends { error: { message: string } | null }>(r: T): T {
  if (r.error) throw new Error(r.error.message);
  return r;
}

interface World {
  org: string;
  orgName: string;
  admin: TestUser;
  member: TestUser;
  owner: SupabaseClient;
}

/** One org: an owner (reads the server through the anon key), an org admin and a plain member who views pool Students. */
async function world(): Promise<World> {
  const service = adminClient();
  const [ownerUser, admin, member] = await Promise.all([createUser('ui-prefs-owner'), createUser('ui-prefs-admin'), createUser('ui-prefs-member')]);
  const orgName = `Seva ${randomUUID().slice(0, 8)}`;
  const org = (must(await service.from('orgs').insert({ name: orgName }).select('id').single()).data as { id: string }).id;
  must(
    await service.from('org_members').insert([
      { org_id: org, user_id: ownerUser.id, role: 'owner' },
      { org_id: org, user_id: admin.id, role: 'admin' },
      { org_id: org, user_id: member.id, role: 'member' },
    ]),
  );
  const owner = await clientFor(ownerUser);
  const pool = randomUUID();
  must(await owner.rpc('create_pool', { p_id: pool, p_org_id: org, p_name: 'Students', p_description: '' }));
  must(await owner.rpc('set_pool_member', { p_pool_id: pool, p_user_id: member.id, p_role: 'viewer' }));
  return { org, orgName, admin, member, owner };
}

const synced = (page: Page) =>
  expect(page.getByTestId('sync-status')).toHaveAttribute('data-state', 'synced', { timeout: 60_000 });
const notices = (page: Page) => page.getByRole('region', { name: 'Notices' });
const LATER = { timeout: 30_000 };

async function serverCountry(w: World): Promise<string | null> {
  return (must(await w.owner.from('orgs').select('default_country').eq('id', w.org).single()).data as { default_country: string | null })
    .default_country;
}

async function openSettings(page: Page, user: TestUser) {
  await signInDevice(page, user);
  await page.goto('/contacts');
  await synced(page);
  await page.getByRole('button', { name: `Account: ${user.email}` }).click();
  await page.getByRole('link', { name: 'Settings' }).click();
  await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
}

test.use({ timezoneId: 'Europe/Berlin' });

test('an org admin at phone width sees the account and time zone, and sets and clears the default country by keyboard', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });
  const w = await world();
  await openSettings(page, w.admin);

  const account = page.getByRole('region', { name: 'Account' });
  await expect(account).toContainText(`Signed in as ${w.admin.email}, admin of ${w.orgName}.`);
  await expect(page.getByTestId('time-zone')).toContainText('Time zone: Europe/Berlin.');

  const org = page.getByRole('region', { name: w.orgName });
  await expect(page.getByTestId('org-country')).toHaveText(
    'No default country: only numbers written with a country code (+…) match across contacts.',
  );
  const save = org.getByRole('button', { name: 'Save country' });
  await expect(save).toBeDisabled();
  const select = org.getByLabel('Default country for phone numbers');
  await select.focus();
  await select.selectOption('IN');
  await page.keyboard.press('Tab');
  await expect(save).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(notices(page)).toContainText(`Phone numbers in ${w.orgName} now default to India (+91).`, LATER);
  await expect(page.getByTestId('org-country')).toHaveText(
    'Phone numbers without a country code are read as India (+91) numbers when matching contacts.',
    LATER,
  );
  expect(await serverCountry(w)).toBe('IN');

  await page.reload();
  await synced(page);
  await expect(page.getByRole('region', { name: w.orgName }).getByLabel('Default country for phone numbers')).toHaveValue('IN');

  await page.getByRole('region', { name: w.orgName }).getByLabel('Default country for phone numbers').selectOption('');
  await page.getByRole('region', { name: w.orgName }).getByRole('button', { name: 'Save country' }).click();
  await expect(notices(page)).toContainText(`${w.orgName} has no default country now.`, LATER);
  expect(await serverCountry(w)).toBeNull();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('a plain member sees the country the admins chose but cannot change it; offline the admin is told it needs a connection', async ({
  page,
  context,
  browser,
}) => {
  test.setTimeout(120_000);
  const w = await world();
  must(await w.owner.rpc('set_org_default_country', { p_org_id: w.org, p_country: 'GB' }));
  await openSettings(page, w.member);
  await expect(page.getByRole('region', { name: 'Account' })).toContainText(`member of ${w.orgName}`);
  await expect(page.getByTestId('org-country')).toHaveText(
    'Phone numbers without a country code are read as United Kingdom (+44) numbers when matching contacts.',
  );
  await expect(page.getByLabel('Default country for phone numbers')).toHaveCount(0);
  await context.close();

  const adminContext = await browser.newContext({ timezoneId: 'Europe/Berlin' });
  const adminPage = await adminContext.newPage();
  await openSettings(adminPage, w.admin);
  await adminContext.setOffline(true);
  const org = adminPage.getByRole('region', { name: w.orgName });
  await expect(org.getByText('Changing the country needs a connection.')).toBeVisible(LATER);
  await expect(org.getByLabel('Default country for phone numbers')).toBeDisabled();
  await adminContext.close();
});
