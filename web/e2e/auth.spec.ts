import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { adminClient, anonClient, createUser } from '../../tests/helpers/clients';
import { extractCode, extractLink, waitForMessage } from '../../tests/helpers/mailpit';

const NOTICE = 'If you have been invited, you will receive an email to sign in.';

const notice = (page: Page) => page.getByTestId('auth-notice');
const activeAccount = (page: Page) => page.getByTestId('active-account');
const accountMenu = (page: Page) => page.getByRole('button', { name: /^Account:/ });

/** A fresh 6-digit code for `email` from the admin API; it replaces the emailed one. */
async function issuedCode(email: string, type: 'magiclink' | 'recovery'): Promise<string> {
  const { data, error } = await adminClient().auth.admin.generateLink({ type, email });
  if (error) throw new Error(error.message);
  return data.properties.email_otp;
}

/**
 * Opens the newest emailed link on this dev server. The link goes straight to the website's
 * `/auth/callback` (supabase/templates); the local site URL is not this server, so only its path,
 * query and fragment are kept.
 */
async function openMailedLink(page: Page, email: string, since: number): Promise<void> {
  const target = new URL(extractLink(await waitForMessage(email, since)));
  expect(target.pathname).toBe('/auth/callback');
  await page.goto(`/auth/callback${target.search}${target.hash}`);
}

/** What the Android app does with an App Link (`links/` and `openPath`): push the path, then popstate. */
async function openInApp(page: Page, path: string): Promise<void> {
  await page.evaluate((p) => {
    history.pushState({}, '', p);
    dispatchEvent(new PopStateEvent('popstate'));
  }, path);
}

async function passwordWorks(email: string, password: string): Promise<boolean> {
  const { error } = await anonClient().auth.signInWithPassword({ email, password });
  return error === null;
}

async function signInWithPassword(page: Page, email: string, password: string) {
  await page.getByRole('button', { name: 'Password', exact: true }).click();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}

test('signs in with the emailed code; any email gets the same notice', async ({ page }) => {
  const user = await createUser('auth-code');
  await page.goto('/reminders');
  await expect(page).toHaveURL(/\/signin$/);
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();

  await page.getByLabel('Email').fill(`stranger-${randomUUID()}@example.test`);
  await page.getByRole('button', { name: 'Email me a sign-in code' }).click();
  await expect(notice(page)).toHaveText(NOTICE);
  await expect(page.getByLabel('6-digit code')).toBeVisible();
  await page.getByRole('button', { name: 'Use another email' }).click();
  await expect(notice(page)).toHaveCount(0);

  const since = Date.now();
  await page.getByLabel('Email').fill(user.email);
  await page.getByRole('button', { name: 'Email me a sign-in code' }).click();
  await expect(notice(page)).toHaveText(NOTICE);
  await page.getByLabel('6-digit code').fill('000000');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('code is wrong or has expired');

  await page.getByLabel('6-digit code').fill(extractCode(await waitForMessage(user.email, since)));
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(/\/reminders$/);
  await expect(activeAccount(page)).toHaveText(user.email);
  await expect(page.getByTestId('sync-status')).toBeVisible();
});

test('password sign-in, add account, switch accounts and sign out one account at a time', async ({ page }) => {
  const a = await createUser('auth-a');
  const b = await createUser('auth-b');
  await page.goto('/');
  await expect(page).toHaveURL(/\/signin$/);
  await signInWithPassword(page, a.email, 'wrong-password');
  await expect(page.getByRole('alert')).toHaveText('Email or password is incorrect.');
  await page.getByLabel('Password', { exact: true }).fill(a.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(/\/contacts$/);
  await expect(activeAccount(page)).toHaveText(a.email);

  await accountMenu(page).click();
  await page.getByRole('link', { name: 'Add account' }).click();
  await expect(page.getByRole('heading', { name: 'Add account' })).toBeVisible();
  await signInWithPassword(page, b.email, b.password);
  await expect(page).toHaveURL(/\/contacts$/);
  await expect(activeAccount(page)).toHaveText(b.email);

  await accountMenu(page).click();
  const list = page.getByRole('list', { name: 'Accounts' });
  await expect(list.getByRole('button')).toHaveText([a.email, b.email]);
  await expect(list.getByRole('button', { name: b.email })).toHaveAttribute('aria-current', 'true');
  await list.getByRole('button', { name: a.email }).click();
  await expect(activeAccount(page)).toHaveText(a.email);
  await expect(page.getByTestId('sync-status')).toBeVisible();

  await accountMenu(page).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByText(`Sign out ${a.email} on this device?`)).toBeVisible();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(activeAccount(page)).toHaveText(b.email);
  const stored = (id: string) => page.evaluate((key) => localStorage.getItem(key), `sambandh.session.${id}.auth`);
  expect(await stored(a.id)).toBeNull();
  expect(await stored(b.id)).not.toBeNull();

  await accountMenu(page).focus();
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/signin$/);
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  expect(await stored(b.id)).toBeNull();
});

