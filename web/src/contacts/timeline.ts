import type { LocalDbOps } from '@/db/local';
import type { CallOutcome } from '@/mutations';
import { describeEvent, type EventNames } from './events';

export type TimelineKind = 'note' | 'call' | 'event';

export interface TimelineOptions {
  /** The account reading: its entries show as "You". */
  userId: string;
  kind?: TimelineKind | null;
  authorId?: string | null;
  locale?: string;
}

export interface TimelineItem {
  id: string;
  kind: TimelineKind;
  body: string;
  outcome: CallOutcome | null;
  /** The automatic event as text; empty for notes and calls. */
  text: string;
  /** Null for events the database wrote without a user. */
  authorId: string | null;
  author: string;
  occurredAt: string;
  occurredAtChanged: boolean;
  /** Written by the server; null while the entry is only on this device. */
  createdAt: string | null;
  editedAt: string | null;
  bulk: boolean;
  /** Queued on this device, not confirmed by the server yet. */
  pending: boolean;
  /** UX only (§7.1, §6.7): own notes and calls. */
  canEdit: boolean;
  /** UX only (§6.7): own notes and calls, or any of them for a pool admin of a holding pool. */
  canDelete: boolean;
}

export interface TimelineAuthor {
  id: string;
  name: string;
}

export interface Timeline {
  items: TimelineItem[];
  /** Entries on the contact before the kind and author filters. */
  total: number;
  /** Everyone who wrote an entry on this contact, "You" first, then by name. */
  authors: TimelineAuthor[];
  /** Notes and calls can be added by any pool role while the contact is active (§6.1). */
  canAdd: boolean;
}

interface Row {
  id: string;
  kind: TimelineKind;
  event_type: string | null;
  data: string;
  body: string;
  call_outcome: CallOutcome | null;
  author_id: string | null;
  created_at: string | null;
  occurred_at: string;
  occurred_at_changed: number;
  edited_at: string | null;
  bulk_operation_id: string | null;
}

