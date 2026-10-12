import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { adminClient, clientFor, createUser, type TestUser } from '../../tests/helpers/clients';
import { signInDevice } from './world';

function must<T extends { error: { message: string } | null }>(r: T): T {
  if (r.error) throw new Error(r.error.message);
  return r;
}

interface SettingsWorld {
  org: string;
  pool: string;
  admin: TestUser;
  member: TestUser;
  owner: SupabaseClient;
}

/** One org: an owner (seeds through the anon key), an org admin, and a plain member who edits pool Students. */
async function settingsWorld(): Promise<SettingsWorld> {
  const service = adminClient();
  const [ownerUser, admin, member] = await Promise.all([createUser('ui-set-owner'), createUser('ui-set-admin'), createUser('ui-set-member')]);
  const org = (must(await service.from('orgs').insert({ name: `Seva ${randomUUID().slice(0, 8)}` }).select('id').single()).data as { id: string }).id;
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
  must(await owner.rpc('set_pool_member', { p_pool_id: pool, p_user_id: member.id, p_role: 'editor' }));
  return { org, pool, admin, member, owner };
}

const synced = (page: Page) =>
  expect(page.getByTestId('sync-status')).toHaveAttribute('data-state', 'synced', { timeout: 60_000 });
const orgTab = (page: Page, name: string) => page.getByRole('navigation', { name: 'Organisation sections' }).getByRole('link', { name });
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

type Row = Record<string, unknown>;

async function rows(owner: SupabaseClient, table: string, columns: string, column: string, value: string): Promise<Row[]> {
  return (must(await owner.from(table).select(columns).eq(column, value)).data ?? []) as unknown as Row[];
}

test('an org admin at phone width creates a select field, renames and archives options keeping their ids, renames and archives the field', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });
  const w = await settingsWorld();
  await open(page, w.admin, '/org');

  await page.getByRole('link', { name: 'Fields' }).click();
  await expect(page).toHaveURL(/\/org\/fields$/);
  await expect(page.getByText('No custom fields yet')).toBeVisible();
  await page.getByRole('button', { name: 'New field' }).click();
  const form = page.getByRole('form', { name: 'New field' });
  await form.getByLabel('Name').fill('Class');
  await form.getByLabel('Type').selectOption('select');
  await form.getByLabel('Options').fill('Nine\nTen\n\nnine');
  await form.getByRole('button', { name: 'Create field' }).click();
  await expect(notices(page)).toContainText('Field Class created.', LATER);
  const fields = page.getByRole('list', { name: 'Fields', exact: true });
  await expect(fields.getByRole('link', { name: /Class/ })).toContainText('Nine, Ten', LATER);

  const [field] = await rows(w.owner, 'field_definitions', 'id, name, type', 'org_id', w.org);
  expect(field).toMatchObject({ name: 'Class', type: 'select' });
  const options = async () =>
    (await rows(w.owner, 'field_options', 'id, label, archived, position', 'field_id', field!.id as string)).sort(
      (a, b) => (a.position as number) - (b.position as number),
    );
  const before = await options();
  expect(before.map((o) => o.label)).toEqual(['Nine', 'Ten']);

  await fields.getByRole('link', { name: /Class/ }).click();
  await expect(page.getByText('The type (Select (one option)) is fixed once a field exists.')).toBeVisible();
  const list = page.getByRole('list', { name: 'Options' });
  await list.getByRole('button', { name: 'Rename Nine' }).click();
  await list.getByLabel('New label for Nine').fill('ten');
  await expect(list.getByRole('alert')).toHaveText('Another option already has this label.');
  await expect(list.getByRole('button', { name: 'Save' })).toBeDisabled();
  await list.getByLabel('New label for Nine').fill('IX');
  await list.getByRole('button', { name: 'Save' }).click();
  await expect(list.getByRole('listitem', { name: 'IX' })).toBeVisible(LATER);
  await list.getByRole('button', { name: 'Archive Ten' }).click();
  await expect(list.getByRole('listitem', { name: 'Ten' })).toContainText('archived', LATER);
  await page.getByLabel('New option').fill('Eleven');
  await page.getByRole('button', { name: 'Add option' }).click();
  await expect(list.getByRole('listitem')).toHaveCount(3, LATER);
  await expect(page.getByLabel('New option')).toHaveValue('');
  expect(await options()).toEqual([
    { id: before[0]!.id, label: 'IX', archived: false, position: 0 },
    { id: before[1]!.id, label: 'Ten', archived: true, position: 1 },
    expect.objectContaining({ label: 'Eleven', archived: false }),
  ]);

  await page.getByLabel('Field name').fill('Grade');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('heading', { name: /Grade/ })).toBeVisible(LATER);
  await page.getByRole('button', { name: 'Archive field' }).click();
  await expect(page.getByRole('group', { name: 'Archive Grade?' })).toContainText('the values contacts have are kept');
  await page.getByRole('button', { name: 'Archive', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Restore field' })).toBeVisible(LATER);
  expect(await rows(w.owner, 'field_definitions', 'name, archived', 'id', field!.id as string)).toEqual([{ name: 'Grade', archived: true }]);
  await fits(page, 390);

  await page.getByRole('link', { name: 'All fields' }).click();
  await expect(page.getByRole('list', { name: 'Archived fields' }).getByRole('link', { name: /Grade/ })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Fields', exact: true })).toHaveCount(0);
});

test('an org admin makes a field group, changes its fields, renames and deletes it', async ({ page }) => {
  test.setTimeout(120_000);
  const w = await settingsWorld();
  for (const [name, type] of [
    ['School', 'text'],
    ['Graduated', 'boolean'],
    ['Old', 'text'],
  ] as const) {
    must(await w.owner.rpc('create_field', { p_id: randomUUID(), p_org_id: w.org, p_name: name, p_type: type, p_options: [] }));
  }
  const [old] = await rows(w.owner, 'field_definitions', 'id', 'name', 'Old');
  must(await w.owner.rpc('set_field_archived', { p_field_id: old!.id, p_archived: true }));
  await open(page, w.admin, '/org/groups');

  await page.getByRole('button', { name: 'New group' }).click();
  const form = page.getByRole('form', { name: 'New group' });
  await form.getByLabel('Name').fill('Student');
  // Archived fields are not offered for a new group.
  await expect(form.getByRole('checkbox')).toHaveCount(2);
  await form.getByRole('checkbox', { name: /School/ }).check();
  await form.getByRole('button', { name: 'Create group' }).click();
  await expect(notices(page)).toContainText('Group Student created.', LATER);
  const groups = page.getByRole('list', { name: 'Field groups' });
  await expect(groups.getByRole('link', { name: /Student/ })).toContainText('School', LATER);
  const [group] = await rows(w.owner, 'field_groups', 'id, name', 'org_id', w.org);
  const members = async () => (await rows(w.owner, 'field_group_members', 'field_id', 'group_id', group!.id as string)).length;
  expect(await members()).toBe(1);

  await groups.getByRole('link', { name: /Student/ }).click();
  const fieldsForm = page.getByRole('form', { name: 'Group fields' });
  await expect(fieldsForm.getByRole('button', { name: 'Save fields' })).toBeDisabled();
  await fieldsForm.getByRole('checkbox', { name: /Graduated/ }).check();
  await fieldsForm.getByRole('button', { name: 'Save fields' }).click();
  await expect(notices(page)).toContainText('Student fields saved.', LATER);
  await expect.poll(members).toBe(2);

  await page.getByLabel('Group name').fill('Pupil');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Pupil' })).toBeVisible(LATER);

  await page.getByRole('button', { name: 'Delete group' }).click();
  await expect(page.getByRole('group', { name: 'Delete Pupil?' })).toContainText('Contacts and their field values stay as they are');
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page).toHaveURL(/\/org\/groups$/, LATER);
  await expect(page.getByText('No field groups yet')).toBeVisible(LATER);
  expect(await rows(w.owner, 'field_groups', 'id', 'org_id', w.org)).toEqual([]);
});

