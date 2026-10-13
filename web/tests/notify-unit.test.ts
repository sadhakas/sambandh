import { beforeEach, describe, expect, it } from 'vitest';
import { memoryKv } from '@/auth';
import type { LocalDb } from '@/db/local';
import { memoryDriver } from '@/db/local/memory';
import { localTable, migrateLocalSchema, upsertStatement, type ServerRow } from '@/db/schema';
import {
  ReminderNotifications,
  appNotifier,
  capacitorNotifier,
  dueReminderRows,
  notificationId,
  planDiff,
  planReminders,
  type PlannedNotification,
  type ReminderNotificationRow,
} from '@/notify';
import { fakeLocalNotify } from '@/notify/fake';

const ME = '00000000-0000-4000-8000-0000000000e1';
const RAVI = '00000000-0000-4000-8000-0000000000e2';
const OWNER = '00000000-0000-4000-8000-0000000000e3';
const ORG = '00000000-0000-4000-8000-000000000001';
const ORG2 = '00000000-0000-4000-8000-000000000002';
const P1 = '00000000-0000-4000-8000-0000000000a1';
const P2 = '00000000-0000-4000-8000-0000000000a2';
const ASHA = '00000000-0000-4000-8000-0000000000c1';
const BALA = '00000000-0000-4000-8000-0000000000c2';
const CHAN = '00000000-0000-4000-8000-0000000000c3';
const T = '2026-10-01T09:00:00+00:00';
const NOW = new Date('2026-10-10T10:00:00Z');
const ZONE = 'Asia/Kolkata';
const SOON = '2026-10-10T12:00:00+00:00';
const LATER = '2026-10-11T18:30:00+00:00';

const row = (o: Partial<ReminderNotificationRow> & { id: string }): ReminderNotificationRow => ({
  contact_id: ASHA,
  title: `Call ${o.id}`,
  due_date: '2026-10-11',
  due_time: '18:00:00',
  timezone: ZONE,
  due_at: LATER,
  owner_id: ME,
  assignee_id: null,
  ...o,
});

describe('planReminders (§6.5, §0.2: what the phone schedules)', () => {
  it('plans one notification per reminder for this account, nearest first', () => {
    const plan = planReminders([row({ id: 'r2' }), row({ id: 'r1', due_at: SOON })], { userId: ME, now: NOW });
    expect(plan.map((p) => [p.reminderId, p.at])).toEqual([
      ['r1', Date.parse(SOON)],
      ['r2', Date.parse(LATER)],
    ]);
    expect(plan[0]).toMatchObject({ id: notificationId('r1'), contactId: ASHA, title: 'Call r1', body: 'Reminder due' });
  });

  it('notifies the assignee, not the owner (and the owner only when there is none)', () => {
    const mine = planReminders([row({ id: 'a', owner_id: RAVI, assignee_id: ME })], { userId: ME, now: NOW });
    expect(mine.map((p) => p.reminderId)).toEqual(['a']);
    const theirs = planReminders([row({ id: 'b', owner_id: ME, assignee_id: RAVI })], { userId: ME, now: NOW });
    expect(theirs).toEqual([]);
  });

  it('owns a reminder created on this device before the server named its owner', () => {
    const plan = planReminders([row({ id: 'c', owner_id: null })], { userId: ME, now: NOW });
    expect(plan.map((p) => p.reminderId)).toEqual(['c']);
  });

  it('leaves out what has already come due: those are on screen and the server push covers them', () => {
    const plan = planReminders([row({ id: 'past', due_at: '2026-10-09T10:00:00+00:00' }), row({ id: 'now', due_at: NOW.toISOString() })], {
      userId: ME,
      now: NOW,
    });
    expect(plan).toEqual([]);
  });

  it('reads a reminder not yet synced in its own time zone', () => {
    const plan = planReminders([row({ id: 'local', due_at: null, due_date: '2026-10-12', due_time: '09:30:00' })], {
      userId: ME,
      now: NOW,
    });
    expect(plan[0]?.at).toBe(Date.parse('2026-10-12T04:00:00Z'));
  });

  it('keeps the nearest few inside a horizon, so the phone is never asked for hundreds of alarms', () => {
    const many = Array.from({ length: 10 }, (_, i) => row({ id: `r${i}`, due_at: `2026-10-${11 + i}T18:30:00+00:00` }));
    const plan = planReminders([...many, row({ id: 'far', due_at: '2027-10-11T18:30:00+00:00' })], {
      userId: ME,
      now: NOW,
      max: 3,
      horizonDays: 60,
    });
    expect(plan.map((p) => p.reminderId)).toEqual(['r0', 'r1', 'r2']);
    expect(planReminders([row({ id: 'far', due_at: '2027-10-11T18:30:00+00:00' })], { userId: ME, now: NOW })).toEqual([]);
  });

  it('gives each reminder a stable Android id and keeps the nearest of a clash', () => {
    expect(notificationId('r1')).toBe(notificationId('r1'));
    expect(notificationId('r1')).not.toBe(notificationId('r2'));
    expect(notificationId('r1')).toBeGreaterThan(0);
    expect(notificationId('r1')).toBeLessThanOrEqual(0x7fffffff);
    const clashing = [row({ id: 'r1', due_at: SOON }), row({ id: 'r1', due_at: LATER })];
    expect(planReminders(clashing, { userId: ME, now: NOW }).map((p) => p.at)).toEqual([Date.parse(SOON)]);
  });
});

