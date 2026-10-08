import type { SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { adminClient, clientFor, createUser } from './helpers/clients';
import { describeMatrix, fixtures, type FixtureName } from './helpers/fixtures';

const only = (...who: FixtureName[]) =>
  Object.fromEntries(
    (['globalAdmin', 'owner', 'orgAdmin', 'member', 'poolViewer', 'poolEditor', 'poolAdmin', 'otherOrg', 'invited', 'removed', 'anon'] as const).map(
      (k) => [k, who.includes(k)],
    ),
  ) as Record<FixtureName, boolean>;

const READERS = only('owner', 'orgAdmin', 'poolViewer', 'poolEditor', 'poolAdmin');
const EDITORS = only('owner', 'orgAdmin', 'poolEditor', 'poolAdmin');
const NOBODY = only();

const admin = () => adminClient();
function must<T extends { error: { message: string } | null }>(r: T): T {
  if (r.error) throw new Error(r.error.message);
  return r;
}
async function seedContact(orgId: string, poolIds: string[], archived = false) {
  const id = randomUUID();
  must(await admin().from('contacts').insert({ id, org_id: orgId, full_name: 'Reminder' }));
  for (const p of poolIds) must(await admin().from('contact_pools').insert({ contact_id: id, pool_id: p, org_id: orgId }));
  if (archived) must(await admin().from('contacts').update({ archived: true }).eq('id', id));
  must(await admin().from('timeline_entries').delete().eq('contact_id', id).eq('kind', 'event'));
  return id;
}
async function seedReminder(
  orgId: string, contactId: string, owner: string,
  o: { visibility?: 'private' | 'shared'; assignee?: string | null; done?: boolean } = {},
) {
  const id = randomUUID();
  must(await admin().from('reminders').insert({
    id, org_id: orgId, contact_id: contactId, title: 'seeded', due_date: '2030-01-01',
    owner_id: owner, assignee_id: o.assignee ?? null, visibility: o.visibility ?? 'shared', done: o.done ?? false,
  }));
  return id;
}
const rpc = async (c: SupabaseClient, fn: string, args: Record<string, unknown>) => (await c.rpc(fn, args)).error === null;
const create = (c: SupabaseClient, contact: string, o: Record<string, unknown> = {}) =>
  c.rpc('create_reminder', {
    p_id: randomUUID(), p_contact_id: contact, p_title: 'Call back', p_due_date: '2030-05-01', ...o,
  });
const row = async (id: string) => must(await admin().from('reminders').select('*').eq('id', id).single()).data!;
const events = async (contactId: string) =>
  (must(await admin().from('timeline_entries').select('*').eq('contact_id', contactId).eq('kind', 'event').order('created_at')).data ?? []);
const reminderEvents = async (contactId: string) => (await events(contactId)).filter((e) => String(e.event_type).startsWith('reminder_'));

describe('reminder reads', () => {
  describeMatrix('reads a shared reminder on a contact in pool A1', READERS, async (c, fx) => {
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    await seedReminder(fx.orgA, contact, fx.users.poolEditor.id, { visibility: 'shared' });
    const r = await c.from('reminders').select('id').eq('contact_id', contact);
    return (r.data?.length ?? 0) > 0;
  });

  describeMatrix('reads a private reminder owned by the editor (no assignee)', only('poolEditor'), async (c, fx) => {
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    await seedReminder(fx.orgA, contact, fx.users.poolEditor.id, { visibility: 'private' });
    const r = await c.from('reminders').select('id').eq('contact_id', contact);
    return (r.data?.length ?? 0) > 0;
  });

  describeMatrix('reads a private reminder owned by the editor and assigned to the viewer', only('poolEditor', 'poolViewer'), async (c, fx) => {
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    await seedReminder(fx.orgA, contact, fx.users.poolEditor.id, { visibility: 'private', assignee: fx.users.poolViewer.id });
    const r = await c.from('reminders').select('id').eq('contact_id', contact);
    return (r.data?.length ?? 0) > 0;
  });

  it('hides a shared reminder on a contact only in another pool from a pool viewer', async () => {
    const fx = await fixtures();
    const contact = await seedContact(fx.orgA, [fx.poolA2]);
    await seedReminder(fx.orgA, contact, fx.users.owner.id, { visibility: 'shared' });
    expect((await fx.clients.poolViewer.from('reminders').select('id').eq('contact_id', contact)).data).toEqual([]);
    expect((await fx.clients.orgAdmin.from('reminders').select('id').eq('contact_id', contact)).data).toHaveLength(1);
  });

  it('hides a private reminder once its owner loses access to the contact', async () => {
    const fx = await fixtures();
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    const id = await seedReminder(fx.orgA, contact, fx.users.poolEditor.id, { visibility: 'private', assignee: fx.users.poolViewer.id });
    expect((await fx.clients.poolViewer.from('reminders').select('id').eq('id', id)).data).toHaveLength(1);
    must(await admin().from('pool_members').delete().eq('pool_id', fx.poolA1).eq('user_id', fx.users.poolEditor.id));
    try {
      expect((await fx.clients.poolViewer.from('reminders').select('id').eq('id', id)).data).toEqual([]);
    } finally {
      must(await admin().from('pool_members').insert({ pool_id: fx.poolA1, user_id: fx.users.poolEditor.id, role: 'editor' }));
    }
  });

  it('does not let org owner or admin read someone else\'s private reminder', async () => {
    const fx = await fixtures();
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    const id = await seedReminder(fx.orgA, contact, fx.users.poolViewer.id, { visibility: 'private' });
    expect((await fx.clients.owner.from('reminders').select('id').eq('id', id)).data).toEqual([]);
    expect((await fx.clients.orgAdmin.from('reminders').select('id').eq('id', id)).data).toEqual([]);
  });
});

describe('create_reminder', () => {
  describeMatrix('private reminder for self', READERS, async (c, fx) => {
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    return (await create(c, contact, { p_visibility: 'private' })).error === null;
  });

  describeMatrix('shared reminder', EDITORS, async (c, fx) => {
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    return (await create(c, contact, { p_visibility: 'shared' })).error === null;
  });

  describeMatrix('assign to the pool viewer on create', EDITORS, async (c, fx) => {
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    return (await create(c, contact, { p_visibility: 'shared', p_assignee_id: fx.users.poolViewer.id })).error === null;
  });

  describeMatrix('private reminder assigned to someone else', EDITORS, async (c, fx) => {
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    return (await create(c, contact, { p_visibility: 'private', p_assignee_id: fx.users.poolAdmin.id })).error === null;
  });

  describeMatrix('direct insert is denied', NOBODY, async (c, fx, who) => {
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    const owner = who === 'anon' ? fx.users.owner.id : fx.users[who].id;
    const r = await c.from('reminders').insert({
      id: randomUUID(), org_id: fx.orgA, contact_id: contact, title: 'x', due_date: '2030-01-01', owner_id: owner, visibility: 'private',
    });
    return r.error === null;
  });

  describeMatrix('direct update and delete are denied', NOBODY, async (c, fx, who) => {
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    const owner = who === 'anon' ? fx.users.owner.id : fx.users[who].id;
    const id = await seedReminder(fx.orgA, contact, owner, { visibility: 'shared' });
    const u = await c.from('reminders').update({ title: 'changed', done: true }).eq('id', id).select();
    const d = await c.from('reminders').delete().eq('id', id).select();
    const after = await row(id);
    return (u.error === null && (u.data?.length ?? 0) > 0) || (d.error === null && (d.data?.length ?? 0) > 0) || after.title !== 'seeded';
  });

  it('records the caller as owner and ignores anything else', async () => {
    const fx = await fixtures();
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    const id = randomUUID();
    must(await fx.clients.poolViewer.rpc('create_reminder', {
      p_id: id, p_contact_id: contact, p_title: ' Ring ', p_due_date: '2030-05-01', p_due_time: '09:30',
    }));
    const r = await row(id);
    expect(r.owner_id).toBe(fx.users.poolViewer.id);
    expect(r.org_id).toBe(fx.orgA);
    expect(r.visibility).toBe('private');
    expect(r.assignee_id).toBeNull();
    expect(r.done).toBe(false);
    expect(r.title).toBe('Ring');
    expect(r.due_time).toBe('09:30:00');
  });

  it('lets a viewer assign a private reminder to themselves only', async () => {
    const fx = await fixtures();
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    const c = fx.clients.poolViewer;
    expect((await create(c, contact, { p_assignee_id: fx.users.poolViewer.id })).error).toBeNull();
    expect((await create(c, contact, { p_assignee_id: fx.users.poolEditor.id })).error?.code).toBe('42501');
    expect((await create(c, contact, { p_visibility: 'shared' })).error?.code).toBe('42501');
  });

  it('rejects assignees who cannot see the contact', async () => {
    const fx = await fixtures();
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    const c = fx.clients.poolEditor;
    for (const who of ['member', 'otherOrg', 'removed', 'invited', 'globalAdmin'] as const) {
      const r = await create(c, contact, { p_visibility: 'shared', p_assignee_id: fx.users[who].id });
      expect(r.error?.message, who).toBe('invalid_assignee');
    }
    const onlyA2 = await seedContact(fx.orgA, [fx.poolA2]);
    expect((await create(fx.clients.orgAdmin, onlyA2, { p_assignee_id: fx.users.poolViewer.id })).error?.message).toBe('invalid_assignee');
    expect((await create(fx.clients.orgAdmin, onlyA2, { p_assignee_id: fx.users.owner.id })).error).toBeNull();
  });

  it('rejects blank titles, missing dates and archived contacts', async () => {
    const fx = await fixtures();
    const c = fx.clients.poolEditor;
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    expect((await create(c, contact, { p_title: '   ' })).error).not.toBeNull();
    expect((await create(c, contact, { p_due_date: null })).error).not.toBeNull();
    const archived = await seedContact(fx.orgA, [fx.poolA1], true);
    expect((await create(c, archived)).error?.message).toBe('contact_archived');
  });

  it('is idempotent for the owner and forbidden for anyone else reusing the id', async () => {
    const fx = await fixtures();
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    const args = { p_id: randomUUID(), p_contact_id: contact, p_title: 'Once', p_due_date: '2030-05-01', p_visibility: 'shared' };
    must(await fx.clients.poolEditor.rpc('create_reminder', args));
    must(await fx.clients.poolEditor.rpc('create_reminder', args));
    expect((await admin().from('reminders').select('id').eq('id', args.p_id)).data).toHaveLength(1);
    expect(await reminderEvents(contact)).toHaveLength(1);
    expect((await fx.clients.poolAdmin.rpc('create_reminder', args)).error?.code).toBe('42501');
  });
});

describe('assign_reminder', () => {
  describeMatrix('owner-editor reassigns a shared reminder', only('poolEditor'), async (c, fx) => {
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    const id = await seedReminder(fx.orgA, contact, fx.users.poolEditor.id, { visibility: 'shared' });
    return rpc(c, 'assign_reminder', { p_id: id, p_assignee_id: fx.users.poolViewer.id });
  });

  it('is owner-only, needs edit rights, and validates the assignee', async () => {
    const fx = await fixtures();
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    const id = await seedReminder(fx.orgA, contact, fx.users.poolEditor.id, { visibility: 'shared' });
    expect((await fx.clients.poolAdmin.rpc('assign_reminder', { p_id: id, p_assignee_id: fx.users.poolViewer.id })).error?.code).toBe('42501');
    expect((await fx.clients.poolEditor.rpc('assign_reminder', { p_id: id, p_assignee_id: fx.users.member.id })).error?.message).toBe('invalid_assignee');
    expect((await fx.clients.poolEditor.rpc('assign_reminder', { p_id: id, p_assignee_id: fx.users.poolAdmin.id })).error).toBeNull();
    expect((await row(id)).assignee_id).toBe(fx.users.poolAdmin.id);
    expect((await fx.clients.poolEditor.rpc('assign_reminder', { p_id: id, p_assignee_id: null })).error).toBeNull();
    expect((await row(id)).assignee_id).toBeNull();
  });

  it('denies a viewer who owns a private reminder from assigning it to someone else', async () => {
    const fx = await fixtures();
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    const id = await seedReminder(fx.orgA, contact, fx.users.poolViewer.id, { visibility: 'private' });
    expect((await fx.clients.poolViewer.rpc('assign_reminder', { p_id: id, p_assignee_id: fx.users.poolEditor.id })).error?.code).toBe('42501');
    expect((await row(id)).assignee_id).toBeNull();
  });
});

describe('set_reminder_done', () => {
  describeMatrix('shared reminder owned by the editor, assigned to the viewer', only('poolEditor', 'poolViewer'), async (c, fx) => {
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    const id = await seedReminder(fx.orgA, contact, fx.users.poolEditor.id, { visibility: 'shared', assignee: fx.users.poolViewer.id });
    return rpc(c, 'set_reminder_done', { p_id: id, p_done: true });
  });

  describeMatrix('private reminder owned by the viewer', only('poolViewer'), async (c, fx) => {
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    const id = await seedReminder(fx.orgA, contact, fx.users.poolViewer.id, { visibility: 'private' });
    return rpc(c, 'set_reminder_done', { p_id: id, p_done: true });
  });

  it('records who completed it and when, and can reopen', async () => {
    const fx = await fixtures();
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    const id = await seedReminder(fx.orgA, contact, fx.users.poolEditor.id, { visibility: 'shared', assignee: fx.users.poolViewer.id });
    must(await fx.clients.poolViewer.rpc('set_reminder_done', { p_id: id, p_done: true }));
    let r = await row(id);
    expect(r.done).toBe(true);
    expect(r.done_by).toBe(fx.users.poolViewer.id);
    expect(r.done_at).not.toBeNull();
    must(await fx.clients.poolEditor.rpc('set_reminder_done', { p_id: id, p_done: false }));
    r = await row(id);
    expect(r.done).toBe(false);
    expect(r.done_by).toBeNull();
    expect(r.done_at).toBeNull();
  });

  it('denies the assignee once they lost access to the contact', async () => {
    const fx = await fixtures();
    const contact = await seedContact(fx.orgA, [fx.poolA2]);
    const id = await seedReminder(fx.orgA, contact, fx.users.owner.id, { visibility: 'shared', assignee: fx.users.poolViewer.id });
    expect((await fx.clients.poolViewer.rpc('set_reminder_done', { p_id: id, p_done: true })).error?.code).toBe('42501');
    expect((await row(id)).done).toBe(false);
  });
});

describe('timeline events for reminders', () => {
  it('writes created, assigned and completed events for shared reminders, authored by the database', async () => {
    const fx = await fixtures();
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    const id = randomUUID();
    must(await fx.clients.poolEditor.rpc('create_reminder', {
      p_id: id, p_contact_id: contact, p_title: 'Shared one', p_due_date: '2030-05-01', p_visibility: 'shared',
    }));
    must(await fx.clients.poolEditor.rpc('assign_reminder', { p_id: id, p_assignee_id: fx.users.poolViewer.id }));
    must(await fx.clients.poolViewer.rpc('set_reminder_done', { p_id: id, p_done: true }));
    must(await fx.clients.poolViewer.rpc('set_reminder_done', { p_id: id, p_done: true }));
    const ev = await reminderEvents(contact);
    expect(ev.map((e) => e.event_type)).toEqual(['reminder_created', 'reminder_assigned', 'reminder_completed']);
    expect(ev.map((e) => e.author_id)).toEqual([fx.users.poolEditor.id, fx.users.poolEditor.id, fx.users.poolViewer.id]);
    expect(ev[0].data).toMatchObject({ reminder_id: id, title: 'Shared one' });
    expect(ev[1].data).toMatchObject({ reminder_id: id, to_id: fx.users.poolViewer.id, from_id: null });
    const seen = await fx.clients.poolViewer.from('timeline_entries').select('id').eq('contact_id', contact).eq('kind', 'event');
    expect(seen.data?.length).toBe(3);
  });

  it('writes an event when a shared reminder is created already assigned', async () => {
    const fx = await fixtures();
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    must(await create(fx.clients.poolEditor, contact, { p_visibility: 'shared', p_assignee_id: fx.users.poolViewer.id }));
    const ev = await reminderEvents(contact);
    expect(ev.map((e) => e.event_type)).toEqual(['reminder_created']);
    expect(ev[0].data).toMatchObject({ assignee_id: fx.users.poolViewer.id });
  });

  it('never writes a timeline row for a private reminder', async () => {
    const fx = await fixtures();
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    const id = randomUUID();
    must(await fx.clients.poolEditor.rpc('create_reminder', {
      p_id: id, p_contact_id: contact, p_title: 'Secret', p_due_date: '2030-05-01', p_assignee_id: fx.users.poolViewer.id,
    }));
    must(await fx.clients.poolEditor.rpc('assign_reminder', { p_id: id, p_assignee_id: fx.users.poolAdmin.id }));
    must(await fx.clients.poolAdmin.rpc('set_reminder_done', { p_id: id, p_done: true }));
    must(await fx.clients.poolAdmin.rpc('set_reminder_done', { p_id: id, p_done: false }));
    const all = must(await admin().from('timeline_entries').select('*').eq('contact_id', contact)).data ?? [];
    expect(all).toEqual([]);
  });
});

describe('member removal (§1.12)', () => {
  async function member(orgId: string, poolId: string, role: 'viewer' | 'editor') {
    const u = await createUser('rem');
    must(await admin().from('org_members').insert({ org_id: orgId, user_id: u.id, role: 'member' }));
    must(await admin().from('pool_members').insert({ pool_id: poolId, user_id: u.id, role }));
    return { ...u, client: await clientFor(u) };
  }

  it('reassigns reminders the person owns to an org admin and returns assigned ones to the creator', async () => {
    const fx = await fixtures();
    const leaver = await member(fx.orgA, fx.poolA1, 'editor');
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    const owned = await seedReminder(fx.orgA, contact, leaver.id, { visibility: 'shared' });
    const ownedPrivate = await seedReminder(fx.orgA, contact, leaver.id, { visibility: 'private', assignee: fx.users.poolViewer.id });
    const assigned = await seedReminder(fx.orgA, contact, fx.users.poolEditor.id, { visibility: 'shared', assignee: leaver.id });
    const assignedPrivate = await seedReminder(fx.orgA, contact, fx.users.poolEditor.id, { visibility: 'private', assignee: leaver.id });
    const other = await seedReminder(fx.orgA, contact, fx.users.poolEditor.id, { visibility: 'shared' });
    const elsewhere = await seedContact(fx.orgB, [fx.poolB1]);
    const foreign = await seedReminder(fx.orgB, elsewhere, fx.users.otherOrg.id, { visibility: 'shared', assignee: null });
    must(await fx.clients.owner.rpc('remove_org_member', { p_org_id: fx.orgA, p_user_id: leaver.id }));

    expect((await row(owned)).owner_id).toBe(fx.users.orgAdmin.id);
    const rp = await row(ownedPrivate);
    expect(rp.owner_id).toBe(fx.users.orgAdmin.id);
    expect(rp.assignee_id).toBe(fx.users.poolViewer.id);
    const a = await row(assigned);
    expect(a.owner_id).toBe(fx.users.poolEditor.id);
    expect(a.assignee_id).toBeNull();
    expect((await row(assignedPrivate)).assignee_id).toBeNull();
    expect((await row(other)).owner_id).toBe(fx.users.poolEditor.id);
    expect((await row(foreign)).owner_id).toBe(fx.users.otherOrg.id);
  });

  it('records timeline events only for the shared reminder whose assignee changed', async () => {
    const fx = await fixtures();
    const leaver = await member(fx.orgA, fx.poolA1, 'viewer');
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    await seedReminder(fx.orgA, contact, fx.users.poolEditor.id, { visibility: 'private', assignee: leaver.id });
    await seedReminder(fx.orgA, contact, leaver.id, { visibility: 'private' });
    const shared = await seedReminder(fx.orgA, contact, fx.users.poolEditor.id, { visibility: 'shared', assignee: leaver.id });
    must(await fx.clients.owner.rpc('remove_org_member', { p_org_id: fx.orgA, p_user_id: leaver.id }));
    const ev = await reminderEvents(contact);
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ event_type: 'reminder_assigned' });
    expect(ev[0].data).toMatchObject({ reminder_id: shared, to_id: null, from_id: leaver.id });
  });

  it('works when the person leaves on their own', async () => {
    const fx = await fixtures();
    const leaver = await member(fx.orgA, fx.poolA1, 'editor');
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    const owned = await seedReminder(fx.orgA, contact, leaver.id, { visibility: 'shared' });
    must(await leaver.client.rpc('leave_org', { p_org_id: fx.orgA }));
    expect((await row(owned)).owner_id).toBe(fx.users.orgAdmin.id);
  });
});
