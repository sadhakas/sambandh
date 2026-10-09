import { expect, test } from '@playwright/test';

test('dev harness renders', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Sambandh' })).toBeVisible();
});
