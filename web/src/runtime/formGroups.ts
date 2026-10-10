import { prefixedKv, type KvStore } from '@/auth/kv';
import { accountKvPrefix } from '@/auth/registry';

const key = (orgId: string) => `formGroups.${orgId}`;

/** The entry form's last group chips (§4.3), per account and org on this device; purged with the account. */
export function readFormGroups(store: KvStore, accountId: string, orgId: string): string[] {
  const raw = prefixedKv(store, accountKvPrefix(accountId)).getItem(key(orgId));
  try {
    const ids: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(ids) ? ids.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function writeFormGroups(store: KvStore, accountId: string, orgId: string, groupIds: readonly string[]): void {
  const kv = prefixedKv(store, accountKvPrefix(accountId));
  if (groupIds.length === 0) kv.removeItem(key(orgId));
  else kv.setItem(key(orgId), JSON.stringify([...new Set(groupIds)]));
}
