import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { adminClient, clientFor, createUser, type TestUser } from '../../tests/helpers/clients';
import { signInDevice } from './world';

const DAY = 24 * 60 * 60 * 1000;

function must<T extends { error: { message: string } | null }>(r: T): T {
  if (r.error) throw new Error(r.error.message);
  return r;
}

interface ListWorld {
  user: TestUser;
  owner: SupabaseClient;
  orgName: string;
  contacts: Record<'asha' | 'bala' | 'chitra', string>;
  /** When Chitra's call happened, as the server stores it. */
  chitraCall: string;
}

/**
 * One org: the user is editor on Students and viewer on Parents. The owner sets up levels,
 * fields (text, select, boolean), a Student group, and writes contacts, values, tags, a note
 * and a call through the anon key; `bulk` more contacts are imported into Students.
 */
async function listWorld(bulk = 0): Promise<ListWorld> {
  const admin = adminClient();
  const user = await createUser('list');
  const ownerUser = await createUser('list-owner');
  const orgName = `List ${randomUUID().slice(0, 8)}`;
  const org = (must(await admin.from('orgs').insert({ name: orgName, default_country: 'IN' }).select('id').single()).data as { id: string }).id;
  must(
    await admin.from('org_members').insert([
      { org_id: org, user_id: ownerUser.id, role: 'owner' },
      { org_id: org, user_id: user.id, role: 'member' },
    ]),
  );
  const pools = must(
    await admin.from('pools').insert([{ org_id: org, name: 'Students' }, { org_id: org, name: 'Parents' }]).select('id, name'),
  ).data as { id: string; name: string }[];
  const students = pools.find((p) => p.name === 'Students')!.id;
  const parents = pools.find((p) => p.name === 'Parents')!.id;
  const owner = await clientFor(ownerUser);
  must(await owner.rpc('set_pool_member', { p_pool_id: students, p_user_id: user.id, p_role: 'editor' }));
  must(await owner.rpc('set_pool_member', { p_pool_id: parents, p_user_id: user.id, p_role: 'viewer' }));

  const lead = randomUUID();
  const donor = randomUUID();
  must(await owner.rpc('create_level', { p_id: lead, p_org_id: org, p_name: 'Lead' }));
  must(await owner.rpc('create_level', { p_id: donor, p_org_id: org, p_name: 'Donor' }));
  const city = randomUUID();
  const course = randomUUID();
  const scholar = randomUUID();
  const [bsc, ma] = [randomUUID(), randomUUID()];
  must(await owner.rpc('create_field', { p_id: city, p_org_id: org, p_name: 'City', p_type: 'text' }));
  must(
    await owner.rpc('create_field', {
      p_id: course, p_org_id: org, p_name: 'Course', p_type: 'select', p_options: [{ id: bsc, label: 'BSc' }, { id: ma, label: 'MA' }],
    }),
  );
  must(await owner.rpc('create_field', { p_id: scholar, p_org_id: org, p_name: 'Scholarship', p_type: 'boolean' }));
  const group = randomUUID();
  must(await owner.rpc('create_field_group', { p_id: group, p_org_id: org, p_name: 'Student' }));
  must(await owner.rpc('set_field_group_members', { p_group_id: group, p_field_ids: [course, scholar] }));

  const create = async (pool: string, name: string, extra: Record<string, unknown> = {}) => {
    const id = randomUUID();
    must(await owner.rpc('create_contact', { p_id: id, p_pool_id: pool, p_full_name: name, ...extra }));
    return id;
  };
  const asha = await create(students, 'Asha Rao', {
    p_level_id: lead,
    p_phones: [{ id: randomUUID(), value: '98450 12345', label: 'mobile' }],
    p_tags: ['donor'],
    p_fields: [
      { field_id: city, value: 'Bengaluru' },
      { field_id: course, value: bsc },
      { field_id: scholar, value: true },
    ],
  });
  const bala = await create(parents, 'Bala Iyer', { p_level_id: donor, p_tags: ['volunteer'], p_fields: [{ field_id: city, value: 'Mysuru' }] });
  const chitra = await create(students, 'Chitra Nair', { p_fields: [{ field_id: scholar, value: false }] });
  must(await owner.rpc('add_contact_to_pool', { p_contact_id: chitra, p_pool_id: parents }));
  const dev = await create(students, 'Dev Kumar', { p_tags: ['donor'] });
  must(await owner.rpc('set_contact_archived', { p_contact_id: dev, p_archived: true }));

  must(await owner.rpc('add_note', { p_id: randomUUID(), p_contact_id: asha, p_body: 'Met at the fair' }));
  const chitraCall = new Date(Date.now() - 40 * DAY).toISOString();
  must(await owner.rpc('log_call', { p_id: randomUUID(), p_contact_id: chitra, p_outcome: 'reached', p_occurred_at: chitraCall }));

  for (let start = 0; start < bulk; start += 1000) {
    const rows = Array.from({ length: Math.min(1000, bulk - start) }, (_, k) => ({
      id: randomUUID(),
      full_name: `Zz Bulk ${String(start + k).padStart(5, '0')}`,
    }));
    must(await owner.rpc('import_contacts', { p_batch_id: randomUUID(), p_pool_id: students, p_rows: rows, p_add_existing: false }));
  }
  return { user, owner, orgName, contacts: { asha, bala, chitra }, chitraCall };
}

