import type { LocalDbOps } from '@/db/local';
import type { NewMutation } from '@/sync';
import { activeContact, readableContact } from './access';
import { deviceTimeZone, mutate, type MutationContext } from './context';
import { mutation, patch, put } from './define';
import { fail } from './errors';

export interface NewReminder {
  id?: string;
  contactId: string;
  title: string;
  /** `YYYY-MM-DD` in `timeZone`. */
  dueDate: string;
  /** `HH:MM` or `HH:MM:SS`; none means the start of the day. */
  dueTime?: string | null;
  visibility?: 'private' | 'shared';
  assigneeId?: string | null;
  /** IANA zone the due date and time are in; defaults to the context's zone (§6.5). */
  timeZone?: string;
}

function validZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** Builds a `create_reminder` mutation after the prechecks; shared with `logCall` (§6.4). */
export async function reminderMutation(
  ctx: MutationContext,
  tx: LocalDbOps,
  r: NewReminder,
): Promise<{ id: string; mutation: NewMutation }> {
  const a = await activeContact(tx, r.contactId);
  const visibility = r.visibility ?? 'private';
  // As on the server, assigning to oneself means no assignee.
  const assignee = r.assigneeId === ctx.userId ? null : (r.assigneeId ?? null);
  // Viewers create private reminders for themselves only (§6.5).
  if ((visibility === 'shared' || assignee !== null) && !a.canEdit) fail('forbidden');
  const title = r.title.trim();
  if (!title || !/^\d{4}-\d{2}-\d{2}$/.test(r.dueDate)) fail('invalid_reminder');
  if (r.dueTime && !/^\d{2}:\d{2}(:\d{2})?$/.test(r.dueTime)) fail('invalid_reminder');
  // Stored the way the server spells a time, so the local row matches what sync delivers.
  const dueTime = r.dueTime ? r.dueTime.padEnd(8, ':00') : null;
  const zone = r.timeZone ?? ctx.timeZone?.() ?? deviceTimeZone();
  if (!validZone(zone)) fail('invalid_timezone');
  const id = r.id ?? crypto.randomUUID();
  const m = mutation(
    'create_reminder',
    { org: a.orgId, contact: r.contactId },
    {
      p_id: id,
      p_contact_id: r.contactId,
      p_title: title,
      p_due_date: r.dueDate,
      p_due_time: dueTime,
      p_visibility: visibility,
      p_assignee_id: assignee,
      p_timezone: zone,
    },
    // Owner, created and due instant are the server's; they stay null until it answers.
    [
      put('reminders', [id], {
        id,
        org_id: a.orgId,
        contact_id: r.contactId,
        title,
        due_date: r.dueDate,
        due_time: dueTime,
        visibility,
        assignee_id: assignee,
        done: false,
        timezone: zone,
      }),
    ],
  );
  return { id, mutation: m };
}

/** Creates a reminder, always with an IANA time zone (§6.5). Returns its id. */
export function createReminder(ctx: MutationContext, r: NewReminder): Promise<string> {
  return mutate(ctx, async (tx) => {
    const { id, mutation } = await reminderMutation(ctx, tx, r);
    return { result: id, mutations: [mutation] };
  });
}

interface Reminder {
  org_id: string;
  contact_id: string;
  owner_id: string | null;
  assignee_id: string | null;
  done: number;
}

async function reminder(tx: LocalDbOps, id: string): Promise<Reminder> {
  const [r] = await tx.query<Reminder & Record<string, string | number | null>>(
    'SELECT org_id, contact_id, owner_id, assignee_id, done FROM reminders WHERE id = ?',
    [id],
  );
  return r ?? fail('not_found');
}

/** A null owner only exists on this account's own unconfirmed create. */
const owner = (ctx: MutationContext, r: Reminder) => r.owner_id ?? ctx.userId;

/** The owner reassigns a reminder; null (or themselves) clears the assignee. */
export function assignReminder(ctx: MutationContext, id: string, assigneeId: string | null): Promise<void> {
  return mutate(ctx, async (tx) => {
    const r = await reminder(tx, id);
    if (owner(ctx, r) !== ctx.userId) fail('forbidden');
    const assignee = assigneeId === ctx.userId ? null : assigneeId;
    const a = await activeContact(tx, r.contact_id);
    if (assignee !== null && !a.canEdit) fail('forbidden');
    if (assignee === r.assignee_id) return { result: undefined, mutations: [] };
    const m = mutation(
      'assign_reminder',
      { org: r.org_id, contact: r.contact_id },
      { p_id: id, p_assignee_id: assignee },
      [patch('reminders', [id], { assignee_id: assignee })],
    );
    return { result: undefined, mutations: [m] };
  });
}

/** Owner or assignee marks a reminder done or not done (Appendix A). */
export function setReminderDone(ctx: MutationContext, id: string, done: boolean): Promise<void> {
  return mutate(ctx, async (tx) => {
    const r = await reminder(tx, id);
    if (ctx.userId !== owner(ctx, r) && ctx.userId !== (r.assignee_id ?? owner(ctx, r))) fail('forbidden');
    await readableContact(tx, r.contact_id);
    if ((r.done === 1) === done) return { result: undefined, mutations: [] };
    const m = mutation(
      'set_reminder_done',
      { org: r.org_id, contact: r.contact_id },
      { p_id: id, p_done: done },
      // Who completed it and when are the server's; reopening clears both.
      [patch('reminders', [id], done ? { done } : { done, done_at: null, done_by: null })],
    );
    return { result: undefined, mutations: [m] };
  });
}
