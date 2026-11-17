import { beforeEach, describe, expect, it } from 'vitest';
import type { LocalDb } from '@/db/local';
import { memoryDriver } from '@/db/local/memory';
import { localTable, migrateLocalSchema, upsertStatement, type ServerRow } from '@/db/schema';
import * as mut from '@/mutations';
import { MutationError, type MutationContext } from '@/mutations';
import { applyChanges, PushEngine, type PushItem } from '@/sync';

const ORG = '00000000-0000-4000-8000-000000000001';
const ORG2 = '00000000-0000-4000-8000-000000000002';
const ME = '00000000-0000-4000-8000-0000000000e1';
const OTHER = '00000000-0000-4000-8000-0000000000e2';
const P_EDIT = '00000000-0000-4000-8000-0000000000a1';
const P_VIEW = '00000000-0000-4000-8000-0000000000a2';
const P_ARCH = '00000000-0000-4000-8000-0000000000a3';
const P_ADMIN = '00000000-0000-4000-8000-0000000000a4';
const P_OTHER_ORG = '00000000-0000-4000-8000-0000000000a5';
const C = '00000000-0000-4000-8000-0000000000c1';
const C_VIEW = '00000000-0000-4000-8000-0000000000c2';
const LEVEL = '00000000-0000-4000-8000-0000000000b1';
const F_TEXT = '00000000-0000-4000-8000-0000000000f1';
const F_SELECT = '00000000-0000-4000-8000-0000000000f2';
const F_ARCH = '00000000-0000-4000-8000-0000000000f3';
const F_NUM = '00000000-0000-4000-8000-0000000000f4';
const OPT = '00000000-0000-4000-8000-0000000000d1';
const OPT_ARCH = '00000000-0000-4000-8000-0000000000d2';
const T = '2026-10-01T09:00:00+00:00';
const NOW = new Date('2026-10-09T12:00:00Z');

let db: LocalDb;
let ctx: MutationContext;
let queued: number;
let seq = 0;

async function put(table: string, row: ServerRow) {
  const s = upsertStatement(localTable(table)!, row);
  await db.run(s.sql, s.params);
}

const contactRow = (id: string, over: ServerRow = {}): ServerRow => ({
  id, org_id: ORG, full_name: 'Asha', address: 'Old street', photo_path: null, level_id: null, source: 'manual',
  source_ref: null, archived: false, archived_at: null, created_by: OTHER, created_at: T, updated_at: T, ...over,
});

const entryRow = (id: string, over: ServerRow = {}): ServerRow => ({
  id, org_id: ORG, contact_id: C, kind: 'note', event_type: null, data: {}, body: 'Server note', call_outcome: null,
  author_id: ME, created_at: T, occurred_at: T, occurred_at_changed: false, edited_at: null, deleted_at: null,
  deleted_by: null, bulk_operation_id: null, ...over,
});

const reminderRow = (id: string, over: ServerRow = {}): ServerRow => ({
  id, org_id: ORG, contact_id: C, title: 'Call back', due_date: '2026-10-10', due_time: null, visibility: 'shared',
  owner_id: ME, assignee_id: null, done: false, done_at: null, done_by: null, created_at: T, timezone: 'UTC',
  due_at: '2026-10-10T00:00:00+00:00', ...over,
});

beforeEach(async () => {
  db = await memoryDriver().open(`mutations-unit-${++seq}`);
  await migrateLocalSchema(db);
  queued = 0;
  ctx = { db, userId: ME, now: () => NOW, timeZone: () => 'Asia/Kolkata', onQueued: () => queued++ };
  for (const [id, archived, org] of [
    [P_EDIT, false, ORG], [P_VIEW, false, ORG], [P_ARCH, true, ORG], [P_ADMIN, false, ORG], [P_OTHER_ORG, false, ORG2],
  ] as const) {
    await put('pools', { id, org_id: org, name: id, description: '', color: '', archived, created_at: T });
  }
  for (const [pool, role, org] of [
    [P_EDIT, 'editor', ORG], [P_VIEW, 'viewer', ORG], [P_ARCH, 'editor', ORG], [P_ADMIN, 'admin', ORG], [P_OTHER_ORG, 'editor', ORG2],
  ] as const) {
    await db.run('INSERT INTO my_pool_roles (pool_id, org_id, role, implicit) VALUES (?, ?, ?, 0)', [pool, org, role]);
  }
  await put('levels', { id: LEVEL, org_id: ORG, name: 'Lead', position: 0, created_at: T });
  for (const [id, type, archived] of [[F_TEXT, 'text', false], [F_SELECT, 'select', false], [F_ARCH, 'text', true], [F_NUM, 'number', false]] as const) {
    await put('field_definitions', { id, org_id: ORG, name: id, type, archived, position: 0, created_at: T });
  }
  await put('field_options', { id: OPT, field_id: F_SELECT, org_id: ORG, label: 'A', archived: false, position: 0 });
  await put('field_options', { id: OPT_ARCH, field_id: F_SELECT, org_id: ORG, label: 'B', archived: true, position: 1 });
  await put('contacts', contactRow(C));
  await put('contact_pools', { contact_id: C, pool_id: P_EDIT, org_id: ORG, added_by: OTHER, added_at: T });
  await put('contacts', contactRow(C_VIEW));
  await put('contact_pools', { contact_id: C_VIEW, pool_id: P_VIEW, org_id: ORG, added_by: OTHER, added_at: T });
});

