import type { LocalDbOps } from '@/db/local';
import type { NewMutation } from '@/sync';
import { canCreateIn, editableContact, readableContact } from './access';
import { mutate, type MutationContext } from './context';
import { mutation, patch, put, remove } from './define';
import { fail } from './errors';
import { phoneParts } from '@/phone/parts';
import { checkFieldValue, type FieldValue } from './fields';

export interface NewChannel {
  /** Client-generated row id; one is generated when omitted. */
  id?: string;
  value: string;
  label?: string;
}

export interface NewContact {
  id?: string;
  poolId: string;
  fullName: string;
  /** The short line shown under the name (§3.1). */
  about?: string;
  /** Defaults to this account (§3.1). */
  assigneeId?: string;
  address?: string;
  source?: 'manual' | 'imported';
  sourceRef?: string | null;
  levelId?: string | null;
  phones?: NewChannel[];
  emails?: NewChannel[];
  tags?: string[];
  fields?: { fieldId: string; value: FieldValue | null }[];
}

export interface ContactChanges {
  fullName?: string;
  about?: string;
  address?: string;
  sourceRef?: string;
}

const blank = (s: string | null | undefined) => (s ?? '').trim().length === 0;

const tagsOf = (tags: readonly string[]) => [...new Set(tags.map((t) => t.trim()).filter((t) => t.length > 0))];

async function checkLevel(tx: LocalDbOps, orgId: string, levelId: string | null | undefined) {
  if (!levelId) return;
  const rows = await tx.query('SELECT 1 FROM levels WHERE id = ? AND org_id = ?', [levelId, orgId]);
  if (rows.length === 0) fail('invalid_level');
}

async function activePool(tx: LocalDbOps, poolId: string): Promise<string> {
  const [p] = await tx.query<{ org_id: string; archived: number }>('SELECT org_id, archived FROM pools WHERE id = ?', [
    poolId,
  ]);
  if (!p || !(await canCreateIn(tx, poolId))) fail('forbidden');
  if (p.archived) fail('pool_archived');
  return p.org_id;
}

const withIds = (items: readonly NewChannel[] = []) => {
  if (items.some((i) => blank(i.value))) fail('invalid_value');
  return items.map((i) => ({ id: i.id ?? crypto.randomUUID(), value: i.value, label: i.label ?? '' }));
};

type Channel = ReturnType<typeof withIds>[number];

async function orgCountry(tx: LocalDbOps, orgId: string): Promise<string | null> {
  const [o] = await tx.query<{ default_country: string | null }>('SELECT default_country FROM orgs WHERE id = ?', [orgId]);
  return o?.default_country ?? null;
}

/** The derived columns of a phone row, computed as the server will (parity-tested, §3.8). */
function phoneColumns(value: string, country: string | null) {
  const p = phoneParts(value, country);
  return {
    normalised: p ? `+${p.countryCode}${p.national}` : null,
    country_code: p?.countryCode ?? null,
    national_number: p?.national ?? null,
  };
}

/**
 * Phones to add to a contact (§3.1): a number the contact already has (or repeated in the list)
 * is dropped, and one held by another contact of the org is refused, as the server does.
 */
async function freePhones(
  tx: LocalDbOps,
  orgId: string,
  contactId: string,
  items: readonly Channel[],
  removed: ReadonlySet<string> = new Set(),
) {
  const country = await orgCountry(tx, orgId);
  const own = await tx.query<{ id: string; normalised: string | null }>(
    'SELECT id, normalised FROM contact_phones WHERE contact_id = ?',
    [contactId],
  );
  const seen = new Set(own.filter((r) => !removed.has(r.id) && r.normalised !== null).map((r) => r.normalised));
  const out: (Channel & ReturnType<typeof phoneColumns>)[] = [];
  for (const item of items) {
    const cols = phoneColumns(item.value, country);
    if (cols.normalised !== null) {
      if (seen.has(cols.normalised)) continue;
      seen.add(cols.normalised);
      const taken = await tx.query(
        'SELECT 1 FROM contact_phones WHERE org_id = ? AND normalised = ? AND contact_id <> ? LIMIT 1',
        [orgId, cols.normalised, contactId],
      );
      if (taken.length > 0) fail('duplicate_phone');
    }
    out.push({ ...item, ...cols });
  }
  return out;
}

