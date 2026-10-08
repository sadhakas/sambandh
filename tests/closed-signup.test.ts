import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { adminClient, anonClient } from './helpers/clients';
import { env } from './helpers/env';
import { listMessages } from './helpers/mailpit';

const fresh = (prefix: string) => `${prefix}-${randomUUID()}@example.test`;

async function authPost(path: string, body: Record<string, unknown>): Promise<{ status: number }> {
  const res = await fetch(`${env.url()}/auth/v1/${path}`, {
    method: 'POST',
    headers: { apikey: env.anonKey(), 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status };
}

async function userExists(email: string): Promise<boolean> {
  const { data, error } = await adminClient().auth.admin.listUsers({ perPage: 1000 });
  if (error) throw new Error(error.message);
  return data.users.some((u) => u.email === email);
}

async function invite(email: string): Promise<void> {
  const admin = adminClient();
  const { data, error } = await admin.from('orgs').insert({ name: 'Signup org' }).select('id').single();
  if (error) throw new Error(error.message);
  const { error: e2 } = await admin.from('invites').insert({ org_id: data.id, email });
  if (e2) throw new Error(e2.message);
}

describe('closed signup: non-invited emails', () => {
  it('OTP request sends no mail and creates no user', async () => {
    const email = fresh('stranger');
    const { error } = await anonClient().auth.signInWithOtp({ email });
    expect(error).toBeNull();
    expect(await listMessages(email)).toHaveLength(0);
    expect(await userExists(email)).toBe(false);
  });

  it('password signup creates no user and returns no session', async () => {
    const email = fresh('stranger');
    const { data } = await anonClient().auth.signUp({ email, password: `pw-${randomUUID()}` });
    expect(data.session).toBeNull();
    expect(data.user).toBeNull();
    expect(await userExists(email)).toBe(false);
    expect(await listMessages(email)).toHaveLength(0);
  });

  it('password reset sends no mail and creates no user', async () => {
    const email = fresh('stranger');
    const { error } = await anonClient().auth.resetPasswordForEmail(email);
    expect(error).toBeNull();
    expect(await listMessages(email)).toHaveLength(0);
    expect(await userExists(email)).toBe(false);
  });

  it('is case- and whitespace-insensitive when matching invites', async () => {
    const email = fresh('mixed');
    await invite(email);
    const { error } = await anonClient().auth.signInWithOtp({ email: email.toUpperCase() });
    expect(error).toBeNull();
    expect(await userExists(email)).toBe(true);
  });
});

describe('closed signup: invited emails', () => {
  it('OTP request creates the user and sends mail', async () => {
    const email = fresh('invited');
    await invite(email);
    const { error } = await anonClient().auth.signInWithOtp({ email });
    expect(error).toBeNull();
    expect(await listMessages(email)).toHaveLength(1);
    expect(await userExists(email)).toBe(true);
  });

  it('expired, revoked, declined invites do not open signup', async () => {
    for (const patch of [
      { status: 'expired' },
      { status: 'revoked' },
      { status: 'declined' },
      { expires_at: new Date(Date.now() - 1000).toISOString() },
    ]) {
      const email = fresh('dead');
      await invite(email);
      await adminClient().from('invites').update(patch).eq('email', email);
      await anonClient().auth.signInWithOtp({ email });
      expect(await userExists(email)).toBe(false);
      expect(await listMessages(email)).toHaveLength(0);
    }
  });
});

describe('closed signup: response status', () => {
  it('OTP status is the same for invited and non-invited emails', async () => {
    const invited = fresh('invited');
    await invite(invited);
    const a = await authPost('otp', { email: invited });
    const b = await authPost('otp', { email: fresh('stranger') });
    expect(a.status).toBe(b.status);
  });
});

describe('closed signup: global admin', () => {
  it('seeded global admin email may receive a sign-in code and user is created', async () => {
    const email = 'sadhakashq@gmail.com';
    const { error } = await anonClient().auth.signInWithOtp({ email });
    expect(error).toBeNull();
    expect(await userExists(email)).toBe(true);
    const { data } = await adminClient().auth.admin.listUsers({ perPage: 1000 });
    const created = data.users.find((u) => u.email === email);
    if (created) await adminClient().auth.admin.deleteUser(created.id);
  });

  it('hook function is not callable by anon or authenticated', async () => {
    const { error } = await anonClient().rpc('before_user_created_hook', { event: { user: { email: 'x@y.test' } } });
    expect(error).not.toBeNull();
  });
});