describe('planDiff', () => {
  const plan = (id: string, at: number): PlannedNotification => ({
    id: notificationId(id),
    reminderId: id,
    contactId: ASHA,
    title: `Call ${id}`,
    body: 'Reminder due',
    at,
  });

  it('schedules what is new and cancels what is gone', () => {
    const a = plan('a', 1000);
    const b = plan('b', 2000);
    expect(planDiff([a, b], [], [])).toEqual({ schedule: [a, b], cancel: [] });
    expect(planDiff([a], [a.id, b.id], [a, b])).toEqual({ schedule: [], cancel: [b.id] });
  });

  it('leaves an unchanged notification alone and re-schedules a changed one', () => {
    const a = plan('a', 1000);
    expect(planDiff([a], [a.id], [a])).toEqual({ schedule: [], cancel: [] });
    const moved = { ...a, at: 5000 };
    expect(planDiff([moved], [a.id], [a])).toEqual({ schedule: [moved], cancel: [] });
    const renamed = { ...a, title: 'Call Asha again' };
    expect(planDiff([renamed], [a.id], [a])).toEqual({ schedule: [renamed], cancel: [] });
  });

  it('schedules again what the phone dropped (reboot, cleared alarms)', () => {
    const a = plan('a', 1000);
    expect(planDiff([a], [], [a])).toEqual({ schedule: [a], cancel: [] });
  });

  it('cancels a stray the app no longer knows about', () => {
    expect(planDiff([], [77], [])).toEqual({ schedule: [], cancel: [77] });
  });

  it('leaves a notification that has already fired in the tray', () => {
    const fired = plan('a', 1000);
    expect(planDiff([], [], [fired])).toEqual({ schedule: [], cancel: [] });
  });
});

describe('capacitorNotifier (what crosses the bridge)', () => {
  it('schedules inexact alarms that may fire in Doze, carrying the contact path', async () => {
    const plugin = fakeLocalNotify({ permission: 'granted' });
    const notifier = capacitorNotifier(plugin);
    await notifier.schedule([
      { id: 11, reminderId: 'r1', contactId: ASHA, title: 'Call Asha', body: 'Reminder due', at: Date.parse(LATER) },
    ]);
    expect(plugin.scheduled.get(11)).toEqual({
      id: 11,
      title: 'Call Asha',
      body: 'Reminder due',
      schedule: { at: LATER.replace('+00:00', '.000Z'), allowWhileIdle: true },
      isExactNotification: false,
      extra: { reminderId: 'r1', url: `/contacts/${ASHA}` },
    });
    expect(await notifier.pending()).toEqual([11]);
    await notifier.cancel([11]);
    expect(await notifier.pending()).toEqual([]);
  });

  it('reads the permission, and asking is a separate step', async () => {
    const plugin = fakeLocalNotify();
    const notifier = capacitorNotifier(plugin);
    expect(await notifier.permission()).toBe('default');
    expect(plugin.asked).toBe(0);
    plugin.answer = 'granted';
    expect(await notifier.request()).toBe('granted');
    expect(plugin.asked).toBe(1);
  });

  it('opens the contact when the notification is tapped', async () => {
    const plugin = fakeLocalNotify({ permission: 'granted' });
    const notifier = capacitorNotifier(plugin);
    const opened: (string | null)[] = [];
    const stop = await notifier.onOpen((url) => opened.push(url));
    await notifier.schedule([
      { id: 11, reminderId: 'r1', contactId: ASHA, title: 'Call Asha', body: 'Reminder due', at: Date.parse(LATER) },
    ]);
    plugin.tap(11);
    expect(opened).toEqual([`/contacts/${ASHA}`]);
    await stop();
    plugin.tap(11);
    expect(opened).toHaveLength(1);
  });
});