/** Creates a contact with its first pool, phones, emails, tags and field values (§3.4). Returns its id. */
export function createContact(ctx: MutationContext, input: NewContact): Promise<string> {
  return mutate(ctx, async (tx) => {
    const id = input.id ?? crypto.randomUUID();
    const org = await activePool(tx, input.poolId);
    if (blank(input.fullName)) fail('invalid_value');
    await checkLevel(tx, org, input.levelId);
    const phones = await freePhones(tx, org, id, withIds(input.phones));
    const emails = withIds(input.emails);
    const tags = tagsOf(input.tags ?? []);
    const fields = input.fields ?? [];
    for (const f of fields) await checkFieldValue(tx, org, f.fieldId, f.value);
    const about = (input.about ?? '').trim();
    const assignee = input.assigneeId ?? ctx.userId;

    const m = mutation(
      'create_contact',
      { org, contact: id },
      {
        p_id: id,
        p_pool_id: input.poolId,
        p_full_name: input.fullName,
        p_address: input.address ?? '',
        p_source: input.source ?? 'manual',
        p_source_ref: input.sourceRef ?? undefined,
        p_level_id: input.levelId ?? undefined,
        p_phones: phones.map(({ id, value, label }) => ({ id, value, label })),
        p_emails: emails,
        p_tags: tags,
        p_fields: fields.map((f) => ({ field_id: f.fieldId, value: f.value })),
        p_about: about,
        p_assignee_id: assignee,
      },
      [
        put('contacts', [id], {
          id,
          org_id: org,
          full_name: input.fullName,
          about,
          assignee_id: assignee,
          address: input.address ?? '',
          level_id: input.levelId ?? null,
          source: input.source ?? 'manual',
          source_ref: input.sourceRef ?? null,
          archived: false,
        }),
        put('contact_pools', [id, input.poolId], { contact_id: id, pool_id: input.poolId, org_id: org }),
        ...phones.map((c, position) => put('contact_phones', [c.id], { ...c, contact_id: id, org_id: org, position })),
        ...emails.map((c, position) =>
          put('contact_emails', [c.id], { ...c, contact_id: id, org_id: org, position, normalised: null }),
        ),
        ...tags.map((tag) => put('contact_tags', [id, tag], { contact_id: id, org_id: org, tag })),
        ...fields
          .filter((f) => f.value !== null)
          .map((f) =>
            put('contact_field_values', [id, f.fieldId], { contact_id: id, field_id: f.fieldId, org_id: org, value: f.value }),
          ),
      ],
    );
    return { result: id, mutations: [m] };
  });
}

const standardValues = (c: ContactChanges) => ({
  ...(c.fullName !== undefined && { full_name: c.fullName }),
  ...(c.about !== undefined && { about: c.about.trim() }),
  ...(c.address !== undefined && { address: c.address }),
  ...(c.sourceRef !== undefined && { source_ref: c.sourceRef }),
});

const standardArgs = (contactId: string, c: ContactChanges) => ({
  p_contact_id: contactId,
  p_full_name: c.fullName,
  p_about: c.about?.trim(),
  p_address: c.address,
  p_source_ref: c.sourceRef,
});

/** Edits standard fields; omitted fields stay as they are. */
export function updateContact(ctx: MutationContext, contactId: string, changes: ContactChanges): Promise<void> {
  return mutate(ctx, async (tx) => {
    const a = await editableContact(tx, contactId);
    if (changes.fullName !== undefined && blank(changes.fullName)) fail('invalid_value');
    const values = standardValues(changes);
    if (Object.keys(values).length === 0) return { result: undefined, mutations: [] };
    const m = mutation('update_contact', { org: a.orgId, contact: contactId }, standardArgs(contactId, changes), [
      patch('contacts', [contactId], values),
    ]);
    return { result: undefined, mutations: [m] };
  });
}

