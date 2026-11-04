import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { SupabaseClient } from '@supabase/supabase-js';
import { adminClient, clientFor, createUser, type TestUser } from '../../tests/helpers/clients';
import { choosePool, closeScope, openScope, scopeButton, scopeSheet } from './scope';
import { signInDevice } from './world';

function must<T extends { error: { message: string } | null }>(r: T): T {
  if (r.error) throw new Error(r.error.message);
  return r;
}

type Role = 'owner' | 'editor' | 'viewer' | 'member' | 'outsider';

interface RoleWorld {
  owner: SupabaseClient;
  users: Record<Role, TestUser>;
  org: string;
  pools: { students: string; volunteers: string };
  asha: string;
}

/**
 * One org: Students holds Asha (level New, a phone, a note and a shared reminder for the editor);
 * Volunteers is empty. The editor edits Students, the viewer views both pools, the member holds
 * no pool role and the outsider belongs to no org. Set up by the owner through the anon key.
 */
async function roleWorld(): Promise<RoleWorld> {
  const admin = adminClient();
  const tag = randomUUID().slice(0, 8);
  const [ownerUser, editor, viewer, member, outsider] = await Promise.all([
    createUser('roles-owner'),
    createUser('roles-editor'),
    createUser('roles-viewer'),
    createUser('roles-member'),
    createUser('roles-outsider'),
  ]);
  const org = `Seva ${tag}`;
  const orgId = (must(await admin.from('orgs').insert({ name: org, default_country: 'IN' }).select('id').single()).data as { id: string }).id;
  must(
    await admin.from('org_members').insert([
      { org_id: orgId, user_id: ownerUser.id, role: 'owner' },
      ...[editor, viewer, member].map((u) => ({ org_id: orgId, user_id: u.id, role: 'member' })),
    ]),
  );
  const pool = async (name: string) =>
    (must(await admin.from('pools').insert({ org_id: orgId, name }).select('id').single()).data as { id: string }).id;
  const students = await pool('Students');
  const volunteers = await pool('Volunteers');
  const owner = await clientFor(ownerUser);
  must(await owner.rpc('set_pool_member', { p_pool_id: students, p_user_id: editor.id, p_role: 'editor' }));
  must(await owner.rpc('set_pool_member', { p_pool_id: students, p_user_id: viewer.id, p_role: 'viewer' }));
  must(await owner.rpc('set_pool_member', { p_pool_id: volunteers, p_user_id: viewer.id, p_role: 'viewer' }));
  const level = randomUUID();
  must(await owner.rpc('create_level', { p_id: level, p_org_id: orgId, p_name: 'New' }));
  const asha = randomUUID();
  must(
    await owner.rpc('create_contact', {
      p_id: asha,
      p_pool_id: students,
      p_full_name: 'Asha Rao',
      p_level_id: level,
      p_phones: [{ id: randomUUID(), value: '+91 98450 12345', label: 'mobile' }],
    }),
  );
  must(await owner.rpc('add_note', { p_id: randomUUID(), p_contact_id: asha, p_body: 'Met at the fair' }));
  must(
    await owner.rpc('create_reminder', {
      p_id: randomUUID(),
      p_contact_id: asha,
      p_title: 'Collect forms',
      p_due_date: '2030-01-15',
      p_visibility: 'shared',
      p_assignee_id: editor.id,
      p_timezone: 'Asia/Kolkata',
    }),
  );
  return { owner, users: { owner: ownerUser, editor, viewer, member, outsider }, org, pools: { students, volunteers }, asha };
}

const synced = (page: Page) =>
  expect(page.getByTestId('sync-status')).toHaveAttribute('data-state', 'synced', { timeout: 60_000 });

const SIZES = [
  { name: 'phone', width: 390, height: 844 },
  { name: 'desktop', width: 1280, height: 800 },
] as const;

// `SCREENSHOTS=1 npx playwright test roles` writes the reviewed screenshots to docs/screenshots/c2.
const SHOTS = process.env.SCREENSHOTS ? fileURLToPath(new URL('../../docs/screenshots/c2/', import.meta.url)) : null;

/** Every screen must fit its width: no sideways scrolling on a phone. */
async function fits(page: Page, width: number) {
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
}

