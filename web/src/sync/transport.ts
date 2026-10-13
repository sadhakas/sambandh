import type { SupabaseClient } from '@supabase/supabase-js';
import { localTable, type ServerRow } from '@/db/schema';
import { SyncError, syncError } from './errors';
import { parsePullPage, parsePushResults, SYNC_PROTOCOL, type PullPage, type PushItem, type PushResult } from './protocol';

export interface PoolRole {
  pool_id: string;
  role: string | null;
  implicit: boolean;
}

/** One org as this account sees it now: read-sourced rows plus its role per pool. */
export interface OrgMembership {
  org: ServerRow & { id: string };
  members: ServerRow[];
  former: ServerRow[];
  poolMembers: ServerRow[];
  /** Every pool of the org (from `list_pools`); `role` is null where the account has none. */
  pools: PoolRole[];
}

/** The network side of pulling. Errors are `SyncError`s. */
export interface SyncTransport {
  pull(org: string, cursor: number, limit: number): Promise<PullPage>;
  pullMarks(cursor: number, limit: number): Promise<PullPage>;
  /** Orgs the account currently belongs to, with their read-sourced rows. */
  membership(): Promise<OrgMembership[]>;
}

/** The network side of pushing. Errors are `SyncError`s. */
export interface PushTransport {
  /** Sends one ordered batch (at most 500) for an org; results are per mutation. */
  push(org: string, batch: readonly PushItem[]): Promise<PushResult[]>;
}

export interface SupabaseTransportOptions {
  /** Sent as `x-client-version` on sync calls (§9.2). */
  clientVersion: string;
  /** Sent as `x-native-version` on sync calls from the Android app (§9.1); omit for the PWA. */
  nativeVersion?: string | null;
}

const PAGE = 1000;

type Result<T> = PromiseLike<{ data: T | null; error: { message: string; code?: string; details?: string | null } | null }>;

async function call<T>(request: () => Result<T>): Promise<T> {
  let res: Awaited<ReturnType<typeof request>>;
  try {
    res = await request();
  } catch {
    throw new SyncError('offline');
  }
  if (res.error) throw syncError(res.error);
  if (res.data === null) throw new SyncError('server');
  return res.data;
}

export function supabaseTransport(
  client: SupabaseClient,
  opts: SupabaseTransportOptions,
): SyncTransport & PushTransport {
  const rpc = (fn: string, args: Record<string, unknown>) =>
    call<unknown>(() => {
      let req = client.rpc(fn, args).setHeader('x-client-version', opts.clientVersion);
      if (opts.nativeVersion) req = req.setHeader('x-native-version', opts.nativeVersion);
      return req;
    });

  /** Reads every row of `table` matching `column` in `values`, paging past PostgREST's row cap. */
  async function readAll(table: string, column: string, values: readonly string[]): Promise<ServerRow[]> {
    if (values.length === 0) return [];
    const t = localTable(table);
    const out: ServerRow[] = [];
    for (let from = 0; ; from += PAGE) {
      let q = client.from(table).select('*').in(column, [...values]);
      for (const k of t?.key ?? []) q = q.order(k);
      const rows = await call<ServerRow[]>(() => q.range(from, from + PAGE - 1));
      out.push(...rows);
      if (rows.length < PAGE) return out;
    }
  }

  return {
    async pull(org, cursor, limit) {
      return parsePullPage(
        await rpc('sync_pull', { p_org_id: org, p_cursor: cursor, p_limit: limit, p_protocol_version: SYNC_PROTOCOL }),
      );
    },
    async push(org, batch) {
      return parsePushResults(
        await rpc('sync_push', { p_org_id: org, p_protocol_version: SYNC_PROTOCOL, p_batch: batch }),
      );
    },
    async pullMarks(cursor, limit) {
      return parsePullPage(
        await rpc('sync_pull_marks', { p_cursor: cursor, p_limit: limit, p_protocol_version: SYNC_PROTOCOL }),
      );
    },
    async membership() {
      const orgs = await call<(ServerRow & { id: string })[]>(() =>
        client.from('orgs').select('*').order('id'),
      );
      const ids = orgs.map((o) => o.id);
      const [members, former] = await Promise.all([
        readAll('org_members', 'org_id', ids),
        readAll('former_members', 'org_id', ids),
      ]);
      const pools = await Promise.all(
        ids.map(async (id) => {
          const rows = await call<{ id: string; my_role: string | null; role_implicit: boolean }[]>(() =>
            client.rpc('list_pools', { p_org_id: id }),
          );
          return rows.map((r) => ({ pool_id: r.id, role: r.my_role, implicit: r.role_implicit }));
        }),
      );
      const poolMembers = await readAll('pool_members', 'pool_id', pools.flat().map((p) => p.pool_id));
      return orgs.map((org, i) => {
        const orgPools = pools[i] ?? [];
        const poolIds = new Set(orgPools.map((p) => p.pool_id));
        return {
          org,
          members: members.filter((m) => m.org_id === org.id),
          former: former.filter((m) => m.org_id === org.id),
          poolMembers: poolMembers.filter((m) => poolIds.has(String(m.pool_id))),
          pools: orgPools,
        };
      });
    },
  };
}
