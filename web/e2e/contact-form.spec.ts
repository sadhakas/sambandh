import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { adminClient, clientFor, createUser, type TestUser } from '../../tests/helpers/clients';
import { signInDevice } from './world';

function must<T extends { error: { message: string } | null }>(r: T): T {
  if (r.error) throw new Error(r.error.message);
  return r;
}

// A 1x1 PNG.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

interface FormWorld {
  user: TestUser;
  owner: SupabaseClient;
  orgName: string;
  viewOrgName: string;
  pools: Record<'students' | 'parents' | 'view', string>;
  fields: Record<'city' | 'course' | 'skills' | 'scholar' | 'shop' | 'fee' | 'loose', string>;
  options: Record<'bsc' | 'js' | 'sql', string>;
  level: string;
  asha: string;
  ashaPhone: string;
  ashaEmail: string;
  parentContact: string;
}

/**
 * Org Form (default country IN): the user edits Students and views Parents. Fields of every
 * kind in groups Student and Vendor plus one in no group. Org View: the user only views.
 * The owner writes everything through the anon key.
 */
async function formWorld(): Promise<FormWorld> {
  const admin = adminClient();
  const tag = randomUUID().slice(0, 8);
  const user = await createUser('form');
  const ownerUser = await createUser('form-owner');
  const org = async (name: string) => {
    const id = (must(await admin.from('orgs').insert({ name, default_country: 'IN' }).select('id').single()).data as { id: string }).id;
    must(
      await admin.from('org_members').insert([
        { org_id: id, user_id: ownerUser.id, role: 'owner' },
        { org_id: id, user_id: user.id, role: 'member' },
      ]),
    );
    return id;
  };
  const orgName = `Form ${tag}`;
  const viewOrgName = `View ${tag}`;
  const formOrg = await org(orgName);
  const viewOrg = await org(viewOrgName);
  const rows = must(
    await admin
      .from('pools')
      .insert([
        { org_id: formOrg, name: 'Students' },
        { org_id: formOrg, name: 'Parents' },
        { org_id: viewOrg, name: 'Watchers' },
      ])
      .select('id, name'),
  ).data as { id: string; name: string }[];
  const pool = (name: string) => rows.find((p) => p.name === name)!.id;
  const pools = { students: pool('Students'), parents: pool('Parents'), view: pool('Watchers') };
  const owner = await clientFor(ownerUser);
  must(await owner.rpc('set_pool_member', { p_pool_id: pools.students, p_user_id: user.id, p_role: 'editor' }));
  must(await owner.rpc('set_pool_member', { p_pool_id: pools.parents, p_user_id: user.id, p_role: 'viewer' }));
  must(await owner.rpc('set_pool_member', { p_pool_id: pools.view, p_user_id: user.id, p_role: 'viewer' }));

  const level = randomUUID();
  must(await owner.rpc('create_level', { p_id: level, p_org_id: formOrg, p_name: 'Lead' }));
  const fields = {
    city: randomUUID(),
    course: randomUUID(),
    skills: randomUUID(),
    scholar: randomUUID(),
    shop: randomUUID(),
    fee: randomUUID(),
    loose: randomUUID(),
  };
  const options = { bsc: randomUUID(), js: randomUUID(), sql: randomUUID() };
  const field = async (id: string, name: string, type: string, opts?: { id: string; label: string }[]) =>
    must(await owner.rpc('create_field', { p_id: id, p_org_id: formOrg, p_name: name, p_type: type, ...(opts && { p_options: opts }) }));
  await field(fields.city, 'City', 'text');
  await field(fields.course, 'Course', 'select', [{ id: options.bsc, label: 'BSc' }]);
  await field(fields.skills, 'Skills', 'multi_select', [
    { id: options.js, label: 'JavaScript' },
    { id: options.sql, label: 'SQL' },
  ]);
  await field(fields.scholar, 'Scholarship', 'boolean');
  await field(fields.shop, 'Shop name', 'text');
  await field(fields.fee, 'Fee', 'number');
  await field(fields.loose, 'Loose notes', 'text');
  const group = async (name: string, ids: string[]) => {
    const id = randomUUID();
    must(await owner.rpc('create_field_group', { p_id: id, p_org_id: formOrg, p_name: name }));
    must(await owner.rpc('set_field_group_members', { p_group_id: id, p_field_ids: ids }));
  };
  await group('Student', [fields.city, fields.course, fields.skills, fields.scholar]);
  await group('Vendor', [fields.city, fields.shop, fields.fee]);

  const asha = randomUUID();
  const ashaPhone = randomUUID();
  const ashaEmail = randomUUID();
  must(
    await owner.rpc('create_contact', {
      p_id: asha,
      p_pool_id: pools.students,
      p_full_name: 'Asha Rao',
      p_phones: [{ id: ashaPhone, value: '+91 98450 12345', label: 'mobile' }],
      p_emails: [{ id: ashaEmail, value: 'asha@example.org', label: '' }],
      p_tags: ['donor'],
      p_fields: [
        { field_id: fields.city, value: 'Pune' },
        { field_id: fields.loose, value: 'keep me' },
      ],
    }),
  );
  const parentContact = randomUUID();
  must(await owner.rpc('create_contact', { p_id: parentContact, p_pool_id: pools.parents, p_full_name: 'Bala Parent' }));
  return { user, owner, orgName, viewOrgName, pools, fields, options, level, asha, ashaPhone, ashaEmail, parentContact };
}