async function review(page: Page, role: Role, screen: string, size: (typeof SIZES)[number]) {
  await fits(page, size.width);
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: `${SHOTS}${role}-${screen}-${size.name}.png`, fullPage: true });
}

/** Opens each main screen at phone and desktop width, checks it fits, and runs the role's checks there. */
async function tour(page: Page, role: Role, world: RoleWorld, checks: Partial<Record<string, () => Promise<void>>>) {
  for (const size of SIZES) {
    await page.setViewportSize({ width: size.width, height: size.height });
    for (const [screen, path] of [
      ['contacts', '/contacts'],
      ['contact', `/contacts/${world.asha}`],
      ['reminders', '/reminders?view=due&who=all'],
      ['levels', '/levels'],
    ] as const) {
      if (screen === 'contact' && (role === 'member' || role === 'outsider')) continue;
      await page.goto(path);
      await synced(page);
      await checks[screen]?.();
      await review(page, role, screen, size);
    }
  }
}

const addContact = (page: Page) => page.getByRole('link', { name: 'Add contact' });
const editLink = (page: Page) => page.getByRole('link', { name: 'Edit', exact: true });
const blank = (page: Page) => page.getByTestId('blank-state');

test('org owner: implicit admin on every pool, every action offered', async ({ page }) => {
  const world = await roleWorld();
  await signInDevice(page, world.users.owner);
  await tour(page, 'owner', world, {
    contacts: async () => {
      await expect(page.getByTestId('current-role')).toHaveText('owner');
      await openScope(page);
      await expect(scopeSheet(page).getByRole('button', { name: 'Students, admin (org)', exact: true })).toBeVisible();
      await closeScope(page);
      await expect(addContact(page)).toBeVisible();
    },
    contact: async () => {
      await expect(editLink(page)).toBeVisible();
      await expect(page.getByTestId('view-only')).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Delete' })).toBeVisible();
    },
    levels: async () => {
      await expect(page.getByLabel('Level for Asha Rao')).toBeVisible();
    },
  });
});

test('pool editor: adds and edits in their pool, assigns reminders, moves levels', async ({ page }) => {
  const world = await roleWorld();
  await signInDevice(page, world.users.editor);
  await tour(page, 'editor', world, {
    contacts: async () => {
      await expect(page.getByTestId('current-role')).toHaveText('member');
      await expect(addContact(page)).toBeVisible();
    },
    contact: async () => {
      await expect(editLink(page)).toBeVisible();
      await expect(page.getByTestId('view-only')).toHaveCount(0);
      // Someone else's note: no edit or delete for a pool editor (§6.7).
      await expect(page.getByRole('button', { name: 'Delete' })).toHaveCount(0);
      await page.getByRole('button', { name: 'Add reminder' }).click();
      await expect(page.getByLabel('Shared with everyone who can see this contact')).toBeVisible();
      await page.getByRole('button', { name: 'Cancel' }).click();
    },
    reminders: async () => {
      await expect(page.getByText('Collect forms')).toBeVisible();
    },
    levels: async () => {
      await expect(page.getByLabel('Level for Asha Rao')).toBeVisible();
    },
  });
  await page.goto('/contacts/new');
  await expect(page.getByLabel('Full name')).toBeVisible();
});

