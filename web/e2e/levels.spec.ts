import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { adminClient, clientFor, createUser, type TestUser } from '../../tests/helpers/clients';
import { signInDevice } from './world';

function must<T extends { error: { message: string } | null }>(r: T): T {
  if (r.error) throw new Error(r.error.message);
  return r;
}

interface LevelWorld {
  owner: SupabaseClient;
  editor: TestUser;
  viewer: TestUser;
  levels: Record<'New' | 'Active' | 'Leader', string>;
  contacts: Record<'Asha' | 'Bala' | 'Chitra' | 'Dev', string>;
}

/**
 * One org with levels New, Active and Leader (in that order) and Students holding Asha (New),
 * Bala (Active) and Chitra (no level); Dev sits in Parents, which the editor cannot edit.
 * Everything is set up by the owner through the anon key.
 */
async function levelWorld(): Promise<LevelWorld> {
  const admin = adminClient();
  const tag = randomUUID().slice(0, 8);
  const [ownerUser, editor, viewer] = await Promise.all([createUser('lv-owner'), createUser('lv-editor'), createUser('lv-viewer')]);
  const org = (must(await admin.from('orgs').insert({ name: `Seva ${tag}`, default_country: 'IN' }).select('id').single()).data as {
    id: string;
  }).id;
  must(
    await admin.from('org_members').insert([
      { org_id: org, user_id: ownerUser.id, role: 'owner' },
      { org_id: org, user_id: editor.id, role: 'member' },
      { org_id: org, user_id: viewer.id, role: 'member' },
    ]),
  );
  const pool = async (name: string) =>
    (must(await admin.from('pools').insert({ org_id: org, name }).select('id').single()).data as { id: string }).id;
  const students = await pool('Students');
  const parents = await pool('Parents');
  const owner = await clientFor(ownerUser);
  must(await owner.rpc('set_pool_member', { p_pool_id: students, p_user_id: editor.id, p_role: 'editor' }));
  must(await owner.rpc('set_pool_member', { p_pool_id: parents, p_user_id: editor.id, p_role: 'viewer' }));
  must(await owner.rpc('set_pool_member', { p_pool_id: students, p_user_id: viewer.id, p_role: 'viewer' }));
  const levels = { New: randomUUID(), Active: randomUUID(), Leader: randomUUID() };
  for (const [name, id] of Object.entries(levels)) must(await owner.rpc('create_level', { p_id: id, p_org_id: org, p_name: name }));
  const contacts = { Asha: randomUUID(), Bala: randomUUID(), Chitra: randomUUID(), Dev: randomUUID() };
  for (const [name, id, p, level] of [
    ['Asha', contacts.Asha, students, levels.New],
    ['Bala', contacts.Bala, students, levels.Active],
    ['Chitra', contacts.Chitra, students, null],
    ['Dev', contacts.Dev, parents, levels.New],
  ] as const) {
    must(await owner.rpc('create_contact', { p_id: id, p_pool_id: p, p_full_name: name, ...(level && { p_level_id: level }) }));
  }
  return { owner, editor, viewer, levels, contacts };
}

const status = (page: Page) => page.getByTestId('sync-status');

async function synced(page: Page) {
  await expect(status(page)).toHaveAttribute('data-state', 'synced', { timeout: 60_000 });
}

async function serverLevel(world: LevelWorld, contact: string): Promise<string | null> {
  return (must(await world.owner.from('contacts').select('level_id').eq('id', contact).single()).data as { level_id: string | null })
    .level_id;
}

const column = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const cards = (page: Page, name: string) => column(page, name).getByRole('list', { name: `${name} contacts` }).getByRole('listitem');
const views = (page: Page) => page.getByRole('navigation', { name: 'Level views' });

