import { chromium, expect, test, type Page } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

/**
 * The PWA audits Lighthouse ran up to version 11 (version 12 dropped the PWA category), against
 * the production build (`pwa` project), with Chrome's own installability check over CDP. Run
 * on the sign-in screen, the first screen an installed app shows to someone not signed in yet.
 */
const LATER = { timeout: 30_000 };

interface Manifest {
  name: string;
  short_name: string;
  start_url: string;
  scope: string;
  display: string;
  theme_color: string;
  background_color: string;
  icons: { src: string; sizes: string; type: string; purpose: string }[];
}

async function manifestOf(page: Page): Promise<{ url: string; manifest: Manifest; errors: unknown[]; installability: unknown[] }> {
  const cdp = await page.context().newCDPSession(page);
  const app = (await cdp.send('Page.getAppManifest')) as { url: string; errors: unknown[]; data?: string };
  const { installabilityErrors } = (await cdp.send('Page.getInstallabilityErrors')) as { installabilityErrors: unknown[] };
  await cdp.detach();
  return { url: app.url, manifest: JSON.parse(app.data ?? '{}') as Manifest, errors: app.errors, installability: installabilityErrors };
}

async function serviceWorkerReady(page: Page) {
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null), LATER).toBe(true);
}

test('installable: Chrome reports no installability errors and the manifest parses cleanly', async ({ baseURL }) => {
  // Chrome never offers to install from an incognito profile, which test contexts are.
  const profile = mkdtempSync(path.join(tmpdir(), 'sambandh-install-'));
  const context = await chromium.launchPersistentContext(profile, { channel: 'chromium', baseURL });
  try {
    const page = context.pages()[0] ?? (await context.newPage());
    await page.goto('/signin');
    await serviceWorkerReady(page);
    const { url, manifest, errors, installability } = await manifestOf(page);
    expect(url).toMatch(/\/manifest\.webmanifest$/);
    expect(errors).toEqual([]);
    expect(installability).toEqual([]);
    expect(manifest).toMatchObject({ start_url: '/', scope: '/', display: 'standalone' });
  } finally {
    await context.close();
    rmSync(profile, { recursive: true, force: true });
  }
});

test('a service worker controls the start URL and its scope, and the start URL answers 200 offline', async ({ page, context }) => {
  await page.goto('/');
  await serviceWorkerReady(page);
  const origin = new URL(page.url()).origin;
  expect(await page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r?.scope))).toBe(`${origin}/`);
  await context.setOffline(true);
  const response = await page.goto('/');
  expect(response?.status()).toBe(200);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible(LATER);
  await context.setOffline(false);
});

test('splash screen, themed address bar, maskable and Apple touch icons', async ({ page, request }) => {
  await page.goto('/signin');
  const { manifest } = await manifestOf(page);
  expect(manifest.name).toBe('Sambandh');
  expect(manifest.short_name.length).toBeLessThanOrEqual(12);
  expect(manifest.background_color).toMatch(/^#[0-9a-f]{6}$/i);
  expect(manifest.theme_color).toMatch(/^#[0-9a-f]{6}$/i);
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', manifest.theme_color);
  // Splash screen: a PNG of at least 512 px; Android adaptive icons: a maskable one.
  const sizes = (purpose: string) =>
    manifest.icons.filter((i) => i.type === 'image/png' && i.purpose.split(' ').includes(purpose)).flatMap((i) => i.sizes.split(' ')).map((s) => Number(s.split('x')[0]));
  expect(Math.max(...sizes('any'))).toBeGreaterThanOrEqual(512);
  expect(Math.max(...sizes('maskable'))).toBeGreaterThanOrEqual(512);
  for (const icon of manifest.icons) {
    const res = await request.get(icon.src);
    expect(res.status(), icon.src).toBe(200);
    expect(res.headers()['content-type'], icon.src).toContain(icon.type);
  }
  const touch = page.locator('link[rel="apple-touch-icon"]');
  const href = await touch.getAttribute('href');
  const png = await (await request.get(href!)).body();
  // PNG header: width at byte 16, height at byte 20; iOS wants at least 180 px.
  expect(png.readUInt32BE(16)).toBeGreaterThanOrEqual(180);
  expect(png.readUInt32BE(20)).toBe(png.readUInt32BE(16));
});

test('viewport, content width at phone size, title, language, description and no console errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/signin');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  const viewport = await page.locator('meta[name="viewport"]').getAttribute('content');
  expect(viewport).toContain('width=device-width');
  expect(viewport).toContain('initial-scale=1');
  expect(viewport).not.toMatch(/user-scalable\s*=\s*no|maximum-scale\s*=\s*1(?![.\d])/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await expect(page).toHaveTitle('Sign in · Sambandh');
  expect(await page.locator('html').getAttribute('lang')).toBe('en');
  expect(await page.locator('meta[name="description"]').getAttribute('content')).toBeTruthy();
  expect(await page.evaluate(() => document.doctype?.name)).toBe('html');
  await page.waitForLoadState('networkidle');
  expect(errors).toEqual([]);
});
