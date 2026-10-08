import { describe, expect, it } from 'vitest';
import { anonClient, clientFor, createUser } from './helpers/clients';
import { env } from './helpers/env';

describe('smoke', () => {
  it('reaches the API with the anon key', async () => {
    const res = await fetch(`${env.url()}/auth/v1/health`, { headers: { apikey: env.anonKey() } });
    expect(res.status).toBe(200);
  });

  it('signs in a real user with the anon key', async () => {
    const user = await createUser('smoke');
    const client = await clientFor(user);
    const { data, error } = await client.auth.getUser();
    expect(error).toBeNull();
    expect(data.user?.email).toBe(user.email);
  });

  it('anon client has no session', async () => {
    const { data } = await anonClient().auth.getSession();
    expect(data.session).toBeNull();
  });

  it('reads mail via Mailpit', async () => {
    const res = await fetch(`${env.mailpit()}/api/v1/messages?limit=1`);
    expect(res.status).toBe(200);
  });
});
