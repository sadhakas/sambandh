import { memberNames } from '@/contacts';
import type { LocalDbOps } from '@/db/local';
import { contactAccess } from '@/mutations';
import { dueMs, isOverdue } from './due';

export type ReminderView = 'due' | 'overdue' | 'done';
/** Mine: reminders this account owns or is assigned. Everyone: every reminder it can see. */
export type ReminderWho = 'mine' | 'all';

export interface ReminderItem {
  id: string;
  contactId: string;
  contactName: string;
  contactArchived: boolean;
  title: string;
  dueDate: string;
  dueTime: string | null;
  timeZone: string;
  /** The server's due instant; null until synced (never computed into the row). */
  dueAt: string | null;
  visibility: 'private' | 'shared';
  ownerId: string;
  owner: string;
  assigneeId: string | null;
  assignee: string | null;
  /** Who gets the notification (§6.5): the assignee, else the owner. */
  forMe: boolean;
  done: boolean;
  doneAt: string | null;
  /** Null until the server records who completed it. */
  doneBy: string | null;
  overdue: boolean;
  /** Created or changed on this device and not confirmed by the server yet. */
  pending: boolean;
  /** UX only (Appendix A): owner or assignee. */
  canDone: boolean;
  /** UX only (§6.5): the owner, on an active contact; assigning others needs editor or admin. */
  canAssign: boolean;
}

interface Row {
  id: string;
  contact_id: string;
  full_name: string;
  archived: number;
  title: string;
  due_date: string;
  due_time: string | null;
  timezone: string;
  due_at: string | null;
  visibility: 'private' | 'shared';
  owner_id: string | null;
  assignee_id: string | null;
  done: number;
  done_at: string | null;
  done_by: string | null;
  created_at: string | null;
  queued: number;
  can_edit: number;
}

const SELECT = `
  SELECT r.id, r.contact_id, c.full_name, c.archived, r.title, r.due_date, r.due_time, r.timezone, r.due_at,
    r.visibility, r.owner_id, r.assignee_id, r.done, r.done_at, r.done_by, r.created_at,
    EXISTS (SELECT 1 FROM outbox_rows o WHERE o.tbl = 'reminders' AND o.key = json_array(r.id)) AS queued,
    EXISTS (SELECT 1 FROM contact_pools cp JOIN my_pool_roles m ON m.pool_id = cp.pool_id
            WHERE cp.contact_id = c.id AND m.role IN ('editor', 'admin')) AS can_edit
  FROM reminders r JOIN contacts c ON c.id = r.contact_id`;

function toItem(r: Row, userId: string, person: (id: string) => string, now: Date): ReminderItem {
  // Only this account's own create exists locally before the server names its owner.
  const ownerId = r.owner_id ?? userId;
  const recipient = r.assignee_id ?? ownerId;
  const active = r.archived === 0;
  const due = { dueDate: r.due_date, dueTime: r.due_time, timeZone: r.timezone, dueAt: r.due_at };
  return {
    id: r.id,
    contactId: r.contact_id,
    contactName: r.full_name,
    contactArchived: !active,
    title: r.title,
    dueDate: r.due_date,
    dueTime: r.due_time,
    timeZone: r.timezone,
    dueAt: r.due_at,
    visibility: r.visibility,
    ownerId,
    owner: person(ownerId),
    assigneeId: r.assignee_id,
    assignee: r.assignee_id ? person(r.assignee_id) : null,
    forMe: recipient === userId,
    done: r.done === 1,
    doneAt: r.done_at,
    doneBy: r.done_by ? person(r.done_by) : null,
    overdue: r.done === 0 && isOverdue(due, now),
    pending: r.created_at === null || r.queued === 1,
    canDone: userId === ownerId || userId === recipient,
    canAssign: ownerId === userId && active && (r.can_edit === 1 || r.assignee_id !== null),
  };
}

const byDue = (a: ReminderItem, b: ReminderItem) =>
  dueMs(a) - dueMs(b) || a.title.localeCompare(b.title) || a.id.localeCompare(b.id);

