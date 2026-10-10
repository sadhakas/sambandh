import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { adminClient, clientFor, createUser, type TestUser } from '../../tests/helpers/clients';
import type { LocalDb, Row } from '@/db/local';
import { memoryDriver } from '@/db/local/memory';
import { migrateLocalSchema } from '@/db/schema';
import * as mut from '@/mutations';
import type { MutationContext } from '@/mutations';
import { PullEngine, PushEngine, SyncRunner, supabaseTransport, type PushEvent } from '@/sync';

type Role = 'viewer' | 'editor' | 'admin';

function must<T extends { error: { message: string } | null }>(r: T): T {
  if (r.error) throw new Error(r.error.message);
  return r;
}

interface World {
  org: string;
  p1: string;
  p2: string;
  level: string;
  text: string;
  select: string;
  option: string;
  people: Record<'a' | 'b' | 'v', TestUser>;
  clients: Record<'a' | 'b' | 'v', SupabaseClient>;
}

/**
 * A fresh org (seeded with the service role): pools P1 and P2, a level, a text and a select
 * field. `a` edits both pools, `b` edits P2, `v` views P1.
 */
async function world(): Promise<World> {
  const admin = adminClient();
  const owner = await createUser('mut-owner');
  const people = { a: await createUser('mut-a'), b: await createUser('mut-b'), v: await createUser('mut-v') };
  const org = (must(await admin.from('orgs').insert({ name: 'Mutations' }).select('id').single()).data as { id: string }).id;
  must(
    await admin.from('org_members').insert([
      { org_id: org, user_id: owner.id, role: 'owner' },
      ...Object.values(people).map((u) => ({ org_id: org, user_id: u.id, role: 'member' })),
    ]),
  );
  const pools = must(await admin.from('pools').insert([{ org_id: org, name: 'P1' }, { org_id: org, name: 'P2' }]).select('id, name'))
    .data as { id: string; name: string }[];
  const p1 = pools.find((p) => p.name === 'P1')!.id;
  const p2 = pools.find((p) => p.name === 'P2')!.id;
  const level = (must(await admin.from('levels').insert({ org_id: org, name: 'Lead' }).select('id').single()).data as { id: string }).id;
  const fields = must(
    await admin.from('field_definitions').insert([{ org_id: org, name: 'Note', type: 'text' }, { org_id: org, name: 'Kind', type: 'select' }]).select('id, type'),
  ).data as { id: string; type: string }[];
  const text = fields.find((f) => f.type === 'text')!.id;
  const select = fields.find((f) => f.type === 'select')!.id;
  const option = (must(await admin.from('field_options').insert({ org_id: org, field_id: select, label: 'Student' }).select('id').single()).data as { id: string }).id;
  const ownerClient = await clientFor(owner);
  const roles: [string, keyof typeof people, Role][] = [[p1, 'a', 'editor'], [p2, 'a', 'editor'], [p2, 'b', 'editor'], [p1, 'v', 'viewer']];
  for (const [pool, who, role] of roles) {
    must(await ownerClient.rpc('set_pool_member', { p_pool_id: pool, p_user_id: people[who].id, p_role: role }));
  }
  const clients = { a: await clientFor(people.a), b: await clientFor(people.b), v: await clientFor(people.v) };
  return { org, p1, p2, level, text, select, option, people, clients };
}

let dbSeq = 0;
interface Device {
  db: LocalDb;
  ctx: MutationContext;
  runner: SyncRunner;
  events: PushEvent[];
}

async function device(client: SupabaseClient, user: TestUser): Promise<Device> {
  const db = await memoryDriver().open(`mutations-${++dbSeq}`);
  await migrateLocalSchema(db);
  const transport = supabaseTransport(client, { clientVersion: '0.0.0' });
  const push = new PushEngine({ db, transport, backoffMs: () => 0 });
  const events: PushEvent[] = [];
  push.subscribe((e) => events.push(e));
  const runner = new SyncRunner(push, new PullEngine({ db, transport }));
  await runner.run();
  return { db, ctx: { db, userId: user.id, timeZone: () => 'Asia/Kolkata' }, runner, events };
}

