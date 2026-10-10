import { beforeEach, describe, expect, it } from 'vitest';
import type { LocalDb } from '@/db/local';
import { memoryDriver } from '@/db/local/memory';
import { localTable, migrateLocalSchema, upsertStatement, type ServerRow } from '@/db/schema';
import { entryTimeText, loadTimeline, localDateTimeValue, outcomeText, type TimelineItem } from '@/contacts';
import { addNote, logCall, type MutationContext } from '@/mutations';

const ME = '00000000-0000-4000-8000-0000000000e1';
const RAVI = '00000000-0000-4000-8000-0000000000e2';
const GONE = '00000000-0000-4000-8000-0000000000e3';
const STRANGER = '00000000-0000-4000-8000-0000000000e4';
const ORG = '00000000-0000-4000-8000-000000000001';
const P1 = '00000000-0000-4000-8000-0000000000a1';
const P2 = '00000000-0000-4000-8000-0000000000a2';
const C = '00000000-0000-4000-8000-0000000000c1';
const T = '2026-10-01T09:00:00+00:00';

const driver = memoryDriver();
let db: LocalDb;
let n = 0;

async function put(table: string, row: ServerRow) {
  const s = upsertStatement(localTable(table)!, row);
  await db.run(s.sql, s.params);
}

async function role(pool: string, r: string) {
  await db.run('INSERT OR REPLACE INTO my_pool_roles (pool_id, org_id, role, implicit) VALUES (?, ?, ?, 0)', [pool, ORG, r]);
}

async function entry(row: Partial<ServerRow> & { kind: string }) {
  n += 1;
  const id = String(row.id ?? `t${n}`);
  await put('timeline_entries', {
    id, org_id: ORG, contact_id: C, event_type: null, data: {}, body: '', call_outcome: null, author_id: RAVI,
    created_at: T, occurred_at: T, occurred_at_changed: false, edited_at: null, deleted_at: null, deleted_by: null,
    bulk_operation_id: null, ...row,
  });
  return id;
}

const event = (event_type: string, data: Record<string, unknown>, extra: Partial<ServerRow> = {}) =>
  entry({ kind: 'event', event_type, data, ...extra });

const ctx = (): MutationContext => ({ db, userId: ME, now: () => new Date('2026-10-05T10:00:00Z') });

const texts = (items: TimelineItem[]) => items.map((i) => i.text);

beforeEach(async () => {
  n = 0;
  await driver.destroy('timeline-unit');
  db = await driver.open('timeline-unit');
  await migrateLocalSchema(db);
  await put('orgs', { id: ORG, name: 'Seva', created_at: T, default_country: 'IN' });
  for (const [user_id, email] of [
    [ME, 'me@example.test'],
    [RAVI, 'ravi@example.test'],
  ]) {
    await put('org_members', { org_id: ORG, user_id, role: 'member', created_at: T, email });
  }
  await put('former_members', { org_id: ORG, user_id: GONE, email: 'gone@example.test', removed_at: T });
  for (const [id, name] of [
    [P1, 'Students'],
    [P2, 'Parents'],
  ]) {
    await put('pools', { id, org_id: ORG, name, description: '', color: '#0a0', archived: false, created_at: T });
  }
  await put('contacts', {
    id: C, org_id: ORG, full_name: 'Asha Rao', address: '', photo_path: null, level_id: null, source: 'manual',
    source_ref: null, archived: false, archived_at: null, created_by: ME, created_at: T, updated_at: T,
  });
  await put('contact_pools', { contact_id: C, pool_id: P1, org_id: ORG, added_by: ME, added_at: T });
  await role(P1, 'viewer');
  await put('field_definitions', { id: 'f-course', org_id: ORG, name: 'Course', type: 'select', archived: false, position: 0, created_at: T });
  await put('field_definitions', { id: 'f-skills', org_id: ORG, name: 'Skills', type: 'multi_select', archived: false, position: 1, created_at: T });
  for (const [id, field, label] of [
    ['o-bsc', 'f-course', 'BSc'],
    ['o-ma', 'f-course', 'MA'],
    ['o-js', 'f-skills', 'JavaScript'],
    ['o-sql', 'f-skills', 'SQL'],
  ]) {
    await put('field_options', { id, field_id: field, org_id: ORG, label, archived: false, position: 0 });
  }
});