test('pool viewer: reads, adds notes and private reminders; no add, edit, assign or move', async ({ page }) => {
  const world = await roleWorld();
  await signInDevice(page, world.users.viewer);
  await tour(page, 'viewer', world, {
    contacts: async () => {
      await expect(page.getByText('Asha Rao')).toBeVisible();
      await expect(addContact(page)).toHaveCount(0);
    },
    contact: async () => {
      await expect(editLink(page)).toHaveCount(0);
      await expect(page.getByTestId('view-only')).toHaveText(
        'View only: you can add notes, log calls and set reminders for yourself. Editors of its pools change its details.',
      );
      await expect(page.getByRole('button', { name: 'Add note' })).toBeVisible();
      await expect(page.getByRole('link', { name: 'Call +91 98450 12345' })).toBeVisible();
      await page.getByRole('button', { name: 'Add reminder' }).click();
      await expect(page.getByLabel('Shared with everyone who can see this contact')).toHaveCount(0);
      await expect(page.getByLabel('Assign to')).toHaveCount(0);
      await page.getByRole('button', { name: 'Cancel' }).click();
    },
    reminders: async () => {
      await expect(page.getByText('Collect forms')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Assign' })).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Done' })).toHaveCount(0);
    },
    levels: async () => {
      await expect(page.getByRole('region', { name: 'New', exact: true })).toContainText('Asha Rao');
      await expect(page.getByLabel('Level for Asha Rao')).toHaveCount(0);
    },
  });

  // An empty pool they only view: say who adds contacts instead of offering it.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/contacts');
  await choosePool(page, 'Volunteers, viewer');
  await expect(page.getByTestId('current-role')).toHaveText('viewer');
  await expect(blank(page)).toContainText('No contacts in this pool yet');
  await expect(blank(page)).toContainText('You can view this pool. Its editors and admins add contacts.');
  await review(page, 'viewer', 'empty-pool', SIZES[0]);
  await page.goto('/contacts/new');
  await expect(page.getByText(`You cannot add contacts in ${world.org}`)).toBeVisible();
});

test('member without a pool role and a user without an org get an explanation, not a blank screen', async ({ page, browser }) => {
  const world = await roleWorld();
  await signInDevice(page, world.users.member);
  await tour(page, 'member', world, {
    contacts: async () => {
      await openScope(page);
      await expect(scopeSheet(page)).toContainText(`You hold no role on a pool in ${world.org}.`);
      await closeScope(page);
      await expect(addContact(page)).toHaveCount(0);
      await expect(blank(page)).toContainText('You are not in any pool yet');
      await expect(blank(page)).toContainText('An org admin can add you to a pool.');
    },
    reminders: async () => {
      await expect(blank(page)).toContainText('You are not in any pool yet');
    },
    levels: async () => {
      await expect(blank(page)).toContainText('You are not in any pool yet');
      await expect(page.getByRole('region', { name: 'New', exact: true })).toHaveCount(0);
    },
  });

  const other = await browser.newPage();
  await signInDevice(other, world.users.outsider);
  await tour(other, 'outsider', world, {
    contacts: async () => {
      await expect(blank(other)).toContainText('No organisation yet');
      await expect(blank(other)).toContainText('An invite arrives by email.');
      await expect(scopeButton(other)).toHaveCount(0);
    },
    reminders: async () => {
      await expect(blank(other)).toContainText('No organisation yet');
    },
    levels: async () => {
      await expect(blank(other)).toContainText('No organisation yet');
    },
  });
  await other.close();
});

test('an edit refused by the server is undone and explained (§8.4)', async ({ page, context }) => {
  const world = await roleWorld();
  await signInDevice(page, world.users.editor);
  await page.goto(`/contacts/${world.asha}`);
  await synced(page);

  // Edited offline while still an editor; demoted before the edit reaches the server.
  await context.setOffline(true);
  await editLink(page).click();
  await page.getByLabel('Full name').fill('Asha Edited');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Asha Edited' })).toBeVisible();
  must(await world.owner.rpc('set_pool_member', { p_pool_id: world.pools.students, p_user_id: world.users.editor.id, p_role: 'viewer' }));
  await context.setOffline(false);

  const notice = page.getByRole('region', { name: 'Notices' }).getByRole('alert');
  await expect(notice).toContainText('Contact edit for', { timeout: 30_000 });
  await expect(notice).toContainText('was not saved: you do not have permission for this.');
  await expect(page.getByRole('heading', { level: 1, name: 'Asha Rao' })).toBeVisible();
  await synced(page);
  await expect(editLink(page)).toHaveCount(0);
  await expect(page.getByTestId('view-only')).toBeVisible();
  const server = must(await world.owner.from('contacts').select('full_name').eq('id', world.asha).single()).data as { full_name: string };
  expect(server.full_name).toBe('Asha Rao');
  await review(page, 'editor', 'refused-edit', SIZES[1]);

  await notice.getByRole('button', { name: 'Dismiss' }).click();
  await expect(notice).toHaveCount(0);
});
