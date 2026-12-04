import type { LocalDbOps, SqlValue } from '@/db/local';
import { searchHits } from '@/db/schema';
import { NO_LEVEL, type ContactFilter } from './filter';

export type ContactListRow = {
  id: string;
  full_name: string;
  level_name: string | null;
  about: string;
  phone: string | null;
  /** E.164 form of that phone, for WhatsApp; null when it cannot be read. */
  phone_normalised: string | null;
  /** Time of the latest note or call; automatic events do not count (§6.2). Null: never. */
  last_contacted: string | null;
  level_id: string | null;
  assignee_id: string | null;
  /** UX only (§7.1): editor or admin in a pool holding the contact. */
  can_edit: number;
  /** With `extras.lastNote`: the latest note's text. */
  last_note?: string | null;
  /** With `extras.tags`: tags joined by a unit separator. */
  tag_list?: string | null;
  /** With `extras.fields`: a JSON object of stored values by field id. */
  field_json?: string | null;
};

/** What a row shows besides its name, fetched only when the list view asks for it. */
export interface ListExtras {
  lastNote?: boolean;
  tags?: boolean;
  fields?: readonly string[];
}

const LAST_NOTE = `(SELECT t.body FROM timeline_entries t
  WHERE t.contact_id = c.id AND t.kind = 'note' AND t.deleted_at IS NULL
  ORDER BY julianday(t.occurred_at) DESC LIMIT 1)`;

const CAN_EDIT = `EXISTS (SELECT 1 FROM contact_pools ep JOIN my_pool_roles er ON er.pool_id = ep.pool_id
  WHERE ep.contact_id = c.id AND er.role IN ('editor', 'admin'))`;

export interface ListScope {
  orgId: string;
  /** null = every pool of the org this account can read. */
  poolId: string | null;
  /** This account, for the "Mine" filter. */
  userId?: string;
}

/**
 * A stored custom value that counts as "a value" for filters and the detail view: cleared
 * values are deleted rows, and an empty text, empty multi-select or a flag that is off is
 * no value either.
 */
export const HAS_VALUE = (v: string) => `${v}.value NOT IN ('null', '""', '[]', 'false')`;

const LAST_CONTACTED = `(SELECT t.occurred_at FROM timeline_entries t
  WHERE t.contact_id = c.id AND t.kind IN ('note', 'call') AND t.deleted_at IS NULL
  ORDER BY julianday(t.occurred_at) DESC LIMIT 1)`;

const firstPhone = (col: string) =>
  `(SELECT p.${col} FROM contact_phones p WHERE p.contact_id = c.id ORDER BY p.position, p.id LIMIT 1)`;

const fieldValueOf = (cond: string) =>
  `EXISTS (SELECT 1 FROM contact_field_values v WHERE v.contact_id = c.id AND v.field_id = :field AND ${cond})`;

/** Binds each value as its own parameter (`:<prefix>0`, `:<prefix>1`, …) and returns the list for `IN (…)`. */
function bindAll(params: Record<string, SqlValue>, prefix: string, values: readonly SqlValue[]): string {
  return values
    .map((v, i) => {
      params[`:${prefix}${i}`] = v;
      return `:${prefix}${i}`;
    })
    .join(', ');
}

/**
 * The condition for "field holds any of these values", by field type (§4.1). No values: it has
 * any value. Text, number and date look for one value (the first).
 */
function fieldCondition(type: string, raw: readonly string[], params: Record<string, SqlValue>): string {
  const values = raw.map((v) => v.trim()).filter(Boolean);
  if (values.length === 0) return fieldValueOf(HAS_VALUE('v'));
  const first = values[0]!;
  switch (type) {
    case 'boolean': {
      const on = values.includes('true');
      const off = values.includes('false');
      if (on && off) return '1';
      return on ? fieldValueOf("v.value = 'true'") : `NOT ${fieldValueOf("v.value = 'true'")}`;
    }
    case 'multi_select':
      return fieldValueOf(`EXISTS (SELECT 1 FROM json_each(v.value) o WHERE o.value IN (${bindAll(params, 'fv', values)}))`);
    case 'select':
      return fieldValueOf(`json_extract(v.value, '$') IN (${bindAll(params, 'fv', values)})`);
    case 'number': {
      const n = Number(first);
      if (!Number.isFinite(n)) return '0';
      params[':fv0'] = n;
      return fieldValueOf("json_extract(v.value, '$') = :fv0");
    }
    case 'date':
      params[':fv0'] = first;
      return fieldValueOf("json_extract(v.value, '$') = :fv0");
    default:
      params[':fv0'] = first.toLowerCase();
      return fieldValueOf("instr(lower(json_extract(v.value, '$')), :fv0) > 0");
  }
}

/**
 * The contact list of one org (§3.6): non-archived contacts, optionally of one pool, matching
 * the search text and every set filter. Ordered by name, or by search rank while searching.
 */
