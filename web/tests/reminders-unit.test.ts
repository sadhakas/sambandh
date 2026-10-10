import { beforeEach, describe, expect, it } from 'vitest';
import type { LocalDb } from '@/db/local';
import { memoryDriver } from '@/db/local/memory';
import { localTable, migrateLocalSchema, upsertStatement, type ServerRow } from '@/db/schema';
import { assignReminder, createReminder, setReminderDone, type MutationContext } from '@/mutations';
import {
  assigneeChoices,
  dayIn,
  dueText,
  isOverdue,
  loadContactReminders,
  loadReminders,
  zonedInstant,
  type ReminderListOptions,
} from '@/reminders';

const ME = '00000000-0000-4000-8000-0000000000e1';
const RAVI = '00000000-0000-4000-8000-0000000000e2';
const OWNER = '00000000-0000-4000-8000-0000000000e3';
const OUTSIDE = '00000000-0000-4000-8000-0000000000e4';
const GONE = '00000000-0000-4000-8000-0000000000e5';
const ORG = '00000000-0000-4000-8000-000000000001';
const P1 = '00000000-0000-4000-8000-0000000000a1';
const P2 = '00000000-0000-4000-8000-0000000000a2';
const ASHA = '00000000-0000-4000-8000-0000000000c1';
const BALA = '00000000-0000-4000-8000-0000000000c2';
const T = '2026-10-01T09:00:00+00:00';
/** 10 Oct 2026, 15:30 in Kolkata. */
const NOW = new Date('2026-10-10T10:00:00Z');
const ZONE = 'Asia/Kolkata';

const driver = memoryDriver();
let db: LocalDb;

async function put(table: string, row: ServerRow) {
  const s = upsertStatement(localTable(table)!, row);
  await db.run(s.sql, s.params);
}

async function role(pool: string, r: string) {
  await db.run('INSERT OR REPLACE INTO my_pool_roles (pool_id, org_id, role, implicit) VALUES (?, ?, ?, 0)', [pool, ORG, r]);
}

async function reminder(row: Partial<ServerRow> & { id: string }) {
  await put('reminders', {
    org_id: ORG, contact_id: ASHA, title: row.id, due_date: '2026-10-12', due_time: null, visibility: 'shared',
    owner_id: ME, assignee_id: null, done: false, done_at: null, done_by: null, created_at: T, timezone: ZONE,
    due_at: '2026-10-11T18:30:00+00:00', ...row,
  });
}

async function contact(id: string, name: string, pool: string, archived = false) {
  await put('contacts', {
    id, org_id: ORG, full_name: name, address: '', photo_path: null, level_id: null, source: 'manual',
    source_ref: null, archived, archived_at: null, created_by: OWNER, created_at: T, updated_at: T,
  });
  await put('contact_pools', { contact_id: id, pool_id: pool, org_id: ORG, added_by: OWNER, added_at: T });
}

const ctx = (): MutationContext => ({ db, userId: ME, now: () => NOW, timeZone: () => ZONE });
const opts = (o: Partial<ReminderListOptions> = {}): ReminderListOptions => ({
  userId: ME, orgId: ORG, who: 'mine', view: 'due', now: NOW, ...o,
});
const ids = (items: { id: string }[]) => items.map((i) => i.id);

beforeEach(async () => {
  await driver.destroy('reminders-unit');
  db = await driver.open('reminders-unit');
  await migrateLocalSchema(db);
  await put('orgs', { id: ORG, name: 'Seva', created_at: T, default_country: 'IN' });
  for (const [user_id, email, r] of [
    [ME, 'me@example.test', 'member'],
    [RAVI, 'ravi@example.test', 'member'],
    [OWNER, 'owner@example.test', 'owner'],
    [OUTSIDE, 'outside@example.test', 'member'],
  ] as const) {
    await put('org_members', { org_id: ORG, user_id, role: r, created_at: T, email });
  }
  await put('former_members', { org_id: ORG, user_id: GONE, email: 'gone@example.test', removed_at: T });
  for (const [id, name] of [
    [P1, 'Students'],
    [P2, 'Parents'],
  ]) {
    await put('pools', { id, org_id: ORG, name, description: '', color: '#0a0', archived: false, created_at: T });
  }
  await put('pool_members', { pool_id: P1, user_id: ME, role: 'editor', created_at: T });
  await put('pool_members', { pool_id: P1, user_id: RAVI, role: 'viewer', created_at: T });
  await put('pool_members', { pool_id: P2, user_id: OUTSIDE, role: 'editor', created_at: T });
  await contact(ASHA, 'Asha Rao', P1);
  await contact(BALA, 'Bala Iyer', P2);
  await role(P1, 'editor');
  await role(P2, 'viewer');
});

