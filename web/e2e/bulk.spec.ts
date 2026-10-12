import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { adminClient, clientFor, createUser, type TestUser } from '../../tests/helpers/clients';
import { signInDevice } from './world';

function must<T extends { error: { message: string } | null }>(r: T): T {
  if (r.error) throw new Error(r.error.message);
  return r;
}

interface BulkWorld {
  org: string;
  students: string;
  parents: string;
  lead: string;
  won: string;
  course: string;
  bsc: string;
  editor: TestUser;
  viewer: TestUser;
  owner: SupabaseClient;
  /** Contacts seeded by the owner: Asha (phone +91 98450 80001, level Won) in Students, Staffer only in Staff. */
  asha: string;
  staffer: string;
}

/** One org seeded by its owner through the anon key; the editor edits Students and Parents and views Staff. */
async function bulkWorld(): Promise<BulkWorld> {
  const service = adminClient();
  const [ownerUser, editor, viewer] = await Promise.all([createUser('ui-bulk-owner'), createUser('ui-bulk-editor'), createUser('ui-bulk-viewer')]);
  const org = (must(await service.from('orgs').insert({ name: `Seva ${randomUUID().slice(0, 8)}`, default_country: 'IN' }).select('id').single())
    .data as { id: string }).id;
  must(
    await service.from('org_members').insert([
      { org_id: org, user_id: ownerUser.id, role: 'owner' },
      { org_id: org, user_id: editor.id, role: 'member' },
      { org_id: org, user_id: viewer.id, role: 'member' },
    ]),
  );
  const owner = await clientFor(ownerUser);
  const [students, parents, staff, lead, won, course, bsc, asha, staffer] = Array.from({ length: 9 }, () => randomUUID()) as [
    string, string, string, string, string, string, string, string, string,
  ];
  for (const [id, name] of [
    [students, 'Students'],
    [parents, 'Parents'],
    [staff, 'Staff'],
  ] as const) {
    must(await owner.rpc('create_pool', { p_id: id, p_org_id: org, p_name: name, p_description: '' }));
  }
  must(await owner.rpc('set_pool_member', { p_pool_id: students, p_user_id: editor.id, p_role: 'editor' }));
  must(await owner.rpc('set_pool_member', { p_pool_id: parents, p_user_id: editor.id, p_role: 'editor' }));
  must(await owner.rpc('set_pool_member', { p_pool_id: staff, p_user_id: editor.id, p_role: 'viewer' }));
  must(await owner.rpc('set_pool_member', { p_pool_id: students, p_user_id: viewer.id, p_role: 'viewer' }));
  must(await owner.rpc('create_level', { p_id: lead, p_org_id: org, p_name: 'Lead' }));
  must(await owner.rpc('create_level', { p_id: won, p_org_id: org, p_name: 'Won' }));
  must(await owner.rpc('create_field', { p_id: course, p_org_id: org, p_name: 'Course', p_type: 'select', p_options: [{ id: bsc, label: 'B.Sc' }] }));
  must(
    await owner.rpc('create_contact', {
      p_id: asha, p_pool_id: students, p_full_name: 'Asha Rao', p_level_id: won,
      p_phones: [{ id: randomUUID(), value: '+91 98450 80001', label: '' }],
    }),
  );
  must(await owner.rpc('create_contact', { p_id: staffer, p_pool_id: staff, p_full_name: 'Staffer Sen' }));
  return { org, students, parents, lead, won, course, bsc, editor, viewer, owner, asha, staffer };
}

const synced = (page: Page) =>
  expect(page.getByTestId('sync-status')).toHaveAttribute('data-state', 'synced', { timeout: 60_000 });
const notices = (page: Page) => page.getByRole('region', { name: 'Notices' });
const LATER = { timeout: 30_000 };
/** The bulk panel closes once the change is applied and synced. */
const panelClosed = (page: Page) => expect(page.getByRole('heading', { name: /^Change \d/ })).toHaveCount(0, LATER);

