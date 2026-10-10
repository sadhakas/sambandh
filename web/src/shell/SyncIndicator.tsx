import { CloudOff, RefreshCw, TriangleAlert, Check } from 'lucide-react';
import type { LocalDb } from '@/db/local';
import type { SessionState } from '@/runtime';
import { useLocalQuery, useSession } from './context';

type Shown = 'offline' | 'syncing' | 'error' | 'never' | 'synced';

export function syncStatus(state: SessionState, pending: number): { shown: Shown; text: string; detail: string } {
  const { live, progress } = state;
  const waiting = pending > 0 ? ` · ${pending} waiting` : '';
  const last = live.lastSyncAt ? `Last synced ${new Date(live.lastSyncAt).toLocaleString()}.` : 'Not synced yet.';
  if (live.network === 'offline')
    return { shown: 'offline', text: `Offline${waiting}`, detail: `Changes are saved on this device and sent when you are back online. ${last}` };
  if (live.syncing)
    return { shown: 'syncing', text: progress === null ? 'Syncing…' : `Syncing ${Math.floor(progress * 100)}%`, detail: last };
  if (live.error) return { shown: 'error', text: `Sync problem${waiting}`, detail: `Retrying automatically. ${last}` };
  if (!live.lastSyncAt) return { shown: 'never', text: 'Not synced yet', detail: last };
  return { shown: 'synced', text: `Synced${waiting}`, detail: last };
}

const ICONS = { offline: CloudOff, syncing: RefreshCw, error: TriangleAlert, never: RefreshCw, synced: Check };
const TONES = {
  offline: 'bg-amber-100 text-amber-900',
  syncing: 'bg-sky-100 text-sky-900',
  error: 'bg-red-100 text-red-900',
  never: 'bg-neutral-100 text-neutral-700',
  synced: 'bg-emerald-50 text-emerald-900',
};

export const countPending = (db: LocalDb) =>
  db.query<{ n: number }>('SELECT count(*) AS n FROM outbox').then((r) => r[0]?.n ?? 0);

/** Online, offline and sync state with queued edits (§3.4, §8.1). */
export function SyncIndicator() {
  const { state } = useSession();
  const { data: pending = 0 } = useLocalQuery(countPending);
  const { shown, text, detail } = syncStatus(state, pending);
  const Icon = ICONS[shown];
  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="sync-status"
      data-state={shown}
      title={detail}
      className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-1 text-xs font-medium ${TONES[shown]}`}
    >
      <Icon aria-hidden className={`size-3.5 ${shown === 'syncing' ? 'animate-spin' : ''}`} />
      <span>{text}</span>
      <span className="sr-only">{detail}</span>
    </div>
  );
}
