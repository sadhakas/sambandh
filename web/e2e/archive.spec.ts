import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { adminClient, clientFor, createUser, type TestUser } from '../../tests/helpers/clients';
import { signInDevice } from './world';

function must<T extends { error: { message: string } | null }>(r: T): T {
  if (r.error) throw new Error(r.error.message);
  return r;
}

interface ArchiveWorld {
  org: string;
  alumni: string;
  owner: TestUser;
  editor: TestUser;
  viewer: TestUser;
  ownerClient: SupabaseClient;
  /** In Students, active. */
  asha: string;
  /** In Students, archived by the owner. */
  bina: string;
  /** Only in Alumni, which the owner archived. */
  chitra: string;
}

/** One org seeded by its owner through the anon key: editor and viewer of Students and Alumni. */
async function archiveWorld(): Promise<ArchiveWorld> {
  const service = adminClient();
  const [owner, editor, viewer] = await Promise.all([createUser('ui-arc-owner'), createUser('ui-arc-editor'), createUser('ui-arc-viewer')]);
  const org = (must(await service.from('orgs').insert({ name: `Seva ${randomUUID().slice(0, 8)}` }).select('id').single()).data as { id: string })
    .id;
  must(
    await service.from('org_members').insert([
      { org_id: org, user_id: owner.id, role: 'owner' },
      { org_id: org, user_id: editor.id, role: 'member' },
      { org_id: org, user_id: viewer.id, role: 'member' },
    ]),
  );
  const ownerClient = await clientFor(owner);
  const [students, alumni, asha, bina, chitra] = Array.from({ length: 5 }, () => randomUUID()) as [string, string, string, string, string];
  for (const [id, name] of [
    [students, 'Students'],
    [alumni, 'Alumni'],
  ] as const) {
    must(await ownerClient.rpc('create_pool', { p_id: id, p_org_id: org, p_name: name, p_description: '' }));
    must(await ownerClient.rpc('set_pool_member', { p_pool_id: id, p_user_id: editor.id, p_role: 'editor' }));
    must(await ownerClient.rpc('set_pool_member', { p_pool_id: id, p_user_id: viewer.id, p_role: 'viewer' }));
  }
  must(await ownerClient.rpc('create_contact', { p_id: asha, p_pool_id: students, p_full_name: 'Asha Rao' }));
  must(await ownerClient.rpc('create_contact', { p_id: bina, p_pool_id: students, p_full_name: 'Bina Shah' }));
  must(await ownerClient.rpc('create_contact', { p_id: chitra, p_pool_id: alumni, p_full_name: 'Chitra Iyer' }));
  must(await ownerClient.rpc('add_note', { p_id: randomUUID(), p_contact_id: bina, p_body: 'Asked to be erased' }));
  must(await ownerClient.rpc('set_contact_archived', { p_contact_id: bina, p_archived: true }));
  must(await ownerClient.rpc('set_pool_archived', { p_pool_id: alumni, p_archived: true }));
  return { org, alumni, owner, editor, viewer, ownerClient, asha, bina, chitra };
}

const synced = (page: Page) =>
  expect(page.getByTestId('sync-status')).toHaveAttribute('data-state', 'synced', { timeout: 60_000 });
const notices = (page: Page) => page.getByRole('region', { name: 'Notices' });
const LATER = { timeout: 30_000 };
const contactList = (page: Page) => page.getByRole('list', { name: 'Contacts' });

