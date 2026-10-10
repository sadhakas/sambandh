import { createContext, useCallback, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { LocalDb } from '@/db/local';
import {
  loadOrgs,
  resolveSelection,
  type AccountSession,
  type AppRuntime,
  type AppSnapshot,
  type Notice,
  type OrgEntry,
  type Resolved,
  type SessionState,
} from '@/runtime';

const RuntimeContext = createContext<AppRuntime | null>(null);

export function RuntimeProvider({ runtime, children }: { runtime: AppRuntime; children: ReactNode }) {
  return <RuntimeContext.Provider value={runtime}>{children}</RuntimeContext.Provider>;
}

export function useRuntime(): AppRuntime {
  const runtime = useContext(RuntimeContext);
  if (!runtime) throw new Error('useRuntime outside RuntimeProvider');
  return runtime;
}

export function useApp(): AppSnapshot {
  const runtime = useRuntime();
  const subscribe = useCallback((l: () => void) => runtime.subscribe(l), [runtime]);
  return useSyncExternalStore(subscribe, () => runtime.snapshot);
}

export function useNotices(): readonly Notice[] {
  const { notices } = useRuntime();
  const subscribe = useCallback((l: () => void) => notices.subscribe(l), [notices]);
  return useSyncExternalStore(subscribe, () => notices.current);
}

const noSubscribe = () => () => undefined;

export function useSessionState(session: AccountSession | null): SessionState | null {
  const subscribe = useCallback((l: () => void) => session?.subscribe(l) ?? noSubscribe(), [session]);
  return useSyncExternalStore(subscribe, () => session?.state ?? null);
}

/** The active session, for screens rendered inside the ready shell. */
export function useSession(): { session: AccountSession; state: SessionState } {
  const { session } = useApp();
  const state = useSessionState(session);
  if (!session || !state) throw new Error('useSession without an active account');
  return { session, state };
}

export interface LocalQuery<T> {
  data: T | undefined;
  error: unknown;
}

/**
 * Runs a read against the active account's local db and runs it again whenever local data
 * may have changed (sync, queued edits). `query` must be stable (`useCallback`).
 */
export function useLocalQuery<T>(query: (db: LocalDb) => Promise<T>): LocalQuery<T> {
  const { session, state } = useSession();
  const db = state.status === 'ready' ? session.database() : null;
  const [result, setResult] = useState<LocalQuery<T>>({ data: undefined, error: null });
  useEffect(() => {
    if (!db) return;
    let current = true;
    query(db).then(
      (data) => current && setResult({ data, error: null }),
      (error: unknown) => current && setResult((r) => ({ data: r.data, error })),
    );
    return () => {
      current = false;
    };
  }, [db, query, state.version]);
  return result;
}

export interface Scope extends Resolved {
  orgs: OrgEntry[];
  loaded: boolean;
  selectOrg: (orgId: string) => void;
  selectPool: (poolId: string | null) => void;
}

/** The orgs and pools of the account and the current choice (§2.3; org switching is per account, §1.9). */
export function useScope(): Scope {
  const { session, state } = useSession();
  const query = useCallback((db: LocalDb) => loadOrgs(db, session.accountId), [session]);
  const { data } = useLocalQuery(query);
  const orgs = data ?? [];
  const { org, pool } = resolveSelection(orgs, state.selection);
  return {
    orgs,
    org,
    pool,
    loaded: data !== undefined,
    selectOrg: (orgId) => session.select({ orgId, poolId: null }),
    selectPool: (poolId) => session.select({ orgId: org?.id ?? null, poolId }),
  };
}
