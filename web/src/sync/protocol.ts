import type { ServerRow } from '@/db/schema';

/** Sync protocol spoken by this build (§9.3); sent on every sync call. */
export const SYNC_PROTOCOL = 1;

export type ChangeOp = 'upsert' | 'delete' | 'access_revoked';

export interface Change {
  seq: number;
  entity: string;
  key: string[];
  op: ChangeOp;
  data: ServerRow | null;
}

export interface PullPage {
  changes: Change[];
  next_cursor: number;
  head: number;
  has_more: boolean;
}

const OPS: readonly string[] = ['upsert', 'delete', 'access_revoked'];

function isChange(v: unknown): v is Change {
  if (typeof v !== 'object' || v === null) return false;
  const c = v as Record<string, unknown>;
  return (
    typeof c.seq === 'number' &&
    typeof c.entity === 'string' &&
    Array.isArray(c.key) &&
    c.key.every((k) => typeof k === 'string') &&
    typeof c.op === 'string' &&
    OPS.includes(c.op) &&
    (c.data === null || (typeof c.data === 'object' && !Array.isArray(c.data)))
  );
}

/** Validates a `sync_pull` / `sync_pull_marks` response; throws on anything unexpected. */
export function parsePullPage(v: unknown): PullPage {
  if (typeof v === 'object' && v !== null) {
    const p = v as Record<string, unknown>;
    if (
      Array.isArray(p.changes) &&
      p.changes.every(isChange) &&
      typeof p.next_cursor === 'number' &&
      typeof p.head === 'number' &&
      typeof p.has_more === 'boolean'
    ) {
      return { changes: p.changes, next_cursor: p.next_cursor, head: p.head, has_more: p.has_more };
    }
  }
  throw new Error('Malformed pull page');
}

/** One queued mutation as `sync_push` takes it. */
export interface PushItem {
  id: string;
  type: string;
  args: Record<string, unknown>;
}

export interface PushResult {
  id: string | null;
  status: 'applied' | 'rejected';
  reason: string | null;
  replayed?: boolean;
}

function isPushResult(v: unknown): v is PushResult {
  if (typeof v !== 'object' || v === null) return false;
  const r = v as Record<string, unknown>;
  return (
    (r.id === null || typeof r.id === 'string') &&
    (r.status === 'applied' || r.status === 'rejected') &&
    (r.reason === null || r.reason === undefined || typeof r.reason === 'string') &&
    (r.replayed === undefined || typeof r.replayed === 'boolean')
  );
}

/** Validates a `sync_push` response; throws on anything unexpected. */
export function parsePushResults(v: unknown): PushResult[] {
  if (typeof v === 'object' && v !== null) {
    const results = (v as Record<string, unknown>).results;
    if (Array.isArray(results) && results.every(isPushResult)) {
      return results.map((r) => ({ ...r, reason: r.reason ?? null }));
    }
  }
  throw new Error('Malformed push response');
}
