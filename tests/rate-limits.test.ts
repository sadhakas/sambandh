import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { adminClient } from './helpers/clients';
import { fixtures } from './helpers/fixtures';

const email = () => `rl-${randomUUID()}@example.test`;

describe('invite throttling (DB level)', () => {
  it('limits resends per invite to 5 sends per hour', async () => {
    const fx = await fixtures();
    const id = randomUUID();
    const created = await fx.clients.owner.rpc('create_invite', { p_id: id, p_org_id: fx.orgA, p_email: email() });
    expect(created.error).toBeNull();
    for (let i = 0; i < 4; i++) {
      const r = await fx.clients.owner.rpc('resend_invite', { p_invite_id: id });
      expect(r.error).toBeNull();
    }
    const blocked = await fx.clients.owner.rpc('resend_invite', { p_invite_id: id });
    expect(blocked.error?.message).toBe('rate_limited');
  });

  it('blocked resend keeps the previous link valid', async () => {
    const fx = await fixtures();
    const id = randomUUID();
    const first = await fx.clients.owner.rpc('create_invite', { p_id: id, p_org_id: fx.orgA, p_email: email() });
    const token = first.data as string;
    let last = token;
    for (let i = 0; i < 4; i++) {
      last = (await fx.clients.owner.rpc('resend_invite', { p_invite_id: id })).data as string;
    }
    await fx.clients.owner.rpc('resend_invite', { p_invite_id: id });
    const state = await fx.clients.invited.rpc('get_invite', { p_token: last });
    expect((state.data as { state: string }).state).not.toBe('not_found');
  });

  it('limits an actor to 200 sends per org per hour, per item in bulk', async () => {
    const fx = await fixtures();
    const items = Array.from({ length: 200 }, () => ({ id: randomUUID(), email: email() }));
    const bulk = await fx.clients.orgAdmin.rpc('create_invites', {
      p_org_id: fx.orgA,
      p_role: 'member',
      p_items: items,
    });
    expect(bulk.error).toBeNull();
    const rows = bulk.data as { error: string | null }[];
    expect(rows.every((r) => r.error === null)).toBe(true);

    const single = await fx.clients.orgAdmin.rpc('create_invite', {
      p_id: randomUUID(),
      p_org_id: fx.orgA,
      p_email: email(),
    });
    expect(single.error?.message).toBe('rate_limited');

    const overflow = await fx.clients.orgAdmin.rpc('create_invites', {
      p_org_id: fx.orgA,
      p_role: 'member',
      p_items: [{ id: randomUUID(), email: email() }],
    });
    expect((overflow.data as { error: string | null }[])[0]?.error).toBe('rate_limited');
  });

  it('counts per actor: another admin in the same org is unaffected', async () => {
    const fx = await fixtures();
    const { error } = await fx.clients.owner.rpc('create_invite', {
      p_id: randomUUID(),
      p_org_id: fx.orgA,
      p_email: email(),
    });
    expect(error).toBeNull();
  });

  it('throttle log is not readable or writable by clients', async () => {
    const fx = await fixtures();
    for (const who of ['owner', 'orgAdmin', 'member', 'globalAdmin', 'anon'] as const) {
      const read = await fx.clients[who].from('invite_sends').select('*');
      expect(read.data ?? []).toEqual([]);
      const write = await fx.clients[who]
        .from('invite_sends')
        .insert({ org_id: fx.orgA, invite_id: randomUUID() });
      expect(write.error).not.toBeNull();
    }
    const admin = await adminClient().from('invite_sends').select('id').limit(1);
    expect(admin.error).toBeNull();
  });
});

describe('config-level limits (Supabase auth, not testable here)', () => {
  const config = readFileSync('supabase/config.toml', 'utf8');

  it('declares per-IP auth limits for sign-in, code entry and email sends', () => {
    expect(config).toMatch(/^\[auth\.rate_limit\]/m);
    for (const key of ['email_sent', 'sign_in_sign_ups', 'token_verifications']) {
      expect(config).toMatch(new RegExp(`^${key}\\s*=`, 'm'));
    }
  });

  it('declares a minimum interval between emails to the same address', () => {
    expect(config).toMatch(/^max_frequency\s*=\s*"\d+s"/m);
  });
});