async function fits(page: Page, width: number) {
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
}

const CSV = [
  'First name,Last name,Mobile,Email,Stage,Course,Tags,Notes',
  'Ravi,Kumar,98450 80002,ravi.k@example.test,Lead,B.Sc,"csv;2026",met at fair',
  'Asha,Again,098450 80001,,,,,',
  'Mira,,abc,mira@example.test,Gold,,,',
  'Neha,Shah,,neha.s@example.test,,,,',
].join('\n');

async function contactsNamed(owner: SupabaseClient, org: string, name: string) {
  return (must(await owner.from('contacts').select('id, level_id, source').eq('org_id', org).eq('full_name', name)).data ?? []) as {
    id: string;
    level_id: string | null;
    source: string;
  }[];
}

test('an editor at phone width imports a CSV with mapping, preview, row problems and the duplicate summary (§5.3, §5.5)', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });
  const w = await bulkWorld();
  await signInDevice(page, w.editor);
  await page.goto('/contacts');
  await synced(page);

  await page.getByRole('link', { name: 'Import' }).click();
  await expect(page).toHaveURL(/\/contacts\/import$/);
  await expect(page.getByRole('heading', { name: 'Import contacts from CSV' })).toBeVisible();
  const pool = page.getByLabel('Import into pool');
  await expect(pool.locator('option')).toHaveText(['Parents', 'Students']);
  await pool.selectOption({ label: 'Parents' });
  await page.getByLabel('CSV file').setInputFiles({ name: 'people.csv', mimeType: 'text/csv', buffer: Buffer.from(CSV) });

  // Guessed: names joined, mobile, email, stage as level, Course by field name, tags; Notes left out.
  await expect(page.getByLabel('Column First name goes to')).toHaveValue('full_name');
  await expect(page.getByLabel('Column Last name goes to')).toHaveValue('full_name');
  await expect(page.getByLabel('Column Stage goes to')).toHaveValue('level');
  await expect(page.getByLabel('Column Course goes to')).toHaveValue(`field:${w.course}`);
  await expect(page.getByLabel('Column Notes goes to')).toHaveValue('skip');
  // Without a name column nothing can be imported.
  await page.getByLabel('Column First name goes to').selectOption('skip');
  await page.getByLabel('Column Last name goes to').selectOption('skip');
  await expect(page.getByRole('alert')).toHaveText('Choose the column that holds the name.');
  await expect(page.getByRole('button', { name: /^Import \d/ })).toHaveCount(0);
  await page.getByLabel('Column First name goes to').selectOption('full_name');
  await page.getByLabel('Column Last name goes to').selectOption('full_name');

  await expect(page.getByTestId('import-counts')).toHaveText(
    '4 rows: 3 ready, 1 row with problems (left out), 1 likely already in the organisation.',
  );
  const problems = page.getByRole('list', { name: /Rows with problems/ });
  await expect(problems).toContainText('Row 4 (Mira): “abc” is not a phone number; There is no level “Gold”.');
  await expect(page.getByRole('list', { name: /Likely already/ })).toContainText('Row 3 (Asha Again): Same phone or email as Asha Rao.');
  await page.getByLabel(/Add contacts that already exist to Parents/).check();
  await fits(page, 390);
  await page.getByRole('button', { name: 'Import 3 contacts' }).click();

  const summary = page.getByTestId('import-summary');
  await expect(summary).toContainText('Imported into Parents: 2 contacts.', LATER);
  await expect(summary).toContainText('Skipped as already in the organisation: 1 (1 of them added to Parents).');
  await expect(summary).toContainText('Left out with problems: 1 row.');
  await expect(page.getByRole('list', { name: /Skipped rows/ })).toContainText(
    'Row 3 (Asha Again): matches a contact already in the organisation, added to Parents.',
  );

  const [ravi] = await contactsNamed(w.owner, w.org, 'Ravi Kumar');
  expect(ravi).toMatchObject({ level_id: w.lead, source: 'imported' });
  const value = must(await w.owner.from('contact_field_values').select('value').eq('contact_id', ravi!.id)).data;
  expect(value).toEqual([{ value: w.bsc }]);
  expect(await contactsNamed(w.owner, w.org, 'Asha Again')).toEqual([]);
  expect(await contactsNamed(w.owner, w.org, 'Mira')).toEqual([]);
  const ashaPools = must(await w.owner.from('contact_pools').select('pool_id').eq('contact_id', w.asha)).data ?? [];
  expect(ashaPools.map((p) => p.pool_id).sort()).toEqual([w.students, w.parents].sort());

  await page.getByRole('link', { name: 'Open the existing contact' }).click();
  await expect(page.getByRole('heading', { name: 'Asha Rao' })).toBeVisible();
  await page.goto('/contacts');
  await expect(page.getByRole('link', { name: /Ravi Kumar/ })).toBeVisible(LATER);
  await expect(page.getByRole('link', { name: /Neha Shah/ })).toBeVisible();
});

