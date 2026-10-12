import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { adminClient, clientFor, createUser, type TestUser } from '../../tests/helpers/clients';
import { signInDevice } from './world';

/**
 * Performance pass at the target scale (§8.1, ~10,000 contacts per org) in a real browser:
 * production build, SQLite-WASM in its worker on OPFS, phone viewport. A viewer's first sync
 * on a new device, a cold start from the local db, and the everyday interactions, each within
 * a budget. Measured times are printed; see PROGRESS.md (C3-09) for the latest numbers.
 */
const CONTACTS = 10_000;
const IMPORT_ROWS = 1_000;
const BUDGET = {
  initialSync: 120_000,
  coldStart: 3_000,
  search: 1_000,
  filter: 1_500,
  jumpToEnd: 1_000,
  openContact: 1_500,
  localEdit: 1_500,
  levelBoard: 2_500,
};

const FIRST = ['Ravi', 'Asha', 'Mohan', 'Priya', 'José', 'Fatima', 'Arjun', 'Lakshmi', 'रवि', 'Suresh', 'Anita', 'Kiran'];
const LAST = ['Kumar', 'Sharma', 'Rao', 'Iyer', 'Fernandes', 'Khan', 'Nair', 'Reddy', 'शर्मा', 'Patel', 'Das', 'Menon'];
const TAGS = ['donor', 'volunteer', 'vip', 'alumni', 'vendor'];

function must<T extends { error: { message: string } | null }>(r: T): T {
  if (r.error) throw new Error(r.error.message);
  return r;
}

const nameOf = (i: number) => `${FIRST[i % FIRST.length]} ${LAST[(i * 7) % LAST.length]} ${i}`;

/** An org whose owner imports CONTACTS contacts through `import_contacts` (anon key); an editor of its pool reads them. */
async function seed(): Promise<{ org: string; editor: TestUser }> {
  const service = adminClient();
  const [ownerUser, editor] = await Promise.all([createUser('ui-perf-owner'), createUser('ui-perf-editor')]);
  const org = (must(await service.from('orgs').insert({ name: 'Perf', default_country: 'IN' }).select('id').single()).data as { id: string }).id;
  must(
    await service.from('org_members').insert([
      { org_id: org, user_id: ownerUser.id, role: 'owner' },
      { org_id: org, user_id: editor.id, role: 'member' },
    ]),
  );
  const owner = await clientFor(ownerUser);
  const pool = randomUUID();
  must(await owner.rpc('create_pool', { p_id: pool, p_org_id: org, p_name: 'All', p_description: '' }));
  must(await owner.rpc('set_pool_member', { p_pool_id: pool, p_user_id: editor.id, p_role: 'editor' }));
  for (const name of ['Lead', 'Met', 'Won']) must(await owner.rpc('create_level', { p_id: randomUUID(), p_org_id: org, p_name: name }));
  for (let start = 0; start < CONTACTS; start += IMPORT_ROWS) {
    const rows = Array.from({ length: IMPORT_ROWS }, (_, k) => {
      const i = start + k;
      return {
        id: randomUUID(),
        full_name: nameOf(i),
        address: `${i} Main Road, Bengaluru`,
        phones: [{ id: randomUUID(), value: `98${String(i).padStart(8, '0')}`, label: 'mobile' }],
        emails: [{ id: randomUUID(), value: `person${i}@example.org`, label: '' }],
        tags: i % 2 === 0 ? [TAGS[i % TAGS.length]] : [],
      };
    });
    must(await owner.rpc('import_contacts', { p_batch_id: randomUUID(), p_pool_id: pool, p_rows: rows, p_add_existing: false }));
  }
  return { org, editor };
}

const measured: Record<string, number> = {};

/** Runs `step` and checks it finished within `budget` ms. */
async function timed(what: keyof typeof BUDGET, step: () => Promise<void>) {
  const start = Date.now();
  await step();
  const ms = Date.now() - start;
  measured[what] = Math.max(measured[what] ?? 0, ms);
  console.info(`perf ${what}: ${ms} ms (budget ${BUDGET[what]} ms)`);
  expect(ms, `${what} took ${ms} ms`).toBeLessThanOrEqual(BUDGET[what]);
}

