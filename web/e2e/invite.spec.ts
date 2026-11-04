import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { adminClient, clientFor, createUser, type TestUser } from '../../tests/helpers/clients';
import { scopeButton } from './scope';
import { signInDevice } from './world';

function must<T extends { error: { message: string } | null }>(r: T): T {
  if (r.error) throw new Error(r.error.message);
  return r;
}

interface Org {
  id: string;
  name: string;
  poolId: string;
}

let owner: TestUser;
let ownerClient: SupabaseClient;

test.beforeEach(async () => {
  owner = await createUser('inv-owner');
  ownerClient = await clientFor(owner);
});

/** An org owned by `owner` with one pool holding one contact; seeded with the service role, data written by the owner. */
async function newOrg(label: string): Promise<Org> {
  const admin = adminClient();
  const name = `${label} ${randomUUID().slice(0, 8)}`;
  const id = (must(await admin.from('orgs').insert({ name }).select('id').single()).data as { id: string }).id;
  must(await admin.from('org_members').insert({ org_id: id, user_id: owner.id, role: 'owner' }));
  const poolId = (must(await admin.from('pools').insert({ org_id: id, name: 'P1' }).select('id').single()).data as { id: string }).id;
  must(await ownerClient.rpc('create_contact', { p_id: randomUUID(), p_pool_id: poolId, p_full_name: 'Asha' }));
  return { id, name, poolId };
}

interface Sent {
  id: string;
  token: string;
}

/** The owner invites `email` through the anon-key RPC, pre-assigning viewer on the pool. */
async function invite(org: Org, email: string, role = 'member'): Promise<Sent> {
  const id = randomUUID();
  const { data } = must(
    await ownerClient.rpc('create_invite', {
      p_id: id,
      p_org_id: org.id,
      p_email: email,
      p_role: role,
      p_pool_roles: [{ pool_id: org.poolId, role: 'viewer' }],
    }),
  );
  return { id, token: data as string };
}

const link = (token: string) => `/invite#token=${encodeURIComponent(token)}`;
const inviteStatus = async (id: string) =>
  (must(await adminClient().from('invites').select('status').eq('id', id).single()).data as { status: string }).status;
const activeAccount = (page: Page) => page.getByTestId('active-account');

async function passwordSignIn(page: Page, password: string, email?: string) {
  await page.getByRole('button', { name: 'Password', exact: true }).click();
  if (email) await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}

async function joined(page: Page, org: Org) {
  await expect(page).toHaveURL(/\/contacts$/);
  await expect(page.getByRole('region', { name: 'Notices' })).toContainText(`You joined ${org.name}.`);
  await expect(scopeButton(page)).toHaveAccessibleName(`Organisation and pool: All pools, ${org.name}`, { timeout: 30_000 });
  await expect(page.getByTestId('contact-count')).toHaveText('1 contact', { timeout: 30_000 });
}

test('a signed-out invitee signs in from the link, sees inviter, org and role, and joins only on Accept', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const org = await newOrg('Gamma');
  const invitee = await createUser('inv-new');
  const sent = await invite(org, invitee.email, 'admin');

  await page.goto(link(sent.token));
  await expect(page).toHaveURL(/\/signin$/);
  await passwordSignIn(page, invitee.password, invitee.email);

  await expect(page).toHaveURL(/\/invite#token=/);
  await expect(page.getByRole('heading', { name: "You're invited" })).toBeVisible();
  await expect(page.getByTestId('invite-org')).toHaveText(org.name);
  await expect(page.getByTestId('invite-role')).toHaveText('admin');
  await expect(page.getByTestId('invite-inviter')).toHaveText(owner.email);
  await expect(page.getByTestId('invite-account')).toHaveText(invitee.email);

  // Opening and reloading the link does not use the token.
  await page.reload();
  await expect(page.getByTestId('invite-org')).toHaveText(org.name);
  expect(await inviteStatus(sent.id)).toBe('pending');

  await page.getByRole('button', { name: 'Accept' }).focus();
  await page.keyboard.press('Enter');
  await joined(page, org);
  expect(await inviteStatus(sent.id)).toBe('accepted');
  await expect(page.getByTestId('current-role')).toHaveText('admin');

  await page.goto(link(sent.token));
  await expect(page.getByRole('heading', { name: 'Invite already used' })).toBeVisible();
});