test('an editor at desktop width selects contacts and sets a level, tags and a field with counts and a replace confirmation (§5.4)', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const w = await bulkWorld();
  const bala = randomUUID();
  must(await w.owner.rpc('create_contact', { p_id: bala, p_pool_id: w.students, p_full_name: 'Bala Iyer' }));
  await signInDevice(page, w.editor);
  await page.goto('/contacts');
  await synced(page);

  await page.getByRole('button', { name: 'Select' }).click();
  const list = page.getByRole('list', { name: 'Contacts' });
  await list.getByRole('checkbox', { name: /Asha Rao/ }).click();
  await expect(page.getByTestId('selected-count')).toHaveText('1 selected');
  await page.getByRole('button', { name: 'Select all 3 shown' }).click();
  await expect(page.getByTestId('selected-count')).toHaveText('3 selected');
  await page.getByRole('button', { name: 'Change selected' }).click();

  await expect(page.getByRole('heading', { name: 'Change 3 contacts' })).toBeVisible();
  await page.getByLabel('Level').selectOption({ label: 'Lead' });
  await expect(page.getByTestId('bulk-counts')).toHaveText(
    '2 contacts will change. 1 of them holds a different value now. 1 contact skipped: view only or archived.',
  );
  await page.getByRole('button', { name: 'Apply' }).click();
  const confirm = page.getByRole('group', { name: '1 contact already has another level. Replace it?' });
  await expect(confirm).toBeVisible();
  await expect(confirm.getByRole('button', { name: 'Replace' })).toBeFocused();
  await confirm.getByRole('button', { name: 'Only the 1 contact without one' }).click();
  await expect(notices(page)).toContainText('Changed 1 contact. 1 contact kept their own value. 1 contact left as they were', LATER);
  await panelClosed(page);
  expect((await contactsNamed(w.owner, w.org, 'Bala Iyer'))[0]!.level_id).toBe(w.lead);
  expect((await contactsNamed(w.owner, w.org, 'Asha Rao'))[0]!.level_id).toBe(w.won);
  expect((await contactsNamed(w.owner, w.org, 'Staffer Sen'))[0]!.level_id).toBeNull();

  // Selection ended; select again by keyboard and replace this time.
  await expect(page.getByTestId('selected-count')).toHaveCount(0);
  await page.getByRole('button', { name: 'Select' }).click();
  await list.getByRole('checkbox', { name: /Asha Rao/ }).focus();
  await page.keyboard.press('Space');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Space');
  await expect(page.getByTestId('selected-count')).toHaveText('2 selected');
  await page.getByRole('button', { name: 'Change selected' }).click();
  await page.getByLabel('Level').selectOption({ label: 'Lead' });
  await page.getByRole('button', { name: 'Apply' }).click();
  await page.getByRole('group', { name: /Replace it\?/ }).getByRole('button', { name: 'Replace' }).click();
  await panelClosed(page);
  expect((await contactsNamed(w.owner, w.org, 'Asha Rao'))[0]!.level_id).toBe(w.lead);
  const events = must(
    await w.owner.from('timeline_entries').select('event_type, bulk_operation_id').eq('contact_id', w.asha).eq('event_type', 'level_changed'),
  ).data ?? [];
  expect(events.filter((e) => e.bulk_operation_id !== null)).toHaveLength(1);

  // Tags and a field, both on the whole list.
  await page.getByRole('button', { name: 'Select' }).click();
  await page.getByRole('button', { name: 'Select all 3 shown' }).click();
  await page.getByRole('button', { name: 'Change selected' }).click();
  await page.getByLabel('What to change').selectOption('add_tags');
  await page.getByLabel('Tags').fill('volunteer');
  await page.getByLabel('Tags').press('Enter');
  await expect(page.getByTestId('bulk-counts')).toHaveText('2 contacts will change. 1 contact skipped: view only or archived.');
  await page.getByRole('button', { name: 'Apply' }).click();
  await expect(notices(page)).toContainText('Changed 2 contacts.', LATER);
  await panelClosed(page);
  const tags = must(await w.owner.from('contact_tags').select('contact_id').eq('tag', 'volunteer').in('contact_id', [w.asha, bala, w.staffer])).data ?? [];
  expect(tags.map((t) => t.contact_id).sort()).toEqual([w.asha, bala].sort());

  await page.getByRole('button', { name: 'Select' }).click();
  await page.getByRole('button', { name: 'Select all 3 shown' }).click();
  await page.getByRole('button', { name: 'Change selected' }).click();
  await page.getByLabel('What to change').selectOption('field');
  await page.getByLabel('Field').selectOption({ label: 'Course' });
  await page.getByLabel('Course').selectOption({ label: 'B.Sc' });
  await page.getByRole('button', { name: 'Apply' }).click();
  await panelClosed(page);
  const values = must(await w.owner.from('contact_field_values').select('contact_id, value').eq('field_id', w.course)).data ?? [];
  expect(values.map((v) => v.contact_id).sort()).toEqual([w.asha, bala].sort());
});

