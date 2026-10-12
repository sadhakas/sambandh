import { expect, test, type Page } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { shellWorld, signInDevice } from './world';

// Runs against the production build (`pwa` project): the service worker exists only there.
const LATER = { timeout: 30_000 };
const SW_FILE = path.resolve(import.meta.dirname, '../dist-e2e/sw.js');

async function controlled(page: Page) {
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null), LATER).toBe(true);
}

async function synced(page: Page) {
  await expect(page.getByTestId('sync-status')).toHaveAttribute('data-state', 'synced', { timeout: 60_000 });
}

test('installable: the manifest and its icons are served and linked', async ({ page, request }) => {
  await page.goto('/signin');
  const href = await page.locator('link[rel="manifest"]').getAttribute('href');
  expect(href).toBe('/manifest.webmanifest');
  const manifest = (await (await request.get(href!)).json()) as { name: string; display: string; start_url: string; icons: { src: string }[] };
  expect(manifest).toMatchObject({ name: 'Sambandh', display: 'standalone', start_url: '/' });
  for (const icon of manifest.icons) expect((await request.get(icon.src)).status(), icon.src).toBe(200);
  expect((await request.get('/icons/apple-touch-icon.png')).status()).toBe(200);
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#0f766e');
});

test('offline the installed shell opens from the cache with the account’s local data (§8.1)', async ({ page, context }) => {
  test.setTimeout(120_000);
  const world = await shellWorld();
  await signInDevice(page, world.user);
  await page.goto('/contacts');
  await synced(page);
  await controlled(page);
  await synced(page);
  await expect(page.getByTestId('contact-count')).toHaveText('3 contacts');

  await context.setOffline(true);
  await page.goto('/reminders');
  await page.goto('/contacts');
  await expect(page.getByTestId('contact-count')).toHaveText('3 contacts', LATER);
  await expect(page.getByText('Asha')).toBeVisible();
  await expect(page.getByTestId('sync-status')).toHaveAttribute('data-state', 'offline');
  await context.setOffline(false);
});

test('a new build shows "Update available"; Reload switches to it and keeps the data (§0.3)', async ({ page }) => {
  test.setTimeout(120_000);
  const world = await shellWorld();
  await signInDevice(page, world.user);
  await page.goto('/contacts');
  await synced(page);
  await controlled(page);
  await expect(page.getByRole('status').filter({ hasText: 'Update available' })).toHaveCount(0);

  const original = readFileSync(SW_FILE, 'utf8');
  try {
    writeFileSync(SW_FILE, `${original}\n// next build ${Date.now()}\n`);
    // The app looks for a new build each time it comes to the foreground.
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    const banner = page.getByRole('status').filter({ hasText: 'Update available' });
    await expect(banner).toBeVisible(LATER);
    expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.waiting !== null)).toBe(true);

    await Promise.all([page.waitForEvent('load'), banner.getByRole('button', { name: 'Reload' }).click()]);
    await expect(page.getByTestId('contact-count')).toHaveText('3 contacts', LATER);
    await expect(banner).toHaveCount(0);
    expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.waiting ?? null)).toBeNull();
  } finally {
    writeFileSync(SW_FILE, original);
  }
});

test('a push message is shown as a notification by the service worker (§6.5)', async ({ page, context }) => {
  await context.grantPermissions(['notifications'], { origin: 'http://localhost:4173' });
  await page.goto('/signin');
  await page.evaluate(() => navigator.serviceWorker.ready);
  const cdp = await context.newCDPSession(page);
  const registration = new Promise<string>((resolve) => {
    cdp.on('ServiceWorker.workerRegistrationUpdated', ({ registrations }) => {
      const mine = registrations.find((r) => r.scopeURL.startsWith('http://localhost:4173') && !r.isDeleted);
      if (mine) resolve(mine.registrationId);
    });
  });
  await cdp.send('ServiceWorker.enable');
  const registrationId = await registration;
  await cdp.send('ServiceWorker.deliverPushMessage', {
    origin: 'http://localhost:4173',
    registrationId,
    data: JSON.stringify({ title: 'Call Asha', body: 'Due today 09:00', url: '/reminders', tag: 'r-1' }),
  });
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          const reg = await navigator.serviceWorker.ready;
          return (await reg.getNotifications()).map((n) => ({ title: n.title, body: n.body, tag: n.tag, data: n.data as unknown }));
        }),
      LATER,
    )
    .toEqual([{ title: 'Call Asha', body: 'Due today 09:00', tag: 'r-1', data: { url: '/reminders' } }]);
});