test('Decline asks first, closes the invite, and the link then shows it was declined', async ({ page }) => {
  const org = await newOrg('Delta');
  const invitee = await createUser('inv-decline');
  const sent = await invite(org, invitee.email);
  await signInDevice(page, invitee);

  await page.goto(link(sent.token));
  await expect(page.getByTestId('invite-role')).toHaveText('member');
  await page.getByRole('button', { name: 'Decline' }).click();
  await expect(page.getByText(`Decline the invite to ${org.name}?`)).toBeVisible();
  await page.getByRole('button', { name: 'Keep it' }).click();
  expect(await inviteStatus(sent.id)).toBe('pending');

  await page.getByRole('button', { name: 'Decline' }).click();
  await page.getByRole('button', { name: 'Decline invite' }).click();
  await expect(page.getByRole('heading', { name: 'Invite declined' })).toBeVisible();
  await expect(page.getByText(`You declined the invite to ${org.name}.`)).toBeVisible();
  expect(await inviteStatus(sent.id)).toBe('declined');

  await page.reload();
  await expect(page.getByTestId('invite-closed')).toContainText('was declined');
  await expect(page.getByRole('button', { name: 'Accept' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Go to Sambandh' }).click();
  await expect(page).toHaveURL(/\/contacts$/);
});

test('expired, used, revoked, resent and broken links each say why and offer no Accept', async ({ page }) => {
  const invitee = await createUser('inv-states');
  const expired = await invite(await newOrg('Expired'), invitee.email);
  must(await adminClient().from('invites').update({ expires_at: new Date(Date.now() - 1000).toISOString() }).eq('id', expired.id));
  const used = await invite(await newOrg('Used'), invitee.email);
  must(await (await clientFor(invitee)).rpc('accept_invite', { p_token: used.token }));
  const revoked = await invite(await newOrg('Revoked'), invitee.email);
  must(await ownerClient.rpc('revoke_invite', { p_invite_id: revoked.id }));
  const resent = await invite(await newOrg('Resent'), invitee.email);
  const fresh = (must(await ownerClient.rpc('resend_invite', { p_invite_id: resent.id })).data as string) ?? '';
  expect(fresh).not.toBe(resent.token);
  await signInDevice(page, invitee);

  const cases: [string, string, RegExp][] = [
    [link(expired.token), 'Invite expired', /has expired/],
    [link(used.token), 'Invite already used', /already been accepted/],
    [link(revoked.token), 'Invite not found', /not valid/],
    [link(resent.token), 'Invite not found', /newer invite/],
    [link('not-a-token'), 'Invite not found', /not valid/],
    ['/invite', 'Invite not found', /not valid/],
  ];
  for (const [url, title, text] of cases) {
    await page.goto(url);
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
    await expect(page.getByTestId('invite-closed')).toHaveText(text);
    await expect(page.getByRole('button', { name: 'Accept' })).toHaveCount(0);
  }
  expect(await inviteStatus(expired.id)).toBe('pending');

  await page.goto(link(fresh));
  await expect(page.getByRole('button', { name: 'Accept' })).toBeVisible();
});

test('wrong email: never accepts on the active account; adds the invited account, or switches to it', async ({ page }) => {
  const org = await newOrg('Epsilon');
  const asha = await createUser('inv-asha');
  const bala = await createUser('inv-bala');
  const forBala = await invite(org, bala.email);
  await signInDevice(page, asha);

  await page.goto(link(forBala.token));
  await expect(page.getByRole('heading', { name: 'Invite for another email' })).toBeVisible();
  await expect(page.getByTestId('invite-email')).toHaveText(bala.email);
  await expect(page.getByTestId('invite-account')).toHaveText(asha.email);
  await expect(page.getByText(org.name)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Accept' })).toHaveCount(0);
  expect(await inviteStatus(forBala.id)).toBe('pending');

  await page.getByRole('button', { name: `Add account ${bala.email}` }).click();
  await expect(page.getByRole('heading', { name: 'Add account' })).toBeVisible();
  await expect(page.getByLabel('Email')).toHaveValue(bala.email);
  await passwordSignIn(page, bala.password);
  await expect(page.getByTestId('invite-account')).toHaveText(bala.email);
  await expect(page.getByTestId('invite-org')).toHaveText(org.name);
  await page.getByRole('button', { name: 'Accept' }).click();
  await joined(page, org);
  await expect(activeAccount(page)).toHaveText(bala.email);
  expect(await inviteStatus(forBala.id)).toBe('accepted');

  // Both accounts are on the device now; Bala is active and opens Asha's invite.
  const forAsha = await invite(org, asha.email);
  await page.goto(link(forAsha.token));
  await expect(page.getByTestId('invite-email')).toHaveText(asha.email);
  await expect(page.getByTestId('invite-account')).toHaveText(bala.email);
  await page.getByRole('button', { name: `Switch to ${asha.email}` }).click();
  await expect(page.getByTestId('invite-account')).toHaveText(asha.email);
  expect(await inviteStatus(forAsha.id)).toBe('pending');
  await page.getByRole('button', { name: 'Accept' }).click();
  await joined(page, org);
  await expect(activeAccount(page)).toHaveText(asha.email);
  expect(await inviteStatus(forAsha.id)).toBe('accepted');
});
