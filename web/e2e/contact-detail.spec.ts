import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { adminClient, clientFor, createUser, type TestUser } from '../../tests/helpers/clients';
import { signInDevice } from './world';

function must<T extends { error: { message: string } | null }>(r: T): T {
  if (r.error) throw new Error(r.error.message);
  return r;
}

// A 1x1 PNG.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

interface DetailWorld {
  user: TestUser;
  owner: SupabaseClient;
  seva: string;
  other: string;
  contacts: Record<'asha' | 'bala' | 'dev' | 'ashaOther' | 'chitra', string>;
}

/**
 * Two orgs for one user. Seva (default country IN): editor on Students, viewer on Parents,
 * no role on Alumni. Other: viewer on Elsewhere. The owner of both writes everything through
 * the anon key: fields of every kind, a level, tags, a photo, an archived contact, and the
 * same Asha in Other with a different email and address (matched by her phone).
 */
async function detailWorld(): Promise<DetailWorld> {
  const admin = adminClient();
  const tag = randomUUID().slice(0, 8);
  const user = await createUser('detail');
  const ownerUser = await createUser('detail-owner');
  const org = async (name: string, country: string) => {
    const id = (must(await admin.from('orgs').insert({ name, default_country: country }).select('id').single()).data as { id: string }).id;
    must(
      await admin.from('org_members').insert([
        { org_id: id, user_id: ownerUser.id, role: 'owner' },
        { org_id: id, user_id: user.id, role: 'member' },
      ]),
    );
    return id;
  };
  const seva = await org(`Seva ${tag}`, 'IN');
  const other = await org(`Upahar ${tag}`, 'IN');
  const pools = must(
    await admin
      .from('pools')
      .insert([
        { org_id: seva, name: 'Students', color: '#2563eb' },
        { org_id: seva, name: 'Parents', color: '#16a34a' },
        { org_id: seva, name: 'Alumni', color: '#9333ea' },
        { org_id: other, name: 'Elsewhere', color: '#ea580c' },
      ])
      .select('id, name'),
  ).data as { id: string; name: string }[];
  const pool = (name: string) => pools.find((p) => p.name === name)!.id;
  const owner = await clientFor(ownerUser);
  must(await owner.rpc('set_pool_member', { p_pool_id: pool('Students'), p_user_id: user.id, p_role: 'editor' }));
  must(await owner.rpc('set_pool_member', { p_pool_id: pool('Parents'), p_user_id: user.id, p_role: 'viewer' }));
  must(await owner.rpc('set_pool_member', { p_pool_id: pool('Elsewhere'), p_user_id: user.id, p_role: 'viewer' }));

  const lead = randomUUID();
  must(await owner.rpc('create_level', { p_id: lead, p_org_id: seva, p_name: 'Lead' }));
  const ids = { city: randomUUID(), course: randomUUID(), skills: randomUUID(), scholar: randomUUID(), joined: randomUUID(), site: randomUUID(), old: randomUUID() };
  const [bsc, js, sql] = [randomUUID(), randomUUID(), randomUUID()];
  must(await owner.rpc('create_field', { p_id: ids.city, p_org_id: seva, p_name: 'City', p_type: 'text' }));
  must(await owner.rpc('create_field', { p_id: ids.course, p_org_id: seva, p_name: 'Course', p_type: 'select', p_options: [{ id: bsc, label: 'BSc' }] }));
  must(
    await owner.rpc('create_field', {
      p_id: ids.skills, p_org_id: seva, p_name: 'Skills', p_type: 'multi_select', p_options: [{ id: js, label: 'JavaScript' }, { id: sql, label: 'SQL' }],
    }),
  );
  must(await owner.rpc('create_field', { p_id: ids.scholar, p_org_id: seva, p_name: 'Scholarship', p_type: 'boolean' }));
  must(await owner.rpc('create_field', { p_id: ids.joined, p_org_id: seva, p_name: 'Joined', p_type: 'date' }));
  must(await owner.rpc('create_field', { p_id: ids.site, p_org_id: seva, p_name: 'Website', p_type: 'url' }));
  must(await owner.rpc('create_field', { p_id: ids.old, p_org_id: seva, p_name: 'Old notes', p_type: 'text' }));

  const create = async (poolId: string, name: string, extra: Record<string, unknown> = {}) => {
    const id = randomUUID();
    must(await owner.rpc('create_contact', { p_id: id, p_pool_id: poolId, p_full_name: name, ...extra }));
    return id;
  };
  const asha = await create(pool('Students'), 'Asha Rao', {
    p_address: '12 MG Road, Bengaluru',
    p_level_id: lead,
    p_phones: [{ id: randomUUID(), value: '+91 98450 12345', label: 'mobile' }],
    p_emails: [{ id: randomUUID(), value: 'asha@example.org', label: 'home' }],
    p_tags: ['donor'],
    p_fields: [
      { field_id: ids.city, value: 'Bengaluru' },
      { field_id: ids.course, value: bsc },
      { field_id: ids.skills, value: [sql, js] },
      { field_id: ids.scholar, value: true },
      { field_id: ids.joined, value: '2026-06-01' },
      { field_id: ids.site, value: 'https://asha.example.org' },
      { field_id: ids.old, value: 'kept but hidden' },
    ],
  });
  must(await owner.rpc('add_contact_to_pool', { p_contact_id: asha, p_pool_id: pool('Alumni') }));
  must(await owner.rpc('set_field_archived', { p_field_id: ids.old, p_archived: true }));
  must(await owner.rpc('add_note', { p_id: randomUUID(), p_contact_id: asha, p_body: 'Met at the fair' }));
  const photo = `${seva}/${asha}/${randomUUID()}`;
  must(await owner.storage.from('contact-photos').upload(photo, PNG, { contentType: 'image/png' }));
  must(await owner.rpc('set_contact_photo', { p_contact_id: asha, p_path: photo }));

  const bala = await create(pool('Parents'), 'Bala Iyer', { p_phones: [{ id: randomUUID(), value: '080 2222 3333', label: '' }] });
  const chitra = await create(pool('Students'), 'Chitra Nair');
  const dev = await create(pool('Students'), 'Dev Kumar');
  must(await owner.rpc('set_contact_archived', { p_contact_id: dev, p_archived: true }));
  const ashaOther = await create(pool('Elsewhere'), 'Asha R.', {
    p_address: 'Hostel 4, Mysuru',
    p_phones: [{ id: randomUUID(), value: '98450 12345', label: '' }],
    p_emails: [{ id: randomUUID(), value: 'asha.r@upahar.example', label: '' }],
  });
  return { user, owner, seva, other, contacts: { asha, bala, dev, ashaOther, chitra } };
}

