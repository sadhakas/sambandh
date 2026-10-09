import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { config } from '@/lib/env';
import type { KvStore } from './kv';

/**
 * Builds a Supabase client. With a store it persists and refreshes that account's session;
 * with null it is a throwaway sign-in client that never persists or refreshes (refresh
 * tokens rotate, so only the account's own client may use one).
 */
export type AuthClientFactory = (storage: KvStore | null) => SupabaseClient;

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
            storage,
            storageKey: 'auth',
            persistSession: true,
            autoRefreshToken: opts.autoRefresh ?? true,
            detectSessionInUrl: false,
            flowType: 'implicit',
          }
        : { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, flowType: 'implicit' },
    });
}