test('offline the bulk change and the import say so; a viewer is offered neither', async ({ page, context, browser }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });
  const w = await bulkWorld();
  await signInDevice(page, w.editor);
  await page.goto('/contacts');
  await synced(page);
  await context.setOffline(true);
  await page.getByRole('button', { name: 'Select' }).click();
  await page.getByRole('button', { name: /Select all/ }).click();
  await page.getByRole('button', { name: 'Change selected' }).click();
  await page.getByLabel('Level').selectOption({ label: 'Lead' });
  await expect(page.getByText('You are offline. Bulk changes need a connection.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Apply' })).toBeDisabled();
  await page.getByRole('button', { name: 'Back to the list' }).click();
  await page.getByRole('link', { name: 'Import' }).click();
  await page.getByLabel('CSV file').setInputFiles({ name: 'one.csv', mimeType: 'text/csv', buffer: Buffer.from('Name\nOffline Person') });
  await expect(page.getByText('You are offline. Importing needs a connection.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Import 1 contact' })).toBeDisabled();
  await context.setOffline(false);
  await expect(page.getByRole('button', { name: 'Import 1 contact' })).toBeEnabled(LATER);

  const viewerContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const viewerPage = await viewerContext.newPage();
  await signInDevice(viewerPage, w.viewer);
  await viewerPage.goto('/contacts');
  await synced(viewerPage);
  await expect(viewerPage.getByRole('link', { name: /Asha Rao/ })).toBeVisible();
  await expect(viewerPage.getByRole('link', { name: 'Import' })).toHaveCount(0);
  await expect(viewerPage.getByRole('button', { name: 'Select' })).toHaveCount(0);
  await viewerPage.goto('/contacts/import');
  await expect(viewerPage.getByText(/Importing needs the editor or admin role in a pool/)).toBeVisible();
  await viewerContext.close();
});