async function synced(page: Page) {
  await expect(page.getByTestId('sync-status')).toHaveAttribute('data-state', 'synced', { timeout: 60_000 });
}

const section = (page: Page, title: string) => page.getByRole('region', { name: title, exact: true });

test.use({ locale: 'en-GB' });

test('shows standard and custom fields, tags, level, org and pools, the photo, Call and Edit', async ({ page }) => {
  const world = await detailWorld();
  await signInDevice(page, world.user);
  await page.goto('/contacts');
  await synced(page);

  await page.getByRole('searchbox', { name: 'Search contacts' }).fill('asha');
  await page.getByRole('list', { name: 'Contacts' }).getByRole('link', { name: /Asha Rao/ }).click();
  await expect(page).toHaveURL(new RegExp(`/contacts/${world.contacts.asha}$`));
  await expect(page.getByRole('heading', { level: 1, name: 'Asha Rao' })).toBeVisible();

  await expect(page.getByTestId('contact-level')).toHaveText('Level: Lead');
  await expect(page.getByTestId('contact-last-contacted')).toHaveText('Last contacted: Today');
  await expect(page.getByTestId('contact-org')).toHaveText(/^Seva /);
  const pools = section(page, 'Held in').getByRole('list', { name: 'Pools' }).getByRole('listitem');
  await expect(pools).toHaveText(['Alumni', 'Studentseditor']);

  const phones = section(page, 'Phones');
  await expect(phones.getByRole('listitem').first()).toContainText('+91 98450 12345');
  await expect(phones.getByRole('listitem').first()).toContainText('mobile');
  await expect(phones.getByRole('link', { name: 'Call +91 98450 12345' })).toHaveAttribute('href', 'tel:+919845012345');
  await expect(section(page, 'Emails').getByRole('link', { name: 'asha@example.org' })).toHaveAttribute('href', 'mailto:asha@example.org');
  await expect(section(page, 'Address')).toContainText('12 MG Road, Bengaluru');

  await expect(section(page, 'Tags and flags').getByRole('listitem')).toHaveText(['donor', 'Scholarship']);
  const details = section(page, 'Details');
  await expect(details.locator('dt')).toHaveText(['City', 'Course', 'Skills', 'Joined', 'Website']);
  await expect(details.locator('dd')).toHaveText(['Bengaluru', 'BSc', 'JavaScriptSQL', '1 June 2026', 'https://asha.example.org']);
  await expect(details.getByText('kept but hidden')).toHaveCount(0);

  // The photo is read from storage with the account's session.
  const photo = page.getByRole('img', { name: 'Photo of Asha Rao' });
  await expect(photo).toBeVisible();
  await expect.poll(() => photo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1);

  // Edit leads to the contact's form (C2-06); Back returns to the list with the search kept.
  await page.getByRole('link', { name: 'Edit' }).click();
  await expect(page).toHaveURL(new RegExp(`/contacts/${world.contacts.asha}/edit$`));
  await page.goBack();
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page.getByRole('searchbox', { name: 'Search contacts' })).toHaveValue('asha');

  // A change written elsewhere shows on the open screen once sync delivers it.
  await page.goto(`/contacts/${world.contacts.asha}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Asha Rao' })).toBeVisible();
  must(await world.owner.rpc('update_contact', { p_contact_id: world.contacts.asha, p_full_name: 'Asha Rao K' }));
  await expect(page.getByRole('heading', { level: 1, name: 'Asha Rao K' })).toBeVisible({ timeout: 30_000 });
});

test('a viewer can call but not edit; archived and unknown contacts say so', async ({ page }) => {
  const world = await detailWorld();
  await signInDevice(page, world.user);
  await page.goto(`/contacts/${world.contacts.bala}`);
  await synced(page);
  await expect(page.getByRole('heading', { level: 1, name: 'Bala Iyer' })).toBeVisible();
  await expect(section(page, 'Held in').getByRole('listitem')).toHaveText(['Parentsviewer']);
  await expect(page.getByRole('link', { name: 'Call 080 2222 3333' })).toHaveAttribute('href', 'tel:08022223333');
  await expect(page.getByRole('link', { name: 'Edit' })).toHaveCount(0);
  await expect(page.getByTestId('contact-level')).toHaveText('Level: None');
  await expect(page.getByTestId('contact-last-contacted')).toHaveText('Last contacted: Never');
  // No photo: initials stand in.
  await expect(page.getByRole('img')).toHaveCount(0);

  await page.goto(`/contacts/${world.contacts.chitra}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Chitra Nair' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Edit' })).toBeVisible();
  await expect(section(page, 'Phones')).toContainText('No phone numbers.');

  await page.goto(`/contacts/${world.contacts.dev}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Dev Kumar' })).toBeVisible();
  await expect(page.getByRole('note')).toHaveText('This contact is archived. It cannot be edited until it is restored.');
  await expect(page.getByRole('link', { name: 'Edit' })).toHaveCount(0);

  await page.goto(`/contacts/${randomUUID()}`);
  await expect(page.getByRole('heading', { name: 'Contact not found' })).toBeVisible();
  // Opened directly, Back goes to the list.
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page).toHaveURL(/\/contacts$/);
});

test('unifies the same person from another org, labelled, and lets the user separate them', async ({ page, context }) => {
  const world = await detailWorld();
  await signInDevice(page, world.user);
  await page.goto(`/contacts/${world.contacts.asha}`);
  await synced(page);

  // Asha's own values first, differing ones from the matched contact underneath with org and pool.
  const phones = section(page, 'Phones').getByRole('listitem');
  await expect(phones).toHaveCount(1);
  const emails = section(page, 'Emails').getByRole('listitem');
  await expect(emails).toHaveCount(2);
  await expect(emails.nth(0)).toContainText('asha@example.org');
  await expect(emails.nth(1)).toContainText('asha.r@upahar.example');
  await expect(emails.nth(1)).toContainText(/from Asha R\. · Upahar \w+ · Elsewhere/);
  await expect(section(page, 'Address')).toContainText('Hostel 4, Mysuru');
  await expect(page.getByRole('list', { name: 'Other names' })).toHaveText(/^Also Asha R\. \(Upahar \w+ · Elsewhere\)$/);

  const matches = section(page, 'Same person elsewhere');
  await expect(matches.getByRole('listitem')).toHaveCount(1);
  await expect(matches).toContainText('Matched on +919845012345');

  // Open the match: its own screen, in its own org, unified back to Asha.
  await matches.getByRole('link', { name: 'Asha R.' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Asha R.' })).toBeVisible();
  await expect(page.getByTestId('contact-org')).toHaveText(/^Upahar /);
  await expect(section(page, 'Same person elsewhere').getByRole('link', { name: 'Asha Rao' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Edit' })).toHaveCount(0);
  await page.goBack();
  await expect(page.getByRole('heading', { level: 1, name: 'Asha Rao' })).toBeVisible();

  // Marks are online: offline the user is told and nothing changes.
  await context.setOffline(true);
  await matches.getByRole('button', { name: 'Not the same person' }).click();
  await expect(page.getByText('Marking needs a connection. Try again when you are online.')).toBeVisible();
  await expect(matches.getByRole('listitem')).toHaveCount(1);
  await context.setOffline(false);

  await matches.getByRole('button', { name: 'Not the same person' }).click();
  await expect(page.getByText('Asha R. is no longer shown as the same person.')).toBeVisible();
  await expect(section(page, 'Same person elsewhere')).toHaveCount(0);
  await expect(section(page, 'Emails').getByRole('listitem')).toHaveCount(1);
  await expect(section(page, 'Address')).not.toContainText('Hostel 4');
});

test('is laid out for a phone and usable by keyboard', async ({ page }) => {
  const world = await detailWorld();
  await page.setViewportSize({ width: 390, height: 844 });
  await signInDevice(page, world.user);
  await page.goto(`/contacts/${world.contacts.asha}`);
  await synced(page);
  await expect(page.getByRole('heading', { level: 1, name: 'Asha Rao' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

  await page.getByRole('button', { name: 'Back' }).focus();
  await page.keyboard.press('Tab');
  await expect(page.locator(':focus')).toHaveText('Edit');
  await page.keyboard.press('Tab');
  await expect(page.locator(':focus')).toHaveAttribute('aria-label', 'Call +91 98450 12345');
});
