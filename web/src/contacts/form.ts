import type { LocalDbOps } from '@/db/local';
import type { ContactEdit, FieldValue, NewContact } from '@/mutations';

export interface FormOption {
  id: string;
  label: string;
  archived: boolean;
}

export interface FormField {
  id: string;
  name: string;
  type: string;
  /** Select and multi-select options in order, archived ones included (a stored value may name one). */
  options: FormOption[];
}

export interface FormGroup {
  id: string;
  name: string;
  fieldIds: string[];
}

/** What the add and edit form offers in one org (§4.3). */
export interface FormSchema {
  orgId: string;
  /** The org's default country, preselected for new phone numbers (§3.8). */
  country: string | null;
  /** Live custom fields in field order; archived fields are hidden (§4.1). */
  fields: FormField[];
  groups: FormGroup[];
  levels: { id: string; name: string }[];
  /** Active pools where this account may create contacts (UX only, §7.1). */
  pools: { id: string; name: string }[];
}

export interface ChannelDraft {
  /** Stable React key; also the new row's client id once saved. */
  key: string;
  /** The stored row's id, null for a row added in the form. */
  id: string | null;
  value: string;
  label: string;
}

export interface ContactDraft {
  fullName: string;
  /** The short line under the name (§3.1). */
  about: string;
  address: string;
  levelId: string | null;
  /** The first pool of a new contact; unused when editing. */
  poolId: string | null;
  phones: ChannelDraft[];
  emails: ChannelDraft[];
  tags: string[];
  /** Custom values by field id, in their stored form. */
  fields: Record<string, FieldValue | null>;
}

export async function loadFormSchema(db: LocalDbOps, orgId: string): Promise<FormSchema> {
  const [org] = await db.query<{ default_country: string | null }>('SELECT default_country FROM orgs WHERE id = ?', [orgId]);
  const [fields, options, groups, members, levels, pools] = await Promise.all([
    db.query<{ id: string; name: string; type: string }>(
      'SELECT id, name, type FROM field_definitions WHERE org_id = ? AND archived = 0 ORDER BY position, name COLLATE NOCASE, id',
      [orgId],
    ),
    db.query<{ id: string; field_id: string; label: string; archived: number }>(
      'SELECT id, field_id, label, archived FROM field_options WHERE org_id = ? ORDER BY position, label COLLATE NOCASE, id',
      [orgId],
    ),
    db.query<{ id: string; name: string }>('SELECT id, name FROM field_groups WHERE org_id = ? ORDER BY name COLLATE NOCASE, id', [
      orgId,
    ]),
    db.query<{ group_id: string; field_id: string }>('SELECT group_id, field_id FROM field_group_members WHERE org_id = ?', [orgId]),
    db.query<{ id: string; name: string }>('SELECT id, name FROM levels WHERE org_id = ? ORDER BY position, name COLLATE NOCASE', [orgId]),
    db.query<{ id: string; name: string }>(
      `SELECT p.id, p.name FROM pools p JOIN my_pool_roles r ON r.pool_id = p.id
       WHERE p.org_id = ? AND p.archived = 0 AND r.role IN ('editor', 'admin')
       ORDER BY p.name COLLATE NOCASE, p.id`,
      [orgId],
    ),
  ]);
  const live = new Set(fields.map((f) => f.id));
  return {
    orgId,
    country: org?.default_country ?? null,
    fields: fields.map((f) => ({
      ...f,
      options: options
        .filter((o) => o.field_id === f.id)
        .map((o) => ({ id: o.id, label: o.label, archived: o.archived === 1 })),
    })),
    groups: groups.map((g) => ({
      ...g,
      fieldIds: members.filter((m) => m.group_id === g.id && live.has(m.field_id)).map((m) => m.field_id),
    })),
    levels,
    pools,
  };
}

export const newChannel = (): ChannelDraft => ({ key: crypto.randomUUID(), id: null, value: '', label: '' });

export function emptyDraft(poolId: string | null): ContactDraft {
  return { fullName: '', about: '', address: '', levelId: null, poolId, phones: [], emails: [], tags: [], fields: {} };
}

function parse(json: string): FieldValue | null {
  try {
    const v: unknown = JSON.parse(json);
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return v;
    if (Array.isArray(v)) return v.filter((x): x is string => typeof x === 'string');
    return null;
  } catch {
    return null;
  }
}

export interface EditableContact {
  id: string;
  orgId: string;
  photoPath: string | null;
  archived: boolean;
  draft: ContactDraft;
}

