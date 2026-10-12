import { expect, test } from '@playwright/test';

/**
 * Local side of a first sync at the target scale (§8.1): 10,000 imported contacts (~55,000
 * changes) through the pull engine into OPFS, pages served from memory. Committing each 500-change
 * page alone took ~60 s here; batches of APPLY_CHANGES take ~20 s (C3-09).
 */
const FIRST_SYNC_APPLY_BUDGET_MS = 40_000;

test(`a first sync of 10,000 contacts applies to OPFS within ${FIRST_SYNC_APPLY_BUDGET_MS} ms`, async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto('/dev/localdb');
  await page.waitForFunction(() => window.localDbHarness !== undefined);
  const result = await page.evaluate(() => window.localDbHarness!.applyBench(10_000));
  console.info(`OPFS first-sync apply: ${JSON.stringify(result)}`);
  expect(result.contacts).toBe(10_000);
  expect(result.ms).toBeLessThan(FIRST_SYNC_APPLY_BUDGET_MS);
});