const count = (page: Page) => page.getByTestId('contact-count');
const list = (page: Page) => page.getByRole('list', { name: 'Contacts' });
const names = (page: Page) => list(page).getByRole('listitem').locator('.font-medium.truncate');
const row = (page: Page, name: string) => list(page).getByRole('listitem').filter({ hasText: name });
const search = (page: Page) => page.getByRole('searchbox', { name: 'Search contacts' });
const filterSelect = (page: Page, label: string) => page.getByRole('combobox', { name: label, exact: true });

async function synced(page: Page) {
  await expect(page.getByTestId('sync-status')).toHaveAttribute('data-state', 'synced', { timeout: 60_000 });
}

test.use({ locale: 'en-GB' });

test('searches and filters the org contacts, shows last contacted and keeps filters when coming back', async ({ page }) => {
  const world = await listWorld();
  await signInDevice(page, world.user);
  await page.goto('/contacts');
  await synced(page);

  await expect(count(page)).toHaveText('3 contacts');
  await expect(names(page)).toHaveText(['Asha Rao', 'Bala Iyer', 'Chitra Nair']);
  await expect(row(page, 'Asha Rao')).toContainText('98450 12345 · Lead');
  await expect(row(page, 'Asha Rao').getByTestId('last-contacted')).toContainText('Today');
  await expect(row(page, 'Bala Iyer').getByTestId('last-contacted')).toContainText('Never');
  const callDay = new Date(world.chitraCall);
  const expected = callDay.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    ...(callDay.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }),
  });
  await expect(row(page, 'Chitra Nair').getByTestId('last-contacted')).toContainText(expected);

  // Search by name and by phone digits.
  await search(page).fill('bal');
  await expect(names(page)).toHaveText(['Bala Iyer']);
  await search(page).fill('45012');
  await expect(names(page)).toHaveText(['Asha Rao']);
  await search(page).fill('nobody');
  await expect(page.getByText('No contacts match', { exact: true })).toBeVisible();
  await search(page).fill('');
  await expect(count(page)).toHaveText('3 contacts');

  await page.getByRole('button', { name: 'Filters' }).click();
  await filterSelect(page, 'Level').selectOption({ label: 'Donor' });
  await expect(names(page)).toHaveText(['Bala Iyer']);
  await filterSelect(page, 'Level').selectOption({ label: 'No level' });
  await expect(names(page)).toHaveText(['Chitra Nair']);
  await filterSelect(page, 'Level').selectOption({ label: 'Any' });

  // The archived contact also carries the tag but is not listed.
  await filterSelect(page, 'Tag').selectOption('donor');
  await expect(names(page)).toHaveText(['Asha Rao']);
  await filterSelect(page, 'Tag').selectOption({ label: 'Any' });

  await filterSelect(page, 'Flag').selectOption({ label: 'Scholarship' });
  await expect(names(page)).toHaveText(['Asha Rao']);
  await filterSelect(page, 'Flag').selectOption({ label: 'Any' });

  // Chitra has the group's flag stored as off, which is not a value.
  await filterSelect(page, 'Field group').selectOption({ label: 'Student' });
  await expect(names(page)).toHaveText(['Asha Rao']);
  await filterSelect(page, 'Field group').selectOption({ label: 'Any' });

  await filterSelect(page, 'Field').selectOption({ label: 'City' });
  await expect(names(page)).toHaveText(['Asha Rao', 'Bala Iyer']);
  await page.getByRole('searchbox', { name: 'City value' }).fill('SURU');
  await expect(names(page)).toHaveText(['Bala Iyer']);
  await filterSelect(page, 'Field').selectOption({ label: 'Course' });
  await filterSelect(page, 'Course value').selectOption({ label: 'MA' });
  await expect(page.getByText('No contacts match', { exact: true })).toBeVisible();
  await filterSelect(page, 'Course value').selectOption({ label: 'BSc' });
  await expect(names(page)).toHaveText(['Asha Rao']);
  await expect(page.getByRole('button', { name: 'Filters (1)' })).toBeVisible();

  // Filters live in the address: opening a contact and going back restores the list.
  await row(page, 'Asha Rao').getByRole('link').click();
  await expect(page.getByRole('heading', { name: 'Asha Rao' })).toBeVisible();
  await page.goBack();
  await expect(names(page)).toHaveText(['Asha Rao']);
  await expect(filterSelect(page, 'Course value')).toHaveValue(/.+/);
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(count(page)).toHaveText('3 contacts');

  // The pool choice in the header narrows the list.
  await page.getByRole('combobox', { name: 'Pool' }).selectOption({ label: 'Parents · viewer' });
  await expect(names(page)).toHaveText(['Bala Iyer', 'Chitra Nair']);

  // Last contacted follows what sync delivers.
  must(await world.owner.rpc('add_note', { p_id: randomUUID(), p_contact_id: world.contacts.bala, p_body: 'Called back' }));
  await expect(row(page, 'Bala Iyer').getByTestId('last-contacted')).toContainText('Today', { timeout: 30_000 });
});