export function setContactLevel(ctx: MutationContext, contactId: string, levelId: string | null): Promise<void> {
  return mutate(ctx, async (tx) => {
    const a = await editableContact(tx, contactId);
    await checkLevel(tx, a.orgId, levelId);
    const m = mutation(
      'set_contact_level',
      { org: a.orgId, contact: contactId },
      { p_contact_id: contactId, p_level_id: levelId },
      [patch('contacts', [contactId], { level_id: levelId })],
    );
    return { result: undefined, mutations: [m] };
  });
}

/** Sets one custom field value; null clears it (§4.1). */
export function setContactFieldValue(
  ctx: MutationContext,
  contactId: string,
  fieldId: string,
  value: FieldValue | null,
): Promise<void> {
  return mutate(ctx, async (tx) => {
    const a = await editableContact(tx, contactId);
    await checkFieldValue(tx, a.orgId, fieldId, value);
    const key = [contactId, fieldId];
    const m = mutation(
      'set_contact_field_value',
      { org: a.orgId, contact: contactId },
      { p_contact_id: contactId, p_field_id: fieldId, p_value: value },
      [
        value === null
          ? remove('contact_field_values', key)
          : put('contact_field_values', key, { contact_id: contactId, field_id: fieldId, org_id: a.orgId, value }),
      ],
    );
    return { result: undefined, mutations: [m] };
  });
}

export function addContactToPool(ctx: MutationContext, contactId: string, poolId: string): Promise<void> {
  return mutate(ctx, async (tx) => {
    const a = await editableContact(tx, contactId);
    const org = await activePool(tx, poolId);
    if (org !== a.orgId) fail('forbidden');
    if (a.pools.includes(poolId)) return { result: undefined, mutations: [] };
    const m = mutation(
      'add_contact_to_pool',
      { org: a.orgId, contact: contactId },
      { p_contact_id: contactId, p_pool_id: poolId },
      [put('contact_pools', [contactId, poolId], { contact_id: contactId, pool_id: poolId, org_id: a.orgId })],
    );
    return { result: undefined, mutations: [m] };
  });
}

/** Removes a contact from a pool; never from its last one (§3.2, archive instead). */
export function removeContactFromPool(ctx: MutationContext, contactId: string, poolId: string): Promise<void> {
  return mutate(ctx, async (tx) => {
    const a = await editableContact(tx, contactId);
    if (!(await canCreateIn(tx, poolId))) fail('forbidden');
    if (!a.pools.includes(poolId)) return { result: undefined, mutations: [] };
    if (a.pools.length <= 1) fail('last_pool');
    const m = mutation(
      'remove_contact_from_pool',
      { org: a.orgId, contact: contactId },
      { p_contact_id: contactId, p_pool_id: poolId },
      [remove('contact_pools', [contactId, poolId])],
    );
    return { result: undefined, mutations: [m] };
  });
}

/** Sets or clears the contact's assignee (§3.1); the server checks they can read the contact. */
export function setContactAssignee(ctx: MutationContext, contactId: string, assigneeId: string | null): Promise<void> {
  return mutate(ctx, async (tx) => {
    const a = await editableContact(tx, contactId);
    const m = mutation(
      'set_contact_assignee',
      { org: a.orgId, contact: contactId },
      { p_contact_id: contactId, p_assignee_id: assigneeId },
      [patch('contacts', [contactId], { assignee_id: assigneeId })],
    );
    return { result: undefined, mutations: [m] };
  });
}

/** Archives or restores a contact (§3.3). */
export function setContactArchived(ctx: MutationContext, contactId: string, archived: boolean): Promise<void> {
  return mutate(ctx, async (tx) => {
    const a = await readableContact(tx, contactId);
    if (!a.canEdit) fail('forbidden');
    if (a.archived === archived) return { result: undefined, mutations: [] };
    const m = mutation(
      'set_contact_archived',
      { org: a.orgId, contact: contactId },
      { p_contact_id: contactId, p_archived: archived },
      // The archive time is the server's; a restore clears it.
      [patch('contacts', [contactId], archived ? { archived } : { archived, archived_at: null })],
    );
    return { result: undefined, mutations: [m] };
  });
}

