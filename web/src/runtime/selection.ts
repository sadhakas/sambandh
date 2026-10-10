import { prefixedKv, type KvStore } from '@/auth/kv';
import { accountKvPrefix } from '@/auth/registry';
import type { OrgEntry, PoolEntry } from './orgs';

/** The org and pool the screens show; pool null means all of the org's pools. */
export interface Selection {
  orgId: string | null;
  poolId: string | null;
}

export interface Resolved {
  org: OrgEntry | null;
  pool: PoolEntry | null;
}

const KEY = 'selection';

/** Per-account selection, kept in kv so it survives restarts and goes with the account (§1.9). */
export function readSelection(store: KvStore, accountId: string): Selection {
  const raw = prefixedKv(store, accountKvPrefix(accountId)).getItem(KEY);
  try {
    const s = raw ? (JSON.parse(raw) as Partial<Selection>) : {};
    return {
      orgId: typeof s.orgId === 'string' ? s.orgId : null,
      poolId: typeof s.poolId === 'string' ? s.poolId : null,
    };
  } catch {
    return { orgId: null, poolId: null };
  }
}

export function writeSelection(store: KvStore, accountId: string, selection: Selection): void {
  prefixedKv(store, accountKvPrefix(accountId)).setItem(KEY, JSON.stringify(selection));
}

/** The stored choice if it still exists, else the first org and all pools. */
export function resolveSelection(orgs: readonly OrgEntry[], selection: Selection): Resolved {
  const org = orgs.find((o) => o.id === selection.orgId) ?? orgs[0] ?? null;
  const pool = org?.pools.find((p) => p.id === selection.poolId) ?? null;
  return { org, pool };
}
