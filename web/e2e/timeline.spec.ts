import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { adminClient, clientFor, createUser, type TestUser } from '../../tests/helpers/clients';
import { signInDevice } from './world';

function must<T extends { error: { message: string } | null }>(r: T): T {
  if (r.error) throw new Error(r.error.message);
  return r;
}

interface TimelineWorld {
  owner: SupabaseClient;
  ownerUser: TestUser;
  editor: TestUser;
  poolAdmin: TestUser;
  viewer: TestUser;
  asha: string;
  ashaPhone: string;
}

/**
 * One org. Students holds Asha; the editor, a pool admin and a viewer have those roles on it.
 * The owner writes through the anon key: an older note, a level change, a field edit and a shared
 * reminder, so the timeline starts with a note and automatic events written by the database.
 */
async function timelineWorld(): Promise<TimelineWorld> {
  const admin = adminClient();
  const tag = randomUUID().slice(0, 8);
  const [ownerUser, editor, poolAdmin, viewer] = await Promise.all([
    createUser('tl-owner'),
    createUser('tl-editor'),
    createUser('tl-admin'),
    createUser('tl-viewer'),
  ]);
  const org = (must(await admin.from('orgs').insert({ name: `Seva ${tag}`, default_country: 'IN' }).select('id').single()).data as {
    id: string;
  }).id;
  must(
    await admin.from('org_members').insert([
      { org_id: org, user_id: ownerUser.id, role: 'owner' },
      { org_id: org, user_id: editor.id, role: 'member' },
      { org_id: org, user_id: poolAdmin.id, role: 'member' },
      { org_id: org, user_id: viewer.id, role: 'member' },
    ]),
  );
  const pool = (must(await admin.from('pools').insert({ org_id: org, name: 'Students' }).select('id').single()).data as { id: string }).id;
  const owner = await clientFor(ownerUser);
  for (const [u, role] of [
    [editor, 'editor'],
    [poolAdmin, 'admin'],
    [viewer, 'viewer'],
  ] as const) {
    must(await owner.rpc('set_pool_member', { p_pool_id: pool, p_user_id: u.id, p_role: role }));
  }
  const lead = randomUUID();
  must(await owner.rpc('create_level', { p_id: lead, p_org_id: org, p_name: 'Lead' }));
  const course = randomUUID();
  const bsc = randomUUID();
  must(await owner.rpc('create_field', { p_id: course, p_org_id: org, p_name: 'Course', p_type: 'select', p_options: [{ id: bsc, label: 'BSc' }] }));
  const asha = randomUUID();
  const ashaPhone = '+91 98450 12345';
  must(
    await owner.rpc('create_contact', {
      p_id: asha,
      p_pool_id: pool,
      p_full_name: 'Asha Rao',
      p_phones: [{ id: randomUUID(), value: ashaPhone, label: 'mobile' }],
    }),
  );
  const twoDaysAgo = new Date(Date.now() - 2 * 86_400_000).toISOString();
  must(await owner.rpc('add_note', { p_id: randomUUID(), p_contact_id: asha, p_body: 'Met at the fair', p_occurred_at: twoDaysAgo }));
  must(await owner.rpc('set_contact_level', { p_contact_id: asha, p_level_id: lead }));
  must(await owner.rpc('set_contact_field_value', { p_contact_id: asha, p_field_id: course, p_value: bsc }));
  must(
    await owner.rpc('create_reminder', {
      p_id: randomUUID(),
      p_contact_id: asha,
      p_title: 'Send the form',
      p_due_date: '2030-01-15',
      p_visibility: 'shared',
      p_assignee_id: editor.id,
      p_timezone: 'Asia/Kolkata',
    }),
  );
  return { owner, ownerUser, editor, poolAdmin, viewer, asha, ashaPhone };
}

async function synced(page: Page) {
  await expect(page.getByTestId('sync-status')).toHaveAttribute('data-state', 'synced', { timeout: 60_000 });
}

const timeline = (page: Page) => page.getByRole('region', { name: 'Timeline', exact: true });
const entries = (page: Page) => timeline(page).getByRole('list', { name: 'Timeline entries' }).getByRole('listitem');
const entry = (page: Page, text: string) => entries(page).filter({ hasText: text });

async function openAsha(page: Page, world: TimelineWorld, user: TestUser) {
  await signInDevice(page, user);
  await page.goto(`/contacts/${world.asha}`);
  await synced(page);
  await expect(page.getByRole('heading', { level: 1, name: 'Asha Rao' })).toBeVisible();
}

async function serverEntries(world: TimelineWorld) {
  return (
    must(
      await world.owner
        .from('timeline_entries')
        .select('id, kind, body, call_outcome, author_id, occurred_at, occurred_at_changed, edited_at')
        .eq('contact_id', world.asha),
    ).data ?? []
  );
}

test.use({ locale: 'en-GB', timezoneId: 'Asia/Kolkata' });