interface Queued {
  org_id: string;
  type: string;
  args: Record<string, unknown>;
  contact_id: string | null;
}

async function outbox(): Promise<Queued[]> {
  const rows = await db.query<{ org_id: string; type: string; args: string; contact_id: string | null }>(
    'SELECT org_id, type, args, contact_id FROM outbox ORDER BY ord',
  );
  return rows.map((r) => ({ ...r, args: JSON.parse(r.args) as Record<string, unknown> }));
}

const last = async () => (await outbox()).at(-1);
const rows = (sql: string, params: string[] = []) => db.query(sql, params);
const one = async (sql: string, params: string[] = []) => (await db.query(sql, params))[0];

async function refused(p: Promise<unknown>, code: string) {
  await expect(p).rejects.toBeInstanceOf(MutationError);
  await expect(p).rejects.toMatchObject({ code });
}

describe('contact mutations', () => {
  it('createContact writes the contact and all children locally, without server-written values, and queues one call', async () => {
    const id = await mut.createContact(ctx, {
      poolId: P_EDIT,
      fullName: 'Meera Rao',
      address: 'MG Road',
      levelId: LEVEL,
      phones: [{ id: 'ph-1', value: '+91 98450 12345', label: 'mobile' }, { value: '080 1234' }],
      emails: [{ id: 'em-1', value: 'Meera@Example.com' }],
      tags: [' vip ', 'vip', '', 'donor'],
      fields: [{ fieldId: F_TEXT, value: 'hello' }, { fieldId: F_SELECT, value: OPT }, { fieldId: F_NUM, value: null }],
    });
    expect(await one('SELECT * FROM contacts WHERE id = ?', [id])).toMatchObject({
      org_id: ORG, full_name: 'Meera Rao', address: 'MG Road', level_id: LEVEL, source: 'manual', archived: 0,
      created_by: null, created_at: null, updated_at: null,
    });
    expect(await rows('SELECT pool_id, added_by, added_at FROM contact_pools WHERE contact_id = ?', [id])).toEqual([
      { pool_id: P_EDIT, added_by: null, added_at: null },
    ]);
    const phones = await rows('SELECT id, value, label, position, normalised FROM contact_phones WHERE contact_id = ? ORDER BY position', [id]);
    expect(phones).toMatchObject([
      { id: 'ph-1', value: '+91 98450 12345', label: 'mobile', position: 0, normalised: '+919845012345' },
      { value: '080 1234', label: '', position: 1 },
    ]);
    expect(await rows('SELECT tag FROM contact_tags WHERE contact_id = ? ORDER BY tag', [id])).toEqual([{ tag: 'donor' }, { tag: 'vip' }]);
    expect(await rows('SELECT field_id, value, updated_at FROM contact_field_values WHERE contact_id = ? ORDER BY field_id', [id])).toEqual([
      { field_id: F_TEXT, value: '"hello"', updated_at: null },
      { field_id: F_SELECT, value: JSON.stringify(OPT), updated_at: null },
    ]);
    expect(await rows('SELECT id FROM timeline_entries')).toEqual([]);

    const phone2 = (phones[1] as { id: string }).id;
    expect(await outbox()).toEqual([
      {
        org_id: ORG,
        type: 'create_contact',
        contact_id: id,
        args: {
          p_id: id, p_pool_id: P_EDIT, p_full_name: 'Meera Rao', p_address: 'MG Road', p_source: 'manual', p_level_id: LEVEL,
          p_phones: [{ id: 'ph-1', value: '+91 98450 12345', label: 'mobile' }, { id: phone2, value: '080 1234', label: '' }],
          p_emails: [{ id: 'em-1', value: 'Meera@Example.com', label: '' }],
          p_tags: ['vip', 'donor'],
          p_fields: [{ field_id: F_TEXT, value: 'hello' }, { field_id: F_SELECT, value: OPT }, { field_id: F_NUM, value: null }],
          p_about: '', p_assignee_id: ME,
        },
      },
    ]);
    expect(queued).toBe(1);
    expect((await mut.contactAccess(db, id))?.canEdit).toBe(true);
  });

  it('createContact prechecks: pool role, archived pool, other-org level, field values, blank name', async () => {
    await refused(mut.createContact(ctx, { poolId: P_VIEW, fullName: 'x' }), 'forbidden');
    await refused(mut.createContact(ctx, { poolId: 'nope', fullName: 'x' }), 'forbidden');
    await refused(mut.createContact(ctx, { poolId: P_ARCH, fullName: 'x' }), 'pool_archived');
    await refused(mut.createContact(ctx, { poolId: P_EDIT, fullName: '  ' }), 'invalid_value');
    await refused(mut.createContact(ctx, { poolId: P_OTHER_ORG, fullName: 'x', levelId: LEVEL }), 'invalid_level');
    await refused(mut.createContact(ctx, { poolId: P_EDIT, fullName: 'x', phones: [{ value: ' ' }] }), 'invalid_value');
    await refused(mut.createContact(ctx, { poolId: P_EDIT, fullName: 'x', fields: [{ fieldId: F_ARCH, value: 'a' }] }), 'field_archived');
    await refused(mut.createContact(ctx, { poolId: P_EDIT, fullName: 'x', fields: [{ fieldId: F_SELECT, value: OPT_ARCH }] }), 'invalid_value');
    await refused(mut.createContact(ctx, { poolId: P_EDIT, fullName: 'x', fields: [{ fieldId: F_NUM, value: '3' }] }), 'invalid_value');
    await refused(mut.createContact(ctx, { poolId: P_OTHER_ORG, fullName: 'x', fields: [{ fieldId: F_TEXT, value: 'a' }] }), 'invalid_field');
    expect(await outbox()).toEqual([]);
    expect(await rows('SELECT id FROM contacts')).toHaveLength(2);
    expect(queued).toBe(0);
  });

  it('updateContact patches only the given fields and sends only those', async () => {
    await mut.updateContact(ctx, C, { fullName: 'Asha Rao' });
    expect(await one('SELECT full_name, address, updated_at FROM contacts WHERE id = ?', [C])).toEqual({
      full_name: 'Asha Rao', address: 'Old street', updated_at: T,
    });
    expect(await last()).toEqual({ org_id: ORG, type: 'update_contact', contact_id: C, args: { p_contact_id: C, p_full_name: 'Asha Rao' } });
    await mut.updateContact(ctx, C, {});
    expect(await outbox()).toHaveLength(1);
    await refused(mut.updateContact(ctx, C_VIEW, { fullName: 'x' }), 'forbidden');
    await refused(mut.updateContact(ctx, 'missing', { fullName: 'x' }), 'not_found');
    await refused(mut.updateContact(ctx, C, { fullName: '' }), 'invalid_value');
  });

  it('setContactLevel sets and clears; unknown level refused', async () => {
    await mut.setContactLevel(ctx, C, LEVEL);
    expect(await one('SELECT level_id FROM contacts WHERE id = ?', [C])).toEqual({ level_id: LEVEL });
    await mut.setContactLevel(ctx, C, null);
    expect(await one('SELECT level_id FROM contacts WHERE id = ?', [C])).toEqual({ level_id: null });
    expect((await outbox()).map((m) => m.args)).toEqual([
      { p_contact_id: C, p_level_id: LEVEL },
      { p_contact_id: C, p_level_id: null },
    ]);
    await refused(mut.setContactLevel(ctx, C, 'nope'), 'invalid_level');
  });

  it('setContactFieldValue puts a value and null clears it', async () => {
    await mut.setContactFieldValue(ctx, C, F_NUM, 42);
    expect(await rows('SELECT value, updated_at FROM contact_field_values WHERE contact_id = ?', [C])).toEqual([{ value: '42', updated_at: null }]);
    await mut.setContactFieldValue(ctx, C, F_NUM, null);
    expect(await rows('SELECT value FROM contact_field_values WHERE contact_id = ?', [C])).toEqual([]);
    expect((await outbox()).map((m) => [m.type, m.args])).toEqual([
      ['set_contact_field_value', { p_contact_id: C, p_field_id: F_NUM, p_value: 42 }],
      ['set_contact_field_value', { p_contact_id: C, p_field_id: F_NUM, p_value: null }],
    ]);
    await refused(mut.setContactFieldValue(ctx, C, F_NUM, 'x'), 'invalid_value');
  });

  it('pool membership: add, remove, not the last, only pools the user edits, same org', async () => {
    await mut.addContactToPool(ctx, C, P_ADMIN);
    expect(await rows('SELECT pool_id, added_at FROM contact_pools WHERE contact_id = ? ORDER BY pool_id', [C])).toEqual([
      { pool_id: P_EDIT, added_at: T },
      { pool_id: P_ADMIN, added_at: null },
    ]);
    await mut.addContactToPool(ctx, C, P_ADMIN);
    expect(await outbox()).toHaveLength(1);
    await refused(mut.addContactToPool(ctx, C, P_VIEW), 'forbidden');
    await refused(mut.addContactToPool(ctx, C, P_ARCH), 'pool_archived');
    await refused(mut.addContactToPool(ctx, C, P_OTHER_ORG), 'forbidden');
    await mut.removeContactFromPool(ctx, C, P_EDIT);
    expect(await rows('SELECT pool_id FROM contact_pools WHERE contact_id = ?', [C])).toEqual([{ pool_id: P_ADMIN }]);
    await refused(mut.removeContactFromPool(ctx, C, P_ADMIN), 'last_pool');
    expect((await outbox()).map((m) => [m.type, m.args])).toEqual([
      ['add_contact_to_pool', { p_contact_id: C, p_pool_id: P_ADMIN }],
      ['remove_contact_from_pool', { p_contact_id: C, p_pool_id: P_EDIT }],
    ]);
  });

  it('archive keeps the server archive time unknown; restore clears it; edits to archived contacts are refused', async () => {
    await mut.setContactArchived(ctx, C, true);
    expect(await one('SELECT archived, archived_at FROM contacts WHERE id = ?', [C])).toEqual({ archived: 1, archived_at: null });
    await refused(mut.updateContact(ctx, C, { fullName: 'x' }), 'contact_archived');
    await refused(mut.addNote(ctx, C, { body: 'x' }), 'contact_archived');
    await mut.setContactArchived(ctx, C, true);
    await mut.setContactArchived(ctx, C, false);
    expect((await outbox()).map((m) => m.args)).toEqual([
      { p_contact_id: C, p_archived: true },
      { p_contact_id: C, p_archived: false },
    ]);
    await refused(mut.setContactArchived(ctx, C_VIEW, true), 'forbidden');
  });

  it('phones and emails: appended after the last position, removed by id', async () => {
    await put('contact_phones', { id: 'p0', contact_id: C, org_id: ORG, value: '+911', label: '', position: 3, normalised: '+911' });
    const p = await mut.addContactPhone(ctx, C, { value: '+91 22', label: 'work' });
    expect(await one('SELECT value, label, position, normalised FROM contact_phones WHERE id = ?', [p])).toEqual({
      value: '+91 22', label: 'work', position: 4, normalised: null,
    });
    const e = await mut.addContactEmail(ctx, C, { id: 'e1', value: 'a@b.c' });
    expect(e).toBe('e1');
    await mut.removeContactPhone(ctx, 'p0');
    await mut.removeContactEmail(ctx, 'e1');
    await mut.removeContactEmail(ctx, 'unknown');
    expect(await rows('SELECT id FROM contact_phones')).toEqual([{ id: p }]);
    expect(await rows('SELECT id FROM contact_emails')).toEqual([]);
    expect((await outbox()).map((m) => [m.type, m.contact_id, m.args])).toEqual([
      ['add_contact_phone', C, { p_id: p, p_contact_id: C, p_value: '+91 22', p_label: 'work' }],
      ['add_contact_email', C, { p_id: 'e1', p_contact_id: C, p_value: 'a@b.c', p_label: '' }],
      ['remove_contact_phone', C, { p_id: 'p0' }],
      ['remove_contact_email', C, { p_id: 'e1' }],
    ]);
    await refused(mut.addContactPhone(ctx, C_VIEW, { value: '1' }), 'forbidden');
    await refused(mut.addContactPhone(ctx, C, { value: '' }), 'invalid_value');
  });

  it('tags are trimmed, added and removed; search sees local changes at once', async () => {
    await mut.addContactTag(ctx, C, '  vip ');
    expect(await rows('SELECT tag FROM contact_tags WHERE contact_id = ?', [C])).toEqual([{ tag: 'vip' }]);
    const hits = await db.query("SELECT rowid FROM contact_search WHERE contact_search MATCH 'vip'");
    expect(hits).toHaveLength(1);
    await mut.removeContactTag(ctx, C, 'vip ');
    expect(await rows('SELECT tag FROM contact_tags')).toEqual([]);
    expect((await outbox()).map((m) => m.args)).toEqual([
      { p_contact_id: C, p_tag: 'vip' },
      { p_contact_id: C, p_tag: 'vip' },
    ]);
    await refused(mut.addContactTag(ctx, C, ' '), 'invalid_value');
  });

  it('editContact saves a whole form in one step, in order: fields, level, removals before additions, tags, values', async () => {
    await put('contact_phones', { id: 'p0', contact_id: C, org_id: ORG, value: '+911', label: '', position: 3, normalised: '+911' });
    await put('contact_phones', { id: 'p1', contact_id: C, org_id: ORG, value: '+912', label: '', position: 5, normalised: '+912' });
    await put('contact_emails', { id: 'e0', contact_id: C, org_id: ORG, value: 'a@b.c', label: '', position: 0, normalised: 'a@b.c' });
    await put('contact_tags', { contact_id: C, org_id: ORG, tag: 'old' });
    await put('contact_field_values', { contact_id: C, field_id: F_TEXT, org_id: ORG, value: 'x', updated_at: T });
    await mut.editContact(ctx, C, {
      fullName: 'Asha Rao',
      levelId: LEVEL,
      removePhones: ['p1', 'unknown'],
      addPhones: [{ id: 'p2', value: '+913', label: 'work' }, { id: 'p3', value: '+914' }],
      removeEmails: ['e0'],
      removeTags: ['old', 'never'],
      addTags: [' new ', 'old'],
      fields: [{ fieldId: F_TEXT, value: null }, { fieldId: F_NUM, value: 7 }],
    });
    expect(queued).toBe(1);
    expect(await one('SELECT full_name, address, level_id, updated_at FROM contacts WHERE id = ?', [C])).toEqual({
      full_name: 'Asha Rao', address: 'Old street', level_id: LEVEL, updated_at: T,
    });
    // Each addition goes after the last remaining position, as the server does in that order.
    expect(await rows('SELECT id, position, normalised FROM contact_phones WHERE contact_id = ? ORDER BY position', [C])).toEqual([
      { id: 'p0', position: 3, normalised: '+911' },
      { id: 'p2', position: 4, normalised: null },
      { id: 'p3', position: 5, normalised: null },
    ]);
    expect(await rows('SELECT id FROM contact_emails')).toEqual([]);
    expect(await rows('SELECT tag FROM contact_tags WHERE contact_id = ? ORDER BY tag', [C])).toEqual([{ tag: 'new' }, { tag: 'old' }]);
    expect(await rows('SELECT field_id, value FROM contact_field_values WHERE contact_id = ?', [C])).toEqual([{ field_id: F_NUM, value: '7' }]);
    expect((await outbox()).map((m) => [m.type, m.contact_id, m.args])).toEqual([
      ['update_contact', C, { p_contact_id: C, p_full_name: 'Asha Rao' }],
      ['set_contact_level', C, { p_contact_id: C, p_level_id: LEVEL }],
      ['remove_contact_phone', C, { p_id: 'p1' }],
      ['add_contact_phone', C, { p_id: 'p2', p_contact_id: C, p_value: '+913', p_label: 'work' }],
      ['add_contact_phone', C, { p_id: 'p3', p_contact_id: C, p_value: '+914', p_label: '' }],
      ['remove_contact_email', C, { p_id: 'e0' }],
      ['remove_contact_tag', C, { p_contact_id: C, p_tag: 'old' }],
      ['add_contact_tag', C, { p_contact_id: C, p_tag: 'new' }],
      ['add_contact_tag', C, { p_contact_id: C, p_tag: 'old' }],
      ['set_contact_field_value', C, { p_contact_id: C, p_field_id: F_TEXT, p_value: null }],
      ['set_contact_field_value', C, { p_contact_id: C, p_field_id: F_NUM, p_value: 7 }],
    ]);
  });

  it('editContact: nothing to change queues nothing; one refused part writes nothing at all', async () => {
    await mut.editContact(ctx, C, {});
    expect(queued).toBe(0);
    await refused(mut.editContact(ctx, C, { fullName: 'New', fields: [{ fieldId: F_SELECT, value: OPT_ARCH }] }), 'invalid_value');
    await refused(mut.editContact(ctx, C, { fullName: 'New', levelId: 'nope' }), 'invalid_level');
    await refused(mut.editContact(ctx, C, { fullName: 'New', addPhones: [{ value: ' ' }] }), 'invalid_value');
    await refused(mut.editContact(ctx, C, { fullName: ' ' }), 'invalid_value');
    await refused(mut.editContact(ctx, C_VIEW, { fullName: 'x' }), 'forbidden');
    await refused(mut.editContact(ctx, 'missing', { fullName: 'x' }), 'not_found');
    expect(await one('SELECT full_name FROM contacts WHERE id = ?', [C])).toEqual({ full_name: 'Asha' });
    expect(await outbox()).toEqual([]);
  });
});

