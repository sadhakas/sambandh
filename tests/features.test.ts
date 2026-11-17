import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeAll, describe, expect, it } from 'vitest';
import { adminClient, anonClient } from './helpers/clients';
import { fixtures, type Fixtures } from './helpers/fixtures';
import { waitForMessage } from './helpers/mailpit';

/** One test per 0.4.0 backend behaviour (SPEC v3), with real users on the anon key. */
let fx: Fixtures;
let contactId: string;

const rpc = async (c: SupabaseClient, fn: string, args: Record<string, unknown>) => {
  const { data, error } = await c.rpc(fn, args);
  return { data: data as unknown, error: error?.message ?? null };
};

async function contact(c: SupabaseClient, id: string) {
  const { data } = await c.from('contacts').select('about, assignee_id').eq('id', id).maybeSingle();
  return data as { about: string; assignee_id: string | null } | null;
}

beforeAll(async () => {
  fx = await fixtures();
  await adminClient().from('orgs').update({ default_country: 'IN' }).eq('id', fx.orgA);
  contactId = randomUUID();
  const made = await rpc(fx.clients.poolEditor, 'create_contact', {
    p_id: contactId,
    p_pool_id: fx.poolA1,
    p_full_name: 'Asha Rao',
    p_about: '  Runs the Tuesday class ',
    p_phones: [
      { id: randomUUID(), value: ' 098765 43210', label: 'mobile' },
      { id: randomUUID(), value: '+91 98765-43210', label: 'work' },
    ],
  });
  expect(made.error).toBeNull();
});

describe('about and assignee (§3.1)', () => {
  it('stores the about line and assigns the creator by default', async () => {
    expect(await contact(fx.clients.poolViewer, contactId)).toEqual({
      about: 'Runs the Tuesday class',
      assignee_id: fx.users.poolEditor.id,
    });
  });

  it('accepts only an assignee who can read the contact, and never from a viewer', async () => {
    const args = { p_contact_id: contactId, p_assignee_id: fx.users.poolViewer.id };
    expect((await rpc(fx.clients.poolViewer, 'set_contact_assignee', args)).error).toBe('forbidden');
    expect(
      (await rpc(fx.clients.poolEditor, 'set_contact_assignee', { ...args, p_assignee_id: fx.users.member.id })).error,
    ).toBe('invalid_assignee');
    expect((await rpc(fx.clients.poolEditor, 'set_contact_assignee', args)).error).toBeNull();
    expect((await contact(fx.clients.poolEditor, contactId))?.assignee_id).toBe(fx.users.poolViewer.id);
  });

  it('clears the assignee who loses access to the contact', async () => {
    const admin = adminClient();
    await admin.from('pool_members').delete().eq('pool_id', fx.poolA1).eq('user_id', fx.users.poolViewer.id);
    expect((await contact(fx.clients.poolEditor, contactId))?.assignee_id).toBeNull();
    await admin.from('pool_members').insert({ pool_id: fx.poolA1, user_id: fx.users.poolViewer.id, role: 'viewer' });
  });
});

describe('phones (§3.1, §3.8)', () => {
  it('stores calling code and national number, and one row per number on a contact', async () => {
    const { data } = await fx.clients.poolEditor
      .from('contact_phones')
      .select('normalised, country_code, national_number')
      .eq('contact_id', contactId);
    expect(data).toEqual([{ normalised: '+919876543210', country_code: '91', national_number: '9876543210' }]);
  });

  it.each(['9876543210', '09876543210', '919876543210', '00919876543210', '+91 (0) 98765 43210'])(
    'refuses a second contact with the same number written as %s',
    async (value) => {
      const made = await rpc(fx.clients.poolEditor, 'create_contact', {
        p_id: randomUUID(),
        p_pool_id: fx.poolA1,
        p_full_name: 'Duplicate',
        p_phones: [{ id: randomUUID(), value, label: '' }],
      });
      expect(made.error).toBe('duplicate_phone');
    },
  );

  it('ignores the same number added again to its own contact', async () => {
    const again = await rpc(fx.clients.poolEditor, 'add_contact_phone', {
      p_id: randomUUID(),
      p_contact_id: contactId,
      p_value: '98765 43210',
    });
    expect(again.error).toBeNull();
    const { count } = await fx.clients.poolEditor
      .from('contact_phones')
      .select('id', { count: 'exact', head: true })
      .eq('contact_id', contactId);
    expect(count).toBe(1);
  });
});