/** A held contact as a form draft; null when this account does not hold it. */
export async function loadContactDraft(db: LocalDbOps, contactId: string): Promise<EditableContact | null> {
  const [c] = await db.query<{
    org_id: string;
    full_name: string;
    about: string;
    address: string;
    level_id: string | null;
    photo_path: string | null;
    archived: number;
  }>("SELECT org_id, full_name, coalesce(about, '') AS about, address, level_id, photo_path, archived FROM contacts WHERE id = ?", [contactId]);
  if (!c) return null;
  const channels = (table: 'contact_phones' | 'contact_emails') =>
    db.query<{ id: string; value: string; label: string }>(`SELECT id, value, label FROM ${table} WHERE contact_id = ? ORDER BY position, id`, [
      contactId,
    ]);
  const [phones, emails, tags, values] = await Promise.all([
    channels('contact_phones'),
    channels('contact_emails'),
    db.query<{ tag: string }>('SELECT tag FROM contact_tags WHERE contact_id = ? ORDER BY tag COLLATE NOCASE', [contactId]),
    db.query<{ field_id: string; value: string }>('SELECT field_id, value FROM contact_field_values WHERE contact_id = ?', [contactId]),
  ]);
  const asDraft = (r: { id: string; value: string; label: string }): ChannelDraft => ({ key: r.id, ...r });
  return {
    id: contactId,
    orgId: c.org_id,
    photoPath: c.photo_path,
    archived: c.archived === 1,
    draft: {
      fullName: c.full_name,
      about: c.about,
      address: c.address,
      levelId: c.level_id,
      poolId: null,
      phones: phones.map(asDraft),
      emails: emails.map(asDraft),
      tags: tags.map((t) => t.tag),
      fields: Object.fromEntries(values.map((v) => [v.field_id, parse(v.value)])),
    },
  };
}

/** The same rule as `HAS_VALUE`: empty text, an empty multi-select and an off flag are no value. */
export function hasValue(v: FieldValue | null | undefined): boolean {
  if (v === null || v === undefined || v === false) return false;
  if (typeof v === 'string') return v.trim() !== '';
  if (Array.isArray(v)) return v.length > 0;
  return true;
}

/**
 * The custom fields the form shows (§4.3). A search covers every live field. Otherwise the
 * fields of the chosen group chips (union, in field order), fields in no group, and any field
 * that holds a value, so nothing entered or stored is hidden by the chips. An org without groups
 * shows every field.
 */
export function visibleFields(
  schema: FormSchema,
  opts: { groups: readonly string[]; search: string; values: ContactDraft['fields'] },
): FormField[] {
  const text = opts.search.trim().toLocaleLowerCase();
  if (text) return schema.fields.filter((f) => f.name.toLocaleLowerCase().includes(text));
  if (schema.groups.length === 0) return schema.fields;
  const chosen = new Set(schema.groups.filter((g) => opts.groups.includes(g.id)).flatMap((g) => g.fieldIds));
  const grouped = new Set(schema.groups.flatMap((g) => g.fieldIds));
  return schema.fields.filter((f) => !grouped.has(f.id) || chosen.has(f.id) || hasValue(opts.values[f.id]));
}

export interface FieldSections {
  /** Fields in no group, shown with the standard fields. */
  general: FormField[];
  /** Then each group with fields to show, in group order; a field in several groups shows once. */
  groups: { group: FormGroup; fields: FormField[] }[];
}

/** `visibleFields`, laid out as general fields first and then group by group. */
export function fieldSections(
  schema: FormSchema,
  opts: { groups: readonly string[]; search: string; values: ContactDraft['fields'] },
): FieldSections {
  const shown = visibleFields(schema, opts);
  const placed = new Set<string>();
  const grouped = new Set(schema.groups.flatMap((g) => g.fieldIds));
  const general = shown.filter((f) => !grouped.has(f.id));
  const order = [...schema.groups].sort((a, b) => Number(opts.groups.includes(b.id)) - Number(opts.groups.includes(a.id)));
  const groups = order
    .map((group) => {
      const fields = shown.filter((f) => group.fieldIds.includes(f.id) && !placed.has(f.id));
      for (const f of fields) placed.add(f.id);
      return { group, fields };
    })
    .filter((s) => s.fields.length > 0);
  return { general, groups };
}

const filled = (items: readonly ChannelDraft[]) =>
  items.map((c) => ({ ...c, value: c.value.trim(), label: c.label.trim() })).filter((c) => c.value !== '');

