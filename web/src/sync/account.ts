import type { SupabaseClient } from '@supabase/supabase-js';
import type { LocalDb } from '@/db/local';
import { PullEngine } from './engine';
import { LiveSync, type LiveSyncOptions } from './live';
import { alwaysOnline, type NetworkMonitor } from './network';
import { PushEngine } from './push';
import { supabaseRealtime } from './realtime';
import { SyncRunner } from './runner';
import { supabaseTransport } from './transport';

export interface AccountSync {
  pull: PullEngine;
  push: PushEngine;
  runner: SyncRunner;
  live: LiveSync;
}

export interface AccountSyncOptions extends Pick<LiveSyncOptions, 'debounceMs' | 'pollMs' | 'retryMs' | 'gate' | 'onSynced'> {
  clientVersion: string;
  /** The Android app's native version; omitted in the PWA (§9.1). */
  nativeVersion?: string | null;
  network?: NetworkMonitor;
}

/** Wires the sync stack of one account: its own client, local db, engines and realtime. */
export function accountSync(client: SupabaseClient, db: LocalDb, opts: AccountSyncOptions): AccountSync {
  const transport = supabaseTransport(client, { clientVersion: opts.clientVersion, nativeVersion: opts.nativeVersion });
  const pull = new PullEngine({ db, transport });
  const push = new PushEngine({ db, transport });
  const runner = new SyncRunner(push, pull);
  const live = new LiveSync({
    db,
    run: runner.run,
    realtime: supabaseRealtime(client),
    network: opts.network ?? alwaysOnline,
    debounceMs: opts.debounceMs,
    pollMs: opts.pollMs,
    retryMs: opts.retryMs,
    gate: opts.gate,
    onSynced: opts.onSynced,
  });
  return { pull, push, runner, live };
}
