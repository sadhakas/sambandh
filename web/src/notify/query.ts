import type { LocalDbOps } from '@/db/local';
import type { ReminderNotificationRow } from './plan';

/**
 * Every reminder on this device that could still notify this account, across its orgs: open, on an
 * active contact, and addressed to it. The server's `select_due_reminder_notifications` reads the
 * same way; what the phone adds is firing without a connection (§0.2).
 */
export async function dueReminderRows(db: LocalDbOps, userId: string): Promise<ReminderNotificationRow[]> {
  return db.query<ReminderNotificationRow & Record<string, string | number | null>>(
    `SELECT r.id, r.contact_id, r.title, r.due_date, r.due_time, r.timezone, r.due_at, r.owner_id, r.assignee_id
     FROM reminders r JOIN contacts c ON c.id = r.contact_id
     WHERE r.done = 0 AND c.archived = 0 AND coalesce(r.assignee_id, r.owner_id, ?) = ?`,
    [userId, userId],
  );
}