const CHILDREN = ['contact_pools', 'contact_phones', 'contact_emails', 'contact_tags', 'contact_field_values', 'timeline_entries', 'reminders'];

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
/** Server and client spell the same instant differently (`+00:00` vs `Z`, micro vs milli seconds). */
const norm = (r: Row): Row =>
  Object.fromEntries(
    Object.entries(r)
      .filter(([k]) => k !== 'rid')
      .map(([k, v]) => [k, typeof v === 'string' && ISO.test(v) ? new Date(v).toISOString() : v]),
  );

async function snapshot(d: Device, contact: string): Promise<Record<string, Row[]>> {
  const out: Record<string, Row[]> = {
    contacts: (await d.db.query('SELECT * FROM contacts WHERE id = ?', [contact])).map(norm),
  };
  for (const t of CHILDREN) {
    const rows = (await d.db.query(`SELECT * FROM ${t} WHERE contact_id = ?`, [contact])).map(norm);
    out[t] = rows.sort((x, y) => JSON.stringify(x).localeCompare(JSON.stringify(y)));
  }
  return out;
}

const keyOf = (t: string, r: Row) =>
  t === 'contact_pools' ? `${r.pool_id}` : t === 'contact_tags' ? `${r.tag}` : t === 'contact_field_values' ? `${r.field_id}` : `${r.id}`;

/**
 * Every row the local effects predicted exists on the server with the same values, except
 * the columns left null for the server to fill; and no other rows exist apart from the
 * database's own timeline events.
 */
function expectPredicted(pending: Record<string, Row[]>, synced: Record<string, Row[]>) {
  for (const [t, rows] of Object.entries(pending)) {
    const after = new Map((synced[t] ?? []).map((r) => [keyOf(t, r), r]));
    for (const r of rows) {
      const server = after.get(keyOf(t, r));
      expect(server, `${t} ${keyOf(t, r)} on the server`).toBeDefined();
      const known = Object.fromEntries(Object.entries(r).filter(([k, v]) => v !== null && k !== 'normalised'));
      expect(server, `${t} ${keyOf(t, r)}`).toMatchObject(known);
      after.delete(keyOf(t, r));
    }
    const extra = [...after.values()].filter((r) => !(t === 'timeline_entries' && r.kind === 'event'));
    expect(extra, `unexpected ${t}`).toEqual([]);
  }
}