test('signs in with the emailed link and drops the tokens from the address; a bad link says so', async ({ page }) => {
  const user = await createUser('auth-link');
  await page.goto('/auth/callback#error=access_denied&error_description=Email+link+is+invalid+or+has+expired');
  await expect(page.getByRole('alert')).toContainText('link is invalid or has expired');
  await page.getByRole('link', { name: 'Sign in again' }).click();
  await expect(page).toHaveURL(/\/signin$/);

  const since = Date.now();
  await page.getByLabel('Email').fill(user.email);
  await page.getByRole('button', { name: 'Email me a sign-in code' }).click();
  await expect(notice(page)).toHaveText(NOTICE);
  await openMailedLink(page, user.email, since);
  await expect(page).toHaveURL(/\/contacts$/);
  expect(page.url()).not.toContain('token_hash');
  await expect(activeAccount(page)).toHaveText(user.email);
});

test('a link that arrives while the callback screen shows a failed one signs in', async ({ page }) => {
  const user = await createUser('auth-relink');
  await page.goto('/auth/callback#error=access_denied&error_description=Email+link+is+invalid+or+has+expired');
  await expect(page.getByRole('alert')).toContainText('link is invalid or has expired');
  const { data, error } = await adminClient().auth.admin.generateLink({ type: 'magiclink', email: user.email });
  expect(error).toBeNull();
  await openInApp(page, `/auth/callback?token_hash=${data.properties?.hashed_token}&type=email`);
  await expect(page).toHaveURL(/\/contacts$/);
  await expect(activeAccount(page)).toHaveText(user.email);
});

test('resets the password with a code and with the emailed link', async ({ page }) => {
  const user = await createUser('auth-reset');
  await page.goto('/signin');
  await page.getByRole('button', { name: 'Forgot password?' }).click();
  await expect(page.getByRole('heading', { name: 'Reset password' })).toBeVisible();
  await page.getByLabel('Email').fill(user.email);
  await page.getByRole('button', { name: 'Email me a reset code' }).click();
  await expect(notice(page)).toHaveText(NOTICE);
  const first = `pw-${randomUUID()}`;
  await page.getByLabel('6-digit code').fill(await issuedCode(user.email, 'recovery'));
  await page.getByLabel('New password').fill(first);
  await page.getByRole('button', { name: 'Set password and sign in' }).click();
  await expect(page).toHaveURL(/\/contacts$/);
  await expect(activeAccount(page)).toHaveText(user.email);
  expect(await passwordWorks(user.email, first)).toBe(true);

  await accountMenu(page).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/signin$/);

  await page.getByRole('button', { name: 'Forgot password?' }).click();
  const since = Date.now();
  await page.getByLabel('Email').fill(user.email);
  await page.getByRole('button', { name: 'Email me a reset code' }).click();
  await expect(notice(page)).toHaveText(NOTICE);
  await openMailedLink(page, user.email, since);
  await expect(page.getByRole('heading', { name: 'Choose a new password' })).toBeVisible();
  const second = `pw-${randomUUID()}`;
  await page.getByLabel('New password').fill(second);
  await page.getByRole('button', { name: 'Save password' }).click();
  await expect(page).toHaveURL(/\/contacts$/);
  expect(await passwordWorks(user.email, second)).toBe(true);
  expect(await passwordWorks(user.email, first)).toBe(false);
});

test('an invited email creates a password and confirms it with the emailed link', async ({ page }) => {
  const admin = adminClient();
  const email = `auth-invited-${randomUUID()}@example.test`;
  const { data: org, error } = await admin.from('orgs').insert({ name: `Invite org ${randomUUID().slice(0, 8)}` }).select('id').single();
  if (error) throw new Error(error.message);
  const { error: inviteError } = await admin.from('invites').insert({ org_id: (org as { id: string }).id, email });
  if (inviteError) throw new Error(inviteError.message);

  await page.goto('/signin');
  await page.getByRole('button', { name: 'Invited? Create a password' }).click();
  await expect(page.getByRole('heading', { name: 'Create a password' })).toBeVisible();
  const password = `pw-${randomUUID()}`;
  const since = Date.now();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Create password' }).click();
  await expect(notice(page)).toHaveText(NOTICE);
  await openMailedLink(page, email, since);
  await expect(page).toHaveURL(/\/contacts$/);
  await expect(activeAccount(page)).toHaveText(email);
  expect(await passwordWorks(email, password)).toBe(true);
});

test('the sign-in screen fits a phone and works from the keyboard', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/signin');
  await expect(page.getByLabel('Email')).toBeFocused();
  await page.keyboard.type(`stranger-${randomUUID()}@example.test`);
  await page.keyboard.press('Enter');
  await expect(notice(page)).toHaveText(NOTICE);
  await expect(page.getByLabel('6-digit code')).toBeFocused();
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(360);
});
