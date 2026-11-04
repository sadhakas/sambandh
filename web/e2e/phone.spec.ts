import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { adminClient, clientFor, createUser, type TestUser } from '../../tests/helpers/clients';
import { signInDevice } from './world';

function must<T extends { error: { message: string } | null }>(r: T): T {
  if (r.error) throw new Error(r.error.message);
  return r;
}

const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Mobile Safari/537.36';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const PHONE = { width: 390, height: 844 };
const LATER = { timeout: 30_000 };

interface PhoneWorld {
  org: string;
  students: string;
  parents: string;
  editor: TestUser;
  viewer: TestUser;
  owner: SupabaseClient;
  /** Asha Rao, +91 98450 80001, in Students. */
  asha: string;
}

/** One org seeded by its owner through the anon key; the editor edits Students and Parents, the viewer views Students. */
async function phoneWorld(): Promise<PhoneWorld> {
  const service = adminClient();
  const [ownerUser, editor, viewer] = await Promise.all([createUser('ui-phone-owner'), createUser('ui-phone-editor'), createUser('ui-phone-viewer')]);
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
  const [students, parents, asha] = [randomUUID(), randomUUID(), randomUUID()];
  must(await owner.rpc('create_pool', { p_id: students, p_org_id: org, p_name: 'Students', p_description: '' }));
  must(await owner.rpc('create_pool', { p_id: parents, p_org_id: org, p_name: 'Parents', p_description: '' }));
  must(await owner.rpc('set_pool_member', { p_pool_id: students, p_user_id: editor.id, p_role: 'editor' }));
  must(await owner.rpc('set_pool_member', { p_pool_id: parents, p_user_id: editor.id, p_role: 'editor' }));
  must(await owner.rpc('set_pool_member', { p_pool_id: students, p_user_id: viewer.id, p_role: 'viewer' }));
  must(
    await owner.rpc('create_contact', {
      p_id: asha, p_pool_id: students, p_full_name: 'Asha Rao',
      p_phones: [{ id: randomUUID(), value: '+91 98450 80001', label: '' }],
    }),
  );
  return { org, students, parents, editor, viewer, owner, asha };
}

interface PickerWindow {
  __picked: unknown[];
  __pickFails: boolean;
  __pickCalls: unknown[];
}

/** A Contact Picker like Chrome on Android has: returns `window.__picked` (empty = closed). */
async function stubPicker(target: Page | BrowserContext) {
  await target.addInitScript(() => {
    const w = window as unknown as PickerWindow;
    w.__picked = [];
    w.__pickFails = false;
    w.__pickCalls = [];
    Object.defineProperty(navigator, 'contacts', {
      configurable: true,
      value: {
        getProperties: () => Promise.resolve(['address', 'email', 'icon', 'name', 'tel']),
        select: (props: unknown, options: unknown) => {
          w.__pickCalls.push([props, options]);
          return w.__pickFails ? Promise.reject(new DOMException('busy', 'InvalidStateError')) : Promise.resolve(w.__picked);
        },
      },
    });
  });
}

const setPicked = (page: Page, picked: unknown[], fails = false) =>
  page.evaluate(([p, f]) => {
    const w = window as unknown as PickerWindow;
    w.__picked = p as unknown[];
    w.__pickFails = f as boolean;
  }, [picked, fails] as const);

const synced = (page: Page) =>
  expect(page.getByTestId('sync-status')).toHaveAttribute('data-state', 'synced', { timeout: 60_000 });

async function fits(page: Page, width: number) {
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
}

async function contactsNamed(owner: SupabaseClient, org: string, name: string) {
  return (must(await owner.from('contacts').select('id, source, address').eq('org_id', org).eq('full_name', name)).data ?? []) as {
    id: string;
    source: string;
    address: string;
  }[];
}

