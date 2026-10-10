import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { config } from '@/lib/env';
import type { KvStore } from './kv';

/**
 * Where an account's session lives. The key must be unique per account: supabase-js also names
 * its cross-tab BroadcastChannel and lock after it, so a shared key lets one account's sign-out
 * sign the others out.
 */
export interface AccountStorage {
  store: KvStore;
  key: string;
}

/**
 * Builds a Supabase client. With storage it persists and refreshes that account's session;
 * with null it is a throwaway sign-in client that never persists or refreshes (refresh
 * tokens rotate, so only the account's own client may use one).
 */
export type AuthClientFactory = (storage: AccountStorage | null) => SupabaseClient;

export interface AuthClientOptions {
  url?: string;
  anonKey?: string;
  /** Background token refresh for account clients (off in tests). */
  autoRefresh?: boolean;
}

export function authClientFactory(opts: AuthClientOptions = {}): AuthClientFactory {
  const url = opts.url ?? config.supabaseUrl();
  const anonKey = opts.anonKey ?? config.supabaseAnonKey();
  return (storage) =>
    createClient(url, anonKey, {
      auth: storage
        ? {
            storage: storage.store,
            storageKey: storage.key,
            persistSession: true,
            autoRefreshToken: opts.autoRefresh ?? true,
            detectSessionInUrl: false,
            flowType: 'implicit',
          }
        : { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, flowType: 'implicit' },
    });
}