describe('due times', () => {
  it('reads a wall date and time in the reminder zone, across offsets and daylight saving', () => {
    expect(new Date(zonedInstant('2026-10-10', '09:30:00', 'Asia/Kolkata')).toISOString()).toBe('2026-10-10T04:00:00.000Z');
    expect(new Date(zonedInstant('2026-07-01', '09:00:00', 'Europe/London')).toISOString()).toBe('2026-07-01T08:00:00.000Z');
    expect(new Date(zonedInstant('2026-12-01', '09:00:00', 'Europe/London')).toISOString()).toBe('2026-12-01T09:00:00.000Z');
    expect(new Date(zonedInstant('2026-10-10', null, 'America/New_York')).toISOString()).toBe('2026-10-10T04:00:00.000Z');
    expect(new Date(zonedInstant('2026-10-10', '12:00:00', 'Not/AZone')).toISOString()).toBe('2026-10-10T12:00:00.000Z');
  });

  it('knows the day in a zone', () => {
    expect(dayIn(new Date('2026-10-10T20:00:00Z'), 'Asia/Kolkata')).toBe('2026-10-11');
    expect(dayIn(new Date('2026-10-10T20:00:00Z'), 'America/Los_Angeles')).toBe('2026-10-10');
  });

  it('is overdue once a timed reminder passes, and a whole-day one only after its day', () => {
    const at = (dueDate: string, dueTime: string | null, dueAt: string | null = null) => ({ dueDate, dueTime, timeZone: ZONE, dueAt });
    expect(isOverdue(at('2026-10-10', '15:00:00'), NOW)).toBe(true);
    expect(isOverdue(at('2026-10-10', '16:00:00'), NOW)).toBe(false);
    expect(isOverdue(at('2026-10-10', null), NOW)).toBe(false);
    expect(isOverdue(at('2026-10-09', null), NOW)).toBe(true);
    // The server's instant wins once synced.
    expect(isOverdue(at('2026-10-10', '16:00:00', '2026-10-10T09:00:00+00:00'), NOW)).toBe(true);
  });

  it('writes the due day relative to today, the time, and the zone when it is not this device zone', () => {
    const o = { now: NOW, locale: 'en-GB', deviceZone: ZONE };
    expect(dueText({ dueDate: '2026-10-10', dueTime: null, timeZone: ZONE }, o)).toBe('Today');
    expect(dueText({ dueDate: '2026-10-11', dueTime: '09:30:00', timeZone: ZONE }, o)).toBe('Tomorrow, 09:30');
    expect(dueText({ dueDate: '2026-10-09', dueTime: null, timeZone: ZONE }, o)).toBe('Yesterday');
    expect(dueText({ dueDate: '2030-01-15', dueTime: '18:00:00', timeZone: 'Europe/London' }, o)).toBe(
      'Tue, 15 Jan 2030, 18:00 (Europe/London)',
    );
  });
});

