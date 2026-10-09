import { expect, test } from '@playwright/test';
import { localDbContract } from '../src/db/local/contract';

test('LocalDb contract suite passes in the browser against OPFS', async ({ page }) => {
  await page.goto('/dev/localdb');
  await page.getByRole('button', { name: 'Run contract suite' }).click();
  const summary = page.getByTestId('summary');
  await expect(summary).toBeVisible({ timeout: 60_000 });
  const failures = await page.locator('li.text-red-700').allInnerTexts();
  expect(failures).toEqual([]);
  await expect(summary).toHaveText(`${localDbContract.length} passed, 0 failed`);
});

test('OPFS data survives a reload and destroy removes the account directory', async ({ page }) => {
  await page.goto('/dev/localdb');
  await page.waitForFunction(() => window.localDbHarness !== undefined);
  await page.evaluate(() => window.localDbHarness!.writeMarker('kept'));
  expect(await page.evaluate(() => window.localDbHarness!.opfsEntries())).toContain('.sambandh-harness-persist');

  await page.reload();
  await page.waitForFunction(() => window.localDbHarness !== undefined);
  expect(await page.evaluate(() => window.localDbHarness!.readMarker())).toBe('kept');

  await page.evaluate(() => window.localDbHarness!.destroyMarker());
  expect(await page.evaluate(() => window.localDbHarness!.opfsEntries())).not.toContain('.sambandh-harness-persist');
});