/** A stored value for the save: cleared inputs become null, multi-selects keep only live options. */
function storedValue(field: FormField, v: FieldValue | null | undefined): FieldValue | null {
  if (v === null || v === undefined) return null;
  if (field.type === 'multi_select' && Array.isArray(v)) {
    const live = v.filter((id) => field.options.some((o) => o.id === id && !o.archived));
    return live.length > 0 ? live : null;
  }
  if (typeof v === 'string') return v.trim() === '' ? null : v.trim();
  return v;
}

function sameValue(a: FieldValue | null | undefined, b: FieldValue | null | undefined): boolean {
  const norm = (v: FieldValue | null | undefined) => (Array.isArray(v) ? [...v].sort() : (v ?? null));
  return JSON.stringify(norm(a)) === JSON.stringify(norm(b));
}

/** The values the user set on a new contact; empty phone and email rows are left out. */
export function draftToNewContact(schema: FormSchema, draft: ContactDraft, id: string): NewContact {
  if (!draft.poolId) throw new Error('a new contact needs a pool');
  const fields = schema.fields
    .map((f) => ({ fieldId: f.id, value: storedValue(f, draft.fields[f.id]) }))
    .filter((f) => hasValue(f.value));
  return {
    id,
    poolId: draft.poolId,
    fullName: draft.fullName.trim(),
    about: draft.about.trim(),
    address: draft.address.trim(),
    levelId: draft.levelId,
    phones: filled(draft.phones).map((c) => ({ id: c.key, value: c.value, label: c.label })),
    emails: filled(draft.emails).map((c) => ({ id: c.key, value: c.value, label: c.label })),
    tags: draft.tags,
    fields,
  };
}

function channelEdit(before: readonly ChannelDraft[], after: readonly ChannelDraft[]) {
  const kept = new Map(filled(after).filter((c) => c.id !== null).map((c) => [c.id, c]));
  const remove: string[] = [];
  const add: { id: string; value: string; label: string }[] = [];
  for (const b of before) {
    const a = kept.get(b.id);
    // There is no edit for a phone or email row: a changed one is removed and added again.
    if (!a || a.value !== b.value || a.label !== b.label) remove.push(b.id!);
  }
  for (const a of filled(after)) {
    const b = a.id === null ? undefined : before.find((x) => x.id === a.id);
    if (!b || a.value !== b.value || a.label !== b.label) add.push({ id: a.id === null ? a.key : crypto.randomUUID(), value: a.value, label: a.label });
  }
  return { remove, add };
}

/**
 * Only what the user changed in the form, so remote edits that arrived meanwhile to anything
 * else are not overwritten (§8.3).
 */
export function draftToEdit(schema: FormSchema, before: ContactDraft, after: ContactDraft): ContactEdit {
  const edit: ContactEdit = {};
  if (after.fullName.trim() !== before.fullName) edit.fullName = after.fullName.trim();
  if (after.about.trim() !== before.about) edit.about = after.about.trim();
  if (after.address.trim() !== before.address) edit.address = after.address.trim();
  if (after.levelId !== before.levelId) edit.levelId = after.levelId;
  const phones = channelEdit(before.phones, after.phones);
  if (phones.remove.length) edit.removePhones = phones.remove;
  if (phones.add.length) edit.addPhones = phones.add;
  const emails = channelEdit(before.emails, after.emails);
  if (emails.remove.length) edit.removeEmails = emails.remove;
  if (emails.add.length) edit.addEmails = emails.add;
  const removeTags = before.tags.filter((t) => !after.tags.includes(t));
  const addTags = after.tags.filter((t) => !before.tags.includes(t));
  if (removeTags.length) edit.removeTags = removeTags;
  if (addTags.length) edit.addTags = addTags;
  const fields = schema.fields
    .filter((f) => !sameValue(before.fields[f.id], after.fields[f.id]))
    .map((f) => ({ fieldId: f.id, value: storedValue(f, after.fields[f.id]) }))
    .filter((f) => !sameValue(f.value, before.fields[f.fieldId]));
  if (fields.length) edit.fields = fields;
  return edit;
}

export const isEmptyEdit = (edit: ContactEdit): boolean => Object.keys(edit).length === 0;

/** Splits typed tag text on commas; blanks dropped, duplicates kept once. */
export function addTags(tags: readonly string[], text: string): string[] {
  const out = [...tags];
  for (const t of text.split(',').map((x) => x.trim())) if (t && !out.includes(t)) out.push(t);
  return out;
}
