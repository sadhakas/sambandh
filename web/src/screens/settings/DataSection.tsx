import { useCallback, useEffect, useState } from 'react';
import { ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { Account } from '@/auth';
import {
  browserStorage,
  formatBytes,
  requestPersistence,
  storageStatus,
  type StorageEnv,
  type StorageStatus,
} from '@/pwa';
import { useApp, useLeaseState } from '@/shell';
import { bodyClass, rowClass, rowHelpClass, SettingsSection, splitClass } from './parts';

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

/** What §8.5 means for one account on this device. */
export function leaseText(
  email: string,
  state: { lastSyncAt: string; expiresAt: string; locked: boolean } | null
): string {
  if (!state) return `${email}: not synced on this device yet.`;
  if (state.locked)
    return `${email}: removed from this device after 14 days without a sync. It comes back when this device syncs.`;
  return `${email}: last synced ${when(state.lastSyncAt)}. If it has not synced again by ${when(
    state.expiresAt
  )}, its data on this device is removed until it syncs.`;
}

export function persistenceText(status: StorageStatus): string {
  if (status.persisted === true) return 'This browser has agreed to keep Sambandh’s data when space runs low.';
  if (status.persisted === false) return 'This browser may clear Sambandh’s data when space runs low.';
  return 'This browser does not say whether it keeps Sambandh’s data when space runs low.';
}

function AccountLease({ account }: { account: Account }) {
  return <li className="rounded-lg bg-muted/70 px-3 py-2 break-words">{leaseText(account.email, useLeaseState(account.id))}</li>;
}

/** Where the data lives in the PWA, how long it stays, and what the browser may do with it (§8.5, §0.2). */
export function DataSection({ storage = browserStorage() }: { storage?: StorageEnv }) {
  const { accounts } = useApp();
  const [status, setStatus] = useState<StorageStatus | null>(null);
  const [asked, setAsked] = useState<boolean | null>(null);
  const refresh = useCallback(() => storageStatus(storage).then(setStatus), [storage]);
  useEffect(() => {
    void refresh();
  }, [refresh]);

  const ask = () =>
    void requestPersistence(storage).then((granted) => {
      setAsked(granted);
      return refresh();
    });

  return (
    <SettingsSection titleId="data-title" title="Data on this device">
      <div className={`${rowClass} flex items-start gap-3`}>
        <ShieldAlert aria-hidden className="mt-0.5 size-[18px] shrink-0 text-warning-foreground" />
        <p className={bodyClass}>
          Sambandh keeps a copy of your data in this browser so it works offline. The app does not encrypt it: anyone who
          can use this browser profile can read it, and the app lock only closes the screens. Use a device and browser
          profile that only you use, and sign out on shared devices.
        </p>
      </div>
      <div className={`${rowClass} flex flex-col gap-3`}>
        <p className={bodyClass}>
          An account that does not sync for 14 days is removed from this device, including changes not yet sent, until it
          syncs again.
        </p>
        <ul data-testid="lease-list" className="flex flex-col gap-1.5 text-sm leading-relaxed text-foreground/85 mouse:text-[13px]">
          {accounts.map((a) => (
            <AccountLease key={a.id} account={a} />
          ))}
        </ul>
      </div>
      {status && (
        <div className={`${rowClass} flex flex-col gap-3`}>
          <div className={splitClass}>
            <p data-testid="storage-status" className={`${bodyClass} min-w-0 flex-1 tabular-nums`}>
              {persistenceText(status)}
              {status.usage !== null && ` In use: ${formatBytes(status.usage)}.`}
            </p>
            {status.canAsk && (
              <Button variant="outline" className="self-start @lg:self-center" onClick={ask}>
                Ask the browser to keep the data
              </Button>
            )}
          </div>
          {asked === false && (
            <p role="status" className="rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning-foreground">
              The browser did not agree. Installing the app usually helps.
            </p>
          )}
          <p className={rowHelpClass}>
            On iPhone and iPad, Safari may also clear it after 7 days of using Safari without opening Sambandh, unless it
            is installed to the Home Screen.
          </p>
        </div>
      )}
    </SettingsSection>
  );
}