test('editor: board in level order, moves by level choice and by drag, list view moves offline and syncs', async ({ page, context }) => {
  const world = await levelWorld();
  await signInDevice(page, world.editor);
  await page.goto('/levels');
  await synced(page);

  // Columns follow the level order, then No level, with counts.
  await expect(page.getByRole('heading', { level: 2 })).toHaveText([/^New\s*2$/, /^Active\s*1$/, /^Leader\s*0$/, /^No level\s*1$/]);
  await expect(cards(page, 'New')).toHaveText([/Asha/, /Dev/]);
  // Dev's pool is only read by the editor: no move offered (UX only, the database decides).
  await expect(cards(page, 'New').filter({ hasText: 'Dev' }).getByRole('combobox')).toHaveCount(0);
  await expect(cards(page, 'New').filter({ hasText: 'Dev' })).toHaveAttribute('draggable', 'false');

  // Move by the card's level choice.
  await page.getByRole('combobox', { name: 'Level for Chitra' }).selectOption('Leader');
  await expect(cards(page, 'Leader')).toHaveText([/Chitra/]);
  await expect(column(page, 'No level')).toContainText('No contacts');
  await synced(page);
  await expect.poll(() => serverLevel(world, world.contacts.Chitra)).toBe(world.levels.Leader);

  // Move by drag and drop.
  await cards(page, 'New').filter({ hasText: 'Asha' }).dragTo(column(page, 'Active'));
  await expect(cards(page, 'Active')).toHaveText([/Asha/, /Bala/]);
  await synced(page);
  await expect.poll(() => serverLevel(world, world.contacts.Asha)).toBe(world.levels.Active);
  // The database writes the level change into the timeline.
  await expect
    .poll(async () => must(await world.owner.from('timeline_entries').select('event_type').eq('contact_id', world.contacts.Asha)).data)
    .toContainEqual({ event_type: 'level_changed' });

  // Search narrows the board; the address keeps view and search.
  await page.getByRole('searchbox', { name: 'Search contacts' }).fill('bala');
  await expect(cards(page, 'Active')).toHaveText([/Bala/]);
  await expect(page.getByRole('heading', { level: 2 })).toHaveText([/^New\s*0$/, /^Active\s*1$/, /^Leader\s*0$/, /^No level\s*0$/]);
  await views(page).getByRole('link', { name: 'List' }).click();
  await expect(page).toHaveURL(/view=list/);
  await expect(page).toHaveURL(/q=bala/);
  await page.getByRole('searchbox', { name: 'Search contacts' }).fill('');

  // List view: level order, then name; offline move shows at once and syncs on reconnect.
  const rows = page.getByRole('list', { name: 'Contacts by level' }).getByRole('listitem');
  await expect(rows).toHaveText([/Dev\s*New/, /Asha/, /Bala/, /Chitra/]);
  await context.setOffline(true);
  await expect(status(page)).toHaveAttribute('data-state', 'offline');
  await page.getByRole('combobox', { name: 'Level for Bala' }).selectOption('No level');
  await expect(rows).toHaveText([/Dev/, /Asha/, /Chitra/, /Bala/]);
  await expect(rows.filter({ hasText: 'Bala' })).toContainText('not synced yet');
  expect(await serverLevel(world, world.contacts.Bala)).toBe(world.levels.Active);
  await context.setOffline(false);
  await synced(page);
  await expect(rows.filter({ hasText: 'Bala' })).not.toContainText('not synced yet');
  await expect.poll(() => serverLevel(world, world.contacts.Bala)).toBeNull();
});

test('viewer: board and list without moves; phone width without horizontal scroll', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const world = await levelWorld();
  await signInDevice(page, world.viewer);
  await page.goto('/levels');
  await synced(page);

  await expect(page.getByRole('heading', { level: 2 })).toHaveText([/^New\s*1$/, /^Active\s*1$/, /^Leader\s*0$/, /^No level\s*1$/]);
  await expect(page.getByRole('main').getByRole('combobox')).toHaveCount(0);
  await expect(cards(page, 'New')).toHaveAttribute('draggable', 'false');
  // A card opens the contact.
  await cards(page, 'Active').getByRole('link', { name: 'Bala' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Bala' })).toBeVisible();
  await page.goBack();

  let overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);

  await views(page).getByRole('link', { name: 'List' }).click();
  const rows = page.getByRole('list', { name: 'Contacts by level' }).getByRole('listitem');
  await expect(rows).toHaveText([/Asha\s*New/, /Bala\s*Active/, /Chitra\s*No level/]);
  await expect(page.getByRole('main').getByRole('combobox')).toHaveCount(0);
  // Keyboard: arrows move between rows.
  await rows.first().getByRole('link').focus();
  await page.keyboard.press('ArrowDown');
  await expect(rows.nth(1).getByRole('link')).toBeFocused();
  overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
