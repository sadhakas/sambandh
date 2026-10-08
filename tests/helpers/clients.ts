import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { env } from './env';
import { waitForMessage } from './mailpit';

const noSession = { auth: { persistSession: false, autoRefreshToken: false } };

/** Service-role client. Only for seeding fixtures, never for asserting permissions. */
export function adminClient(): SupabaseClient {
  return createClient(env.url(), env.serviceKey(), noSession);
}

/** Unauthenticated client using the anon key. */
export function anonClient(): SupabaseClient {
  return createClient(env.url(), env.anonKey(), noSession);
}

export interface TestUser {
  id: string;
  email: string;
  password: string;
}

/** Creates a confirmed user via the admin API (fixture seeding only). */
export async function createUser(prefix = 'user'): Promise<TestUser> {
  const email = `${prefix}-${randomUUID()}@example.test`;
  const password = `pw-${randomUUID()}`;
  const { data, error } = await adminClient().auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (error || !data.user) throw new Error(`createUser failed: ${error?.message}`);
  return { id: data.user.id, email, password };
}

/** Anon-key client signed in as a real user. */
export async function clientFor(user: Pick<TestUser, 'email' | 'password'>): Promise<SupabaseClient> {
  const client = anonClient();
  const { error } = await client.auth.signInWithPassword(user);
  if (error) throw new Error(`sign-in failed for ${user.email}: ${error.message}`);
  return client;
}

/** Anon-key client signed in via emailed OTP code read from Mailpit. */
export async function clientViaOtp(email: string): Promise<SupabaseClient> {
  const client = anonClient();
  const since = Date.now();
  const { error } = await client.auth.signInWithOtp({ email });
  if (error) throw new Error(`signInWithOtp failed: ${error.message}`);
  const msg = await waitForMessage(email, since);
  const code = /\b(\d{6})\b/.exec(msg.text)?.[1];
  if (!code) throw new Error('No OTP code found in mail');
  const { error: verifyError } = await client.auth.verifyOtp({ email, token: code, type: 'email' });
  if (verifyError) throw new Error(`verifyOtp failed: ${verifyError.message}`);
  return client;
}