describe('mutation API round trip (real backend)', () => {
  it('every contact, timeline and reminder action is applied as predicted locally and reaches other devices', async () => {
    const w = await world();
    const a = await device(w.clients.a, w.people.a);
    const c = a.ctx;

    const id = await mut.createContact(c, {
      poolId: w.p1,
      fullName: 'Meera Rao',
      address: 'MG Road',
      levelId: w.level,
      phones: [{ value: '+91 98450 12345', label: 'mobile' }, { value: '+91 80 2222 3333' }],
      emails: [{ value: 'meera@example.com' }],
      tags: [' vip ', 'donor'],
      fields: [{ fieldId: w.text, value: 'first' }, { fieldId: w.select, value: w.option }],
    });
    await mut.updateContact(c, id, { fullName: 'Meera R', address: 'Brigade Road', sourceRef: 'card-7' });
    await mut.setContactLevel(c, id, null);
    await mut.setContactFieldValue(c, id, w.text, 'second');
    await mut.setContactFieldValue(c, id, w.select, null);
    await mut.addContactToPool(c, id, w.p2);
    await mut.removeContactFromPool(c, id, w.p1);
    const [firstPhone] = await a.db.query<{ id: string }>('SELECT id FROM contact_phones WHERE contact_id = ? ORDER BY position', [id]);
    await mut.removeContactPhone(c, firstPhone!.id);
    await mut.addContactPhone(c, id, { value: '+91 99000 11111', label: 'home' });
    const email = await mut.addContactEmail(c, id, { value: 'Second@Example.com', label: 'work' });
    await mut.removeContactEmail(c, email);
    await mut.addContactTag(c, id, 'student');
    await mut.removeContactTag(c, id, 'donor');
    const note = await mut.addNote(c, id, { body: 'Met at the fair' });
    await mut.editTimelineEntry(c, note, { body: 'Met at the book fair' });
    await mut.changeTimelineTime(c, note, new Date(Date.now() - 3_600_000));
    const call = await mut.logCall(c, id, {
      outcome: 'call_back',
      body: 'Busy',
      followUp: { title: 'Ring again', dueDate: '2026-12-01', dueTime: '09:30', visibility: 'shared', assigneeId: w.people.b.id },
    });
    await mut.editTimelineEntry(c, call.id, { body: 'Busy, try later', outcome: 'no_answer' });
    const reminder = await mut.createReminder(c, { contactId: id, title: 'Send brochure', dueDate: '2026-12-02', visibility: 'shared' });
    await mut.assignReminder(c, call.reminderId!, null);
    await mut.setReminderDone(c, reminder, true);
    const extra = await mut.addNote(c, id, { body: 'Typo note' });
    await mut.deleteTimelineEntry(c, extra);
    await mut.setContactArchived(c, id, true);
    await mut.setContactArchived(c, id, false);

    const queuedCount = (await a.db.query('SELECT id FROM outbox')).length;
    expect(queuedCount).toBe(26);
    const pending = await snapshot(a, id);
    expect(pending.contact_phones!.map((p) => p.value).sort()).toEqual(['+91 80 2222 3333', '+91 99000 11111']);

    expect((await a.runner.run()).push).toEqual({ applied: queuedCount, rejected: 0, deferred: [] });
    expect(a.events).toEqual([]);
    const synced = await snapshot(a, id);
    expectPredicted(pending, synced);

    // What the database wrote and the client left empty has arrived.
    expect(synced.contacts![0]).toMatchObject({ created_by: w.people.a.id, archived: 0 });
    expect(synced.contacts![0]!.created_at).toEqual(expect.any(String));
    const entries = synced.timeline_entries!;
    expect(entries.find((e) => e.id === note)).toMatchObject({ author_id: w.people.a.id, occurred_at_changed: 1 });
    expect(entries.find((e) => e.id === note)!.edited_at).toEqual(expect.any(String));
    expect(entries.find((e) => e.id === extra)).toBeUndefined();
    expect(entries.some((e) => e.kind === 'event')).toBe(true);
    const rem = synced.reminders!.find((r) => r.id === call.reminderId)!;
    expect(rem).toMatchObject({ owner_id: w.people.a.id, timezone: 'Asia/Kolkata', due_at: '2026-12-01T04:00:00.000Z', assignee_id: null });
    expect(synced.reminders!.find((r) => r.id === reminder)).toMatchObject({ done: 1, done_by: w.people.a.id });

    const b = await device(w.clients.b, w.people.b);
    expect(await snapshot(b, id)).toEqual(synced);
  });

  it('a whole edit form saved offline in one step is applied in order as predicted', async () => {
    const w = await world();
    const a = await device(w.clients.a, w.people.a);
    const id = await mut.createContact(a.ctx, {
      poolId: w.p1,
      fullName: 'Ravi',
      phones: [{ id: crypto.randomUUID(), value: '+91 98450 10000', label: '' }],
      emails: [{ value: 'ravi@example.com' }],
      tags: ['old'],
      fields: [{ fieldId: w.text, value: 'first' }],
    });
    expect((await a.runner.run()).push).toMatchObject({ applied: 1, rejected: 0 });
    const [phone] = await a.db.query<{ id: string }>('SELECT id FROM contact_phones WHERE contact_id = ?', [id]);
    const [email] = await a.db.query<{ id: string }>('SELECT id FROM contact_emails WHERE contact_id = ?', [id]);
    await mut.editContact(a.ctx, id, {
      fullName: 'Ravi Kumar',
      address: 'Jayanagar',
      levelId: w.level,
      removePhones: [phone!.id],
      addPhones: [{ value: '+91 98450 10001', label: 'mobile' }, { value: '+91 98450 10002', label: 'home' }],
      removeEmails: [email!.id],
      addEmails: [{ value: 'ravi.k@example.com', label: 'work' }],
      removeTags: ['old'],
      addTags: ['new'],
      fields: [{ fieldId: w.text, value: null }, { fieldId: w.select, value: w.option }],
    });
    expect(await a.db.query('SELECT id FROM outbox')).toHaveLength(11);
    const pending = await snapshot(a, id);
    // The contact was confirmed before the edit: its old update time stays until the server's new one arrives.
    pending.contacts = pending.contacts!.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => k !== 'updated_at')));
    // Automatic events are the database's; it may fold a recent one into the next edit's.
    pending.timeline_entries = pending.timeline_entries!.filter((e) => e.kind !== 'event');
    expect((await a.runner.run()).push).toEqual({ applied: 11, rejected: 0, deferred: [] });
    const synced = await snapshot(a, id);
    expectPredicted(pending, synced);
    expect(synced.contact_phones!.map((p) => [p.value, p.position]).sort()).toEqual([
      ['+91 98450 10001', 0],
      ['+91 98450 10002', 1],
    ]);
    // b reads it through P2 and sees exactly what a holds.
    must(await w.clients.a.rpc('add_contact_to_pool', { p_contact_id: id, p_pool_id: w.p2 }));
    await a.runner.run();
    const b = await device(w.clients.b, w.people.b);
    expect(await snapshot(b, id)).toEqual(await snapshot(a, id));
  });

  it('a viewer adds notes, logs calls with a private follow-up and completes their own reminder', async () => {
    const w = await world();
    const a = await device(w.clients.a, w.people.a);
    const id = await mut.createContact(a.ctx, { poolId: w.p1, fullName: 'Ravi' });
    await a.runner.run();

    const v = await device(w.clients.v, w.people.v);
    await expect(mut.updateContact(v.ctx, id, { fullName: 'x' })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(
      mut.createReminder(v.ctx, { contactId: id, title: 'x', dueDate: '2026-12-01', visibility: 'shared' }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    const note = await mut.addNote(v.ctx, id, { body: 'Viewer note' });
    await mut.editTimelineEntry(v.ctx, note, { body: 'Viewer note, edited' });
    const call = await mut.logCall(v.ctx, id, { outcome: 'reached', followUp: { title: 'Follow up', dueDate: '2026-12-03' } });
    await mut.setReminderDone(v.ctx, call.reminderId!, true);
    const pending = await snapshot(v, id);
    expect((await v.runner.run()).push).toEqual({ applied: 5, rejected: 0, deferred: [] });
    const synced = await snapshot(v, id);
    expectPredicted(pending, synced);
    expect(synced.reminders).toMatchObject([{ id: call.reminderId, owner_id: w.people.v.id, visibility: 'private', done: 1 }]);

    // Private reminders stay private: the editor sees the notes but not the reminder.
    await a.runner.run();
    const seen = await snapshot(a, id);
    expect(seen.reminders).toEqual([]);
    expect(seen.timeline_entries!.map((e) => e.id).sort()).toEqual([call.id, note].sort());
  });

  it('local prechecks are not the guard: with a stale local role the database refuses and the edit is undone', async () => {
    const w = await world();
    const a = await device(w.clients.a, w.people.a);
    const id = await mut.createContact(a.ctx, { poolId: w.p1, fullName: 'Original' });
    await a.runner.run();
    const v = await device(w.clients.v, w.people.v);
    // The local role data claims editor; the server still has viewer.
    await v.db.run("UPDATE my_pool_roles SET role = 'editor' WHERE pool_id = ?", [w.p1]);
    await mut.updateContact(v.ctx, id, { fullName: 'Viewer edit' });
    expect((await snapshot(v, id)).contacts![0]!.full_name).toBe('Viewer edit');
    expect((await v.runner.run()).push).toMatchObject({ applied: 0, rejected: 1 });
    expect(v.events).toMatchObject([{ type: 'rejected', mutations: [{ type: 'update_contact', contact_id: id, reason: 'forbidden' }] }]);
    expect((await snapshot(v, id)).contacts![0]!.full_name).toBe('Original');
  });
});
