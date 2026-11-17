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
};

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

/** The condition for "field has this value", by field type (§4.1). Empty value = has any value. */
function fieldCondition(type: string, raw: string): { sql: string; value?: SqlValue } {
  const value = raw.trim();
  if (!value) return { sql: fieldValueOf(HAS_VALUE('v')) };
  switch (type) {
    case 'boolean':
      return value === 'true'
        ? { sql: fieldValueOf("v.value = 'true'") }
        : { sql: `NOT ${fieldValueOf("v.value = 'true'")}` };
    case 'multi_select':
      return { sql: fieldValueOf('EXISTS (SELECT 1 FROM json_each(v.value) o WHERE o.value = :value)'), value };
    case 'number': {
      const n = Number(value);
      return Number.isFinite(n) ? { sql: fieldValueOf("json_extract(v.value, '$') = :value"), value: n } : { sql: '0' };
    }
    case 'select':
    case 'date':
      return { sql: fieldValueOf("json_extract(v.value, '$') = :value"), value };
    default:
      return { sql: fieldValueOf("instr(lower(json_extract(v.value, '$')), :value) > 0"), value: value.toLowerCase() };
  }
}

/**
 * The contact list of one org (§3.6): non-archived contacts, optionally of one pool, matching
 * the search text and every set filter. Ordered by name, or by search rank while searching.
 */
export async function listContacts(db: LocalDbOps, scope: ListScope, filter: ContactFilter): Promise<ContactListRow[]> {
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
  if (filter.level === NO_LEVEL) {
    where.push('c.level_id IS NULL');
  } else if (filter.level) {
    where.push('c.level_id = :level');
    params[':level'] = filter.level;
  }
  if (filter.tag) {
    where.push('EXISTS (SELECT 1 FROM contact_tags tg WHERE tg.contact_id = c.id AND tg.tag = :tag)');
    params[':tag'] = filter.tag;
  }
  if (filter.flag) {
    where.push(
      "EXISTS (SELECT 1 FROM contact_field_values fv WHERE fv.contact_id = c.id AND fv.field_id = :flag AND fv.value = 'true')",
    );
    params[':flag'] = filter.flag;
  }
  if (filter.group) {
    where.push(`EXISTS (SELECT 1 FROM field_group_members gm
      JOIN field_definitions f ON f.id = gm.field_id AND f.archived = 0
      JOIN contact_field_values gv ON gv.contact_id = c.id AND gv.field_id = gm.field_id
      WHERE gm.group_id = :group AND ${HAS_VALUE('gv')})`);
    params[':group'] = filter.group;
  }
  if (filter.field) {
    const [def] = await db.query<{ type: string }>('SELECT type FROM field_definitions WHERE id = ? AND org_id = ?', [
      filter.field.id,
      scope.orgId,
    ]);
    if (!def) return [];
    const cond = fieldCondition(def.type, filter.field.value);
    where.push(cond.sql);
    if (cond.sql.includes(':field')) params[':field'] = filter.field.id;
    if (cond.value !== undefined) params[':value'] = cond.value;
  }

  return db.query<ContactListRow>(
    `SELECT c.id, c.full_name, coalesce(c.about, '') AS about, l.name AS level_name, ${firstPhone('value')} AS phone,
       ${firstPhone('normalised')} AS phone_normalised, ${LAST_CONTACTED} AS last_contacted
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