const count = (page: Page) => page.getByTestId('contact-count');
const list = (page: Page) => page.getByRole('list', { name: 'Contacts', exact: true });
const search = (page: Page) => page.getByRole('searchbox', { name: 'Search contacts' });

let world: { org: string; editor: TestUser };
test.beforeAll(async () => {
  test.setTimeout(600_000);
  world = await seed();
});

// The org's 10,000 contacts would otherwise pile up in the shared test database run after run.
test.afterAll(async () => {
  test.setTimeout(120_000);
  if (world) must(await adminClient().from('orgs').delete().eq('id', world.org));
  console.info(`perf summary: ${JSON.stringify(measured)}`);
});

test(`at ${CONTACTS} contacts, first sync, cold start, search, filter, scroll, open, edit and the level board stay within budget`, async ({
  page,
}) => {
  test.setTimeout(600_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await signInDevice(page, world.editor);

  await timed('initialSync', async () => {
    await page.goto('/contacts');
    await expect(page.getByTestId('sync-status')).toHaveText(/Syncing \d+%/, { timeout: 60_000 });
    await expect(page.getByTestId('sync-status')).toHaveAttribute('data-state', 'synced', { timeout: BUDGET.initialSync });
    await expect(count(page)).toHaveText(`${CONTACTS} contacts`);
  });

  await timed('coldStart', async () => {
    await page.reload();
    await expect(count(page)).toHaveText(`${CONTACTS} contacts`, { timeout: BUDGET.coldStart });
    await expect(list(page).getByRole('listitem').first()).toBeVisible({ timeout: BUDGET.coldStart });
  });
  // Only the rows on screen (plus overscan) are in the page.
  expect(await list(page).getByRole('listitem').count()).toBeLessThan(60);

  await timed('search', async () => {
    await search(page).fill('priya 1239');
    await expect(count(page)).toHaveText('1 contact', { timeout: BUDGET.search });
  });
  await expect(list(page)).toContainText(nameOf(1239));
  await timed('search', async () => {
    await search(page).fill('98000 04242');
    await expect(count(page)).toHaveText('1 contact', { timeout: BUDGET.search });
  });
  await search(page).fill('');
  await expect(count(page)).toHaveText(`${CONTACTS} contacts`);

  await timed('filter', async () => {
    await page.goto('/contacts?tag=donor');
    await expect(count(page)).toHaveText(`${CONTACTS / 10} contacts`, { timeout: BUDGET.filter });
  });
  await page.goto('/contacts');
  await expect(count(page)).toHaveText(`${CONTACTS} contacts`);

  await list(page).getByRole('listitem').first().getByRole('link').focus();
  await timed('jumpToEnd', async () => {
    await page.keyboard.press('End');
    await expect(list(page).locator(`[aria-posinset="${CONTACTS}"]`)).toBeInViewport({ timeout: BUDGET.jumpToEnd });
  });
  expect(await list(page).getByRole('listitem').count()).toBeLessThan(60);

  await page.goto('/contacts');
  await search(page).fill(nameOf(4247));
  await expect(count(page)).toHaveText('1 contact');
  await timed('openContact', async () => {
    await list(page).getByRole('link', { name: new RegExp(nameOf(4247)) }).click();
    await expect(page.getByRole('heading', { name: nameOf(4247), level: 1 })).toBeVisible({ timeout: BUDGET.openContact });
  });

  await page.getByRole('link', { name: 'Edit' }).click();
  await page.getByLabel('Full name').fill('Renamed 4247');
  await timed('localEdit', async () => {
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Renamed 4247', level: 1 })).toBeVisible({ timeout: BUDGET.localEdit });
  });

  await timed('levelBoard', async () => {
    await page.goto('/levels');
    await expect(page.getByRole('region', { name: 'No level', exact: true })).toContainText(`${CONTACTS}`, { timeout: BUDGET.levelBoard });
  });
});
