import { Check, CloudOff, RefreshCw, TriangleAlert } from 'lucide-react';
import type { LocalDb } from '@/db/local';
import { cn } from '@/lib/utils';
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
const PILL = {
  offline: 'bg-warning-soft text-warning-foreground',
  syncing: 'bg-info-soft text-info-foreground',
  error: 'bg-danger-soft text-danger-foreground',
  never: 'bg-muted text-muted-foreground',
  synced: 'bg-success-soft text-success-foreground',
};
const INK = {
  offline: 'text-warning-foreground',
  syncing: 'text-info-foreground',
  error: 'text-danger-foreground',
  never: 'text-muted-foreground',
  synced: 'text-success',
};

export const countPending = (db: LocalDb) =>
  db.query<{ n: number }>('SELECT count(*) AS n FROM outbox').then((r) => r[0]?.n ?? 0);

/**
 * Online, offline and sync state with queued edits (§3.4, §8.1): a pill where it stands alone, a
 * quiet row at the foot of the side bar, and on a phone an icon that only speaks up when something is off.
 */
export function SyncIndicator({ variant = 'pill' }: { variant?: 'pill' | 'row' | 'icon' }) {
  const { state } = useSession();
  const { data: pending = 0 } = useLocalQuery(countPending);
  const { shown, text, detail } = syncStatus(state, pending);
  const Icon = ICONS[shown];
  const quiet = shown === 'synced' || shown === 'syncing';
  const icon = <Icon aria-hidden className={cn('size-3.5 shrink-0', shown === 'syncing' && 'animate-spin motion-reduce:animate-none')} />;
  const common = { role: 'status', 'aria-live': 'polite', 'data-testid': 'sync-status', 'data-state': shown, title: detail } as const;
  if (variant === 'row')
    return (
      <div {...common} className="flex h-8 items-center gap-2.5 px-2 text-[13px] text-muted-foreground">
        <span className={cn('flex size-4 shrink-0 items-center justify-center', INK[shown])}>{icon}</span>
        <span className="min-w-0 flex-1 truncate">{text}</span>
        <span className="sr-only">{detail}</span>
      </div>
    );
  if (variant === 'icon')
    return (
      <div
        {...common}
        className={cn(
          'inline-flex h-7 shrink-0 items-center gap-1 rounded-full text-xs font-medium',
          quiet ? cn('w-7 justify-center', INK[shown]) : cn('px-2', PILL[shown]),
        )}
      >
        {icon}
        <span className={quiet ? 'sr-only' : undefined}>{text}</span>
        <span className="sr-only">{detail}</span>
      </div>
    );
  return (
    <div {...common} className={cn('inline-flex h-6 shrink-0 items-center gap-1 rounded-full px-2 text-xs font-medium', PILL[shown])}>
      {icon}
      <span>{text}</span>
      <span className="sr-only">{detail}</span>
    </div>
  );
}
