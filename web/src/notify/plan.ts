import { dueMs } from '@/reminders';

/** A reminder of the local database, as the scheduler reads it. */
export interface ReminderNotificationRow {
  id: string;
  contact_id: string;
  title: string;
  due_date: string;
  due_time: string | null;
  timezone: string;
  /** The server's instant; null until the reminder has synced. */
  due_at: string | null;
  /** Null for a reminder created on this device before the server named its owner. */
  owner_id: string | null;
  assignee_id: string | null;
}

/** One alarm on the phone: a reminder that has not come due yet. */
export interface PlannedNotification {
  /** Android notification id: stable per reminder, so re-scheduling replaces the alarm. */
  id: number;
  reminderId: string;
  contactId: string;
  title: string;
  body: string;
  /** When it fires, in ms. */
  at: number;
}

export interface PlanOptions {
  userId: string;
  now: Date;
  /** Reminders further out than this are left to a later refresh. */
  horizonDays?: number;
  /** At most this many alarms are held on the phone at once. */
  max?: number;
}

const DAY_MS = 86_400_000;
const HORIZON_DAYS = 60;
const MAX_SCHEDULED = 48;

/** Android notification ids are 32-bit; FNV-1a over the reminder id, kept positive. */
export function notificationId(reminderId: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < reminderId.length; i++) {
    hash ^= reminderId.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash & 0x7fffffff) || 1;
}

/**
 * §6.5, §0.2: the alarms this account wants on this phone. The recipient is the assignee, else
 * the owner, exactly as the server's own selection reads it. What has already come due is left
 * out: it is on the Reminders screen, and an alarm in the past fires the moment it is set.
 */
export function planReminders(rows: readonly ReminderNotificationRow[], opts: PlanOptions): PlannedNotification[] {
  const now = opts.now.getTime();
  const until = now + (opts.horizonDays ?? HORIZON_DAYS) * DAY_MS;
  const planned: PlannedNotification[] = [];
  for (const r of rows) {
    if ((r.assignee_id ?? r.owner_id ?? opts.userId) !== opts.userId) continue;
    const at = dueMs({ dueDate: r.due_date, dueTime: r.due_time, timeZone: r.timezone, dueAt: r.due_at });
    if (!(at > now) || at > until) continue;
    planned.push({
      id: notificationId(r.id),
      reminderId: r.id,
      contactId: r.contact_id,
      title: r.title,
      body: 'Reminder due',
      at,
    });
  }
  planned.sort((a, b) => a.at - b.at || a.reminderId.localeCompare(b.reminderId));
  const byId = new Map<number, PlannedNotification>();
  for (const p of planned) if (!byId.has(p.id)) byId.set(p.id, p);
  return [...byId.values()].slice(0, opts.max ?? MAX_SCHEDULED);
}

const same = (a: PlannedNotification | undefined, b: PlannedNotification): boolean =>
  a !== undefined && a.at === b.at && a.title === b.title && a.body === b.body && a.contactId === b.contactId;

/**
 * What to ask the phone for: schedule what is new or changed (or that the phone dropped on a
 * reboot), cancel what the phone still holds and no longer belongs there, and leave the rest
 * alone. Only what is still pending is cancelled: cancelling an alarm that has already fired
 * would also sweep its notification out of the tray before the user has read it.
 */
export function planDiff(
  planned: readonly PlannedNotification[],
  pending: readonly number[],
  last: readonly PlannedNotification[],
): { schedule: PlannedNotification[]; cancel: number[] } {
  const wanted = new Map(planned.map((p) => [p.id, p]));
  const before = new Map(last.map((p) => [p.id, p]));
  const cancel = [...new Set(pending)].filter((id) => !wanted.has(id));
  const schedule = planned.filter((p) => !pending.includes(p.id) || !same(before.get(p.id), p));
  return { schedule, cancel };
}
