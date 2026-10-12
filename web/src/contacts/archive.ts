import type { LocalDbOps } from '@/db/local';

const EDIT: readonly string[] = ['editor', 'admin'];
const MANAGE: readonly string[] = ['owner', 'admin'];

export interface ArchivedContactPool {
  id: string;
  name: string;
  archived: boolean;
}

export interface ArchivedContact {
  id: string;
  fullName: string;
  /** The server's archive time; null until sync brings it. */
  archivedAt: string | null;
  pools: ArchivedContactPool[];
  /** UX only (§3.3): editor or admin in a pool holding it. */
  canRestore: boolean;
  /** UX only (§3.3): org owner, once the server holds the archive. */
  canPurge: boolean;
}

export interface ArchivedPoolSummary {
  id: string;
  name: string;
  color: string;
  /** Active contacts held in the pool. */
  contacts: number;
}

export interface ArchiveList {
  isOwner: boolean;
  /** Org owners and admins restore pools (§2.6). */
  managePools: boolean;
  contacts: ArchivedContact[];
  pools: ArchivedPoolSummary[];
}

/** Purge (§3.3) is for an org owner, on a contact the server already holds as archived. */
export function canPurge(orgRole: string | null, archivedAt: string | null): boolean {
  return orgRole === 'owner' && archivedAt !== null;
}

async function orgRole(db: LocalDbOps, orgId: string, userId: string): Promise<string | null> {
  const [m] = await db.query<{ role: string }>('SELECT role FROM org_members WHERE org_id = ? AND user_id = ?', [orgId, userId]);
  return m?.role ?? null;
}

/**
 * The archive of one org (§2.6, §3.3): archived contacts whose name holds `text`, newest archive
 * first (not yet synced ones on top), and archived pools with how many active contacts they hold.
 */
export async function loadArchive(db: LocalDbOps, orgId: string, userId: string, text = ''): Promise<ArchiveList> {
  const role = await orgRole(db, orgId, userId);
  const contacts = await db.query<{ id: string; full_name: string; archived_at: string | null }>(
    `SELECT id, full_name, archived_at FROM contacts
     WHERE org_id = ? AND archived = 1 AND instr(lower(full_name), lower(?)) > 0
     ORDER BY archived_at IS NOT NULL, archived_at DESC, full_name COLLATE NOCASE, id`,
    [orgId, text.trim()],
  );
  const pools = await db.query<{ contact_id: string; id: string; name: string | null; archived: number | null; role: string | null }>(
    `SELECT cp.contact_id, cp.pool_id AS id, p.name, p.archived, r.role FROM contact_pools cp
     JOIN contacts c ON c.id = cp.contact_id AND c.org_id = ? AND c.archived = 1
     LEFT JOIN pools p ON p.id = cp.pool_id
     LEFT JOIN my_pool_roles r ON r.pool_id = cp.pool_id
     ORDER BY p.name COLLATE NOCASE, cp.pool_id`,
    [orgId],
  );
  const archivedPools = await db.query<{ id: string; name: string; color: string; contacts: number }>(
    `SELECT p.id, p.name, p.color,
       (SELECT count(*) FROM contact_pools cp JOIN contacts c ON c.id = cp.contact_id AND c.archived = 0
        WHERE cp.pool_id = p.id) AS contacts
     FROM pools p WHERE p.org_id = ? AND p.archived = 1
     ORDER BY p.name COLLATE NOCASE, p.id`,
    [orgId],
  );
  return {
    isOwner: role === 'owner',
    managePools: role !== null && MANAGE.includes(role),
    contacts: contacts.map((c) => {
      const held = pools.filter((p) => p.contact_id === c.id);
      return {
        id: c.id,
        fullName: c.full_name,
        archivedAt: c.archived_at,
        pools: held.map((p) => ({ id: p.id, name: p.name ?? 'Pool', archived: p.archived === 1 })),
        canRestore: held.some((p) => p.role !== null && EDIT.includes(p.role)),
        canPurge: canPurge(role, c.archived_at),
      };
    }),
    pools: archivedPools,
  };
}

export interface ArchivedPoolContact {
  id: string;
  fullName: string;
  /** In no active pool: reachable only through this archive (§2.6). */
  onlyArchived: boolean;
}

export interface ArchivedPoolView {
  pool: { id: string; orgId: string; name: string; description: string; color: string; archived: boolean };
  managePools: boolean;
  contacts: ArchivedPoolContact[];
}

/** An archived pool's active contacts (§2.6); null when the pool is not on this device. */
export async function loadArchivedPool(db: LocalDbOps, poolId: string, userId: string): Promise<ArchivedPoolView | null> {
  const [p] = await db.query<{ id: string; org_id: string; name: string; description: string; color: string; archived: number }>(
    'SELECT id, org_id, name, description, color, archived FROM pools WHERE id = ?',
    [poolId],
  );
  if (!p) return null;
  const role = await orgRole(db, p.org_id, userId);
  const contacts = await db.query<{ id: string; full_name: string; active_pools: number }>(
    `SELECT c.id, c.full_name,
       (SELECT count(*) FROM contact_pools o JOIN pools op ON op.id = o.pool_id AND op.archived = 0
        WHERE o.contact_id = c.id) AS active_pools
     FROM contact_pools cp JOIN contacts c ON c.id = cp.contact_id AND c.archived = 0
     WHERE cp.pool_id = ?
     ORDER BY c.full_name COLLATE NOCASE, c.id`,
    [poolId],
  );
  return {
    pool: { id: p.id, orgId: p.org_id, name: p.name, description: p.description, color: p.color, archived: p.archived === 1 },
    managePools: role !== null && MANAGE.includes(role),
    contacts: contacts.map((c) => ({ id: c.id, fullName: c.full_name, onlyArchived: c.active_pools === 0 })),
  };
}

export interface ArchiveState {
  orgId: string;
  archived: boolean;
  archivedAt: string | null;
  /** UX only (§3.3, §7.1): editor or admin in a holding pool. */
  canArchive: boolean;
  canRestore: boolean;
  canPurge: boolean;
}

/** Which archive actions a contact's detail screen offers (§3.3); null when it is not held. */
export async function loadArchiveState(db: LocalDbOps, contactId: string, userId: string): Promise<ArchiveState | null> {
  const [c] = await db.query<{ org_id: string; archived: number; archived_at: string | null }>(
    'SELECT org_id, archived, archived_at FROM contacts WHERE id = ?',
    [contactId],
  );
  if (!c) return null;
  const [edit] = await db.query<{ n: number }>(
    `SELECT count(*) AS n FROM contact_pools cp JOIN my_pool_roles r ON r.pool_id = cp.pool_id
     WHERE cp.contact_id = ? AND r.role IN ('editor', 'admin')`,
    [contactId],
  );
  const canEdit = (edit?.n ?? 0) > 0;
  const archived = c.archived === 1;
  return {
    orgId: c.org_id,
    archived,
    archivedAt: c.archived_at,
    canArchive: canEdit && !archived,
    canRestore: canEdit && archived,
    canPurge: archived && canPurge(await orgRole(db, c.org_id, userId), c.archived_at),
  };
}