const status = (page: Page) => page.getByTestId('sync-status');

async function synced(page: Page) {
  await expect(status(page)).toHaveAttribute('data-state', 'synced', { timeout: 60_000 });
}

async function chooseOrg(page: Page, name: string) {
  await page.getByRole('combobox', { name: 'Organisation' }).selectOption({ label: name });
}

const section = (page: Page, title: string) => page.getByRole('region', { name: title, exact: true });

interface ServerContact {
  full_name: string;
  address: string;
  level_id: string | null;
  photo_path: string | null;
  contact_phones: { value: string; label: string }[];
  contact_emails: { value: string; label: string }[];
  contact_tags: { tag: string }[];
  contact_field_values: { field_id: string; value: unknown }[];
  contact_pools: { pool_id: string }[];
}

/** The contact as the owner reads it from the server with the anon key. */
async function onServer(owner: SupabaseClient, id: string): Promise<ServerContact | null> {
  const { data } = await owner
    .from('contacts')
    .select(
      'full_name, address, level_id, photo_path, contact_phones(value, label), contact_emails(value, label), contact_tags(tag), contact_field_values(field_id, value), contact_pools(pool_id)',
    )
    .eq('id', id)
    .maybeSingle();
  return data as ServerContact | null;
}

test.use({ locale: 'en-GB' });