/** Most recently completed first; completions not confirmed yet lead. */
const byDone = (a: ReminderItem, b: ReminderItem) =>
  Number(a.doneAt !== null) - Number(b.doneAt !== null) ||
  Date.parse(b.doneAt ?? '') - Date.parse(a.doneAt ?? '') ||
  byDue(b, a);

export interface ReminderListOptions {
  userId: string;
  orgId: string;
  /** Only reminders on contacts in this pool. */
  poolId?: string | null;
  who: ReminderWho;
  view: ReminderView;
  now: Date;
}

export interface ReminderList {
  items: ReminderItem[];
  counts: Record<ReminderView, number>;
}

/** §6.5 views of one org's reminders held on this device: due (open, not overdue), overdue, done. */
export async function loadReminders(db: LocalDbOps, opts: ReminderListOptions): Promise<ReminderList> {
  const rows = await db.query<Row & Record<string, string | number | null>>(
    `${SELECT}
     WHERE r.org_id = ?
       AND (? IS NULL OR EXISTS (SELECT 1 FROM contact_pools cp WHERE cp.contact_id = c.id AND cp.pool_id = ?))
       AND (? = 'all' OR r.owner_id IS NULL OR r.owner_id = ? OR r.assignee_id = ?)`,
    [opts.orgId, opts.poolId ?? null, opts.poolId ?? null, opts.who, opts.userId, opts.userId],
  );
  const person = await memberNames(db, opts.orgId, opts.userId);
  const all = rows.map((r) => toItem(r, opts.userId, person, opts.now));
  const viewOf = (i: ReminderItem): ReminderView => (i.done ? 'done' : i.overdue ? 'overdue' : 'due');
  const counts: Record<ReminderView, number> = { due: 0, overdue: 0, done: 0 };
  for (const i of all) counts[viewOf(i)] += 1;
  const items = all.filter((i) => viewOf(i) === opts.view).sort(opts.view === 'done' ? byDone : byDue);
  return { items, counts };
}

export interface ContactReminders {
  open: ReminderItem[];
  done: ReminderItem[];
  /** Reminders can be created on active contacts by every role (§6.5). */
  canAdd: boolean;
  /** Shared reminders and assigning others need editor or admin (§6.5, UX only). */
  canShare: boolean;
}

/** The reminders of one contact this account can see; null when the contact is not held. */
export async function loadContactReminders(
  db: LocalDbOps,
  contactId: string,
  opts: { userId: string; now: Date },
): Promise<ContactReminders | null> {
  const access = await contactAccess(db, contactId);
  if (!access) return null;
  const rows = await db.query<Row & Record<string, string | number | null>>(`${SELECT} WHERE r.contact_id = ?`, [contactId]);
  const person = await memberNames(db, access.orgId, opts.userId);
  const all = rows.map((r) => toItem(r, opts.userId, person, opts.now));
  return {
    open: all.filter((i) => !i.done).sort(byDue),
    done: all.filter((i) => i.done).sort(byDone),
    canAdd: !access.archived,
    canShare: access.canEdit && !access.archived,
  };
}

export interface Assignee {
  id: string;
  name: string;
}

/**
 * Members who can be given a reminder on a contact (§6.5): members of the pools holding it that
 * this device knows, and the org's owners and admins (they read every pool). This account is
 * left out ("Me" means no assignee). The server checks the assignee can read the contact.
 */
export async function assigneeChoices(db: LocalDbOps, contactId: string, userId: string): Promise<Assignee[]> {
  const access = await contactAccess(db, contactId);
  if (!access) return [];
  const rows = await db.query<{ user_id: string }>(
    `SELECT m.user_id FROM org_members m
     WHERE m.org_id = ? AND m.user_id <> ?
       AND (m.role IN ('owner', 'admin')
            OR EXISTS (SELECT 1 FROM pool_members pm JOIN contact_pools cp ON cp.pool_id = pm.pool_id
                       WHERE cp.contact_id = ? AND pm.user_id = m.user_id))`,
    [access.orgId, userId, contactId],
  );
  const person = await memberNames(db, access.orgId, userId);
  return rows.map((r) => ({ id: r.user_id, name: person(r.user_id) })).sort((a, b) => a.name.localeCompare(b.name));
}