/** A whole edit form (§4.3): omitted parts stay as they are. */
export interface ContactEdit extends ContactChanges {
  /** Undefined leaves the level; null clears it. */
  levelId?: string | null;
  removePhones?: string[];
  addPhones?: NewChannel[];
  removeEmails?: string[];
  addEmails?: NewChannel[];
  removeTags?: string[];
  addTags?: string[];
  fields?: { fieldId: string; value: FieldValue | null }[];
}

/**
 * Saves an edit form in one local transaction, so a refused precheck writes nothing. Each change
 * is its own queued mutation in this order: standard fields, level, phone and email removals then
 * additions (an edited number is removed and added again), tags, field values.
 */
export function editContact(ctx: MutationContext, contactId: string, edit: ContactEdit): Promise<void> {
  return mutate(ctx, async (tx) => {
    const a = await editableContact(tx, contactId);
    if (edit.fullName !== undefined && blank(edit.fullName)) fail('invalid_value');
    if (edit.levelId !== undefined) await checkLevel(tx, a.orgId, edit.levelId);
    const fields = edit.fields ?? [];
    for (const f of fields) await checkFieldValue(tx, a.orgId, f.fieldId, f.value);
    const target = { org: a.orgId, contact: contactId };
    const mutations: NewMutation[] = [];

    const values = standardValues(edit);
    if (Object.keys(values).length > 0) {
      mutations.push(mutation('update_contact', target, standardArgs(contactId, edit), [patch('contacts', [contactId], values)]));
    }
    if (edit.levelId !== undefined) {
      mutations.push(
        mutation('set_contact_level', target, { p_contact_id: contactId, p_level_id: edit.levelId }, [
          patch('contacts', [contactId], { level_id: edit.levelId }),
        ]),
      );
    }

    const channels = async (
      table: ChannelTable,
      types: ['remove_contact_phone' | 'remove_contact_email', 'add_contact_phone' | 'add_contact_email'],
      removeIds: readonly string[] = [],
      additions: readonly NewChannel[] = [],
    ) => {
      const rows = await tx.query<{ id: string; position: number }>(`SELECT id, position FROM ${table} WHERE contact_id = ?`, [
        contactId,
      ]);
      const removed = new Set(removeIds.filter((id) => rows.some((r) => r.id === id)));
      for (const id of removed) mutations.push(mutation(types[0], target, { p_id: id }, [remove(table, [id])]));
      // Same rule as the server: each addition goes after the last remaining position.
      let next = rows.filter((r) => !removed.has(r.id)).reduce((n, r) => Math.max(n, r.position + 1), 0);
      const items =
        table === 'contact_phones'
          ? await freePhones(tx, a.orgId, contactId, withIds(additions), removed)
          : withIds(additions).map((c) => ({ ...c, normalised: null }));
      for (const c of items) {
        mutations.push(
          mutation(types[1], target, { p_id: c.id, p_contact_id: contactId, p_value: c.value, p_label: c.label }, [
            put(table, [c.id], { ...c, contact_id: contactId, org_id: a.orgId, position: next++ }),
          ]),
        );
      }
    };
    await channels('contact_phones', ['remove_contact_phone', 'add_contact_phone'], edit.removePhones, edit.addPhones);
    await channels('contact_emails', ['remove_contact_email', 'add_contact_email'], edit.removeEmails, edit.addEmails);

    const held = new Set(
      (await tx.query<{ tag: string }>('SELECT tag FROM contact_tags WHERE contact_id = ?', [contactId])).map((t) => t.tag),
    );
    for (const t of tagsOf(edit.removeTags ?? []).filter((t) => held.has(t))) {
      held.delete(t);
      mutations.push(
        mutation('remove_contact_tag', target, { p_contact_id: contactId, p_tag: t }, [remove('contact_tags', [contactId, t])]),
      );
    }
    for (const t of tagsOf(edit.addTags ?? []).filter((t) => !held.has(t))) {
      mutations.push(
        mutation('add_contact_tag', target, { p_contact_id: contactId, p_tag: t }, [
          put('contact_tags', [contactId, t], { contact_id: contactId, org_id: a.orgId, tag: t }),
        ]),
      );
    }

    for (const f of fields) {
      const key = [contactId, f.fieldId];
      mutations.push(
        mutation('set_contact_field_value', target, { p_contact_id: contactId, p_field_id: f.fieldId, p_value: f.value }, [
          f.value === null
            ? remove('contact_field_values', key)
            : put('contact_field_values', key, { contact_id: contactId, field_id: f.fieldId, org_id: a.orgId, value: f.value }),
        ]),
      );
    }
    return { result: undefined, mutations };
  });
}