describe('loadReminders', () => {
  beforeEach(async () => {
    await reminder({ id: 'later', due_date: '2026-10-20', due_at: '2026-10-19T18:30:00+00:00' });
    await reminder({ id: 'today', due_date: '2026-10-10', due_at: '2026-10-09T18:30:00+00:00' });
    await reminder({ id: 'late', due_date: '2026-10-08', due_time: '10:00:00', due_at: '2026-10-08T04:30:00+00:00' });
    await reminder({ id: 'given', owner_id: OWNER, assignee_id: ME, due_date: '2026-10-11', due_at: '2026-10-10T18:30:00+00:00' });
    await reminder({ id: 'theirs', owner_id: OWNER, assignee_id: RAVI, due_date: '2026-10-11', due_at: '2026-10-10T18:30:00+00:00' });
    await reminder({ id: 'bala', contact_id: BALA, owner_id: OWNER, due_date: '2026-10-13', due_at: '2026-10-12T18:30:00+00:00' });
    await reminder({ id: 'finished', done: true, done_at: '2026-10-09T08:00:00+00:00', done_by: ME });
    await reminder({ id: 'finished-earlier', done: true, done_at: '2026-10-01T08:00:00+00:00', done_by: RAVI, owner_id: RAVI, assignee_id: ME });
  });

  it('splits mine into due, overdue and done, soonest first and latest completed first', async () => {
    const due = await loadReminders(db, opts());
    expect(ids(due.items)).toEqual(['today', 'given', 'later']);
    expect(due.counts).toEqual({ due: 3, overdue: 1, done: 2 });
    expect(ids((await loadReminders(db, opts({ view: 'overdue' }))).items)).toEqual(['late']);
    expect(ids((await loadReminders(db, opts({ view: 'done' }))).items)).toEqual(['finished', 'finished-earlier']);
  });

  it('shows everyone the account can see, narrowed to the chosen pool', async () => {
    expect(ids((await loadReminders(db, opts({ who: 'all' }))).items)).toEqual(['today', 'given', 'theirs', 'bala', 'later']);
    expect(ids((await loadReminders(db, opts({ who: 'all', poolId: P2 }))).items)).toEqual(['bala']);
  });

  it('names owner, assignee and who completed it, and who it is for', async () => {
    const all = (await loadReminders(db, opts({ who: 'all' }))).items;
    const by = (id: string) => all.find((i) => i.id === id)!;
    expect(by('today')).toMatchObject({ owner: 'You', assignee: null, forMe: true, contactName: 'Asha Rao', pending: false });
    expect(by('given')).toMatchObject({ owner: 'owner@example.test', assignee: 'You', forMe: true });
    expect(by('theirs')).toMatchObject({ assignee: 'ravi@example.test', forMe: false });
    const done = (await loadReminders(db, opts({ view: 'done' }))).items;
    expect(done[1]).toMatchObject({ owner: 'ravi@example.test', doneBy: 'ravi@example.test', done: true });
  });

  it('offers done to owner and assignee only, and assigning to the owner of an active contact who edits it', async () => {
    const all = (await loadReminders(db, opts({ who: 'all' }))).items;
    const by = (id: string) => all.find((i) => i.id === id)!;
    expect(by('today')).toMatchObject({ canDone: true, canAssign: true });
    expect(by('given')).toMatchObject({ canDone: true, canAssign: false });
    expect(by('theirs')).toMatchObject({ canDone: false, canAssign: false });
    // Viewer on Bala's pool: owns a reminder there but cannot hand it to anyone.
    await reminder({ id: 'mine-on-bala', contact_id: BALA, visibility: 'private' });
    const bala = (await loadReminders(db, opts({ poolId: P2 }))).items.find((i) => i.id === 'mine-on-bala')!;
    expect(bala).toMatchObject({ canDone: true, canAssign: false });
    await db.run('UPDATE contacts SET archived = 1 WHERE id = ?', [ASHA]);
    const archived = (await loadReminders(db, opts())).items.find((i) => i.id === 'today')!;
    expect(archived).toMatchObject({ contactArchived: true, canAssign: false, canDone: true });
  });

  it('shows a reminder created on this device at once as yours and not synced, with no server due time', async () => {
    const id = await createReminder(ctx(), { contactId: ASHA, title: 'Call about fees', dueDate: '2026-10-10', dueTime: '18:00' });
    const item = (await loadReminders(db, opts())).items.find((i) => i.id === id)!;
    expect(item).toMatchObject({ owner: 'You', ownerId: ME, pending: true, dueAt: null, dueTime: '18:00:00', timeZone: ZONE, canDone: true });
    expect(ids((await loadReminders(db, opts())).items)[0]).toBe('today');
    expect(ids((await loadReminders(db, opts())).items)[1]).toBe(id);
  });

  it('moves a reminder marked done on this device to done at once, unconfirmed, and back when reopened', async () => {
    await setReminderDone(ctx(), 'today', true);
    const done = (await loadReminders(db, opts({ view: 'done' }))).items;
    expect(done[0]).toMatchObject({ id: 'today', done: true, doneAt: null, doneBy: null, pending: true });
    await setReminderDone(ctx(), 'today', false);
    expect(ids((await loadReminders(db, opts())).items)).toContain('today');
  });

  it('shows a reassignment queued on this device', async () => {
    await assignReminder(ctx(), 'today', RAVI);
    const all = (await loadReminders(db, opts({ who: 'all' }))).items;
    expect(all.find((i) => i.id === 'today')).toMatchObject({ assignee: 'ravi@example.test', forMe: false, pending: true });
  });
});

describe('loadContactReminders', () => {
  it('is null for a contact not held', async () => {
    expect(await loadContactReminders(db, 'nobody', { userId: ME, now: NOW })).toBeNull();
  });

  it('lists open reminders by due time and done ones apart, with what this account may add', async () => {
    await reminder({ id: 'b', due_date: '2026-10-15', due_at: '2026-10-14T18:30:00+00:00' });
    await reminder({ id: 'a', due_date: '2026-10-05', due_at: '2026-10-04T18:30:00+00:00' });
    await reminder({ id: 'c', done: true, done_at: T, done_by: ME });
    await reminder({ id: 'other', contact_id: BALA });
    const r = (await loadContactReminders(db, ASHA, { userId: ME, now: NOW }))!;
    expect(ids(r.open)).toEqual(['a', 'b']);
    expect(r.open[0]!.overdue).toBe(true);
    expect(ids(r.done)).toEqual(['c']);
    expect(r).toMatchObject({ canAdd: true, canShare: true });
    expect(await loadContactReminders(db, BALA, { userId: ME, now: NOW })).toMatchObject({ canAdd: true, canShare: false });
    await db.run('UPDATE contacts SET archived = 1 WHERE id = ?', [ASHA]);
    expect(await loadContactReminders(db, ASHA, { userId: ME, now: NOW })).toMatchObject({ canAdd: false, canShare: false });
  });
});

describe('assigneeChoices', () => {
  it('offers members of the holding pools and the org owners and admins, never this account or former members', async () => {
    await put('pool_members', { pool_id: P1, user_id: GONE, role: 'viewer', created_at: T });
    expect(await assigneeChoices(db, ASHA, ME)).toEqual([
      { id: OWNER, name: 'owner@example.test' },
      { id: RAVI, name: 'ravi@example.test' },
    ]);
    expect(await assigneeChoices(db, BALA, ME)).toEqual([
      { id: OUTSIDE, name: 'outside@example.test' },
      { id: OWNER, name: 'owner@example.test' },
    ]);
    expect(await assigneeChoices(db, 'nobody', ME)).toEqual([]);
  });
});