describe('timeline mutations', () => {
  it('addNote sends the time it was written and leaves author and created time to the server', async () => {
    const id = await mut.addNote(ctx, C_VIEW, { body: 'Met at the fair' });
    expect(await one('SELECT * FROM timeline_entries WHERE id = ?', [id])).toMatchObject({
      org_id: ORG, contact_id: C_VIEW, kind: 'note', event_type: null, data: '{}', body: 'Met at the fair', call_outcome: null,
      author_id: null, created_at: null, occurred_at: NOW.toISOString(), occurred_at_changed: 0, edited_at: null,
    });
    expect(await last()).toEqual({
      org_id: ORG, type: 'add_note', contact_id: C_VIEW,
      args: { p_id: id, p_contact_id: C_VIEW, p_body: 'Met at the fair', p_occurred_at: NOW.toISOString() },
    });
    await refused(mut.addNote(ctx, C, { body: '  ' }), 'empty_note');
    await refused(mut.addNote(ctx, C, { body: 'x', occurredAt: new Date(NOW.getTime() + 2 * 86_400_000) }), 'invalid_time');
    await refused(mut.addNote(ctx, 'missing', { body: 'x' }), 'not_found');
  });

  it('logCall writes the call and, in the same step, a follow-up reminder', async () => {
    const r = await mut.logCall(ctx, C_VIEW, {
      outcome: 'call_back',
      body: 'Busy',
      followUp: { title: ' Ring again ', dueDate: '2026-10-12', dueTime: '09:00' },
    });
    expect(await one('SELECT kind, body, call_outcome, author_id FROM timeline_entries WHERE id = ?', [r.id])).toEqual({
      kind: 'call', body: 'Busy', call_outcome: 'call_back', author_id: null,
    });
    expect(await one('SELECT title, due_date, due_time, visibility, timezone, owner_id, due_at FROM reminders WHERE id = ?', [r.reminderId!])).toEqual({
      title: 'Ring again', due_date: '2026-10-12', due_time: '09:00:00', visibility: 'private', timezone: 'Asia/Kolkata',
      owner_id: null, due_at: null,
    });
    expect((await outbox()).map((m) => [m.type, m.args])).toEqual([
      ['log_call', { p_id: r.id, p_contact_id: C_VIEW, p_outcome: 'call_back', p_body: 'Busy', p_occurred_at: NOW.toISOString(), p_channel: 'phone' }],
      ['create_reminder', {
        p_id: r.reminderId, p_contact_id: C_VIEW, p_title: 'Ring again', p_due_date: '2026-10-12', p_due_time: '09:00:00',
        p_visibility: 'private', p_assignee_id: null, p_timezone: 'Asia/Kolkata',
      }],
    ]);
    expect(queued).toBe(1);
  });

  it('a refused follow-up leaves nothing behind (one transaction)', async () => {
    await refused(mut.logCall(ctx, C_VIEW, { outcome: 'reached', followUp: { title: 'x', dueDate: '2026-10-12', visibility: 'shared' } }), 'forbidden');
    expect(await rows('SELECT id FROM timeline_entries')).toEqual([]);
    expect(await outbox()).toEqual([]);
  });

  it('edits and time changes only on own live entries, including own unconfirmed ones', async () => {
    await put('timeline_entries', entryRow('own'));
    await put('timeline_entries', entryRow('theirs', { author_id: OTHER }));
    await put('timeline_entries', entryRow('event', { kind: 'event', event_type: 'level_changed', author_id: ME }));
    await put('timeline_entries', entryRow('gone', { deleted_at: T }));
    const call = (await mut.logCall(ctx, C, { outcome: 'no_answer' })).id;

    await mut.editTimelineEntry(ctx, 'own', { body: 'Edited' });
    await mut.editTimelineEntry(ctx, call, { body: 'Later', outcome: 'reached' });
    const at = new Date('2026-10-08T08:00:00Z');
    await mut.changeTimelineTime(ctx, 'own', at);
    expect(await one("SELECT body, occurred_at, occurred_at_changed, edited_at FROM timeline_entries WHERE id = 'own'")).toEqual({
      body: 'Edited', occurred_at: at.toISOString(), occurred_at_changed: 1, edited_at: null,
    });
    expect(await one('SELECT body, call_outcome FROM timeline_entries WHERE id = ?', [call])).toEqual({ body: 'Later', call_outcome: 'reached' });
    expect((await outbox()).slice(1).map((m) => [m.type, m.args])).toEqual([
      ['edit_timeline_entry', { p_id: 'own', p_body: 'Edited' }],
      ['edit_timeline_entry', { p_id: call, p_body: 'Later', p_outcome: 'reached' }],
      ['change_timeline_time', { p_id: 'own', p_occurred_at: at.toISOString() }],
    ]);

    await refused(mut.editTimelineEntry(ctx, 'theirs', { body: 'x' }), 'forbidden');
    await refused(mut.editTimelineEntry(ctx, 'event', { body: 'x' }), 'forbidden');
    await refused(mut.editTimelineEntry(ctx, 'gone', { body: 'x' }), 'forbidden');
    await refused(mut.editTimelineEntry(ctx, 'own', { body: ' ' }), 'empty_note');
    await refused(mut.changeTimelineTime(ctx, 'theirs', at), 'forbidden');
  });

  it("delete: own entries, or anyone's as pool admin; hidden locally at once", async () => {
    await put('timeline_entries', entryRow('own'));
    await put('timeline_entries', entryRow('theirs', { author_id: OTHER }));
    await mut.deleteTimelineEntry(ctx, 'own');
    await refused(mut.deleteTimelineEntry(ctx, 'theirs'), 'forbidden');
    await db.run("UPDATE my_pool_roles SET role = 'admin' WHERE pool_id = ?", [P_EDIT]);
    await mut.deleteTimelineEntry(ctx, 'theirs');
    expect(await rows('SELECT id FROM timeline_entries')).toEqual([]);
    expect((await outbox()).map((m) => [m.type, m.contact_id, m.args])).toEqual([
      ['delete_timeline_entry', C, { p_id: 'own' }],
      ['delete_timeline_entry', C, { p_id: 'theirs' }],
    ]);
  });

  it('a pull delivering the confirmed note replaces the pending one with server author and times', async () => {
    const id = await mut.addNote(ctx, C, { body: 'Hello' });
    const transport = { push: async (_o: string, b: readonly PushItem[]) => b.map((m) => ({ id: m.id, status: 'applied' as const, reason: null })) };
    await new PushEngine({ db, transport }).push();
    expect(await one('SELECT author_id, created_at FROM timeline_entries WHERE id = ?', [id])).toEqual({ author_id: null, created_at: null });
    await db.transaction((tx) =>
      applyChanges(tx, 'sync', [{ seq: 1, entity: 'timeline_entries', key: [id], op: 'upsert', data: entryRow(id, { body: 'Hello', author_id: ME }) }]),
    );
    expect(await one('SELECT author_id, created_at FROM timeline_entries WHERE id = ?', [id])).toEqual({ author_id: ME, created_at: T });
  });
});

