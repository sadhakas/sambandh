import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { SupabaseClient } from '@supabase/supabase-js';
import { clientFor, createUser, type TestUser } from '../../tests/helpers/clients';
import { E2E_PUSH_KEY } from '../playwright.config';
import { pushStub, stubPush } from './pushStub';
import { signInDevice } from './world';

const LATER = { timeout: 30_000 };
/** The build's version, as Settings → About shows it (web/package.json). */
const WEB_VERSION = (
  JSON.parse(readFileSync(path.join(import.meta.dirname, '..', 'package.json'), 'utf8')) as { version: string }
).version;
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

/** The user's own push rows, read through the anon key (own-row select). */
async function serverRows(client: SupabaseClient) {
  const { data, error } = await client.from('push_subscriptions').select('id, platform, endpoint, keys');
  if (error) throw new Error(error.message);
  return data as { id: string; platform: string; endpoint: string; keys: { p256dh: string; auth: string } }[];
}

async function openSettings(page: Page, user: TestUser) {
  await signInDevice(page, user);
  await page.goto('/contacts');
  await expect(page.getByTestId('sync-status')).toHaveAttribute('data-state', 'synced', { timeout: 60_000 });
  await page.getByRole('button', { name: `Account: ${user.email}` }).click();
  await page.getByRole('link', { name: 'Settings' }).click();
  await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
}

test('turns reminder notifications on and off at phone width, registered with the server; sign-out removes them', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 390, height: 844 });
  const user = await createUser('ui-push');
  const client = await clientFor(user);
  await stubPush(page);
  await openSettings(page, user);

  const status = page.getByTestId('push-status');
  await expect(status).toHaveText(`Reminder notifications are off for ${user.email} on this device.`);
  await page.getByRole('button', { name: 'Turn on notifications' }).click();
  await expect(status).toHaveText(`Reminder notifications are on for ${user.email} on this device.`, LATER);
  const stub = await pushStub(page);
  expect(stub.perm).toBe('granted');
  expect(stub.key).toBe(E2E_PUSH_KEY);
  expect(await serverRows(client)).toEqual([expect.objectContaining({ platform: 'web', endpoint: stub.sub!.endpoint, keys: stub.sub!.keys })]);

  await page.getByRole('button', { name: 'Turn off notifications' }).click();
  await expect(status).toHaveText(`Reminder notifications are off for ${user.email} on this device.`, LATER);
  expect(await serverRows(client)).toEqual([]);
  expect((await pushStub(page)).sub).toBeNull();

  // Keyboard: on again, then sign out; the account's row leaves the server with it.
  await page.getByRole('button', { name: 'Turn on notifications' }).focus();
  await page.keyboard.press('Enter');
  await expect(status).toContainText('are on', LATER);
  expect(await serverRows(client)).toHaveLength(1);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.getByRole('button', { name: `Account: ${user.email}` }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/signin/, LATER);
  await expect.poll(() => serverRows(client), LATER).toEqual([]);
  expect((await pushStub(page)).sub).toBeNull();
});

test('offline the switch waits for a connection; a refused or blocked permission registers nothing', async ({ page, context, browser }) => {
  test.setTimeout(90_000);
  const user = await createUser('ui-push-off');
  const client = await clientFor(user);
  await stubPush(page, { answer: 'denied' });
  await openSettings(page, user);

  await context.setOffline(true);
  await expect(page.getByText('You are offline. Turning notifications on or off needs a connection.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Turn on notifications' })).toBeDisabled();
  await context.setOffline(false);
  await expect(page.getByRole('button', { name: 'Turn on notifications' })).toBeEnabled(LATER);

  await page.getByRole('button', { name: 'Turn on notifications' }).click();
  await expect(page.getByRole('alert')).toHaveText(
    'Turning notifications on failed: notifications are not allowed for this site; allow them in the browser’s site settings.',
  );
  await expect(page.getByTestId('push-status')).toHaveText(
    'Notifications are blocked for this site. Allow them in your browser’s site settings, then come back.',
  );
  await expect(page.getByRole('button', { name: /notifications/ })).toHaveCount(0);
  expect(await serverRows(client)).toEqual([]);

  const blocked = await browser.newPage();
  await stubPush(blocked, { perm: 'denied' });
  await openSettings(blocked, await createUser('ui-push-blocked'));
  await expect(blocked.getByTestId('push-status')).toContainText('Notifications are blocked for this site.');
});

test("install guidance: Chrome's prompt behind an Install button, the browser menu otherwise", async ({ page }) => {
  const user = await createUser('ui-install');
  await stubPush(page);
  await openSettings(page, user);
  const install = page.getByRole('region', { name: 'Install the app' });
  await expect(install).toContainText('Use your browser’s menu: Install app, or Add to Home screen.');

  await page.evaluate(() => {
    const e = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
      prompt: async () => void ((window as unknown as { prompted: boolean }).prompted = true),
      userChoice: Promise.resolve({ outcome: 'accepted' }),
    });
    window.dispatchEvent(e);
  });
  await install.getByRole('button', { name: 'Install Sambandh' }).click();
  await expect(install).toContainText('Sambandh is installed on this device.');
  expect(await page.evaluate(() => (window as unknown as { prompted?: boolean }).prompted)).toBe(true);
  await expect(page.getByRole('region', { name: 'About' })).toContainText(`Version ${WEB_VERSION}`);
});

test('on iPhone in Safari: Add to Home Screen steps, and notifications wait for the installed app', async ({ browser }) => {
  const context = await browser.newContext({ userAgent: IPHONE, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  await stubPush(page);
  await openSettings(page, await createUser('ui-ios'));
  const install = page.getByRole('region', { name: 'Install the app' });
  await expect(install.getByRole('listitem')).toHaveText([
    'Open this page in Safari.',
    'Tap the Share button.',
    'Tap Add to Home Screen, then Add.',
    'Open Sambandh from the Home Screen and sign in there.',
  ]);
  await expect(page.getByTestId('push-status')).toHaveText(
    'On iPhone and iPad, notifications work once Sambandh is installed to the Home Screen (see above) and opened from there.',
  );
  await expect(page.getByRole('button', { name: /notifications/ })).toHaveCount(0);
  await context.close();
});
