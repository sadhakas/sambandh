import { prefixedKv, type KvStore } from '@/auth/kv';
import { accountKvPrefix } from '@/auth/registry';

const KEY = 'globalAdmin';

/**
 * Whether the server last said this account is the global admin (§1.3), so the console link
 * shows offline too. Per account in kv, so it goes with the account (§1.9). UX only.
 */
export function readGlobalAdmin(store: KvStore, accountId: string): boolean {
  return prefixedKv(store, accountKvPrefix(accountId)).getItem(KEY) === '1';
}

export function writeGlobalAdmin(store: KvStore, accountId: string, value: boolean): void {
  const kv = prefixedKv(store, accountKvPrefix(accountId));
  if (value) kv.setItem(KEY, '1');
  else kv.removeItem(KEY);
}
