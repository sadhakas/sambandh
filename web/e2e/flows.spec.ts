import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { adminClient, clientFor, createUser, type TestUser } from '../../tests/helpers/clients';
import { extractCode, waitForMessage } from '../../tests/helpers/mailpit';
import { choosePool } from './scope';
import { signInDevice } from './world';

function must<T extends { error: { message: string } | null }>(r: T): T {
  if (r.error) throw new Error(r.error.message);
  return r;
}

interface World {
  name: string;
  orgId: string;
  admin: TestUser;
  owner: SupabaseClient;
  asha: string;
}

/**
 * One org in India with an org admin, the pools Students (holding Asha) and Parents. Seeded with
 * the service role; the contact is written by the owner through the anon key.
 */
async function world(): Promise<World> {
  const service = adminClient();
  const name = `Seva ${randomUUID().slice(0, 8)}`;
  const [ownerUser, admin] = await Promise.all([createUser('flow-owner'), createUser('flow-admin')]);
  const orgId = (must(await service.from('orgs').insert({ name, default_country: 'IN' }).select('id').single()).data as { id: string }).id;
  must(
    await service.from('org_members').insert([
      { org_id: orgId, user_id: ownerUser.id, role: 'owner' },
      { org_id: orgId, user_id: admin.id, role: 'admin' },
    ]),
  );
  const pools = must(
    await service.from('pools').insert([{ org_id: orgId, name: 'Students' }, { org_id: orgId, name: 'Parents' }]).select('id, name'),
  ).data as { id: string; name: string }[];
  const owner = await clientFor(ownerUser);
  // People who joined before names existed are asked for one; this admin already has theirs.
  must(await (await clientFor(admin)).rpc('set_my_profile', { p_full_name: 'Admin Person' }));
  const asha = randomUUID();
  must(await owner.rpc('create_contact', { p_id: asha, p_pool_id: pools.find((p) => p.name === 'Students')!.id, p_full_name: 'Asha Rao' }));
  return { name, orgId, admin, owner, asha };
}

const SYNC = { timeout: 60_000 };

