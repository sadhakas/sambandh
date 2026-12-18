import type { LocalDbOps } from '@/db/local';

/** The org and pool the screens show, as the session keeps them. */
export interface CaptureScope {
  orgId: string | null;
  poolId: string | null;
}

/**
 * The pool a quick capture goes into: the one the app shows if this account adds contacts
 * there, else the first of the shown org's pools where it does, as the entry form picks. With
 * no org chosen yet it is the only org there is. Never another org than the one on screen:
 * null then, and the capture waits.
 */
export async function capturePool(db: LocalDbOps, scope: CaptureScope): Promise<string | null> {
  const pools = await db.query<{ id: string; org_id: string }>(
    `SELECT p.id, p.org_id FROM pools p JOIN my_pool_roles r ON r.pool_id = p.id
     WHERE p.archived = 0 AND r.role IN ('editor', 'admin')
     ORDER BY p.name COLLATE NOCASE, p.id`,
  );
  const orgs = new Set(pools.map((p) => p.org_id));
  const orgId = scope.orgId ?? (orgs.size === 1 ? pools[0]!.org_id : null);
  const mine = pools.filter((p) => p.org_id === orgId);
  return (mine.find((p) => p.id === scope.poolId) ?? mine[0])?.id ?? null;
}