test('an org admin adds, reorders by keyboard, renames and deletes levels, moving the contacts of an in-use level', async ({ page }) => {
  test.setTimeout(120_000);
  const w = await settingsWorld();
  const contact = randomUUID();
  must(await w.owner.rpc('create_contact', { p_id: contact, p_pool_id: w.pool, p_full_name: 'Asha' }));
  await open(page, w.admin, '/org/levels');
  await expect(page.getByText('No levels yet')).toBeVisible();

  for (const name of ['Lead', 'Met', 'Won']) {
    await page.getByLabel('New level').fill(name);
    await page.getByRole('button', { name: 'Add level' }).click();
    await expect(page.getByRole('list', { name: 'Levels' }).getByRole('listitem', { name })).toBeVisible(LATER);
  }
  const levels = page.getByRole('list', { name: 'Levels' });
  await expect(levels.getByRole('listitem')).toHaveText([/1\. Lead/, /2\. Met/, /3\. Won/]);
  await expect(levels.getByRole('button', { name: 'Move Lead up' })).toBeDisabled();

  await levels.getByRole('button', { name: 'Move Won up' }).focus();
  await page.keyboard.press('Enter');
  await expect(levels.getByRole('listitem')).toHaveText([/1\. Lead/, /2\. Won/, /3\. Met/], LATER);
  await expect(levels.getByRole('button', { name: 'Move Won up' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(levels.getByRole('listitem')).toHaveText([/1\. Won/, /2\. Lead/, /3\. Met/], LATER);
  await expect(levels.getByRole('button', { name: 'Move Won down' })).toBeFocused();
  const order = async () =>
    (await rows(w.owner, 'levels', 'name, position', 'org_id', w.org))
      .sort((a, b) => (a.position as number) - (b.position as number))
      .map((l) => l.name);
  expect(await order()).toEqual(['Won', 'Lead', 'Met']);

  await levels.getByRole('button', { name: 'Rename Won' }).click();
  await levels.getByLabel('New name for Won').fill('Active');
  await levels.getByRole('button', { name: 'Save' }).click();
  await expect(levels.getByRole('listitem', { name: 'Active' })).toBeVisible(LATER);

  const [lead] = await rows(w.owner, 'levels', 'id', 'name', 'Lead');
  must(await w.owner.rpc('set_contact_level', { p_contact_id: contact, p_level_id: lead!.id }));
  await expect(levels.getByRole('listitem', { name: 'Lead' })).toContainText('1 contact on this device', { timeout: 90_000 });
  await levels.getByRole('button', { name: 'Delete Lead' }).click();
  const confirm = levels.getByRole('form', { name: 'Delete Lead?' });
  await expect(confirm).toContainText('1 contact on this device have this level.');
  await confirm.getByLabel('Level to move them to').selectOption({ label: 'Met' });
  await confirm.getByRole('button', { name: 'Delete and move to Met' }).click();
  await expect(notices(page)).toContainText('Level Lead deleted.', LATER);
  await expect(levels.getByRole('listitem')).toHaveText([/1\. Active.*0 contacts/, /2\. Met.*1 contact on this device/], LATER);
  const [moved] = await rows(w.owner, 'contacts', 'level_id', 'id', contact);
  const [met] = await rows(w.owner, 'levels', 'id', 'name', 'Met');
  expect(moved!.level_id).toBe(met!.id);

  await levels.getByRole('button', { name: 'Delete Met' }).click();
  const clearMet = levels.getByRole('form', { name: 'Delete Met?' });
  await clearMet.getByLabel('Leave them without a level').check();
  await clearMet.getByRole('button', { name: 'Delete level' }).click();
  await expect(levels.getByRole('listitem')).toHaveText([/1\. Active/], LATER);
  await levels.getByRole('button', { name: 'Delete Active' }).click();
  const deleteActive = levels.getByRole('form', { name: 'Delete Active?' });
  await expect(deleteActive).toContainText('No contact on this device has this level.');
  await deleteActive.getByRole('button', { name: 'Delete level' }).click();
  await expect(page.getByText('No levels yet')).toBeVisible(LATER);
  expect(await rows(w.owner, 'contacts', 'level_id', 'id', contact)).toEqual([{ level_id: null }]);
});

test('a plain member reads fields, groups and levels without controls; offline the admin screens say so', async ({ page, browser, context }) => {
  test.setTimeout(120_000);
  const w = await settingsWorld();
  const field = randomUUID();
  must(
    await w.owner.rpc('create_field', {
      p_id: field,
      p_org_id: w.org,
      p_name: 'Class',
      p_type: 'select',
      p_options: [{ id: randomUUID(), label: 'Nine' }],
    }),
  );
  const group = randomUUID();
  must(await w.owner.rpc('create_field_group', { p_id: group, p_org_id: w.org, p_name: 'Student' }));
  must(await w.owner.rpc('set_field_group_members', { p_group_id: group, p_field_ids: [field] }));
  must(await w.owner.rpc('create_level', { p_id: randomUUID(), p_org_id: w.org, p_name: 'Lead' }));

  const member = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await open(member, w.member, '/org/fields');
  await expect(member.getByText('Org owners and admins manage fields. You can read them here.')).toBeVisible();
  await expect(member.getByRole('button', { name: 'New field' })).toHaveCount(0);
  await member.getByRole('link', { name: /Class/ }).click();
  await expect(member.getByRole('list', { name: 'Options' })).toContainText('Nine');
  await expect(member.getByRole('button', { name: /Rename|Archive|Add option/ })).toHaveCount(0);
  await expect(member.getByLabel('Field name')).toHaveCount(0);
  await member.getByRole('link', { name: 'Groups' }).click();
  await member.getByRole('link', { name: /Student/ }).click();
  await expect(member.getByRole('list', { name: 'Fields in the group' })).toHaveText('Class');
  await expect(member.getByRole('button', { name: 'Delete group' })).toHaveCount(0);
  await orgTab(member, 'Levels').click();
  await expect(member).toHaveURL(/\/org\/levels$/);
  await expect(member.getByRole('list', { name: 'Levels' }).getByRole('listitem', { name: 'Lead' })).toBeVisible();
  await expect(member.getByRole('list', { name: 'Levels' }).getByRole('button')).toHaveCount(0);
  await expect(member.getByRole('form', { name: 'Add a level' })).toHaveCount(0);
  await fits(member, 390);
  await member.close();

  await open(page, w.admin, '/org/levels');
  await expect(page.getByRole('list', { name: 'Levels' }).getByRole('listitem', { name: 'Lead' })).toBeVisible();
  await context.setOffline(true);
  await expect(page.getByText('You are offline. Level changes need a connection.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Delete Lead' })).toBeDisabled();
  await page.getByLabel('New level').fill('Met');
  await expect(page.getByRole('button', { name: 'Add level' })).toBeDisabled();
  await page.getByRole('link', { name: 'Fields' }).click();
  await expect(page.getByText('You are offline. Field changes need a connection.')).toBeVisible();
  await context.setOffline(false);
  await orgTab(page, 'Levels').click();
  await expect(page.getByRole('button', { name: 'Delete Lead' })).toBeEnabled(LATER);
});