test.describe('on Android', () => {
  test.use({ userAgent: ANDROID, viewport: PHONE });

  test('an editor picks phone contacts into a pool with the upload notice, preview, duplicates and summary (§5.1, §5.5)', async ({ page }) => {
    test.setTimeout(120_000);
    const w = await phoneWorld();
    await stubPicker(page);
    await signInDevice(page, w.editor);
    await page.goto('/contacts');
    await synced(page);

    await page.getByRole('link', { name: 'From phone' }).click();
    await expect(page).toHaveURL(/\/contacts\/from-phone$/);
    await expect(page.getByRole('heading', { name: 'Add contacts from your phone' })).toBeVisible();
    await expect(page.getByRole('note')).toContainText("Importing uploads other people's details to the organisation.");
    const pool = page.getByLabel('Import into pool');
    await expect(pool.locator('option')).toHaveText(['Parents', 'Students']);
    await pool.selectOption({ label: 'Parents' });

    // Closing the picker picks nothing; a picker that cannot open says so.
    await page.getByRole('button', { name: 'Pick contacts' }).click();
    await expect(page.getByTestId('import-counts')).toHaveCount(0);
    await setPicked(page, [], true);
    await page.getByRole('button', { name: 'Pick contacts' }).click();
    const failed = page.getByRole('alert');
    await expect(failed).toHaveText(
      'Your phone’s contacts could not be opened. Try again, or use Chrome on Android or the Sambandh app. You can also import a CSV file.',
    );
    await expect(failed.getByRole('link', { name: 'import a CSV file' })).toHaveAttribute('href', '/contacts/import');

    await setPicked(page, [
      {
        name: ['Ravi Phone'],
        tel: ['98450 80002'],
        email: ['ravi.p@example.test'],
        address: [{ addressLine: ['12 MG Road'], city: 'Pune', postalCode: '411001', country: 'IN' }],
      },
      { name: ['Asha Copy'], tel: ['098450 80001'], email: [] },
      { name: [], tel: ['98450 80009'] },
      { name: ['Neha Phone'], tel: [], email: ['neha.p@example.test'] },
    ]);
    await page.getByRole('button', { name: 'Pick contacts' }).click();
    await expect(page.getByRole('alert')).toHaveCount(0);
    const calls = await page.evaluate(() => (window as unknown as PickerWindow).__pickCalls);
    expect(calls.at(-1)).toEqual([['name', 'tel', 'email', 'address'], { multiple: true }]);

    await expect(page.getByTestId('import-counts')).toHaveText(
      '4 contacts: 3 ready, 1 contact with problems (left out), 1 likely already in the organisation.',
    );
    await expect(page.getByRole('list', { name: /Contacts with problems/ })).toContainText('Contact 3: The name is missing.');
    await expect(page.getByRole('list', { name: /Likely already/ })).toContainText('Asha Copy: Same phone or email as Asha Rao.');
    await page.getByLabel(/Add contacts that already exist to Parents/).check();
    await fits(page, PHONE.width);
    await page.getByRole('button', { name: 'Import 3 contacts' }).click();

    const summary = page.getByTestId('import-summary');
    await expect(summary).toContainText('Imported into Parents: 2 contacts.', LATER);
    await expect(summary).toContainText('Skipped as already in the organisation: 1 (1 of them added to Parents).');
    await expect(summary).toContainText('Left out with problems: 1 contact.');
    await expect(page.getByRole('list', { name: /Skipped contacts/ })).toContainText(
      'Asha Copy: matches a contact already in the organisation, added to Parents.',
    );

    const [ravi] = await contactsNamed(w.owner, w.org, 'Ravi Phone');
    expect(ravi).toMatchObject({ source: 'imported', address: '12 MG Road, Pune, 411001, IN' });
    const phones = must(await w.owner.from('contact_phones').select('value').eq('contact_id', ravi!.id)).data;
    expect(phones).toEqual([{ value: '98450 80002' }]);
    const raviPools = must(await w.owner.from('contact_pools').select('pool_id').eq('contact_id', ravi!.id)).data;
    expect(raviPools).toEqual([{ pool_id: w.parents }]);
    expect(await contactsNamed(w.owner, w.org, 'Asha Copy')).toEqual([]);
    const ashaPools = must(await w.owner.from('contact_pools').select('pool_id').eq('contact_id', w.asha)).data ?? [];
    expect(ashaPools.map((p) => p.pool_id).sort()).toEqual([w.students, w.parents].sort());

    await page.getByRole('link', { name: 'Done' }).click();
    await expect(page.getByRole('link', { name: /Ravi Phone/ })).toBeVisible(LATER);
    await expect(page.getByRole('link', { name: /Neha Phone/ })).toBeVisible();
  });

  test('offline, picking still previews but importing waits for a connection; a viewer is not offered it', async ({ page, context, browser }) => {
    test.setTimeout(120_000);
    const w = await phoneWorld();
    await stubPicker(page);
    await signInDevice(page, w.editor);
    await page.goto('/contacts');
    await synced(page);
    await page.getByRole('link', { name: 'From phone' }).click();
    await context.setOffline(true);
    await setPicked(page, [{ name: ['Offline Person'], tel: ['98450 80010'] }]);
    await page.getByRole('button', { name: 'Pick contacts' }).click();
    await expect(page.getByText('You are offline. Importing needs a connection.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Import 1 contact' })).toBeDisabled();
    await context.setOffline(false);
    await expect(page.getByRole('button', { name: 'Import 1 contact' })).toBeEnabled(LATER);

    const viewerContext = await browser.newContext({ userAgent: ANDROID, viewport: PHONE });
    await stubPicker(viewerContext);
    const viewerPage = await viewerContext.newPage();
    await signInDevice(viewerPage, w.viewer);
    await viewerPage.goto('/contacts');
    await synced(viewerPage);
    await expect(viewerPage.getByRole('link', { name: /Asha Rao/ })).toBeVisible();
    await expect(viewerPage.getByRole('link', { name: 'From phone' })).toHaveCount(0);
    await viewerPage.goto('/contacts/from-phone');
    await expect(viewerPage.getByText(/Adding contacts needs the editor or admin role in a pool/)).toBeVisible();
    await viewerContext.close();
  });
});