describe('appNotifier', () => {
  it('schedules on the phone only in the app; the PWA has none (§0.2)', () => {
    expect(appNotifier(false)).toBeNull();
    expect(appNotifier(true)).not.toBeNull();
  });
});

describe('ReminderNotifications against the local database', () => {
  const driver = memoryDriver();
  let db: LocalDb;

  async function put(table: string, r: ServerRow) {
    const s = upsertStatement(localTable(table)!, r);
    await db.run(s.sql, s.params);
  }

  async function contact(id: string, name: string, org: string, pool: string, archived = false) {
    await put('contacts', {
      id, org_id: org, full_name: name, address: '', photo_path: null, level_id: null, source: 'manual',
      source_ref: null, archived, archived_at: null, created_by: OWNER, created_at: T, updated_at: T,
    });
    await put('contact_pools', { contact_id: id, pool_id: pool, org_id: org, added_by: OWNER, added_at: T });
  }

  async function reminder(o: Partial<ServerRow> & { id: string }) {
    await put('reminders', {
      org_id: ORG, contact_id: ASHA, title: o.id, due_date: '2026-10-11', due_time: '18:00:00', visibility: 'shared',
      owner_id: ME, assignee_id: null, done: false, done_at: null, done_by: null, created_at: T, timezone: ZONE,
      due_at: LATER, ...o,
    });
  }

  beforeEach(async () => {
    await driver.destroy('notify-unit');
    db = await driver.open('notify-unit');
    await migrateLocalSchema(db);
    for (const org of [ORG, ORG2]) {
      await put('orgs', { id: org, name: `Org ${org.slice(-1)}`, created_at: T, default_country: 'IN' });
      await put('org_members', { org_id: org, user_id: ME, role: 'member', created_at: T, email: 'me@example.test' });
    }
    await contact(ASHA, 'Asha', ORG, P1);
    await contact(BALA, 'Bala', ORG2, P2);
  });

  const setup = (opts: { permission?: 'granted' | 'denied' | 'prompt' } = {}) => {
    const plugin = fakeLocalNotify({ permission: opts.permission ?? 'granted' });
    const notifications = new ReminderNotifications({
      notifier: capacitorNotifier(plugin),
      store: memoryKv(),
      now: () => NOW,
    });
    return { plugin, notifications };
  };

  it('picks up only the reminders this account is to be notified about, across its orgs', async () => {
    await reminder({ id: 'mine' });
    await reminder({ id: 'assigned-to-me', owner_id: RAVI, assignee_id: ME });
    await reminder({ id: 'assigned-away', assignee_id: RAVI });
    await reminder({ id: 'done', done: true, done_at: T, done_by: ME });
    await reminder({ id: 'other-org', org_id: ORG2, contact_id: BALA });
    await contact(CHAN, 'Chandra', ORG2, P2, true);
    await reminder({ id: 'archived-contact', org_id: ORG2, contact_id: CHAN });
    const rows = await dueReminderRows(db, ME);
    expect(rows.map((r) => r.id).sort()).toEqual(['assigned-to-me', 'mine', 'other-org']);
  });

  it('schedules the plan on the phone and keeps it in step with later changes', async () => {
    const { plugin, notifications } = setup();
    await reminder({ id: 'r1' });
    await notifications.refresh(db, ME);
    expect([...plugin.scheduled.keys()]).toEqual([notificationId('r1')]);
    expect(plugin.scheduleCalls).toBe(1);

    // Nothing changed: the phone is not asked again.
    await notifications.refresh(db, ME);
    expect(plugin.scheduleCalls).toBe(1);

    // Done: the alarm goes.
    await reminder({ id: 'r1', done: true, done_at: T, done_by: ME });
    await notifications.refresh(db, ME);
    expect([...plugin.scheduled.keys()]).toEqual([]);
  });

  it('moves the alarm when the reminder is moved, offline, before any sync', async () => {
    const { plugin, notifications } = setup();
    await reminder({ id: 'r1' });
    await notifications.refresh(db, ME);
    await reminder({ id: 'r1', due_date: '2026-10-12', due_time: '09:30:00', due_at: null });
    await notifications.refresh(db, ME);
    expect(plugin.scheduled.get(notificationId('r1'))?.schedule.at).toBe('2026-10-12T04:00:00.000Z');
  });

  it('schedules nothing while notifications are not allowed, and cancels what it had', async () => {
    const { plugin, notifications } = setup();
    await reminder({ id: 'r1' });
    await notifications.refresh(db, ME);
    expect(plugin.scheduled.size).toBe(1);
    plugin.permission = 'denied';
    await notifications.refresh(db, ME);
    expect(plugin.scheduled.size).toBe(0);
    expect(plugin.asked).toBe(0);
  });

  it('clears the device when the account signs out or its data is wiped (§1.9)', async () => {
    const { plugin, notifications } = setup();
    await reminder({ id: 'r1' });
    await notifications.refresh(db, ME);
    await notifications.clear();
    expect(plugin.scheduled.size).toBe(0);
    // And a later refresh starts from nothing rather than from a stale record.
    await notifications.refresh(db, ME);
    expect(plugin.scheduled.size).toBe(1);
  });

  it('switching account replaces the alarms with the other account’s', async () => {
    const { plugin, notifications } = setup();
    await reminder({ id: 'mine' });
    await reminder({ id: 'ravis', owner_id: RAVI });
    await notifications.refresh(db, ME);
    expect([...plugin.scheduled.keys()]).toEqual([notificationId('mine')]);
    await notifications.refresh(db, RAVI);
    expect([...plugin.scheduled.keys()]).toEqual([notificationId('ravis')]);
  });

  it('a closed database leaves the alarms as they are', async () => {
    const { plugin, notifications } = setup();
    await reminder({ id: 'r1' });
    await notifications.refresh(db, ME);
    await db.close();
    await expect(notifications.refresh(db, ME)).resolves.toBeUndefined();
    expect(plugin.scheduled.size).toBe(1);
    db = await driver.open('notify-unit');
  });

  it('remembers the plan across runs, so a restart does not re-schedule everything', async () => {
    const store = memoryKv();
    const plugin = fakeLocalNotify({ permission: 'granted' });
    const first = new ReminderNotifications({ notifier: capacitorNotifier(plugin), store, now: () => NOW });
    await reminder({ id: 'r1' });
    await first.refresh(db, ME);
    const next = new ReminderNotifications({ notifier: capacitorNotifier(plugin), store, now: () => NOW });
    await next.refresh(db, ME);
    expect(plugin.scheduleCalls).toBe(1);
  });

  it('opens the contact when a scheduled notification is tapped', async () => {
    const plugin = fakeLocalNotify({ permission: 'granted' });
    const opened: (string | null)[] = [];
    const notifications = new ReminderNotifications({
      notifier: capacitorNotifier(plugin),
      store: memoryKv(),
      now: () => NOW,
      open: (url) => opened.push(url),
    });
    await notifications.start();
    await reminder({ id: 'r1' });
    await notifications.refresh(db, ME);
    plugin.tap(notificationId('r1'));
    expect(opened).toEqual([`/contacts/${ASHA}`]);
    await notifications.stop();
  });
});