test('shows notes and automatic events with authors; adds, edits, retimes and deletes own notes; filters by kind and author', async ({
  page,
}) => {
  const world = await timelineWorld();
  await openAsha(page, world, world.editor);

  // Newest first: the shared reminder, field and level events, then the older note.
  await expect(entries(page)).toHaveCount(4);
  await expect(entries(page).nth(0)).toContainText('Reminder "Send the form" created, due 15 January 2030, assigned to you');
  await expect(entry(page, 'Course: empty → BSc')).toContainText(world.ownerUser.email);
  await expect(entry(page, 'Level set to Lead')).toBeVisible();
  const fair = entry(page, 'Met at the fair');
  await expect(fair).toContainText('Note');
  await expect(fair).toContainText(world.ownerUser.email);
  await expect(fair.getByRole('button')).toHaveCount(0);
  await expect(entry(page, 'Level set to Lead').getByRole('button')).toHaveCount(0);

  // Add a note: shown at once as yours, then confirmed by the server.
  await timeline(page).getByRole('textbox', { name: 'Note' }).fill('Called about fees');
  await timeline(page).getByRole('button', { name: 'Add note' }).click();
  const fees = entry(page, 'Called about fees');
  await expect(fees).toContainText('You');
  await expect(timeline(page).getByRole('textbox', { name: 'Note' })).toHaveValue('');
  await synced(page);
  await expect(fees).not.toContainText('not synced yet');
  await expect(entries(page).nth(0)).toContainText('Called about fees');
  await expect.poll(async () => (await serverEntries(world)).find((e) => e.body === 'Called about fees')?.author_id).toBe(world.editor.id);
  await expect(page.getByTestId('contact-last-contacted')).toContainText('Today');

  // Edit: marked edited once the server has it.
  await fees.getByRole('button', { name: 'Edit' }).click();
  await fees.getByRole('textbox', { name: 'Note' }).fill('Called about fees, will pay Friday');
  await fees.getByRole('button', { name: 'Save' }).click();
  const edited = entry(page, 'will pay Friday');
  await synced(page);
  await expect(edited).toContainText('edited');
  await expect
    .poll(async () => (await serverEntries(world)).find((e) => e.body === 'Called about fees, will pay Friday')?.edited_at)
    .not.toBeNull();

  // Change time: moved back a day, the entry moves below the newer ones and says so.
  const yesterday = new Date(Date.now() - 86_400_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  const value = `${yesterday.getFullYear()}-${pad(yesterday.getMonth() + 1)}-${pad(yesterday.getDate())}T10:30`;
  await edited.getByRole('button', { name: 'Change time' }).click();
  await edited.getByLabel('When it happened').fill(value);
  await edited.getByRole('button', { name: 'Save time' }).click();
  await synced(page);
  await expect(edited).toContainText('time changed, added');
  await expect(page.getByTestId('contact-last-contacted')).toContainText('Yesterday');
  await expect.poll(async () => (await serverEntries(world)).find((e) => e.body?.includes('Friday'))?.occurred_at_changed).toBe(true);

  // Filters by kind and author.
  const kind = timeline(page).getByLabel('Kind of entry');
  const author = timeline(page).getByLabel('Author');
  await kind.selectOption({ label: 'Notes' });
  await expect(entries(page)).toHaveCount(2);
  await kind.selectOption({ label: 'Automatic events' });
  await expect(entries(page)).toHaveCount(3);
  await kind.selectOption({ label: 'Calls' });
  await expect(timeline(page)).toContainText('No entries match these filters.');
  await kind.selectOption({ label: 'All entries' });
  await author.selectOption({ label: 'You' });
  await expect(entries(page)).toHaveCount(1);
  await author.selectOption({ label: world.ownerUser.email });
  await expect(entries(page)).toHaveCount(4);
  await author.selectOption({ label: 'Everyone' });

  // Delete own note after confirming; the server keeps it hidden.
  await edited.getByRole('button', { name: 'Delete' }).click();
  await edited.getByRole('group', { name: 'Delete this note?' }).getByRole('button', { name: 'Delete' }).click();
  await expect(entry(page, 'will pay Friday')).toHaveCount(0);
  await synced(page);
  await expect.poll(async () => (await serverEntries(world)).some((e) => e.body?.includes('Friday'))).toBe(false);
  await expect(page.getByTestId('contact-last-contacted')).not.toContainText(/Today|Yesterday|Never/);
});

test('a pool admin deletes another member\'s note but cannot edit it; a note from another member appears live', async ({ page }) => {
  const world = await timelineWorld();
  await openAsha(page, world, world.poolAdmin);
  const fair = entry(page, 'Met at the fair');
  await expect(fair.getByRole('button', { name: 'Delete' })).toBeVisible();
  await expect(fair.getByRole('button', { name: 'Edit' })).toHaveCount(0);
  await expect(fair.getByRole('button', { name: 'Change time' })).toHaveCount(0);
  await fair.getByRole('button', { name: 'Delete' }).click();
  await fair.getByRole('button', { name: 'Delete' }).last().click();
  await expect(entry(page, 'Met at the fair')).toHaveCount(0);
  await synced(page);
  await expect.poll(async () => (await serverEntries(world)).some((e) => e.body === 'Met at the fair')).toBe(false);

  must(await world.owner.rpc('add_note', { p_id: randomUUID(), p_contact_id: world.asha, p_body: 'Paid the fees' }));
  await expect(entry(page, 'Paid the fees')).toContainText(world.ownerUser.email, { timeout: 15_000 });
});

test('a viewer gets "Log this call?" after Call, also after the app was killed, and logs it with a follow-up', async ({ page }) => {
  const world = await timelineWorld();
  await openAsha(page, world, world.viewer);
  // Viewers add notes but cannot edit the contact.
  await expect(page.getByRole('link', { name: 'Edit' })).toHaveCount(0);
  await expect(timeline(page).getByRole('button', { name: 'Add note' })).toBeVisible();

  const call = page.getByRole('link', { name: `Call ${world.ashaPhone}` });
  await expect(call).toHaveAttribute('href', 'tel:+919845012345');
  // The dialer is not followed in the test browser; leaving and coming back is.
  await page.evaluate(() => document.querySelector('a[href^="tel:"]')?.addEventListener('click', (e) => e.preventDefault()));
  await call.click();
  const prompt = page.getByRole('dialog', { name: 'Log this call?' });
  await expect(prompt).toHaveCount(0);
  await page.evaluate(() => {
    window.dispatchEvent(new Event('blur'));
    window.dispatchEvent(new Event('focus'));
  });
  await expect(prompt).toBeVisible();
  await expect(prompt).toContainText('Asha Rao');

  // Killed during the call: the prompt is back on the next start, on any screen.
  await page.goto('/contacts');
  await page.reload();
  await expect(prompt).toBeVisible();
  await expect(prompt).toContainText(world.ashaPhone);
  await page.keyboard.press('Escape');
  await expect(prompt).toBeVisible();

  await expect(prompt.getByRole('button', { name: 'Save call' })).toBeDisabled();
  await prompt.getByRole('radio', { name: 'No answer' }).check();
  await prompt.getByRole('textbox', { name: 'Note' }).fill('Phone off, try in the evening');
  await prompt.getByLabel('Follow-up date').fill('2030-02-01');
  await prompt.getByLabel('Time (optional)').fill('18:30');
  // Viewers create private reminders for themselves only (§6.5).
  await expect(prompt.getByRole('checkbox')).toHaveCount(0);
  await prompt.getByRole('button', { name: 'Save call' }).click();
  await expect(prompt).toHaveCount(0);
  await synced(page);

  await expect.poll(async () => (await serverEntries(world)).filter((e) => e.kind === 'call').length).toBe(1);
  const calls = (await serverEntries(world)).filter((e) => e.kind === 'call');
  expect(calls).toMatchObject([{ call_outcome: 'no_answer', body: 'Phone off, try in the evening', author_id: world.viewer.id }]);
  // The device's own IANA zone is sent (§6.5); Chromium names Asia/Kolkata by its older alias.
  const zone = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  expect(['Asia/Kolkata', 'Asia/Calcutta']).toContain(zone);
  const viewerClient = await clientFor(world.viewer);
  const reminders = must(
    await viewerClient.from('reminders').select('title, due_date, due_time, visibility, timezone, owner_id').eq('contact_id', world.asha).eq('visibility', 'private'),
  ).data;
  expect(reminders).toEqual([
    { title: 'Follow up with Asha Rao', due_date: '2030-02-01', due_time: '18:30:00', visibility: 'private', timezone: zone, owner_id: world.viewer.id },
  ]);

  await page.reload();
  await expect(prompt).toHaveCount(0);
  await page.goto(`/contacts/${world.asha}`);
  await expect(entry(page, 'Phone off')).toContainText('Call · No answer');
  await expect(page.getByTestId('contact-last-contacted')).toContainText('Today');
});

test('the prompt also appears when no dialer takes the screen, and "Don\'t log" forgets the call; keyboard and phone width', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 740 });
  const world = await timelineWorld();
  await openAsha(page, world, world.editor);
  await page.evaluate(() => document.querySelector('a[href^="tel:"]')?.addEventListener('click', (e) => e.preventDefault()));
  await page.getByRole('link', { name: `Call ${world.ashaPhone}` }).click();
  const prompt = page.getByRole('dialog', { name: 'Log this call?' });
  await expect(prompt).toBeVisible({ timeout: 6_000 });
  // Editors may share the follow-up.
  await prompt.getByLabel('Follow-up date').fill('2030-03-01');
  await expect(prompt.getByRole('checkbox', { name: 'Shared with everyone who can see this contact' })).toBeVisible();
  await prompt.getByRole('button', { name: "Don't log" }).click();
  await expect(prompt).toHaveCount(0);
  await page.reload();
  await synced(page);
  await expect(prompt).toHaveCount(0);
  expect((await serverEntries(world)).filter((e) => e.kind === 'call')).toEqual([]);

  // Add a note by keyboard only on a phone-width screen.
  const box = timeline(page).getByRole('textbox', { name: 'Note' });
  await box.focus();
  await page.keyboard.type('Quick word at the gate');
  await page.keyboard.press('Tab');
  await expect(timeline(page).getByRole('button', { name: 'Add note' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(entry(page, 'Quick word at the gate')).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
