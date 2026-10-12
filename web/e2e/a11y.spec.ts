import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { adminClient, clientFor, createUser, type TestUser } from '../../tests/helpers/clients';
import { signInDevice } from './world';

function must<T extends { error: { message: string } | null }>(r: T): T {
  if (r.error) throw new Error(r.error.message);
  return r;
}

/** WCAG 2.2 A and AA, the level the app is held to, plus axe's best practices (landmarks, one h1, heading order). */
const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];

interface A11yWorld {
  owner: TestUser;
  pool: string;
  field: string;
  group: string;
  asha: string;
}

/** One org whose owner (the signed-in user) has every screen: a field, group, level, contacts with a timeline and reminder, an archived contact. */
async function a11yWorld(): Promise<A11yWorld> {
  const service = adminClient();
  const owner = await createUser('ui-a11y-owner');
  const org = (must(await service.from('orgs').insert({ name: `Seva ${randomUUID().slice(0, 8)}` }).select('id').single()).data as { id: string }).id;
  must(await service.from('org_members').insert({ org_id: org, user_id: owner.id, role: 'owner' }));
  const c = await clientFor(owner);
  const pool = randomUUID();
  must(await c.rpc('create_pool', { p_id: pool, p_org_id: org, p_name: 'Students', p_description: 'Class of 2026' }));
  const field = randomUUID();
  const option = randomUUID();
  must(await c.rpc('create_field', { p_id: field, p_org_id: org, p_name: 'Course', p_type: 'select', p_options: [{ id: option, label: 'B.Sc' }] }));
  const group = randomUUID();
  must(await c.rpc('create_field_group', { p_id: group, p_org_id: org, p_name: 'Student' }));
  must(await c.rpc('set_field_group_members', { p_group_id: group, p_field_ids: [field] }));
  const lead = randomUUID();
  must(await c.rpc('create_level', { p_id: lead, p_org_id: org, p_name: 'Lead' }));
  const asha = randomUUID();
  must(
    await c.rpc('create_contact', {
      p_id: asha,
      p_pool_id: pool,
      p_full_name: 'Asha Rao',
      p_address: '12 MG Road, Bengaluru',
      p_level_id: lead,
      p_phones: [{ id: randomUUID(), value: '+91 98450 12345', label: 'mobile' }],
      p_emails: [{ id: randomUUID(), value: 'asha@example.test', label: 'home' }],
      p_tags: ['donor'],
    }),
  );
  must(await c.rpc('set_contact_field_value', { p_contact_id: asha, p_field_id: field, p_value: option }));
  must(await c.rpc('add_note', { p_id: randomUUID(), p_contact_id: asha, p_body: 'Met at the fair' }));
  must(await c.rpc('log_call', { p_id: randomUUID(), p_contact_id: asha, p_outcome: 'reached', p_occurred_at: new Date().toISOString() }));
  must(
    await c.rpc('create_reminder', {
      p_id: randomUUID(),
      p_contact_id: asha,
      p_title: 'Send the form',
      p_due_date: '2020-01-15',
      p_visibility: 'shared',
      p_timezone: 'Asia/Kolkata',
    }),
  );
  must(await c.rpc('create_contact', { p_id: randomUUID(), p_pool_id: pool, p_full_name: 'Bala Iyer' }));
  const dev = randomUUID();
  must(await c.rpc('create_contact', { p_id: dev, p_pool_id: pool, p_full_name: 'Dev Nair' }));
  must(await c.rpc('set_contact_archived', { p_contact_id: dev, p_archived: true }));
  return { owner, pool, field, group, asha };
}

/**
 * Axe cannot parse the oklch() colours Tailwind computes (`oklch(0.556 0 none)`) and leaves
 * contrast unchecked; pin each element's computed colours to the same sRGB value first.
 */
async function pinColoursToRgb(page: Page) {
  await page.evaluate(() => {
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
    const rgb = (colour: string): string => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = '#000';
      ctx.fillStyle = colour;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
      return `rgba(${r}, ${g}, ${b}, ${(a ?? 255) / 255})`;
    };
    for (const el of document.querySelectorAll<HTMLElement | SVGElement>('body *')) {
      const style = getComputedStyle(el);
      for (const prop of ['color', 'background-color', 'border-top-color', 'outline-color'] as const) {
        const value = style.getPropertyValue(prop);
        if (value.startsWith('oklch') || value.startsWith('oklab') || value.startsWith('color(')) el.style.setProperty(prop, rgb(value), 'important');
      }
    }
  });
}

async function expectAccessible(page: Page, what: string) {
  // Let transitions and async loads settle before the scan.
  await page.waitForLoadState('networkidle');
  await pinColoursToRgb(page);
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
  const found = violations.map((v) => ({ what, rule: v.id, impact: v.impact, nodes: v.nodes.map((n) => n.target.join(' ')).slice(0, 5) }));
  expect(found).toEqual([]);
}

