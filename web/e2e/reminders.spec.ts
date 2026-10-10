import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { adminClient, clientFor, createUser, type TestUser } from '../../tests/helpers/clients';
import { signInDevice } from './world';

function must<T extends { error: { message: string } | null }>(r: T): T {
  if (r.error) throw new Error(r.error.message);
  return r;
}

const ZONE = 'Asia/Kolkata';

/** A day in Kolkata, `days` from today. */
function kolkataDay(days: number): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: ZONE }).format(new Date(Date.now() + days * 86_400_000));
}

interface ReminderWorld {
  owner: SupabaseClient;
  ownerUser: TestUser;
  editor: TestUser;
  poolAdmin: TestUser;
  viewer: TestUser;
  asha: string;
}

/**
 * One org with Students holding Asha; an editor, a pool admin and a viewer there. The owner,
 * through the anon key, gives the editor a shared reminder due later and one overdue since
 * yesterday morning, keeps a shared one for themselves and a private one nobody else sees.
 */
async function reminderWorld(): Promise<ReminderWorld> {
  const admin = adminClient();
  const tag = randomUUID().slice(0, 8);
  const [ownerUser, editor, poolAdmin, viewer] = await Promise.all([
    createUser('rm-owner'),
    createUser('rm-editor'),
    createUser('rm-admin'),
    createUser('rm-viewer'),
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
  const asha = randomUUID();
  must(await owner.rpc('create_contact', { p_id: asha, p_pool_id: pool, p_full_name: 'Asha Rao' }));
  for (const [title, due, time, visibility, assignee] of [
    ['Send the form', '2030-01-15', null, 'shared', editor.id],
    ['Collect fees', kolkataDay(-1), '09:00', 'shared', editor.id],
    ['Owner checks in', '2030-01-20', null, 'shared', null],
    ['Owner private note', '2030-01-10', null, 'private', null],
  ] as const) {
    must(
      await owner.rpc('create_reminder', {
        p_id: randomUUID(),
        p_contact_id: asha,
        p_title: title,
        p_due_date: due,
        ...(time && { p_due_time: time }),
        p_visibility: visibility,
        ...(assignee && { p_assignee_id: assignee }),
        p_timezone: ZONE,
      }),
    );
  }
  return { owner, ownerUser, editor, poolAdmin, viewer, asha };
}

const status = (page: Page) => page.getByTestId('sync-status');

async function synced(page: Page) {
  await expect(status(page)).toHaveAttribute('data-state', 'synced', { timeout: 60_000 });
}

/** A reminder as the server holds it, read through the anon key as `reader` (default the owner). */
async function serverReminder(world: ReminderWorld, title: string, reader: SupabaseClient = world.owner) {
  return must(
    await reader
      .from('reminders')
      .select('title, due_date, due_time, visibility, owner_id, assignee_id, done, done_by, timezone')
      .eq('contact_id', world.asha)
      .eq('title', title)
      .maybeSingle(),
  ).data;
}

const views = (page: Page) => page.getByRole('navigation', { name: 'Reminder views' });
const listed = (page: Page, view: string) => page.getByRole('list', { name: `${view} reminders` }).getByRole('listitem');
const section = (page: Page) => page.getByRole('region', { name: 'Reminders', exact: true });

test.use({ locale: 'en-GB', timezoneId: ZONE });

test('editor: due, overdue and done views, mine and everyone, done synced; creates a shared reminder for another member and reassigns it', async ({
  page,
}) => {
  const world = await reminderWorld();
  await signInDevice(page, world.editor);
  await page.goto('/reminders');
  await synced(page);

  // Mine, due: given to the editor by the owner, not yet overdue.
  await expect(views(page).getByRole('link', { name: /^Due/ })).toHaveAttribute('aria-current', 'page');
  await expect(listed(page, 'Due')).toHaveCount(1);
  const form = listed(page, 'Due').filter({ hasText: 'Send the form' });
  await expect(form).toContainText('Tue, 15 Jan 2030');
  await expect(form).toContainText(`From ${world.ownerUser.email}`);
  await expect(form).toContainText('Assigned to You');
  await expect(form).toContainText('Shared');
  await expect(form.getByRole('link', { name: 'Asha Rao' })).toBeVisible();
  // Only the owner reassigns.
  await expect(form.getByRole('button', { name: /Assign/ })).toHaveCount(0);

  // Overdue since yesterday morning: marked done here, stored on the server with who did it.
  await views(page).getByRole('link', { name: 'Overdue (1)' }).click();
  const fees = listed(page, 'Overdue').filter({ hasText: 'Collect fees' });
  await expect(fees).toContainText('Overdue · Yesterday, 09:00');
  // The row leaves the view once ticked.
  await fees.getByRole('checkbox', { name: 'Done: Collect fees' }).click();
  await expect(page.getByText('Nothing overdue', { exact: true })).toBeVisible();
  await synced(page);
  await expect.poll(async () => (await serverReminder(world, 'Collect fees'))?.done).toBe(true);
  expect(await serverReminder(world, 'Collect fees')).toMatchObject({ done_by: world.editor.id });
  await views(page).getByRole('link', { name: 'Done' }).click();
  await expect(listed(page, 'Done').filter({ hasText: 'Collect fees' })).toContainText('Done by You');

  // Everyone: the owner's own shared reminder shows without actions; the private one never does.
  await page.getByRole('group', { name: 'Whose reminders' }).getByRole('link', { name: 'Everyone' }).click();
  await views(page).getByRole('link', { name: /^Due/ }).click();
  await expect(page).toHaveURL(/view=due&who=all/);
  await expect(listed(page, 'Due')).toHaveCount(2);
  const ownerOwn = listed(page, 'Due').filter({ hasText: 'Owner checks in' });
  await expect(ownerOwn.getByRole('checkbox')).toHaveCount(0);
  await expect(ownerOwn.getByRole('button')).toHaveCount(0);
  await expect(page.getByText('Owner private note')).toHaveCount(0);

  // On the contact: a shared reminder for the viewer, due tomorrow morning in this device's zone.
  await ownerOwn.getByRole('link', { name: 'Asha Rao' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Asha Rao' })).toBeVisible();
  await expect(section(page).getByRole('list', { name: 'Open reminders' }).getByRole('listitem')).toHaveCount(2);
  await section(page).getByRole('button', { name: 'Add reminder' }).click();
  const create = page.getByRole('form', { name: 'New reminder' });
  await create.getByLabel('Reminder').fill('Bring documents');
  await create.getByLabel('Due date').fill(kolkataDay(1));
  await create.getByLabel('Time (optional)').fill('10:30');
  await create.getByRole('checkbox', { name: 'Shared with everyone who can see this contact' }).check();
  await expect(create.getByLabel('Assign to').getByRole('option')).toHaveText([
    'Me',
    ...[world.ownerUser.email, world.poolAdmin.email, world.viewer.email].sort(),
  ]);
  await create.getByLabel('Assign to').selectOption({ label: world.viewer.email });
  await create.getByRole('button', { name: 'Add reminder' }).click();
  await expect(create).toHaveCount(0);
  const docs = section(page).getByRole('listitem').filter({ hasText: 'Bring documents' });
  await expect(docs).toContainText('Tomorrow, 10:30');
  await expect(docs).toContainText(`Assigned to ${world.viewer.email}`);
  await synced(page);
  await expect(docs).not.toContainText('not synced yet');

  const zone = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  expect(['Asia/Kolkata', 'Asia/Calcutta']).toContain(zone);
  expect(await serverReminder(world, 'Bring documents')).toEqual({
    title: 'Bring documents', due_date: kolkataDay(1), due_time: '10:30:00', visibility: 'shared', owner_id: world.editor.id,
    assignee_id: world.viewer.id, done: false, done_by: null, timezone: zone,
  });
  // The database records shared reminders on the timeline (§6.1).
  const timeline = page.getByRole('region', { name: 'Timeline', exact: true });
  await expect(timeline.getByRole('listitem').filter({ hasText: 'Reminder "Bring documents" created' })).toBeVisible();

  // The owner reassigns it to the pool admin.
  await docs.getByRole('button', { name: 'Assign: Bring documents' }).click();
  await docs.getByLabel('Assign to').selectOption({ label: world.poolAdmin.email });
  await docs.getByRole('button', { name: 'Save' }).click();
  await expect(docs).toContainText(`Assigned to ${world.poolAdmin.email}`);
  await synced(page);
  await expect.poll(async () => (await serverReminder(world, 'Bring documents'))?.assignee_id).toBe(world.poolAdmin.id);
});

test('viewer: private reminders only, created offline and synced on reconnect, done by keyboard; phone width', async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const world = await reminderWorld();
  await signInDevice(page, world.viewer);
  await page.goto(`/contacts/${world.asha}`);
  await synced(page);
  await expect(page.getByRole('heading', { level: 1, name: 'Asha Rao' })).toBeVisible();

  // Shared reminders of others are visible but not the viewer's to complete or reassign.
  const open = section(page).getByRole('list', { name: 'Open reminders' }).getByRole('listitem');
  await expect(open).toHaveCount(3);
  await expect(open.getByRole('checkbox')).toHaveCount(0);
  await expect(open.getByRole('button')).toHaveCount(0);

  await context.setOffline(true);
  await expect(status(page)).toHaveAttribute('data-state', 'offline');
  await section(page).getByRole('button', { name: 'Add reminder' }).click();
  const create = page.getByRole('form', { name: 'New reminder' });
  // Viewers create private reminders for themselves only (§6.5).
  await expect(create.getByRole('checkbox')).toHaveCount(0);
  await expect(create.getByLabel('Assign to')).toHaveCount(0);
  await expect(create.getByText(/^Time zone: Asia\/(Kolkata|Calcutta)$/)).toBeVisible();
  await create.getByLabel('Due date').fill('2030-02-01');
  await create.getByLabel('Reminder').fill('Ask about hostel');
  await page.keyboard.press('Enter');
  await expect(create).toHaveCount(0);
  const hostel = open.filter({ hasText: 'Ask about hostel' });
  await expect(hostel).toContainText('Private');
  await expect(hostel).toContainText('not synced yet');
  await expect(status(page)).toContainText('1 waiting');

  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Reminders' }).click();
  await expect(listed(page, 'Due')).toHaveCount(1);
  const mine = listed(page, 'Due').filter({ hasText: 'Ask about hostel' });
  await expect(mine).toContainText('Fri, 1 Feb 2030');
  await expect(mine).toContainText('not synced yet');

  await context.setOffline(false);
  await synced(page);
  await expect(mine).not.toContainText('not synced yet');
  const zone = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  // Private: only its owner reads it.
  const viewerClient = await clientFor(world.viewer);
  expect(await serverReminder(world, 'Ask about hostel')).toBeNull();
  expect(await serverReminder(world, 'Ask about hostel', viewerClient)).toEqual({
    title: 'Ask about hostel', due_date: '2030-02-01', due_time: null, visibility: 'private', owner_id: world.viewer.id,
    assignee_id: null, done: false, done_by: null, timezone: zone,
  });
  // Private: no timeline event.
  expect(
    must(await world.owner.from('timeline_entries').select('id').eq('contact_id', world.asha).contains('data', { title: 'Ask about hostel' })).data,
  ).toEqual([]);

  // Done by keyboard.
  await mine.getByRole('checkbox', { name: 'Done: Ask about hostel' }).focus();
  await page.keyboard.press('Space');
  await expect(page.getByText('Add reminders from a contact.')).toBeVisible();
  await synced(page);
  await expect.poll(async () => (await serverReminder(world, 'Ask about hostel', viewerClient))?.done).toBe(true);
  await views(page).getByRole('link', { name: 'Done' }).click();
  await expect(listed(page, 'Done').filter({ hasText: 'Ask about hostel' })).toContainText('Done by You');

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
