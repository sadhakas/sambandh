import type { KvStore } from './kv';

export interface Account {
  /** Supabase user id. */
  readonly id: string;
  readonly email: string;
}

export interface RegistryState {
  accounts: Account[];
  activeId: string | null;
}

const KEY = 'sambandh.accounts';

/** The storage key other tabs watch to notice a sign-in done elsewhere. */
export const REGISTRY_KEY = KEY;

/** Local db name for an account; one database per account (§1.9). */
export function accountDbName(accountId: string): string {
  return `acct-${accountId}`;
}

/** Storage prefix for an account's auth session. */
export function sessionPrefix(accountId: string): string {
  return `sambandh.session.${accountId}.`;
}

/** Storage key of an account's auth session (unique per account, inside its session prefix). */
export function sessionStorageKey(accountId: string): string {
  return `${sessionPrefix(accountId)}auth`;
}

/** Storage prefix for per-account app state kept outside the local db (e.g. the lease); purged with the account. */
export function accountKvPrefix(accountId: string): string {
  return `sambandh.account.${accountId}.`;
}

function isAccount(v: unknown): v is Account {
  return (
    typeof v === 'object' &&
    v !== null &&
    typeof (v as Account).id === 'string' &&
    typeof (v as Account).email === 'string'
  );
}

export function readRegistry(store: KvStore): RegistryState {
  const raw = store.getItem(KEY);
  if (!raw) return { accounts: [], activeId: null };
  try {
    const parsed = JSON.parse(raw) as { accounts?: unknown; activeId?: unknown };
    const accounts = Array.isArray(parsed.accounts) ? parsed.accounts.filter(isAccount) : [];
    const activeId =
      typeof parsed.activeId === 'string' && accounts.some((a) => a.id === parsed.activeId) ? parsed.activeId : null;
    return { accounts, activeId: activeId ?? accounts[0]?.id ?? null };
  } catch {
    return { accounts: [], activeId: null };
  }
}

export function writeRegistry(store: KvStore, state: RegistryState): void {
  store.setItem(KEY, JSON.stringify({ accounts: state.accounts.map(({ id, email }) => ({ id, email })), activeId: state.activeId }));
}