test('not offered on iPhone, even with a picker, nor in a browser without one; CSV import is offered instead (§0.2)', async ({ browser }) => {
  test.setTimeout(120_000);
  const w = await phoneWorld();

  const iphone = await browser.newContext({ userAgent: IPHONE, viewport: PHONE, isMobile: true, hasTouch: true });
  await stubPicker(iphone);
  const iphonePage = await iphone.newPage();
  await signInDevice(iphonePage, w.editor);
  await iphonePage.goto('/contacts');
  await synced(iphonePage);
  await expect(iphonePage.getByRole('link', { name: 'Import' })).toBeVisible();
  await expect(iphonePage.getByRole('link', { name: 'From phone' })).toHaveCount(0);
  await iphonePage.goto('/contacts/from-phone');
  await expect(iphonePage.getByText('Adding from the phone is not available on iPhone and iPad.', { exact: false })).toBeVisible();
  await iphonePage.getByRole('link', { name: 'import the file' }).click();
  await expect(iphonePage.getByRole('heading', { name: 'Import contacts from CSV' })).toBeVisible();
  await iphone.close();

  const desktop = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const desktopPage = await desktop.newPage();
  await signInDevice(desktopPage, w.editor);
  await desktopPage.goto('/contacts');
  await synced(desktopPage);
  await expect(desktopPage.getByRole('link', { name: 'Import' })).toBeVisible();
  await expect(desktopPage.getByRole('link', { name: 'From phone' })).toHaveCount(0);
  await desktopPage.goto('/contacts/from-phone');
  await expect(desktopPage.getByText(/This browser cannot open your phone’s contacts/)).toBeVisible();
  await desktop.close();
});