test('renders only the visible rows of a large list and reaches the end by keyboard on a phone', async ({ page }) => {
  test.setTimeout(180_000);
  const world = await listWorld(1500);
  await page.setViewportSize({ width: 390, height: 844 });
  await signInDevice(page, world.user);
  await page.goto('/contacts');
  await synced(page);
  await expect(count(page)).toHaveText('1503 contacts');

  const rendered = await list(page).getByRole('listitem').count();
  expect(rendered).toBeGreaterThan(5);
  expect(rendered).toBeLessThan(60);
  await expect(list(page).getByRole('listitem').first()).toHaveAttribute('aria-setsize', '1503');

  // Keyboard: Tab from the search box to the first contact, End to the last, Up one.
  await search(page).focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(page.locator(':focus')).toContainText('Asha Rao');
  await page.keyboard.press('End');
  await expect(page.locator(':focus')).toContainText('Zz Bulk 01499');
  await expect(page.locator(':focus')).toBeInViewport();
  await page.keyboard.press('ArrowUp');
  await expect(page.locator(':focus')).toContainText('Zz Bulk 01498');
  expect(await list(page).getByRole('listitem').count()).toBeLessThan(60);

  // Scrolling back to the top renders the first rows again.
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(row(page, 'Asha Rao')).toBeInViewport();

  await search(page).fill('bulk 0070');
  await expect(count(page)).toHaveText('10 contacts');
  await expect(names(page).first()).toHaveText('Zz Bulk 00700');
});