describe('reminder mutations', () => {
  it('createReminder always carries an IANA zone, maps self-assignment to none, and leaves owner and due instant to the server', async () => {
    const id = await mut.createReminder(ctx, { contactId: C, title: 'Visit', dueDate: '2026-10-11', visibility: 'shared', assigneeId: ME });
    expect(await one('SELECT visibility, assignee_id, owner_id, created_at, due_at, timezone, done FROM reminders WHERE id = ?', [id])).toEqual({
      visibility: 'shared', assignee_id: null, owner_id: null, created_at: null, due_at: null, timezone: 'Asia/Kolkata', done: 0,
    });
    expect((await last())?.args).toEqual({
      p_id: id, p_contact_id: C, p_title: 'Visit', p_due_date: '2026-10-11', p_due_time: null, p_visibility: 'shared',
      p_assignee_id: null, p_timezone: 'Asia/Kolkata',
    });
    const other = await mut.createReminder(ctx, { contactId: C, title: 'x', dueDate: '2026-10-11', timeZone: 'America/New_York', assigneeId: OTHER });
    expect((await last())?.args).toMatchObject({ p_id: other, p_timezone: 'America/New_York', p_assignee_id: OTHER, p_visibility: 'private' });
  });

  it('defaults to the device zone when the context gives none', async () => {
    await mut.createReminder({ db, userId: ME }, { contactId: C, title: 'x', dueDate: '2026-10-11' });
    expect((await last())?.args.p_timezone).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
  });

  it('createReminder prechecks: viewers only private for themselves, title, date, time and zone', async () => {
    await mut.createReminder(ctx, { contactId: C_VIEW, title: 'Mine', dueDate: '2026-10-11' });
    await refused(mut.createReminder(ctx, { contactId: C_VIEW, title: 'x', dueDate: '2026-10-11', visibility: 'shared' }), 'forbidden');
    await refused(mut.createReminder(ctx, { contactId: C_VIEW, title: 'x', dueDate: '2026-10-11', assigneeId: OTHER }), 'forbidden');
    await refused(mut.createReminder(ctx, { contactId: C, title: ' ', dueDate: '2026-10-11' }), 'invalid_reminder');
    await refused(mut.createReminder(ctx, { contactId: C, title: 'x', dueDate: '11/10/2026' }), 'invalid_reminder');
    await refused(mut.createReminder(ctx, { contactId: C, title: 'x', dueDate: '2026-10-11', dueTime: '9am' }), 'invalid_reminder');
    await refused(mut.createReminder(ctx, { contactId: C, title: 'x', dueDate: '2026-10-11', timeZone: 'Mars/Base' }), 'invalid_timezone');
    expect(await outbox()).toHaveLength(1);
  });

  it('assign: owner only (an unconfirmed own reminder counts), no-op when unchanged', async () => {
    await put('reminders', reminderRow('mine'));
    await put('reminders', reminderRow('theirs', { owner_id: OTHER, assignee_id: ME }));
    const pending = await mut.createReminder(ctx, { contactId: C, title: 'p', dueDate: '2026-10-11' });
    await mut.assignReminder(ctx, 'mine', OTHER);
    await mut.assignReminder(ctx, 'mine', OTHER);
    await mut.assignReminder(ctx, pending, OTHER);
    await mut.assignReminder(ctx, 'mine', ME);
    expect(await rows('SELECT id, assignee_id FROM reminders ORDER BY id')).toEqual([
      { id: 'mine', assignee_id: null },
      { id: pending, assignee_id: OTHER },
      { id: 'theirs', assignee_id: ME },
    ].sort((a, b) => a.id.localeCompare(b.id)));
    expect((await outbox()).slice(1).map((m) => m.args)).toEqual([
      { p_id: 'mine', p_assignee_id: OTHER },
      { p_id: pending, p_assignee_id: OTHER },
      { p_id: 'mine', p_assignee_id: null },
    ]);
    await refused(mut.assignReminder(ctx, 'theirs', null), 'forbidden');
    await refused(mut.assignReminder(ctx, 'missing', null), 'not_found');
  });

  it('done: owner or assignee; reopening clears who and when', async () => {
    await put('reminders', reminderRow('assigned', { owner_id: OTHER, assignee_id: ME }));
    await put('reminders', reminderRow('owned-by-other', { owner_id: OTHER }));
    await put('reminders', reminderRow('mine-assigned-away', { assignee_id: OTHER, done: true, done_at: T, done_by: OTHER }));
    await mut.setReminderDone(ctx, 'assigned', true);
    await mut.setReminderDone(ctx, 'mine-assigned-away', false);
    await mut.setReminderDone(ctx, 'mine-assigned-away', false);
    expect(await rows('SELECT id, done, done_at, done_by FROM reminders ORDER BY id')).toEqual([
      { id: 'assigned', done: 1, done_at: null, done_by: null },
      { id: 'mine-assigned-away', done: 0, done_at: null, done_by: null },
      { id: 'owned-by-other', done: 0, done_at: null, done_by: null },
    ]);
    expect((await outbox()).map((m) => [m.type, m.contact_id, m.args])).toEqual([
      ['set_reminder_done', C, { p_id: 'assigned', p_done: true }],
      ['set_reminder_done', C, { p_id: 'mine-assigned-away', p_done: false }],
    ]);
    await refused(mut.setReminderDone(ctx, 'owned-by-other', true), 'forbidden');
  });
});

describe('access prechecks (UX only)', () => {
  it('reports per-contact edit and pool-admin rights from local roles', async () => {
    expect(await mut.contactAccess(db, C)).toEqual({ id: C, orgId: ORG, archived: false, canEdit: true, isPoolAdmin: false, pools: [P_EDIT] });
    expect(await mut.contactAccess(db, C_VIEW)).toMatchObject({ canEdit: false, isPoolAdmin: false });
    expect(await mut.contactAccess(db, 'missing')).toBeNull();
    expect(await mut.poolRole(db, P_ADMIN)).toBe('admin');
    expect(await mut.canCreateIn(db, P_VIEW)).toBe(false);
  });
});