describe('calls (§6.3)', () => {
  it('logs an attempt with no outcome or note, and takes the outcome later', async () => {
    const id = randomUUID();
    const logged = await rpc(fx.clients.poolViewer, 'log_call', { p_id: id, p_contact_id: contactId, p_channel: 'whatsapp' });
    expect(logged.error).toBeNull();
    const read = () =>
      fx.clients.poolViewer.from('timeline_entries').select('kind, call_outcome, call_channel, body').eq('id', id).single();
    expect((await read()).data).toEqual({ kind: 'call', call_outcome: null, call_channel: 'whatsapp', body: '' });
    await rpc(fx.clients.poolViewer, 'edit_timeline_entry', { p_id: id, p_body: 'Will ring back', p_outcome: 'call_back' });
    expect((await read()).data).toMatchObject({ call_outcome: 'call_back', body: 'Will ring back' });
  });
});

describe('profile (§1.13)', () => {
  it('shows a member\'s own full name to the other members', async () => {
    expect((await rpc(fx.clients.poolEditor, 'set_my_profile', { p_full_name: '  Meera   Iyer ' })).error).toBeNull();
    const { data } = await fx.clients.member
      .from('org_members')
      .select('full_name')
      .eq('org_id', fx.orgA)
      .eq('user_id', fx.users.poolEditor.id)
      .single();
    expect(data).toEqual({ full_name: 'Meera Iyer' });
    expect((await rpc(fx.clients.anon, 'set_my_profile', { p_full_name: 'X' })).error).not.toBeNull();
  });
});

describe('mail (§1.6, §1.8, §6.5)', () => {
  it('emails the invite link, which shows the org to a signed-out visitor', async () => {
    const email = `invitee-${randomUUID()}@example.test`;
    const since = Date.now();
    const made = await rpc(fx.clients.orgAdmin, 'create_invite', { p_id: randomUUID(), p_org_id: fx.orgA, p_email: email });
    expect(made.error).toBeNull();
    const mail = await waitForMessage(email, since);
    const token = /\/invite#token=([0-9a-f]+)/.exec(mail.text)?.[1];
    expect(token).toBe(made.data);
    const peek = await rpc(anonClient(), 'peek_invite', { p_token: token });
    expect(peek.data).toMatchObject({ state: 'pending', org_name: 'Fixture A', invited_email: email, has_account: false });
    expect((await rpc(anonClient(), 'peek_invite', { p_token: 'f'.repeat(64) })).data).toEqual({ state: 'not_found' });
  });

  it('emails a reminder assignment to an assignee with no registered device', async () => {
    const since = Date.now();
    const made = await rpc(fx.clients.orgAdmin, 'create_reminder', {
      p_id: randomUUID(),
      p_contact_id: contactId,
      p_title: 'Send the fee receipt',
      p_due_date: '2030-01-15',
      p_visibility: 'shared',
      p_assignee_id: fx.users.poolEditor.id,
      p_timezone: 'Asia/Kolkata',
    });
    expect(made.error).toBeNull();
    const mail = await waitForMessage(fx.users.poolEditor.email, since);
    expect(mail.subject).toBe('Reminder assigned to you: Send the fee receipt');
    expect(mail.text).toContain(`/contacts/${contactId}`);
  });
});

describe('moving between pools (Appendix A)', () => {
  it('is for org owners and admins only, and unassigns someone left without access', async () => {
    const args = { p_contact_ids: [contactId], p_from_pool: fx.poolA1, p_to_pool: fx.poolA2 };
    await rpc(fx.clients.poolAdmin, 'set_contact_assignee', { p_contact_id: contactId, p_assignee_id: fx.users.poolEditor.id });
    expect((await rpc(fx.clients.poolAdmin, 'move_contacts', args)).error).toBe('forbidden');
    expect((await rpc(fx.clients.orgAdmin, 'move_contacts', args)).data).toBe(1);
    const { data } = await fx.clients.orgAdmin.from('contact_pools').select('pool_id').eq('contact_id', contactId);
    expect(data).toEqual([{ pool_id: fx.poolA2 }]);
    expect(await contact(fx.clients.poolEditor, contactId)).toBeNull();
    expect((await contact(fx.clients.orgAdmin, contactId))?.assignee_id).toBeNull();
  });
});