function parse(json: string): Record<string, unknown> {
  try {
    const v: unknown = JSON.parse(json);
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** "You", a member's email, a former member, or a placeholder (§6.1 authors come from the database). */
async function people(db: LocalDbOps, orgId: string, userId: string): Promise<(id: string) => string> {
  const [members, former] = await Promise.all([
    db.query<{ user_id: string; email: string }>('SELECT user_id, email FROM org_members WHERE org_id = ?', [orgId]),
    db.query<{ user_id: string; email: string }>('SELECT user_id, email FROM former_members WHERE org_id = ?', [orgId]),
  ]);
  const names = new Map<string, string>();
  for (const f of former) names.set(f.user_id, `${f.email} (former member)`);
  for (const m of members) if (m.email) names.set(m.user_id, m.email);
  return (id) => (id === userId ? 'You' : (names.get(id) ?? 'Unknown member'));
}

async function eventNames(db: LocalDbOps, orgId: string, person: (id: string) => string, locale?: string): Promise<EventNames> {
  const [options, fields, pools] = await Promise.all([
    db.query<{ id: string; label: string }>('SELECT id, label FROM field_options WHERE org_id = ?', [orgId]),
    db.query<{ id: string; name: string; type: string }>('SELECT id, name, type FROM field_definitions WHERE org_id = ?', [orgId]),
    db.query<{ id: string; name: string }>('SELECT id, name FROM pools WHERE org_id = ?', [orgId]),
  ]);
  const o = new Map(options.map((r) => [r.id, r.label]));
  const f = new Map(fields.map((r) => [r.id, { name: r.name, type: r.type }]));
  const p = new Map(pools.map((r) => [r.id, r.name]));
  return {
    person: (id) => {
      const name = person(id);
      return name === 'You' ? 'you' : name;
    },
    option: (id) => o.get(id),
    field: (id) => f.get(id),
    pool: (id) => p.get(id),
    locale,
  };
}

const NOTE_OR_CALL: readonly string[] = ['note', 'call'];

/**
 * A contact's timeline (§6.1, §6.2) from the local db, newest first by occurred time. Authors,
 * created times and automatic events are what sync delivered; an entry queued on this device
 * has no server time yet and is the account's own. Null when the contact is not held.
 */
export async function loadTimeline(db: LocalDbOps, contactId: string, opts: TimelineOptions): Promise<Timeline | null> {
  const [c] = await db.query<{ org_id: string; archived: number; pool_admin: number }>(
    `SELECT c.org_id, c.archived,
       EXISTS (SELECT 1 FROM contact_pools cp JOIN my_pool_roles r ON r.pool_id = cp.pool_id
               WHERE cp.contact_id = c.id AND r.role = 'admin') AS pool_admin
     FROM contacts c WHERE c.id = ?`,
    [contactId],
  );
  if (!c) return null;
  const rows = await db.query<Row & Record<string, string | number | null>>(
    `SELECT id, kind, event_type, data, body, call_outcome, author_id, created_at, occurred_at, occurred_at_changed,
       edited_at, bulk_operation_id
     FROM timeline_entries WHERE contact_id = ? AND deleted_at IS NULL
     ORDER BY julianday(occurred_at) DESC, created_at IS NOT NULL, julianday(created_at) DESC, rowid DESC`,
    [contactId],
  );
  const person = await people(db, c.org_id, opts.userId);
  const names = await eventNames(db, c.org_id, person, opts.locale);
  const poolAdmin = c.pool_admin === 1;

  const all = rows.map((r): TimelineItem => {
    const pending = r.created_at === null;
    const ownEntry = NOTE_OR_CALL.includes(r.kind);
    // Only this account's own notes and calls exist locally before the server has them.
    const authorId = r.author_id ?? (pending && ownEntry ? opts.userId : null);
    const mine = ownEntry && authorId === opts.userId;
    return {
      id: r.id,
      kind: r.kind,
      body: r.body,
      outcome: r.call_outcome,
      text: r.kind === 'event' ? describeEvent(r.event_type, parse(r.data), r.bulk_operation_id !== null, names) : '',
      authorId,
      author: authorId ? person(authorId) : 'System',
      occurredAt: r.occurred_at,
      occurredAtChanged: r.occurred_at_changed === 1,
      createdAt: r.created_at,
      editedAt: r.edited_at,
      bulk: r.bulk_operation_id !== null,
      pending,
      canEdit: mine,
      canDelete: mine || (ownEntry && poolAdmin),
    };
  });

  const authors = new Map<string, string>();
  for (const i of all) if (i.authorId) authors.set(i.authorId, i.author);
  const sorted = [...authors]
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => Number(b.id === opts.userId) - Number(a.id === opts.userId) || a.name.localeCompare(b.name));

  return {
    items: all.filter((i) => (!opts.kind || i.kind === opts.kind) && (!opts.authorId || i.authorId === opts.authorId)),
    total: all.length,
    authors: sorted,
    canAdd: c.archived === 0,
  };
}

/** An entry's day and time, e.g. "1 Oct 2026, 09:05"; empty for an unreadable value. */
export function entryTimeText(iso: string, locale?: string, timeZone?: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short', ...(timeZone && { timeZone }) });
}

export const CALL_OUTCOMES: readonly { value: CallOutcome; label: string }[] = [
  { value: 'reached', label: 'Reached' },
  { value: 'no_answer', label: 'No answer' },
  { value: 'call_back', label: 'Call back' },
];

export function outcomeText(outcome: CallOutcome | null): string {
  return CALL_OUTCOMES.find((o) => o.value === outcome)?.label ?? '';
}

const pad = (n: number) => String(n).padStart(2, '0');

/** An ISO time as the value of a `datetime-local` input, in this device's zone. */
export function localDateTimeValue(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
