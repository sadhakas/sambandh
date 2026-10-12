import { expect, test, type Page } from '@playwright/test';
import { shellWorld, signInDevice, type ShellWorld } from './world';

const DAY = 24 * 60 * 60 * 1000;
const LATER = { timeout: 30_000 };

let world: ShellWorld;
test.beforeEach(async () => {
  world = await shellWorld();
});

async function openSettings(page: Page) {
  await page.goto('/contacts');
  await expect(page.getByTestId('contact-count')).toHaveText('3 contacts', LATER);
  await page.getByRole('button', { name: `Account: ${world.user.email}` }).click();
  await page.getByRole('link', { name: 'Settings' }).click();
  await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
}

async function setPin(page: Page, pin: string) {
  await page.getByRole('button', { name: 'Set a PIN' }).click();
  await page.getByLabel('New PIN', { exact: true }).fill('12');
  await page.getByLabel('Repeat new PIN', { exact: true }).fill('12');
  await page.getByRole('button', { name: 'Turn on app lock' }).click();
  await expect(page.getByRole('alert')).toHaveText('The PIN needs 4 to 8 digits.');
  await page.getByLabel('New PIN', { exact: true }).fill(pin);
  await page.getByLabel('Repeat new PIN', { exact: true }).fill(`${pin}0`);
  await page.getByRole('button', { name: 'Turn on app lock' }).click();
  await expect(page.getByRole('alert')).toHaveText('The two PINs are not the same.');
  await page.getByLabel('Repeat new PIN', { exact: true }).fill(pin);
  await page.getByRole('button', { name: 'Turn on app lock' }).click();
  await expect(page.getByTestId('applock-status')).toContainText('App lock is on for every account on this device.');
}

async function expectLocked(page: Page) {
  await expect(page.getByRole('heading', { name: 'Sambandh is locked' })).toBeVisible();
  // Nothing of the account is on the page behind the lock.
  await expect(page.getByRole('navigation', { name: 'Main' })).toHaveCount(0);
  expect(await page.locator('body').innerText()).not.toMatch(/Asha|Bala|Chitra|@/);
}

test('a PIN locks the app on open at phone width, by keyboard; wrong PINs count, and the PIN can be changed and turned off', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await signInDevice(page, world.user);
  await openSettings(page);
  await expect(page.getByTestId('applock-status')).toHaveText('App lock is off. Anyone who can open this browser can open Sambandh.');
  await setPin(page, '482193');

  await page.reload();
  await expectLocked(page);
  await expect(page.getByLabel('PIN', { exact: true })).toBeFocused();
  await page.keyboard.type('111111');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('alert')).toHaveText('Wrong PIN. 9 tries left before every account on this device is signed out.');
  await expect(page.getByLabel('PIN', { exact: true })).toHaveValue('');
  await page.getByLabel('PIN', { exact: true }).fill('482193');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

  // Lock now, open again, and the screen it was on comes back.
  await page.getByRole('button', { name: 'Lock now' }).click();
  await expectLocked(page);
  await page.getByLabel('PIN', { exact: true }).fill('482193');
  await page.getByRole('button', { name: 'Unlock' }).click();
  await expect(page).toHaveURL(/\/settings$/);

  await page.getByRole('combobox', { name: 'Lock again' }).selectOption({ label: 'As soon as it leaves the screen' });
  await page.getByRole('button', { name: 'Change PIN' }).click();
  await page.getByLabel('Current PIN', { exact: true }).fill('000000');
  await page.getByLabel('New PIN', { exact: true }).fill('2468');
  await page.getByLabel('Repeat new PIN', { exact: true }).fill('2468');
  await page.getByRole('button', { name: 'Change PIN' }).click();
  await expect(page.getByRole('alert')).toContainText('Wrong PIN. 9 tries left');
  await page.getByLabel('Current PIN', { exact: true }).fill('482193');
  await page.getByRole('button', { name: 'Change PIN' }).click();
  await expect(page.getByText('PIN changed.')).toBeVisible();

  await page.reload();
  await expectLocked(page);
  await page.getByLabel('PIN', { exact: true }).fill('482193');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('alert')).toContainText('Wrong PIN. 9 tries left');
  await page.getByLabel('PIN', { exact: true }).fill('2468');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('combobox', { name: 'Lock again' })).toHaveValue('0');

  await page.getByRole('button', { name: 'Turn off app lock' }).click();
  await page.getByLabel('Current PIN', { exact: true }).fill('2468');
  await page.getByRole('button', { name: 'Turn off app lock' }).click();
  await expect(page.getByTestId('applock-status')).toContainText('App lock is off.');
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible(LATER);
});

