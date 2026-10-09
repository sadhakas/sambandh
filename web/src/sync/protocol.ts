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