test('adds a contact with group chips, field search, several phones, a photo, and saves at once', async ({ page }) => {
  const w = await formWorld();
  await signInDevice(page, w.user);
  await page.goto('/contacts');
  await synced(page);
  await chooseOrg(page, w.orgName);

  await page.getByRole('link', { name: 'Add contact' }).click();
  await expect(page).toHaveURL(/\/contacts\/new$/);
  await expect(page.getByRole('heading', { level: 1, name: 'New contact' })).toBeVisible();
  // Only pools this account edits are offered.
  await expect(page.getByLabel('Add to pool').locator('option')).toHaveText(['Students']);

  await page.getByLabel('Full name').fill('Meera Iyer');
  await page.getByLabel('Phone 1', { exact: true }).fill('+91 99000 11111');
  await page.getByLabel('Label for phone 1').fill('mobile');
  await page.getByRole('button', { name: 'Add phone' }).click();
  await expect(page.getByLabel('Phone 2', { exact: true })).toBeFocused();
  await page.keyboard.type('080 2222 3333');
  await page.getByRole('button', { name: 'Add email' }).click();
  await page.keyboard.type('meera@example.org');
  await page.getByLabel('Address').fill('4 Park Street');
  await page.getByLabel('Level').selectOption({ label: 'Lead' });
  await page.getByLabel('Tags').fill('vip, alumni');
  await expect(page.getByRole('list', { name: 'Chosen tags' }).getByRole('listitem')).toHaveText(['vip', 'alumni']);

  // No chip chosen: only standard fields; chips show the union of their groups, once each.
  const chips = page.getByRole('group', { name: 'Field groups' });
  const fields = page.getByTestId('custom-fields');
  await expect(page.getByText('Choose a group or search to fill in more fields.')).toBeVisible();
  await chips.getByRole('button', { name: 'Student' }).click();
  await expect(chips.getByRole('button', { name: 'Student' })).toHaveAttribute('aria-pressed', 'true');
  await chips.getByRole('button', { name: 'Vendor' }).click();
  await expect(fields.getByText('City')).toHaveCount(1);
  await expect(fields.locator('label, legend')).toHaveText(['City', 'Course', 'Skills', 'Scholarship', 'Shop name', 'Fee']);
  await chips.getByRole('button', { name: 'Vendor' }).click();
  await expect(fields.locator('label, legend')).toHaveText(['City', 'Course', 'Skills', 'Scholarship']);

  await page.getByLabel('City').fill('Mysuru');
  await page.getByLabel('Course').selectOption({ label: 'BSc' });
  await fields.getByRole('button', { name: 'SQL' }).click();
  await page.getByRole('switch', { name: 'Scholarship' }).check();
  // Search covers every field, including one in no group.
  await page.getByRole('searchbox', { name: 'Search fields' }).fill('loose');
  await expect(fields.locator('label, legend')).toHaveText(['Loose notes']);
  await page.getByLabel('Loose notes').fill('met at the fair');
  await page.getByRole('searchbox', { name: 'Search fields' }).fill('');
  // A field holding a value stays visible after the search is cleared.
  await expect(fields.locator('label, legend')).toHaveText(['City', 'Course', 'Skills', 'Scholarship', 'Loose notes']);

  await page.getByLabel('Photo file').setInputFiles({ name: 'meera.png', mimeType: 'image/png', buffer: PNG });
  await expect(page.getByRole('img', { name: 'New photo' })).toBeVisible();

  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Meera Iyer' })).toBeVisible();
  const id = page.url().split('/').at(-1)!;
  await expect(section(page, 'Phones').getByRole('listitem')).toHaveCount(2);
  await expect(section(page, 'Tags and flags')).toContainText('vip');
  await expect(section(page, 'Tags and flags')).toContainText('Scholarship');
  await expect(page.getByTestId('contact-level')).toContainText('Lead');
  await expect(section(page, 'Details')).toContainText('Mysuru');
  await expect(page.getByText('Photo saved for Meera Iyer.')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('img', { name: 'Photo of Meera Iyer' })).toBeVisible({ timeout: 30_000 });

  await expect.poll(async () => (await onServer(w.owner, id))?.photo_path ?? null, { timeout: 30_000 }).toMatch(/\//);
  const server = (await onServer(w.owner, id))!;
  expect(server).toMatchObject({ full_name: 'Meera Iyer', address: '4 Park Street', level_id: w.level, contact_pools: [{ pool_id: w.pools.students }] });
  expect(server.contact_phones.map((p) => [p.value, p.label]).sort()).toEqual([
    ['+91 99000 11111', 'mobile'],
    ['080 2222 3333', ''],
  ]);
  expect(server.contact_emails).toEqual([{ value: 'meera@example.org', label: '' }]);
  expect(server.contact_tags.map((t) => t.tag).sort()).toEqual(['alumni', 'vip']);
  expect(Object.fromEntries(server.contact_field_values.map((v) => [v.field_id, v.value]))).toEqual({
    [w.fields.city]: 'Mysuru',
    [w.fields.course]: w.options.bsc,
    [w.fields.skills]: [w.options.sql],
    [w.fields.scholar]: true,
    [w.fields.loose]: 'met at the fair',
  });

  // The chips are remembered on this device; Reset clears them.
  await page.goto('/contacts/new');
  await expect(page.getByRole('group', { name: 'Field groups' }).getByRole('button', { name: 'Student' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.reload();
  const again = page.getByRole('group', { name: 'Field groups' });
  await expect(again.getByRole('button', { name: 'Student' })).toHaveAttribute('aria-pressed', 'true');
  await expect(again.getByRole('button', { name: 'Vendor' })).toHaveAttribute('aria-pressed', 'false');
  await again.getByRole('button', { name: 'Reset' }).click();
  await expect(again.getByRole('button', { name: 'Student' })).toHaveAttribute('aria-pressed', 'false');
  await page.reload();
  await expect(page.getByRole('group', { name: 'Field groups' }).getByRole('button', { name: 'Student' })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
});

test('edits a contact: only changed values are sent, an edited phone replaced, fields cleared', async ({ page }) => {
  const w = await formWorld();
  // Someone else changes the address while the form is open; the form must not overwrite it.
  await signInDevice(page, w.user);
  await page.goto(`/contacts/${w.asha}`);
  await synced(page);
  await page.getByRole('link', { name: 'Edit' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Edit Asha Rao' })).toBeVisible();
  await expect(page.getByLabel('Add to pool')).toHaveCount(0);
  await expect(page.getByLabel('Full name')).toHaveValue('Asha Rao');
  await expect(page.getByLabel('Phone 1', { exact: true })).toHaveValue('+91 98450 12345');
  // Stored values show whatever the chips.
  await expect(page.getByTestId('custom-fields').locator('label, legend')).toHaveText(['City', 'Loose notes']);

  must(await w.owner.rpc('update_contact', { p_contact_id: w.asha, p_address: 'Set elsewhere' }));

  await page.getByLabel('Full name').fill('Asha R. Rao');
  await page.getByLabel('Phone 1', { exact: true }).fill('+91 98450 99999');
  await page.getByRole('button', { name: 'Remove email 1' }).click();
  await page.getByRole('button', { name: 'Remove tag donor' }).click();
  await page.getByLabel('Tags').fill('mentor');
  await page.getByLabel('City').fill('');
  await page.getByRole('searchbox', { name: 'Search fields' }).fill('fee');
  await page.getByLabel('Fee', { exact: true }).fill('1500');
  await page.getByLabel('Fee', { exact: true }).press('Enter');

  await expect(page.getByRole('heading', { level: 1, name: 'Asha R. Rao' })).toBeVisible();
  await expect(section(page, 'Phones')).toContainText('+91 98450 99999');
  await expect(section(page, 'Phones')).not.toContainText('12345');
  await expect(section(page, 'Emails')).toHaveCount(0);
  await expect(section(page, 'Tags and flags')).toHaveText(/mentor/);
  await expect(section(page, 'Details')).not.toContainText('Pune');
  await expect(section(page, 'Details')).toContainText('1500');

  await expect.poll(async () => (await onServer(w.owner, w.asha))?.full_name, { timeout: 30_000 }).toBe('Asha R. Rao');
  await expect.poll(async () => (await onServer(w.owner, w.asha))?.contact_tags.map((t) => t.tag), { timeout: 30_000 }).toEqual(['mentor']);
  const server = (await onServer(w.owner, w.asha))!;
  expect(server.address).toBe('Set elsewhere');
  expect(server.contact_phones).toEqual([{ value: '+91 98450 99999', label: 'mobile' }]);
  expect(server.contact_emails).toEqual([]);
  expect(Object.fromEntries(server.contact_field_values.map((v) => [v.field_id, v.value]))).toEqual({
    [w.fields.loose]: 'keep me',
    [w.fields.fee]: 1500,
  });
  await synced(page);
  await expect(section(page, 'Address')).toContainText('Set elsewhere');
});

test('saves offline at once and sends it when back online; Save and add another for rapid entry', async ({ page, context }) => {
  const w = await formWorld();
  await signInDevice(page, w.user);
  await page.goto('/contacts');
  await synced(page);
  await chooseOrg(page, w.orgName);
  await page.getByRole('link', { name: 'Add contact' }).click();

  await context.setOffline(true);
  await expect(status(page)).toHaveAttribute('data-state', 'offline');
  await expect(page.getByRole('button', { name: 'Add photo' })).toBeDisabled();
  await expect(page.getByText('Photos need a connection.')).toBeVisible();

  // An empty name is caught before anything is saved.
  await page.getByRole('button', { name: 'Save and add another' }).click();
  await expect(page.getByText('Enter a name.')).toBeVisible();
  await expect(page.getByLabel('Full name')).toBeFocused();

  await page.keyboard.type('Offline One');
  await page.getByLabel('Phone 1', { exact: true }).fill('98450 10001');
  await page.getByRole('button', { name: 'Save and add another' }).click();
  await expect(page.getByText('Saved Offline One.')).toBeVisible();
  await expect(page.getByLabel('Full name')).toHaveValue('');
  await expect(page.getByLabel('Full name')).toBeFocused();
  await expect(page.getByLabel('Phone 1', { exact: true })).toHaveValue('');
  await page.keyboard.type('Offline Two');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1, name: 'Offline Two' })).toBeVisible();
  await expect(status(page)).toContainText('2 waiting');

  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Contacts' }).click();
  await page.getByRole('searchbox', { name: 'Search contacts' }).fill('offline');
  await expect(page.getByRole('list', { name: 'Contacts' }).getByRole('link')).toHaveCount(2);

  await context.setOffline(false);
  await synced(page);
  await expect(status(page)).not.toContainText('waiting');
  const { data } = await w.owner.from('contacts').select('full_name, contact_phones(value)').like('full_name', 'Offline %').order('full_name');
  expect(data).toEqual([
    { full_name: 'Offline One', contact_phones: [{ value: '98450 10001' }] },
    { full_name: 'Offline Two', contact_phones: [] },
  ]);
});

test('a photo chosen for a new contact is stored once the contact reaches the server, and can be removed', async ({ page }) => {
  const w = await formWorld();
  await signInDevice(page, w.user);
  await page.goto('/contacts');
  await synced(page);
  await chooseOrg(page, w.orgName);
  await page.getByRole('link', { name: 'Add contact' }).click();
  await page.getByLabel('Full name').fill('Photo First');
  await page.getByLabel('Photo file').setInputFiles({ name: 'p.png', mimeType: 'image/png', buffer: PNG });
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Photo First' })).toBeVisible();
  await expect(page.getByText('Photo saved for Photo First.')).toBeVisible({ timeout: 30_000 });
  const id = page.url().split('/').at(-1)!;

  // Remove it from the edit form.
  await page.getByRole('link', { name: 'Edit' }).click();
  await expect(page.getByRole('img', { name: 'Photo of Photo First' })).toBeVisible();
  await page.getByRole('button', { name: 'Remove photo' }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Photo removed for Photo First.')).toBeVisible({ timeout: 30_000 });
  await expect.poll(async () => (await onServer(w.owner, id))?.photo_path, { timeout: 30_000 }).toBeNull();
});

test('viewers get no add or edit form', async ({ page }) => {
  const w = await formWorld();
  await signInDevice(page, w.user);
  await page.goto('/contacts');
  await synced(page);
  await chooseOrg(page, w.viewOrgName);
  await expect(page.getByRole('heading', { level: 1, name: 'Contacts' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Add contact' })).toHaveCount(0);
  await page.goto('/contacts/new');
  await expect(page.getByText(`You cannot add contacts in ${w.viewOrgName}`)).toBeVisible();

  await page.goto(`/contacts/${w.parentContact}/edit`);
  await expect(page.getByText('You can view this contact but not edit it')).toBeVisible();
  await expect(page.getByLabel('Full name')).toHaveCount(0);
  await page.goto(`/contacts/${randomUUID()}/edit`);
  await expect(page.getByText('This contact is not on this device.')).toBeVisible();
});

test('the form fits a phone and works from the keyboard', async ({ page }) => {
  const w = await formWorld();
  await page.setViewportSize({ width: 390, height: 844 });
  await signInDevice(page, w.user);
  await page.goto(`/contacts/${w.asha}/edit`);
  await synced(page);
  await expect(page.getByLabel('Full name')).toHaveValue('Asha Rao');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  // The save bar stays reachable above the bottom tabs.
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeInViewport();

  await page.getByRole('button', { name: 'Back' }).focus();
  await page.keyboard.press('Tab');
  await expect(page.locator(':focus')).toHaveText('Add photo');
  await page.keyboard.press('Tab');
  await expect(page.locator(':focus')).toHaveAttribute('id', 'contact-name');
  await page.keyboard.press('End');
  await page.keyboard.type(' K');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1, name: 'Asha Rao K' })).toBeVisible();
});