type ChannelTable = 'contact_phones' | 'contact_emails';

function addChannel(table: ChannelTable, type: 'add_contact_phone' | 'add_contact_email') {
  return (ctx: MutationContext, contactId: string, item: NewChannel): Promise<string> =>
    mutate(ctx, async (tx) => {
      const a = await editableContact(tx, contactId);
      const [typed] = withIds([item]);
      if (!typed) fail('invalid_value');
      const [c] =
        table === 'contact_phones'
          ? await freePhones(tx, a.orgId, contactId, [typed])
          : [{ ...typed, normalised: null }];
      // The contact already has this number: nothing to add.
      if (!c) return { result: typed.id, mutations: [] };
      // Same rule as the server: appended after the current last position.
      const [p] = await tx.query<{ n: number }>(
        `SELECT coalesce(max(position) + 1, 0) AS n FROM ${table} WHERE contact_id = ?`,
        [contactId],
      );
      const m = mutation(
        type,
        { org: a.orgId, contact: contactId },
        { p_id: c.id, p_contact_id: contactId, p_value: c.value, p_label: c.label },
        [
          put(table, [c.id], { ...c, contact_id: contactId, org_id: a.orgId, position: p?.n ?? 0 }),
        ],
      );
      return { result: c.id, mutations: [m] };
    });
}

function removeChannel(table: ChannelTable, type: 'remove_contact_phone' | 'remove_contact_email') {
  return (ctx: MutationContext, id: string): Promise<void> =>
    mutate(ctx, async (tx) => {
      const [row] = await tx.query<{ contact_id: string }>(`SELECT contact_id FROM ${table} WHERE id = ?`, [id]);
      if (!row) return { result: undefined, mutations: [] };
      const a = await editableContact(tx, row.contact_id);
      const m = mutation(type, { org: a.orgId, contact: row.contact_id }, { p_id: id }, [remove(table, [id])]);
      return { result: undefined, mutations: [m] };
    });
}

/** Adds a phone (stored as its own row, so concurrent additions all survive, §8.3). Returns its id. */
export const addContactPhone = addChannel('contact_phones', 'add_contact_phone');
export const removeContactPhone = removeChannel('contact_phones', 'remove_contact_phone');
export const addContactEmail = addChannel('contact_emails', 'add_contact_email');
export const removeContactEmail = removeChannel('contact_emails', 'remove_contact_email');

export function addContactTag(ctx: MutationContext, contactId: string, tag: string): Promise<void> {
  return mutate(ctx, async (tx) => {
    const a = await editableContact(tx, contactId);
    const t = tag.trim();
    if (!t) fail('invalid_value');
    const m = mutation(
      'add_contact_tag',
      { org: a.orgId, contact: contactId },
      { p_contact_id: contactId, p_tag: t },
      [put('contact_tags', [contactId, t], { contact_id: contactId, org_id: a.orgId, tag: t })],
    );
    return { result: undefined, mutations: [m] };
  });
}

export function removeContactTag(ctx: MutationContext, contactId: string, tag: string): Promise<void> {
  return mutate(ctx, async (tx) => {
    const a = await editableContact(tx, contactId);
    const t = tag.trim();
    const m = mutation(
      'remove_contact_tag',
      { org: a.orgId, contact: contactId },
      { p_contact_id: contactId, p_tag: t },
      [remove('contact_tags', [contactId, t])],
    );
    return { result: undefined, mutations: [m] };
  });
}