describe('loadTimeline', () => {
  it('is null for a contact this account does not hold', async () => {
    expect(await loadTimeline(db, 'nobody', { userId: ME })).toBeNull();
  });

  it('lists entries newest first by occurred time, with the server times and the time-changed and edited marks', async () => {
    await entry({ id: 'old', kind: 'note', body: 'First visit', occurred_at: '2026-09-01T08:00:00+00:00' });
    await entry({
      id: 'moved', kind: 'note', body: 'Moved back', occurred_at: '2026-09-15T08:00:00+00:00', occurred_at_changed: true,
      created_at: '2026-10-02T08:00:00+00:00', edited_at: '2026-10-03T08:00:00+00:00',
    });
    await entry({ id: 'call', kind: 'call', body: 'Will call back', call_outcome: 'call_back', occurred_at: '2026-09-20T08:00:00+00:00' });
    const t = (await loadTimeline(db, C, { userId: ME }))!;
    expect(t.items.map((i) => i.id)).toEqual(['call', 'moved', 'old']);
    expect(t.items[1]).toMatchObject({
      kind: 'note', body: 'Moved back', occurredAt: '2026-09-15T08:00:00+00:00', occurredAtChanged: true,
      createdAt: '2026-10-02T08:00:00+00:00', editedAt: '2026-10-03T08:00:00+00:00', pending: false,
    });
    expect(t.items[0]).toMatchObject({ kind: 'call', outcome: 'call_back', body: 'Will call back' });
  });

  it('names authors: you, members by email, former members, unknown users and the system', async () => {
    await entry({ kind: 'note', body: 'a', author_id: ME, occurred_at: '2026-09-05T00:00:00Z' });
    await entry({ kind: 'note', body: 'b', author_id: RAVI, occurred_at: '2026-09-04T00:00:00Z' });
    await entry({ kind: 'note', body: 'c', author_id: GONE, occurred_at: '2026-09-03T00:00:00Z' });
    await entry({ kind: 'note', body: 'd', author_id: STRANGER, occurred_at: '2026-09-02T00:00:00Z' });
    await event('archived', {}, { author_id: null, occurred_at: '2026-09-01T00:00:00Z' });
    const t = (await loadTimeline(db, C, { userId: ME }))!;
    expect(t.items.map((i) => i.author)).toEqual(['You', 'ravi@example.test', 'gone@example.test (former member)', 'Unknown member', 'System']);
    expect(t.authors).toEqual([
      { id: ME, name: 'You' },
      { id: GONE, name: 'gone@example.test (former member)' },
      { id: RAVI, name: 'ravi@example.test' },
      { id: STRANGER, name: 'Unknown member' },
    ]);
  });

  it('shows a note or call queued on this device as yours and not yet synced, newest first, with no server time', async () => {
    await entry({ kind: 'note', body: 'synced', occurred_at: '2026-10-05T09:00:00Z' });
    await addNote(ctx(), C, { body: 'typed offline' });
    const { id: callId, reminderId } = await logCall(ctx(), C, { outcome: 'reached', body: 'Spoke' });
    expect(reminderId).toBeNull();
    const t = (await loadTimeline(db, C, { userId: ME }))!;
    expect(t.items.map((i) => i.body)).toEqual(['Spoke', 'typed offline', 'synced']);
    const call = t.items[0]!;
    expect(call).toMatchObject({ id: callId, kind: 'call', outcome: 'reached', author: 'You', authorId: ME, pending: true, createdAt: null });
    expect(call.canEdit).toBe(true);
    expect(call.canDelete).toBe(true);
    expect(t.authors.map((a) => a.id)).toEqual([ME, RAVI]);
  });

  it('filters by kind and by author', async () => {
    await entry({ id: 'n1', kind: 'note', body: 'mine', author_id: ME, occurred_at: '2026-09-04T00:00:00Z' });
    await entry({ id: 'n2', kind: 'note', body: 'his', author_id: RAVI, occurred_at: '2026-09-03T00:00:00Z' });
    await entry({ id: 'c1', kind: 'call', call_outcome: 'reached', author_id: RAVI, occurred_at: '2026-09-02T00:00:00Z' });
    await event('archived', {}, { id: 'e1', author_id: ME, occurred_at: '2026-09-01T00:00:00Z' });
    const ids = async (f: Parameters<typeof loadTimeline>[2]) => (await loadTimeline(db, C, f))!.items.map((i) => i.id);
    expect(await ids({ userId: ME, kind: 'note' })).toEqual(['n1', 'n2']);
    expect(await ids({ userId: ME, kind: 'call' })).toEqual(['c1']);
    expect(await ids({ userId: ME, kind: 'event' })).toEqual(['e1']);
    expect(await ids({ userId: ME, authorId: RAVI })).toEqual(['n2', 'c1']);
    expect(await ids({ userId: ME, authorId: ME, kind: 'event' })).toEqual(['e1']);
    const all = (await loadTimeline(db, C, { userId: ME, kind: 'call' }))!;
    expect(all.total).toBe(4);
    expect(all.authors.map((a) => a.id)).toEqual([ME, RAVI]);
  });

  it('lets authors edit and delete their own notes and calls; pool admins delete any; nobody edits events', async () => {
    await entry({ id: 'mine', kind: 'note', body: 'x', author_id: ME });
    await entry({ id: 'his', kind: 'call', call_outcome: 'reached', author_id: RAVI });
    await event('archived', {}, { id: 'ev', author_id: ME });
    const rights = async () =>
      Object.fromEntries((await loadTimeline(db, C, { userId: ME }))!.items.map((i) => [i.id, [i.canEdit, i.canDelete]]));
    expect(await rights()).toEqual({ mine: [true, true], his: [false, false], ev: [false, false] });
    await role(P1, 'editor');
    expect(await rights()).toEqual({ mine: [true, true], his: [false, false], ev: [false, false] });
    await role(P1, 'admin');
    expect(await rights()).toEqual({ mine: [true, true], his: [false, true], ev: [false, false] });
    // An admin role on a pool that does not hold the contact does not count.
    await role(P1, 'viewer');
    await role(P2, 'admin');
    expect(await rights()).toEqual({ mine: [true, true], his: [false, false], ev: [false, false] });
  });

  it('allows adding entries on an active contact only, for every role', async () => {
    expect((await loadTimeline(db, C, { userId: ME }))!.canAdd).toBe(true);
    await db.run('UPDATE contacts SET archived = 1 WHERE id = ?', [C]);
    expect((await loadTimeline(db, C, { userId: ME }))!.canAdd).toBe(false);
  });

  it('hides deleted entries', async () => {
    await entry({ kind: 'note', body: 'gone', deleted_at: T });
    await entry({ kind: 'note', body: 'kept' });
    expect((await loadTimeline(db, C, { userId: ME }))!.items.map((i) => i.body)).toEqual(['kept']);
  });
});

