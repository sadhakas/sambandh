import type { LocalDbOps } from '@/db/local';
import { HAS_VALUE } from './list';
import { memberNames } from './people';

export type PoolRoleName = 'viewer' | 'editor' | 'admin';

export interface DetailPool {
  id: string;
  name: string;
  color: string;
  archived: boolean;
  /** This account's role on the pool; null when it reads the contact through another pool. */
  role: PoolRoleName | null;
  implicit: boolean;
}

export type DetailChannel = {
  id: string;
  value: string;
  label: string;
  /** Phones only: the E.164 form, null when the number cannot be read. */
  normalised?: string | null;
};

export interface DetailField {
  id: string;
  name: string;
  type: string;
  /** Display values: option labels for selects, the stored text otherwise (dates as YYYY-MM-DD). */
  values: string[];
}

export interface ContactDetail {
  id: string;
  orgId: string;
  orgName: string;
  /** The org's default country, for reading national phone numbers (§3.8, §5.2). */
  country: string | null;
  fullName: string;
  /** The short line under the name (§3.1). */
  about: string;
  /** Who looks after this contact (§3.1); null when unassigned. */
  assignee: { id: string; name: string } | null;
  address: string;
  photoPath: string | null;
  archived: boolean;
  source: string;
  sourceRef: string | null;
  level: { id: string; name: string } | null;
  phones: DetailChannel[];
  emails: DetailChannel[];
  tags: string[];
  /** Boolean fields that are on (§4.4). */
  flags: { id: string; name: string }[];
  /** Every other non-empty live custom field (§4.5). */
  fields: DetailField[];
  pools: DetailPool[];
  /** UX only (§7.1): editor or admin in a holding pool, and not archived. */
  canEdit: boolean;
  lastContacted: string | null;
}

const EDIT: readonly string[] = ['editor', 'admin'];

function parse(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
}

function displayValues(type: string, value: unknown, labels: Map<string, { label: string; position: number }>): string[] {
  switch (type) {
    case 'select':
      return typeof value === 'string' && labels.has(value) ? [labels.get(value)!.label] : [];
    case 'multi_select':
      return Array.isArray(value)
        ? value
            .filter((v): v is string => typeof v === 'string' && labels.has(v))
            .map((v) => labels.get(v)!)
            .sort((a, b) => a.position - b.position || a.label.localeCompare(b.label))
            .map((o) => o.label)
        : [];
    case 'number':
      return typeof value === 'number' ? [String(value)] : [];
    default:
      return typeof value === 'string' && value.trim() !== '' ? [value] : [];
  }
}

/**
 * The detail screen's own data (§3.7): standard fields, non-empty custom fields, tags and flags,
 * level, the org and the pools holding it. Matches from other pools and orgs come from
 * `unifiedContact`. Null when this account does not hold the contact.
 */
export async function loadContactDetail(db: LocalDbOps, contactId: string, userId = ''): Promise<ContactDetail | null> {
  const [c] = await db.query<{
    id: string;
    org_id: string;
    org_name: string | null;
    country: string | null;
    full_name: string;
    about: string;
    assignee_id: string | null;
    address: string;
    photo_path: string | null;
    archived: number;
    source: string;
    source_ref: string | null;
    level_id: string | null;
    level_name: string | null;
    last_contacted: string | null;
  }>(
    `SELECT c.id, c.org_id, o.name AS org_name, o.default_country AS country, c.full_name, coalesce(c.about, '') AS about, c.assignee_id, c.address, c.photo_path, c.archived, c.source, c.source_ref,
       l.id AS level_id, l.name AS level_name,
       (SELECT t.occurred_at FROM timeline_entries t
        WHERE t.contact_id = c.id AND t.kind IN ('note', 'call') AND t.deleted_at IS NULL
        ORDER BY julianday(t.occurred_at) DESC LIMIT 1) AS last_contacted
     FROM contacts c LEFT JOIN orgs o ON o.id = c.org_id LEFT JOIN levels l ON l.id = c.level_id
     WHERE c.id = ?`,
    [contactId],
  );
  if (!c) return null;

  const [phones, emails, tags, values, options, pools] = await Promise.all([
    db.query<DetailChannel>('SELECT id, value, label, normalised FROM contact_phones WHERE contact_id = ? ORDER BY position, id', [
      contactId,
    ]),
    db.query<DetailChannel>('SELECT id, value, label FROM contact_emails WHERE contact_id = ? ORDER BY position, id', [contactId]),
    db.query<{ tag: string }>('SELECT tag FROM contact_tags WHERE contact_id = ? ORDER BY tag COLLATE NOCASE', [contactId]),
    db.query<{ id: string; name: string; type: string; value: string }>(
      `SELECT f.id, f.name, f.type, v.value FROM contact_field_values v
       JOIN field_definitions f ON f.id = v.field_id AND f.archived = 0
       WHERE v.contact_id = ? AND ${HAS_VALUE('v')}
       ORDER BY f.position, f.name`,
      [contactId],
    ),
    db.query<{ id: string; label: string; position: number }>(
      `SELECT o.id, o.label, o.position FROM field_options o
       WHERE o.field_id IN (SELECT field_id FROM contact_field_values WHERE contact_id = ?)`,
      [contactId],
    ),
    db.query<{ id: string; name: string; color: string; archived: number; role: PoolRoleName | null; implicit: number | null }>(
      `SELECT p.id, p.name, p.color, p.archived, r.role, r.implicit
       FROM contact_pools cp JOIN pools p ON p.id = cp.pool_id LEFT JOIN my_pool_roles r ON r.pool_id = cp.pool_id
       WHERE cp.contact_id = ? ORDER BY p.name COLLATE NOCASE, p.id`,
      [contactId],
    ),
  ]);

  const labels = new Map(options.map((o) => [o.id, { label: o.label, position: o.position }]));
  const flags: ContactDetail['flags'] = [];
  const fields: DetailField[] = [];
  for (const v of values) {
    if (v.type === 'boolean') {
      if (parse(v.value) === true) flags.push({ id: v.id, name: v.name });
      continue;
    }
    const shown = displayValues(v.type, parse(v.value), labels);
    if (shown.length > 0) fields.push({ id: v.id, name: v.name, type: v.type, values: shown });
  }

  const archived = c.archived === 1;
  const person = c.assignee_id ? await memberNames(db, c.org_id, userId) : null;
  return {
    id: c.id,
    orgId: c.org_id,
    orgName: c.org_name ?? '',
    country: c.country,
    fullName: c.full_name,
    about: c.about,
    assignee: c.assignee_id && person ? { id: c.assignee_id, name: person(c.assignee_id) } : null,
    address: c.address,
    photoPath: c.photo_path,
    archived,
    source: c.source,
    sourceRef: c.source_ref,
    level: c.level_id && c.level_name !== null ? { id: c.level_id, name: c.level_name } : null,
    phones,
    emails,
    tags: tags.map((t) => t.tag),
    flags,
    fields,
    pools: pools.map((p) => ({
      id: p.id,
      name: p.name,
      color: p.color,
      archived: p.archived === 1,
      role: p.role,
      implicit: p.implicit === 1,
    })),
    canEdit: !archived && pools.some((p) => p.role !== null && EDIT.includes(p.role)),
    lastContacted: c.last_contacted,
  };
}