export async function listContacts(
  db: LocalDbOps,
  scope: ListScope,
  filter: ContactFilter,
  extras: ListExtras = {},
): Promise<ContactListRow[]> {
  const where = ['c.org_id = :org', 'c.archived = 0'];
  const params: Record<string, SqlValue> = { ':org': scope.orgId };
  let from = 'contacts c';
  let order = 'c.full_name COLLATE NOCASE, c.id';

  if (filter.text.trim()) {
    const hits = searchHits(filter.text);
    if (!hits) return [];
    from = `(${hits.sql}) h JOIN contacts c ON c.rid = h.rid`;
    Object.assign(params, hits.params);
    order = `h.score, ${order}`;
  }
  if (scope.poolId) {
    where.push('EXISTS (SELECT 1 FROM contact_pools cp WHERE cp.contact_id = c.id AND cp.pool_id = :pool)');
    params[':pool'] = scope.poolId;
  }
  if (filter.mine) {
    where.push('c.assignee_id = :me');
    params[':me'] = scope.userId ?? '';
  }
  if (filter.level.length > 0) {
    const ids = filter.level.filter((l) => l !== NO_LEVEL);
    const any = [...(ids.length > 0 ? [`c.level_id IN (${bindAll(params, 'lv', ids)})`] : []), ...(filter.level.includes(NO_LEVEL) ? ['c.level_id IS NULL'] : [])];
    where.push(`(${any.join(' OR ')})`);
  }
  if (filter.tag.length > 0) {
    where.push(`EXISTS (SELECT 1 FROM contact_tags tg WHERE tg.contact_id = c.id AND tg.tag IN (${bindAll(params, 'tg', filter.tag)}))`);
  }
  if (filter.flag.length > 0) {
    where.push(
      `EXISTS (SELECT 1 FROM contact_field_values fv WHERE fv.contact_id = c.id AND fv.field_id IN (${bindAll(params, 'fl', filter.flag)}) AND fv.value = 'true')`,
    );
  }
  if (filter.group.length > 0) {
    where.push(`EXISTS (SELECT 1 FROM field_group_members gm
      JOIN field_definitions f ON f.id = gm.field_id AND f.archived = 0
      JOIN contact_field_values gv ON gv.contact_id = c.id AND gv.field_id = gm.field_id
      WHERE gm.group_id IN (${bindAll(params, 'gr', filter.group)}) AND ${HAS_VALUE('gv')})`);
  }
  if (filter.field) {
    const [def] = await db.query<{ type: string }>('SELECT type FROM field_definitions WHERE id = ? AND org_id = ?', [
      filter.field.id,
      scope.orgId,
    ]);
    if (!def) return [];
    const cond = fieldCondition(def.type, filter.field.values, params);
    where.push(cond);
    if (cond.includes(':field')) params[':field'] = filter.field.id;
  }

  const more: string[] = [];
  if (extras.lastNote) more.push(`${LAST_NOTE} AS last_note`);
  if (extras.tags) {
    more.push(`(SELECT group_concat(x.tag, char(31)) FROM (SELECT tag FROM contact_tags WHERE contact_id = c.id ORDER BY tag COLLATE NOCASE) x) AS tag_list`);
  }
  const fieldIds = extras.fields ?? [];
  if (fieldIds.length > 0) {
    const names = fieldIds.map((id, i) => {
      params[`:xf${i}`] = id;
      return `:xf${i}`;
    });
    more.push(`(SELECT json_group_object(xv.field_id, json(xv.value)) FROM contact_field_values xv
      WHERE xv.contact_id = c.id AND xv.field_id IN (${names.join(', ')})) AS field_json`);
  }

  return db.query<ContactListRow>(
    `SELECT c.id, c.full_name, coalesce(c.about, '') AS about, l.name AS level_name, ${firstPhone('value')} AS phone,
       ${firstPhone('normalised')} AS phone_normalised, ${LAST_CONTACTED} AS last_contacted,
       c.level_id, c.assignee_id, ${CAN_EDIT} AND c.archived = 0 AS can_edit${more.map((m) => `,\n       ${m}`).join('')}
     FROM ${from}
     LEFT JOIN levels l ON l.id = c.level_id
     WHERE ${where.join(' AND ')}
     ORDER BY ${order}`,
    params,
  );
}

export interface FieldChoice {
  id: string;
  name: string;
  type: string;
  options: { id: string; label: string }[];
}

export interface FilterChoices {
  levels: { id: string; name: string }[];
  tags: string[];
  /** Boolean fields (§4.4). */
  flags: { id: string; name: string }[];
  groups: { id: string; name: string }[];
  fields: FieldChoice[];
}

/** What the filters can offer in one org: its levels, tags in use, live fields and groups. */
export async function loadFilterChoices(db: LocalDbOps, orgId: string): Promise<FilterChoices> {
  const [levels, tags, fields, options, groups] = await Promise.all([
    db.query<{ id: string; name: string }>('SELECT id, name FROM levels WHERE org_id = ? ORDER BY position, name', [orgId]),
    db.query<{ tag: string }>(
      `SELECT DISTINCT t.tag FROM contact_tags t JOIN contacts c ON c.id = t.contact_id
       WHERE t.org_id = ? AND c.archived = 0 ORDER BY t.tag COLLATE NOCASE`,
      [orgId],
    ),
    db.query<{ id: string; name: string; type: string }>(
      'SELECT id, name, type FROM field_definitions WHERE org_id = ? AND archived = 0 ORDER BY position, name',
      [orgId],
    ),
    db.query<{ id: string; field_id: string; label: string }>(
      'SELECT id, field_id, label FROM field_options WHERE org_id = ? AND archived = 0 ORDER BY position, label',
      [orgId],
    ),
    db.query<{ id: string; name: string }>('SELECT id, name FROM field_groups WHERE org_id = ? ORDER BY name COLLATE NOCASE', [
      orgId,
    ]),
  ]);
  return {
    levels,
    tags: tags.map((t) => t.tag),
    flags: fields.filter((f) => f.type === 'boolean').map(({ id, name }) => ({ id, name })),
    groups,
    fields: fields.map((f) => ({
      ...f,
      options: options.filter((o) => o.field_id === f.id).map(({ id, label }) => ({ id, label })),
    })),
  };
}