test('the fifth wrong PIN makes the next try wait; Forgot PIN signs out of every account and removes the lock', async ({ page }) => {
  test.setTimeout(90_000);
  await signInDevice(page, world.user);
  await openSettings(page);
  await setPin(page, '1357');
  await page.reload();
  await expectLocked(page);
  for (let i = 0; i < 5; i++) {
    await page.getByLabel('PIN', { exact: true }).fill('0000');
    await page.getByRole('button', { name: 'Unlock' }).click();
    await expect(page.getByRole('alert')).toContainText(`${9 - i} ${i === 8 ? 'try' : 'tries'} left`);
  }
  await expect(page.getByRole('alert')).toContainText(/Try again in (30|29|28) s\./);
  await expect(page.getByLabel('PIN', { exact: true })).toBeDisabled();

  await page.getByRole('button', { name: 'Forgot PIN?' }).click();
  const confirm = page.getByRole('group', { name: 'Sign out of every account on this device?' });
  await expect(confirm).toContainText('including changes not yet sent');
  await confirm.getByRole('button', { name: 'Sign out of all accounts' }).click();
  await expect(page).toHaveURL(/\/signin/, LATER);
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('sambandh.applock') || k.includes('session')))).toEqual([]);
});

test('fingerprint, face or screen lock unlocks through WebAuthn where the device has it', async ({ page }) => {
  test.setTimeout(90_000);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  await signInDevice(page, world.user);
  await openSettings(page);
  await setPin(page, '1357');
  await page.getByRole('button', { name: 'Also unlock with fingerprint, face or screen lock' }).click();
  await expect(page.getByText('Fingerprint, face or screen lock also unlocks now.')).toBeVisible();
  expect((await cdp.send('WebAuthn.getCredentials', { authenticatorId })).credentials).toHaveLength(1);

  await page.reload();
  await expectLocked(page);
  await page.getByRole('button', { name: 'Use fingerprint, face or screen lock' }).click();
  await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();

  // The device no longer confirms the user: the PIN is the way in.
  await cdp.send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified: false });
  await page.getByRole('button', { name: 'Lock now' }).click();
  await page.getByRole('button', { name: 'Use fingerprint, face or screen lock' }).click();
  await expect(page.getByRole('alert')).not.toBeEmpty();
  await expect(page.getByRole('heading', { name: 'Sambandh is locked' })).toBeVisible();
  await page.getByLabel('PIN', { exact: true }).fill('1357');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Stop using fingerprint, face or screen lock' }).click();
  await page.getByRole('button', { name: 'Lock now' }).click();
  await expect(page.getByRole('button', { name: 'Use fingerprint, face or screen lock' })).toHaveCount(0);
});

test('warns before the 14-day lease runs out and lists each account’s lease and the storage limits in Settings', async ({ page }) => {
  test.setTimeout(90_000);
  const lease = { lastSyncAt: Date.now() - 12 * DAY, lockedAt: null, wiped: false };
  await signInDevice(page, world.user, { [`sambandh.account.${world.user.id}.lease`]: JSON.stringify(lease) });
  await page.route('**/rest/v1/rpc/sync_pull', (r) => r.abort());
  await page.goto('/settings');
  const warning = page.getByTestId('lease-warning');
  await expect(warning).toContainText('Not synced for 12 days. Connect to the internet by');
  await expect(page.getByTestId('lease-list')).toContainText(`${world.user.email}: last synced`);
  const before = await page.getByTestId('lease-list').innerText();
  await expect(page.getByRole('heading', { name: 'Data on this device' })).toBeVisible();
  await expect(page.getByText('The app does not encrypt it')).toBeVisible();
  await expect(page.getByTestId('storage-status')).toContainText(/Sambandh’s data when space runs low/);

  await page.unroute('**/rest/v1/rpc/sync_pull');
  await expect(warning).toHaveCount(0, LATER);
  // The sync renewed the lease: a new last-synced time and a new removal date.
  await expect(page.getByTestId('lease-list')).not.toHaveText(before);
});
