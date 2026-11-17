import type { LocalDbOps } from '@/db/local';
import { activeContact, readableContact } from './access';
import { mutate, nowOf, type MutationContext } from './context';
import { mutation, patch, put, remove } from './define';
import { fail } from './errors';
import { reminderMutation, type NewReminder } from './reminders';

export type CallOutcome = 'reached' | 'no_answer' | 'call_back';
export type CallChannel = 'phone' | 'whatsapp';

const OUTCOMES: readonly string[] = ['reached', 'no_answer', 'call_back'];

export interface NewNote {
  id?: string;
  body: string;
  /** Defaults to now (§6.1); later changes go through `changeTimelineTime`. */
  occurredAt?: Date;
}

export interface NewCall {
  id?: string;
  /** Unknown when the call is logged as it starts (§6.3); added later with `editTimelineEntry`. */
  outcome?: CallOutcome;
  channel?: CallChannel;
  body?: string;
  occurredAt?: Date;
  /** A follow-up reminder created in the same step (§6.4). */
  followUp?: Omit<NewReminder, 'contactId'>;
}

const DAY_MS = 86_400_000;

/**
 * The time the user wrote the entry is sent explicitly: a note queued offline syncs later,
 * and the server's own default would be the sync time.
 */
function occurredAt(ctx: MutationContext, at: Date | undefined): string {
  const now = nowOf(ctx);
  const t = at ?? now;
  if (Number.isNaN(t.getTime()) || t.getTime() > now.getTime() + DAY_MS) fail('invalid_time');
  return t.toISOString();
}

/** A new entry: author and created time stay null until the server's row arrives (§6.1). */
const entryRow = (
  id: string,
  org: string,
  contact: string,
  kind: 'note' | 'call',
  body: string,
  at: string,
  outcome: CallOutcome | null,
  channel: CallChannel | null = null,
) =>
  put('timeline_entries', [id], {
    id,
    org_id: org,
    contact_id: contact,
    kind,
    event_type: null,
    data: {},
    body,
    call_outcome: outcome,
    call_channel: channel,
    occurred_at: at,
    occurred_at_changed: false,
  });

export function addNote(ctx: MutationContext, contactId: string, note: NewNote): Promise<string> {
  return mutate(ctx, async (tx) => {
    const a = await activeContact(tx, contactId);
    if (!note.body.trim()) fail('empty_note');
    const id = note.id ?? crypto.randomUUID();
    const at = occurredAt(ctx, note.occurredAt);
    const m = mutation(
      'add_note',
      { org: a.orgId, contact: contactId },
      { p_id: id, p_contact_id: contactId, p_body: note.body, p_occurred_at: at },
      [entryRow(id, a.orgId, contactId, 'note', note.body, at, null)],
    );
    return { result: id, mutations: [m] };
  });
}

/** Logs a call the moment it starts (§6.3), optionally with a follow-up reminder (§6.4). */
export function logCall(
  ctx: MutationContext,
  contactId: string,
  call: NewCall,
): Promise<{ id: string; reminderId: string | null }> {
  return mutate(ctx, async (tx) => {
    const a = await activeContact(tx, contactId);
    if (call.outcome !== undefined && !OUTCOMES.includes(call.outcome)) fail('invalid_outcome');
    const channel = call.channel ?? 'phone';
    const id = call.id ?? crypto.randomUUID();
    const at = occurredAt(ctx, call.occurredAt);
    const body = call.body ?? '';
    const mutations = [
      mutation(
        'log_call',
        { org: a.orgId, contact: contactId },
        { p_id: id, p_contact_id: contactId, p_outcome: call.outcome, p_body: body, p_occurred_at: at, p_channel: channel },
        [entryRow(id, a.orgId, contactId, 'call', body, at, call.outcome ?? null, channel)],
      ),
    ];
    let reminderId: string | null = null;
    if (call.followUp) {
      const r = await reminderMutation(ctx, tx, { ...call.followUp, contactId });
      reminderId = r.id;
      mutations.push(r.mutation);
    }
    return { result: { id, reminderId }, mutations };
  });
}

interface Entry {
  id: string;
  org_id: string;
  contact_id: string;
  kind: string;
  author_id: string | null;
  created_at: string | null;
  deleted_at: string | null;
}

async function entry(tx: LocalDbOps, id: string): Promise<Entry> {
  const [e] = await tx.query<Entry & Record<string, string | null>>(
    'SELECT id, org_id, contact_id, kind, author_id, created_at, deleted_at FROM timeline_entries WHERE id = ?',
    [id],
  );
  if (!e) fail('not_found');
  if (e.kind !== 'note' && e.kind !== 'call') fail('forbidden');
  return e;
}

/** Created by this account: the server says so, or it is still a local create (no server time yet). */
const mine = (ctx: MutationContext, e: Entry) => e.author_id === ctx.userId || e.created_at === null;

/** Own, live note or call (§6.7). */
async function ownEntry(ctx: MutationContext, tx: LocalDbOps, id: string): Promise<Entry> {
  const e = await entry(tx, id);
  if (!mine(ctx, e) || e.deleted_at !== null) fail('forbidden');
  await readableContact(tx, e.contact_id);
  return e;
}

/** Edits the author's own note or call; the server marks it edited and keeps the time (§6.7). */
export function editTimelineEntry(
  ctx: MutationContext,
  id: string,
  changes: { body?: string; outcome?: CallOutcome },
): Promise<void> {
  return mutate(ctx, async (tx) => {
    const e = await ownEntry(ctx, tx, id);
    if (e.kind === 'note' && (changes.body === undefined || !changes.body.trim())) fail('empty_note');
    if (changes.outcome !== undefined && !OUTCOMES.includes(changes.outcome)) fail('invalid_outcome');
    const outcome = e.kind === 'call' ? changes.outcome : undefined;
    const m = mutation(
      'edit_timeline_entry',
      { org: e.org_id, contact: e.contact_id },
      { p_id: id, p_body: changes.body ?? null, p_outcome: outcome },
      [
        patch('timeline_entries', [id], {
          ...(changes.body !== undefined && { body: changes.body }),
          ...(outcome !== undefined && { call_outcome: outcome }),
        }),
      ],
    );
    return { result: undefined, mutations: [m] };
  });
}

/** The secondary "change time" action (§6.1); the entry is then shown as time-changed. */
export function changeTimelineTime(ctx: MutationContext, id: string, at: Date): Promise<void> {
  return mutate(ctx, async (tx) => {
    const e = await ownEntry(ctx, tx, id);
    const t = occurredAt(ctx, at);
    const m = mutation(
      'change_timeline_time',
      { org: e.org_id, contact: e.contact_id },
      { p_id: id, p_occurred_at: t },
      [patch('timeline_entries', [id], { occurred_at: t, occurred_at_changed: true })],
    );
    return { result: undefined, mutations: [m] };
  });
}

/**
 * Deletes a note or call: the author, or a pool admin of a pool holding the contact (§6.7).
 * The server keeps it soft-deleted and syncs it as a delete, so it is removed locally too.
 */
export function deleteTimelineEntry(ctx: MutationContext, id: string): Promise<void> {
  return mutate(ctx, async (tx) => {
    const e = await entry(tx, id);
    if (e.deleted_at !== null) return { result: undefined, mutations: [] };
    const a = await readableContact(tx, e.contact_id);
    if (!mine(ctx, e) && !a.isPoolAdmin) fail('forbidden');
    const m = mutation('delete_timeline_entry', { org: e.org_id, contact: e.contact_id }, { p_id: id }, [
      remove('timeline_entries', [id]),
    ]);
    return { result: undefined, mutations: [m] };
  });
}