const synced = (page: Page) =>
  expect(page.getByTestId('sync-status')).toHaveAttribute('data-state', 'synced', { timeout: 60_000 });

let world: A11yWorld;
test.beforeAll(async () => {
  world = await a11yWorld();
});

test('the sign-in screen and its sent notice meet WCAG 2.2 AA', async ({ page }) => {
  await page.goto('/signin');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expectAccessible(page, 'sign in');
  await page.getByLabel('Email').fill('someone@example.test');
  await page.getByRole('button', { name: 'Email me a sign-in code' }).click();
  await expect(page.getByText('If you have been invited, you will receive an email to sign in.')).toBeVisible();
  await expectAccessible(page, 'sign in sent');
});

for (const [label, width, height] of [
  ['phone', 390, 844],
  ['desktop', 1280, 900],
] as const) {
  test(`every signed-in screen meets WCAG 2.2 AA at ${label} width`, async ({ page }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width, height });
    await signInDevice(page, world.owner);
    const routes: [string, string][] = [
      ['contact list', '/contacts'],
      ['new contact', '/contacts/new'],
      ['contact detail', `/contacts/${world.asha}`],
      ['edit contact', `/contacts/${world.asha}/edit`],
      ['CSV import', '/contacts/import'],
      ['archive', '/contacts/archive'],
      ['reminders', '/reminders'],
      ['level board', '/levels'],
      ['level list', '/levels?view=list'],
      ['members', '/org/members'],
      ['invites', '/org/invites'],
      ['pools', '/org/pools'],
      ['pool', `/org/pools/${world.pool}`],
      ['fields', '/org/fields'],
      ['field', `/org/fields/${world.field}`],
      ['groups', '/org/groups'],
      ['group', `/org/groups/${world.group}`],
      ['levels admin', '/org/levels'],
      ['settings', '/settings'],
      ['platform refusal', '/platform'],
      ['not found', '/nowhere'],
    ];
    await page.goto('/contacts');
    await synced(page);
    for (const [what, path] of routes) {
      await page.goto(path);
      await synced(page);
      await expect(page.locator('main h1, main h2').first()).toBeVisible();
      await expectAccessible(page, what);
    }

    await page.goto('/contacts');
    await page.getByRole('button', { name: /^Filters/ }).click();
    await expectAccessible(page, 'contact filters open');
    await page.getByRole('button', { name: `Account: ${world.owner.email}` }).click();
    await expectAccessible(page, 'account menu open');
  });
}

test('the lock screen meets WCAG 2.2 AA', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signInDevice(page, world.owner);
  await page.goto('/settings');
  await synced(page);
  await page.getByRole('button', { name: 'Set a PIN' }).click();
  await page.getByLabel('New PIN', { exact: true }).fill('2468');
  await page.getByLabel('Repeat new PIN', { exact: true }).fill('2468');
  await page.getByRole('button', { name: 'Turn on app lock' }).click();
  await expect(page.getByTestId('applock-status')).toContainText('App lock is on');
  await expectAccessible(page, 'settings with app lock');
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Sambandh is locked' })).toBeVisible();
  await expectAccessible(page, 'lock screen');
});

test('by keyboard: Skip to content comes first; after a route change lost focus goes to the new heading, the page is announced and the title names it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signInDevice(page, world.owner);
  await page.goto('/contacts');
  await synced(page);
  await expect(page).toHaveTitle('Contacts · Sambandh');
  await page.keyboard.press('Tab');
  const skip = page.getByRole('link', { name: 'Skip to content' });
  await expect(skip).toBeFocused();
  await expect(skip).toBeInViewport();
  await page.keyboard.press('Enter');
  await expect(page.locator('main')).toBeFocused();

  // The tab bar keeps focus so Tab goes on along it; the new page is announced and named.
  const remindersTab = page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Reminders' });
  await remindersTab.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/reminders$/);
  await expect(remindersTab).toBeFocused();
  await expect(page).toHaveTitle('Reminders · Sambandh');
  await expect(page.getByTestId('page-announcer')).toHaveText('Reminders · Sambandh');

  // A contact opened from the list by keyboard: the link is gone, focus lands on its name.
  await page.goto('/contacts');
  await page.getByRole('link', { name: /Asha Rao/ }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Asha Rao', level: 1 })).toBeFocused();
  await expect(page).toHaveTitle('Asha Rao · Sambandh');

  // Screens outside the shell are named by their heading too.
  await page.goto('/signin');
  await expect(page).toHaveTitle('Add account · Sambandh');
});
