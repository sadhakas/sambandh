import type { LocalDbOps, SqlValue } from '@/db/local';
import { searchHits } from '@/db/schema';
import type { ListScope } from './list';

export type LevelOption = {
  id: string;
  name: string;
};

export interface LevelContact {
  id: string;
  fullName: string;
  levelId: string | null;
  levelName: string | null;
  /** Editor or admin in a pool holding the contact (§3.2); UX only, the database decides. */
  canEdit: boolean;
  /** An edit of this contact is still waiting to be sent. */
  queued: boolean;
}

export interface LevelContacts {
  /** The org's levels in their order (§6.6). */
  levels: LevelOption[];
  /** Contacts in level order, "no level" last, then by name. */
  contacts: LevelContact[];
}

export interface LevelColumn {
  /** null = no level. */
  id: string | null;
  name: string;
  count: number;
  /** The first `limit` contacts of the column. */
  contacts: LevelContact[];
}

type Row = {
  id: string;
  full_name: string;
  level_id: string | null;
  level_name: string | null;
  can_edit: number;
  queued: number;
};

/**
 * The current org's active contacts with their level (§6.6), optionally of one pool and
 * matching a search, for the board and the list view.
 */
export async function loadLevelContacts(db: LocalDbOps, scope: ListScope, text = ''): Promise<LevelContacts> {
  const where = ['c.org_id = :org', 'c.archived = 0'];
  const params: Record<string, SqlValue> = { ':org': scope.orgId };
  let from = 'contacts c';
  if (text.trim()) {
    const hits = searchHits(text);
    if (!hits) return { levels: await levelsOf(db, scope.orgId), contacts: [] };
    from = `(${hits.sql}) h JOIN contacts c ON c.rid = h.rid`;
    Object.assign(params, hits.params);
  }
  if (scope.poolId) {
    where.push('EXISTS (SELECT 1 FROM contact_pools cp WHERE cp.contact_id = c.id AND cp.pool_id = :pool)');
    params[':pool'] = scope.poolId;
  }
  const [levels, rows] = await Promise.all([
    levelsOf(db, scope.orgId),
    db.query<Row>(
      `SELECT c.id, c.full_name, l.id AS level_id, l.name AS level_name,
         EXISTS (SELECT 1 FROM contact_pools cp JOIN my_pool_roles m ON m.pool_id = cp.pool_id
                 WHERE cp.contact_id = c.id AND m.role IN ('editor', 'admin')) AS can_edit,
         EXISTS (SELECT 1 FROM outbox_rows o WHERE o.tbl = 'contacts' AND o.key = json_array(c.id)) AS queued
       FROM ${from}
       LEFT JOIN levels l ON l.id = c.level_id
       WHERE ${where.join(' AND ')}
       ORDER BY l.id IS NULL, l.position, l.name, c.full_name COLLATE NOCASE, c.id`,
      params,
    ),
  ]);
  return {
    levels,
    contacts: rows.map((r) => ({
      id: r.id,
      fullName: r.full_name,
      // A level not on the device (yet) reads as no level, like the list and detail screens.
      levelId: r.level_id,
      levelName: r.level_name,
      canEdit: r.can_edit === 1,
      queued: r.queued === 1,
    })),
  };
}

function levelsOf(db: LocalDbOps, orgId: string): Promise<LevelOption[]> {
  return db.query<LevelOption>('SELECT id, name FROM levels WHERE org_id = ? ORDER BY position, name', [orgId]);
}

/** Board columns (§6.6): one per level in order, then "No level"; each lists at most `limit` contacts. */
export function levelColumns({ levels, contacts }: LevelContacts, limit: number): LevelColumn[] {
  const columns: LevelColumn[] = [
    ...levels.map((l) => ({ id: l.id, name: l.name, count: 0, contacts: [] as LevelContact[] })),
    { id: null, name: 'No level', count: 0, contacts: [] },
  ];
  const byId = new Map(columns.map((c) => [c.id, c]));
  for (const c of contacts) {
    const column = byId.get(c.levelId) ?? byId.get(null)!;
    column.count++;
    if (column.contacts.length < limit) column.contacts.push(c);
  }
  return columns;
}
