import type { LocalDbOps } from '@/db/local';
import { isOrgAdmin, orgRole } from './pools';
import type { FieldType } from './settingsApi';

/** The custom field types (§4.1), in the order the new-field form offers them. */
export const FIELD_TYPES: readonly { type: FieldType; label: string }[] = [
  { type: 'text', label: 'Text' },
  { type: 'number', label: 'Number' },
  { type: 'date', label: 'Date' },
  { type: 'select', label: 'Select (one option)' },
  { type: 'multi_select', label: 'Multi-select (tags)' },
  { type: 'boolean', label: 'Yes / no (flag)' },
  { type: 'phone', label: 'Phone' },
  { type: 'email', label: 'Email' },
  { type: 'url', label: 'Link' },
];

export const fieldTypeLabel = (type: string): string => FIELD_TYPES.find((t) => t.type === type)?.label ?? type;

export const hasOptions = (type: string): boolean => type === 'select' || type === 'multi_select';

export interface SettingsOption {
  id: string;
  label: string;
  archived: boolean;
}

export interface FieldEntry {
  id: string;
  name: string;
  type: FieldType;
  archived: boolean;
  /** Options in order, archived ones included (stored values may name them). */
  options: SettingsOption[];
  /** Names of the groups the field is in. */
  groups: string[];
}

export interface FieldList {
  /** Org owners and admins manage fields, groups and levels; other members read them (§2.4). */
  manage: boolean;
  /** Live fields first, then archived ones, each in field order. */
  fields: FieldEntry[];
}

type Flag = { archived: number };

/** The org's custom fields with their options and groups. */
export async function loadFields(db: LocalDbOps, orgId: string, userId: string): Promise<FieldList> {
  const [role, fields, options, groups] = await Promise.all([
    orgRole(db, orgId, userId),
    db.query<Omit<FieldEntry, 'archived' | 'options' | 'groups'> & Flag>(
      `SELECT id, name, type, archived FROM field_definitions WHERE org_id = ?
       ORDER BY archived, position, name COLLATE NOCASE, id`,
      [orgId],
    ),
    db.query<{ id: string; field_id: string; label: string } & Flag>(
      'SELECT id, field_id, label, archived FROM field_options WHERE org_id = ? ORDER BY position, label COLLATE NOCASE, id',
      [orgId],
    ),
    db.query<{ field_id: string; name: string }>(
      `SELECT m.field_id, g.name FROM field_group_members m JOIN field_groups g ON g.id = m.group_id
       WHERE m.org_id = ? ORDER BY g.name COLLATE NOCASE, g.id`,
      [orgId],
    ),
  ]);
  return {
    manage: isOrgAdmin(role),
    fields: fields.map((f) => ({
      ...f,
      archived: f.archived === 1,
      options: options.filter((o) => o.field_id === f.id).map((o) => ({ id: o.id, label: o.label, archived: o.archived === 1 })),
      groups: groups.filter((g) => g.field_id === f.id).map((g) => g.name),
    })),
  };
}

/** One field, or null when it is not on this device. */
export async function loadField(db: LocalDbOps, fieldId: string, userId: string): Promise<{ manage: boolean; field: FieldEntry } | null> {
  const [row] = await db.query<{ org_id: string }>('SELECT org_id FROM field_definitions WHERE id = ?', [fieldId]);
  if (!row) return null;
  const list = await loadFields(db, row.org_id, userId);
  const field = list.fields.find((f) => f.id === fieldId);
  return field ? { manage: list.manage, field } : null;
}

/** Option labels typed one per line: trimmed, blanks dropped, repeats (any case) kept once. */
export function parseOptionLabels(text: string): string[] {
  const seen = new Set<string>();
  const labels: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const label = line.trim();
    if (!label || seen.has(label.toLowerCase())) continue;
    seen.add(label.toLowerCase());
    labels.push(label);
  }
  return labels;
}

/** Whether another option of the field already has this label (any case). */
export function labelTaken(options: readonly SettingsOption[], label: string, exceptId?: string): boolean {
  const l = label.trim().toLowerCase();
  return options.some((o) => o.id !== exceptId && o.label.trim().toLowerCase() === l);
}

export interface GroupEntry {
  id: string;
  name: string;
  /** Field ids in field order, archived fields included. */
  fieldIds: string[];
}

export interface GroupList {
  manage: boolean;
  groups: GroupEntry[];
  /** Every field of the org in field order, to choose a group's fields from. */
  fields: { id: string; name: string; type: FieldType; archived: boolean }[];
}

/** The org's field groups (§4.2) by name. */
export async function loadGroups(db: LocalDbOps, orgId: string, userId: string): Promise<GroupList> {
  const [role, groups, members, fields] = await Promise.all([
    orgRole(db, orgId, userId),
    db.query<{ id: string; name: string }>('SELECT id, name FROM field_groups WHERE org_id = ? ORDER BY name COLLATE NOCASE, id', [orgId]),
    db.query<{ group_id: string; field_id: string }>(
      `SELECT m.group_id, m.field_id FROM field_group_members m JOIN field_definitions f ON f.id = m.field_id
       WHERE m.org_id = ? ORDER BY f.position, f.name COLLATE NOCASE, f.id`,
      [orgId],
    ),
    db.query<{ id: string; name: string; type: FieldType } & Flag>(
      'SELECT id, name, type, archived FROM field_definitions WHERE org_id = ? ORDER BY position, name COLLATE NOCASE, id',
      [orgId],
    ),
  ]);
  return {
    manage: isOrgAdmin(role),
    groups: groups.map((g) => ({ ...g, fieldIds: members.filter((m) => m.group_id === g.id).map((m) => m.field_id) })),
    fields: fields.map((f) => ({ ...f, archived: f.archived === 1 })),
  };
}

export interface LevelEntry {
  id: string;
  name: string;
  /** Contacts on this device at this level, archived ones included. */
  contacts: number;
}

export interface LevelList {
  manage: boolean;
  /** In the org's order (§6.6). */
  levels: LevelEntry[];
}

export async function loadLevelList(db: LocalDbOps, orgId: string, userId: string): Promise<LevelList> {
  const [role, levels] = await Promise.all([
    orgRole(db, orgId, userId),
    db.query<{ id: string; name: string; contacts: number }>(
      `SELECT l.id, l.name, (SELECT count(*) FROM contacts c WHERE c.level_id = l.id) AS contacts
       FROM levels l WHERE l.org_id = ? ORDER BY l.position, l.name, l.id`,
      [orgId],
    ),
  ]);
  return { manage: isOrgAdmin(role), levels };
}

/** The order after moving one id up (-1) or down (+1); unchanged at either end. */
export function moveInOrder(ids: readonly string[], id: string, delta: -1 | 1): string[] {
  const from = ids.indexOf(id);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= ids.length) return [...ids];
  const next = [...ids];
  [next[from], next[to]] = [next[to]!, next[from]!];
  return next;
}