describe('automatic events', () => {
  const describeOne = async (type: string, data: Record<string, unknown>, extra: Partial<ServerRow> = {}) => {
    await db.run('DELETE FROM timeline_entries');
    await event(type, data, extra);
    return texts((await loadTimeline(db, C, { userId: ME, locale: 'en-GB' }))!.items)[0];
  };

  it('describes level, pool, archive and import events', async () => {
    expect(await describeOne('level_changed', { from_id: null, to_id: 'l1', from_name: null, to_name: 'Lead' })).toBe('Level set to Lead');
    expect(await describeOne('level_changed', { from_id: 'l1', to_id: 'l2', from_name: 'Lead', to_name: 'Donor' })).toBe(
      'Level changed from Lead to Donor',
    );
    expect(await describeOne('level_changed', { from_id: 'l1', to_id: null, from_name: 'Lead', to_name: null })).toBe('Level cleared (was Lead)');
    expect(await describeOne('level_changed', { from_id: null, to_id: 'l1', to_name: 'Lead' }, { bulk_operation_id: 'b1' })).toBe(
      'Bulk level change: Level set to Lead',
    );
    expect(await describeOne('pool_added', { pool_id: P2, pool_name: 'Parents (old name)' })).toBe('Added to pool Parents');
    expect(await describeOne('pool_removed', { pool_id: 'p-unknown', pool_name: 'Alumni' })).toBe('Removed from pool Alumni');
    expect(await describeOne('archived', {})).toBe('Archived');
    expect(await describeOne('restored', {})).toBe('Restored');
    expect(await describeOne('imported', { source_ref: 'batch.csv' })).toBe('Imported via CSV');
    expect(await describeOne('something_new', {})).toBe('Updated');
  });

  it('describes field edits with option labels and readable empty values, and bulk changes collapsed', async () => {
    expect(await describeOne('field_edited', { field_id: 'f-course', field_name: 'Course', old: 'o-bsc', new: 'o-ma' })).toBe('Course: BSc → MA');
    expect(await describeOne('field_edited', { field_id: 'f-skills', field_name: 'Skills', old: null, new: ['o-js', 'o-sql'] })).toBe(
      'Skills: empty → JavaScript, SQL',
    );
    expect(await describeOne('field_edited', { field_id: 'f-gone', field_name: 'Scholarship', old: true, new: false })).toBe('Scholarship: Yes → No');
    expect(await describeOne('field_edited', { field_id: 'f-gone', field_name: 'Age', old: 3, new: null })).toBe('Age: 3 → empty');
    expect(await describeOne('field_edited', { field_id: 'f-gone', field_name: 'City', old: '', new: 'Pune' })).toBe('City: empty → Pune');
    expect(await describeOne('field_edited', { field_id: 'f-course', field_name: 'Course', old: null, new: 'o-deleted' })).toBe(
      'Course: empty → (removed option)',
    );
    expect(await describeOne('field_edited', { field_id: 'f-course', old: null, new: 'o-bsc' }, { bulk_operation_id: 'b1' })).toBe(
      'Bulk change: Course: empty → BSc',
    );
    expect(await describeOne('tags_changed', { added: ['donor', 'alumni'], removed: ['lead'] }, { bulk_operation_id: 'b1' })).toBe(
      'Bulk tag change: added donor, alumni; removed lead',
    );
  });

  it('describes shared reminder events with assignee names', async () => {
    expect(
      await describeOne('reminder_created', { reminder_id: 'r', title: 'Send form', due_date: '2026-10-12', assignee_id: RAVI }),
    ).toBe('Reminder "Send form" created, due 12 October 2026, assigned to ravi@example.test');
    expect(await describeOne('reminder_created', { reminder_id: 'r', title: 'Send form', due_date: '2026-10-12', assignee_id: null })).toBe(
      'Reminder "Send form" created, due 12 October 2026',
    );
    expect(await describeOne('reminder_assigned', { reminder_id: 'r', title: 'Send form', from_id: null, to_id: ME })).toBe(
      'Reminder "Send form" assigned to you',
    );
    expect(await describeOne('reminder_assigned', { reminder_id: 'r', title: 'Send form', from_id: GONE, to_id: null })).toBe(
      'Reminder "Send form" returned to its owner',
    );
    expect(await describeOne('reminder_completed', { reminder_id: 'r', title: 'Send form' })).toBe('Reminder "Send form" done');
  });
});

describe('entryTimeText', () => {
  it('shows the day and time in the given locale', () => {
    const text = entryTimeText('2026-10-01T09:05:00Z', 'en-GB', 'UTC');
    expect(text).toContain('1 Oct 2026');
    expect(text).toContain('09:05');
    expect(entryTimeText('garbage', 'en-GB')).toBe('');
  });
});

describe('form helpers', () => {
  it('names call outcomes and turns a time into a local datetime input value', () => {
    expect(outcomeText('no_answer')).toBe('No answer');
    expect(outcomeText(null)).toBe('');
    const d = new Date(2026, 9, 1, 7, 5);
    expect(localDateTimeValue(d.toISOString())).toBe('2026-10-01T07:05');
    expect(localDateTimeValue('nope')).toBe('');
  });
});
