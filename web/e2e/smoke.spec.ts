import { expect, test } from '@playwright/test';

test('starts on the signed-out screen when no account is on the device', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Sambandh' })).toBeVisible();
  await expect(page.getByText('No account is signed in on this device.')).toBeVisible();
});