test('an invited person joins with their name and an emailed code', async ({ page }) => {
  const w = await world();
  const email = `joiner-${randomUUID()}@example.test`;
  const token = must(await w.owner.rpc('create_invite', { p_id: randomUUID(), p_org_id: w.orgId, p_email: email })).data as string;
  // The server emailed the same link.
  expect((await waitForMessage(email)).text).toContain(`/invite#token=${token}`);

  await page.goto(`/invite#token=${token}`);
  await expect(page.getByRole('heading', { name: `Join ${w.name}` })).toBeVisible();
  await page.getByLabel('Your full name').fill('Meera Iyer');
  const since = Date.now();
  await page.getByRole('button', { name: `Join ${w.name}` }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  const code = extractCode(await waitForMessage(email, since));
  // Six digits are enough: there is no button to press.
  await page.getByLabel('6-digit code').fill(code);

  await expect(page).toHaveURL(/\/contacts$/, SYNC);
  await expect(page.getByRole('button', { name: new RegExp(`^Account: .*Pool: .*${w.name}$`) })).toBeVisible(SYNC);
  const { data } = await w.owner.from('org_members').select('full_name').eq('org_id', w.orgId).eq('email', email).single();
  expect(data).toEqual({ full_name: 'Meera Iyer' });
});

test('a contact is added with a pasted number, called and found by its about line', async ({ page }) => {
  const w = await world();
  await signInDevice(page, w.admin);
  await page.goto('/contacts/new');
  await page.getByLabel('Full name', { exact: true }).fill('Meera Iyer', SYNC);
  await page.getByLabel('About').fill('Runs the Tuesday class');
  const phone = page.getByLabel('Phone 1', { exact: true });
  await phone.fill('098765 43210');
  await phone.blur();
  await expect(phone).toHaveValue('98765 43210');
  await expect(page.getByLabel('Country for phone 1')).toHaveValue('IN');
  await page.getByRole('button', { name: 'Save', exact: true }).click();

  await expect(page.getByRole('heading', { name: 'Meera Iyer' })).toBeVisible();
  await expect(page.getByTestId('contact-about')).toHaveText('Runs the Tuesday class');
  await expect(page.getByTestId('contact-assignee')).toContainText('You');
  await expect(page.getByRole('link', { name: 'WhatsApp message to +91 98765 43210' })).toHaveAttribute('href', 'https://wa.me/919876543210');

  // The call is on the timeline as soon as it starts; the outcome is one more tap, or none.
  await page.getByRole('link', { name: 'Call +91 98765 43210', exact: true }).click();
  const entries = page.getByRole('list', { name: 'Timeline entries' });
  await expect(entries.locator('[data-kind="call"]')).toHaveCount(1);
  const bar = page.getByRole('region', { name: 'Call logged' });
  await expect(bar).toBeVisible({ timeout: 10_000 });
  await bar.getByRole('button', { name: 'No answer' }).click();
  await expect(entries.locator('[data-kind="call"]')).toContainText('Call · No answer');

  await page.getByLabel('Note', { exact: true }).fill('Asked to ring after six');
  await page.locator('form', { has: page.getByLabel('Note', { exact: true }) }).getByRole('button', { name: 'Add note' }).click();
  await expect(entries).toContainText('Asked to ring after six');

  await page.goto('/contacts');
  await page.getByLabel('Search contacts').fill('tuesday');
  await expect(page.getByRole('link', { name: /^Meera Iyer/ })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Call Meera Iyer' })).toHaveAttribute('href', 'tel:+919876543210');
  await expect(page.getByRole('link', { name: /^Asha Rao/ })).toHaveCount(0);

  // The same number, written another way, belongs to Meera already.
  await page.goto('/contacts/new');
  await page.getByLabel('Phone 1', { exact: true }).fill('+91 9876543210');
  await expect(page.getByText('Already saved as Meera Iyer')).toBeVisible();
});

test('a reminder is added in two taps and marking it done can be undone', async ({ page }) => {
  const w = await world();
  await signInDevice(page, w.admin);
  await page.goto(`/contacts/${w.asha}`);
  await page.getByRole('button', { name: 'Add reminder' }).click(SYNC);
  await page.getByLabel('Reminder', { exact: true }).fill('Send the fee receipt');
  // The date is already tomorrow.
  await page.getByRole('form', { name: 'New reminder' }).getByRole('button', { name: 'Add reminder' }).click();
  const open = page.getByRole('list', { name: 'Open reminders' });
  await expect(open).toContainText('Send the fee receipt');

  // The row leaves the open list as it is ticked, so this is a click, not a checked-state wait.
  await page.getByRole('checkbox', { name: 'Done: Send the fee receipt' }).click();
  await expect(open).toHaveCount(0);
  await page.getByRole('status').filter({ hasText: 'Marked done' }).getByRole('button', { name: 'Undo' }).click();
  await expect(open).toContainText('Send the fee receipt');
});

test('an org admin invites by email and moves a contact to another pool', async ({ page }) => {
  const w = await world();
  await signInDevice(page, w.admin);
  await page.goto('/contacts');
  await expect(page.getByRole('link', { name: /^Asha Rao/ })).toBeVisible(SYNC);
  await choosePool(page, 'Students, admin (org)');
  // Press and hold a row to start selecting with it.
  await page.getByRole('link', { name: /^Asha Rao/ }).click({ delay: 700 });
  await expect(page.getByRole('checkbox', { name: /Asha Rao/ })).toBeChecked();
  await page.getByRole('button', { name: 'Move to pool' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Parents' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Contact moved to Parents' })).toBeVisible(SYNC);
  await expect(page.getByRole('link', { name: /^Asha Rao/ })).toHaveCount(0);
  await choosePool(page, 'Parents, admin (org)');
  await expect(page.getByRole('link', { name: /^Asha Rao/ })).toBeVisible();

  const email = `invitee-${randomUUID()}@example.test`;
  await page.goto('/org/invites');
  await page.getByLabel('Emails').fill(email);
  const since = Date.now();
  await page.getByRole('button', { name: 'Send invite' }).click();
  await expect(page.getByText('Each person was emailed their link.')).toBeVisible(SYNC);
  expect((await waitForMessage(email, since)).subject).toBe(`You are invited to ${w.name} on Sambandh`);
});