test('an editor at phone width archives a contact from its detail and restores it from the archive (§3.3)', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });
  const w = await archiveWorld();
  await signInDevice(page, w.editor);
  await page.goto(`/contacts/${w.asha}`);
  await synced(page);

  await page.getByRole('button', { name: 'Archive', exact: true }).click();
  const confirm = page.getByRole('group', { name: 'Archive Asha Rao?' });
  await expect(confirm).toContainText('Its notes, calls and reminders are kept.');
  await confirm.getByRole('button', { name: 'Archive' }).click();
  await expect(page.getByRole('note')).toHaveText('This contact is archived. It cannot be edited until it is restored.');
  await expect(page.getByRole('link', { name: 'Edit', exact: true })).toHaveCount(0);
  await synced(page);
  await expect(page.getByRole('button', { name: 'Restore Asha Rao' })).toBeVisible();
  // An editor cannot purge; the owner can (§3.3, Appendix A).
  await expect(page.getByRole('button', { name: /^Purge/ })).toHaveCount(0);

  await page.goto('/contacts');
  await synced(page);
  await expect(page.getByTestId('contact-count')).toHaveText('1 contact');
  await page.getByRole('link', { name: 'Archive' }).click();
  await expect(page).toHaveURL(/\/contacts\/archive$/);
  const archived = page.getByRole('list', { name: 'Archived contacts' });
  await expect(archived.getByRole('listitem')).toHaveCount(2);
  await expect(archived.getByRole('listitem', { name: 'Asha Rao' })).toContainText(/Students · archived .*\d{4}/);
  await page.getByLabel('Search archived contacts').fill('bina');
  await expect(archived.getByRole('listitem')).toHaveCount(1);
  await page.getByLabel('Search archived contacts').fill('');
  await archived.getByRole('button', { name: 'Restore Asha Rao' }).click();
  await expect(archived.getByRole('listitem')).toHaveCount(1);
  await expect(page.getByTestId('archived-count')).toHaveText('1 contact');
  await synced(page);
  await expect
    .poll(async () => (must(await w.ownerClient.from('contacts').select('archived').eq('id', w.asha).single()).data as { archived: boolean }).archived, LATER)
    .toBe(false);

  await page.getByRole('link', { name: 'Contacts' }).first().click();
  await expect(contactList(page).getByRole('link', { name: /Asha Rao/ })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('the owner purges an archived contact for good after a confirmation (§3.3)', async ({ page }) => {
  test.setTimeout(120_000);
  const w = await archiveWorld();
  await signInDevice(page, w.owner);
  await page.goto('/contacts/archive');
  await synced(page);

  const row = page.getByRole('list', { name: 'Archived contacts' }).getByRole('listitem', { name: 'Bina Shah' });
  await row.getByRole('button', { name: 'Purge Bina Shah' }).click();
  const confirm = page.getByRole('group', { name: 'Purge Bina Shah permanently?' });
  await expect(confirm).toContainText('It cannot be undone.');
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await row.getByRole('button', { name: 'Purge Bina Shah' }).click();
  await page.getByRole('group', { name: 'Purge Bina Shah permanently?' }).getByRole('button', { name: 'Purge permanently' }).click();
  await expect(notices(page)).toContainText('Bina Shah was purged.', LATER);
  await expect(page.getByText('No archived contacts.')).toBeVisible(LATER);
  expect(must(await w.ownerClient.from('contacts').select('id').eq('id', w.bina)).data).toEqual([]);
  expect(must(await w.ownerClient.from('timeline_entries').select('id').eq('contact_id', w.bina)).data).toEqual([]);
  await page.goto(`/contacts/${w.bina}`);
  await expect(page.getByRole('heading', { name: 'Contact not found' })).toBeVisible();
});

test('the owner purges from the detail of an archived contact and lands on the archive', async ({ page }) => {
  test.setTimeout(120_000);
  const w = await archiveWorld();
  await signInDevice(page, w.owner);
  await page.goto(`/contacts/${w.bina}`);
  await synced(page);
  await page.getByRole('button', { name: 'Purge Bina Shah' }).click();
  await page.getByRole('group', { name: 'Purge Bina Shah permanently?' }).getByRole('button', { name: 'Purge permanently' }).click();
  await expect(page).toHaveURL(/\/contacts\/archive$/, LATER);
  await expect(page.getByText('No archived contacts.')).toBeVisible(LATER);
});

test('a viewer browses the archive read-only and reaches a contact held only in an archived pool (§2.6)', async ({ page }) => {
  test.setTimeout(120_000);
  const w = await archiveWorld();
  await signInDevice(page, w.viewer);
  await page.goto('/contacts/archive');
  await synced(page);

  const archived = page.getByRole('list', { name: 'Archived contacts' });
  await expect(archived.getByRole('listitem', { name: 'Bina Shah' })).toBeVisible();
  await expect(archived.getByRole('button')).toHaveCount(0);
  await page.getByRole('list', { name: 'Archived pools' }).getByRole('link', { name: /Alumni\s*1 contact/ }).click();
  await expect(page).toHaveURL(new RegExp(`/contacts/archive/pools/${w.alumni}$`));
  await expect(page.getByRole('heading', { name: /Alumni/ })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Pool settings' })).toHaveCount(0);
  const contacts = page.getByRole('list', { name: 'Pool contacts' });
  await expect(contacts.getByRole('link', { name: /Chitra Iyer/ })).toContainText('only in archived pools');
  await contacts.getByRole('link', { name: /Chitra Iyer/ }).click();
  await expect(page.getByRole('heading', { name: 'Chitra Iyer' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Pools' })).toContainText('Alumni(archived)');

  await page.goto(`/contacts/${w.bina}`);
  await expect(page.getByRole('heading', { name: 'Bina Shah' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Archive' })).toHaveCount(0);
});
