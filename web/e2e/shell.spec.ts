import { expect, test, type Page } from '@playwright/test';
import { chooseOrg, choosePool, closeScope, expectOrgs, expectPools, expectScope, scopeButton, scopeSheet } from './scope';
import { shellWorld, signInDevice, type ShellWorld } from './world';

const DAY = 24 * 60 * 60 * 1000;

let world: ShellWorld;
test.beforeEach(async () => {
  world = await shellWorld();
});

const status = (page: Page) => page.getByTestId('sync-status');

async function synced(page: Page) {
  await expect(status(page)).toHaveAttribute('data-state', 'synced', { timeout: 30_000 });
}

test('switches org and pool, shows the role per pool and keeps the choice across a reload', async ({ page }) => {
  await signInDevice(page, world.user);
  await page.goto('/');
  await expect(page).toHaveURL(/\/contacts$/);
  await synced(page);

  await expectScope(page, 'All pools', world.alpha.name);
  await expectOrgs(page, [`${world.alpha.name}, admin`, `${world.beta.name}, member`]);
  await expectPools(page, ['All pools', 'A1, admin (org)', 'A2, admin (org)']);
  await expect(page.getByTestId('current-role')).toHaveText('admin');
  await expect(page.getByTestId('contact-count')).toHaveText('3 contacts');

  await choosePool(page, 'A2, admin (org)');
  await expect(page.getByTestId('current-role')).toHaveText('admin (org)');
  await expect(page.getByTestId('contact-count')).toHaveText('1 contact');

  await chooseOrg(page, world.beta.name);
  await expectPools(page, ['All pools', 'B1, editor', 'B2, viewer']);
  await expect(page.getByTestId('current-role')).toHaveText('member');
  await expect(page.getByTestId('contact-count')).toHaveText('1 contact');
  await choosePool(page, 'B2, viewer');
  await expect(page.getByTestId('current-role')).toHaveText('viewer');
  await expect(page.getByTestId('contact-count')).toHaveText('0 contacts');

  await page.reload();
  await expectScope(page, 'B2', world.beta.name);

  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Reminders' }).click();
  await expect(page.getByRole('heading', { name: 'Reminders' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Reminders' })).toHaveAttribute('aria-current', 'page');
  await page.goto('/nowhere');
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  await expect(scopeButton(page)).toBeVisible();
});

test('shows offline state and tells the user when an org was removed while away', async ({ page, context }) => {
  await signInDevice(page, world.user);
  await page.goto('/contacts');
  await synced(page);
  await chooseOrg(page, world.beta.name);

  await context.setOffline(true);
  await expect(status(page)).toHaveAttribute('data-state', 'offline');
  await expect(status(page)).toContainText('Offline');
  const { error } = await world.owner.rpc('remove_org_member', { p_org_id: world.beta.id, p_user_id: world.user.id });
  expect(error).toBeNull();

  await context.setOffline(false);
  const notice = page.getByRole('region', { name: 'Notices' }).getByRole('status');
  await expect(notice).toHaveText(`You no longer have access to ${world.beta.name}. Its data was removed from this device.`, {
    timeout: 30_000,
  });
  await expectScope(page, 'All pools', world.alpha.name);
  // One organisation left: the sheet lists pools only.
  await expectOrgs(page, []);
  await expect(page.getByTestId('contact-count')).toHaveText('3 contacts');
  await synced(page);

  await notice.getByRole('button', { name: 'Dismiss' }).click();
  await expect(notice).toHaveCount(0);
});

test('blocks the app while this build is below the minimum and opens again once allowed', async ({ page }) => {
  await signInDevice(page, world.user);
  const verdict = (ok: boolean) => ({
    ok,
    update_required: ok ? [] : ['web'],
    min_web_version: ok ? '0.0.0' : '99.0.0',
    min_protocol_version: 1,
    max_protocol_version: 1,
  });
  await page.route('**/rest/v1/rpc/check_version', (r) => r.fulfill({ json: verdict(false) }));
  await page.goto('/contacts');
  await expect(page.getByRole('heading', { name: 'Update required' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reload' })).toBeVisible();
  await expect(scopeButton(page)).toHaveCount(0);

  // The block is kept for this build across a restart, even before the server answers.
  await page.unroute('**/rest/v1/rpc/check_version');
  let answer: () => void = () => undefined;
  const answered = new Promise<void>((resolve) => (answer = resolve));
  await page.route('**/rest/v1/rpc/check_version', async (r) => {
    await answered;
    await r.fulfill({ json: verdict(true) });
  });
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Update required' })).toBeVisible();
  answer();
  await synced(page);
  await expect(page.getByTestId('contact-count')).toHaveText('3 contacts');
});

test('a lease older than 14 days locks and wipes the account until a sync completes', async ({ page }) => {
  const lease = { lastSyncAt: Date.now() - 15 * DAY, lockedAt: null, wiped: false };
  await signInDevice(page, world.user, { [`sambandh.account.${world.user.id}.lease`]: JSON.stringify(lease) });
  await page.route('**/rest/v1/rpc/sync_pull', (r) => r.abort());
  await page.goto('/contacts');
  await expect(page.getByRole('heading', { name: 'Locked' })).toBeVisible();
  await expect(scopeButton(page)).toHaveCount(0);

  await page.unroute('**/rest/v1/rpc/sync_pull');
  await expect(page.getByTestId('contact-count')).toHaveText('3 contacts', { timeout: 30_000 });
  await expect(page.getByRole('heading', { name: 'Locked' })).toHaveCount(0);
});

test('one account opens in one tab at a time; a waiting tab takes over when the first closes', async ({ page, context }) => {
  await signInDevice(page, world.user);
  await page.goto('/contacts');
  await synced(page);

  const second = await context.newPage();
  await second.goto('/contacts');
  await expect(second.getByRole('heading', { name: 'Open in another tab' })).toBeVisible();
  await page.close();
  await expect(second.getByTestId('contact-count')).toHaveText('3 contacts', { timeout: 30_000 });
});

test('works on a phone-sized screen with the bottom tab bar', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 740 });
  await signInDevice(page, world.user);
  await page.goto('/contacts');
  await synced(page);
  const nav = page.getByRole('navigation', { name: 'Main' });
  const box = await nav.boundingBox();
  expect(box!.y + box!.height).toBeCloseTo(740, 0);
  await nav.getByRole('link', { name: 'Levels' }).click();
  await expect(page.getByRole('heading', { name: 'Levels' })).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(nav.getByRole('link', { name: 'Organisation' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(scopeButton(page)).toBeFocused();

  // The organisation and pool choice opens as a bottom sheet, works from the keyboard and gives focus back.
  await page.keyboard.press('Enter');
  const sheet = await scopeSheet(page).boundingBox();
  expect(sheet!.y + sheet!.height).toBeCloseTo(740, 0);
  await expect(scopeSheet(page).getByRole('button', { name: 'All pools' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(scopeSheet(page).getByRole('button', { name: 'A1, admin (org)' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(scopeSheet(page)).toHaveCount(0);
  await expect(scopeButton(page)).toBeFocused();
  await expectScope(page, 'A1', world.alpha.name);
  await page.keyboard.press('Enter');
  await closeScope(page);
  await expect(scopeButton(page)).toBeFocused();
});
