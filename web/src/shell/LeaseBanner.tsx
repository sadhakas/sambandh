import { leaseWarning } from '@/lease';
import { useSession } from './context';
import { useLeaseNow, useLeaseState } from './useLease';

export function leaseWarningText(days: number, expiresAt: Date): string {
  const by = expiresAt.toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  });
  const since = days === 1 ? '1 day' : `${days} days`;
  return `Not synced for ${since}. Connect to the internet by ${by}, or this account’s data on this device will be removed until it syncs again.`;
}

/** Warns before the 14-day lease runs out (§8.5). */
export function LeaseBanner() {
  const { session } = useSession();
  const state = useLeaseState(session.accountId);
  const now = useLeaseNow();
  const warning = leaseWarning(state, now);
  if (!warning) return null;
  return (
    <p role="status" data-testid="lease-warning" className="border-b border-warning/25 bg-warning-soft px-4 py-2 text-sm text-warning-foreground md:px-8">
      {leaseWarningText(warning.days, warning.expiresAt)}
    </p>
  );
}
