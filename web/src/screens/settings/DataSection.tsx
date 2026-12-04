import { useCallback, useEffect, useState } from 'react';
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
  return <li>{leaseText(account.email, useLeaseState(account.id))}</li>;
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
    <section aria-labelledby="data-title" className="flex flex-col gap-2">
      <h2 id="data-title" className="text-base font-semibold">
        Data on this device
      </h2>
      <p className="text-sm text-foreground/80">
        Sambandh keeps a copy of your data in this browser so it works offline. The app does not encrypt it: anyone who
        can use this browser profile can read it, and the app lock only closes the screens. Use a device and browser
        profile that only you use, and sign out on shared devices.
      </p>
      <p className="text-sm text-foreground/80">
        An account that does not sync for 14 days is removed from this device, including changes not yet sent, until it
        syncs again.
      </p>
      <ul data-testid="lease-list" className="list-disc pl-5 text-sm text-foreground/80">
        {accounts.map((a) => (
          <AccountLease key={a.id} account={a} />
        ))}
      </ul>
      {status && (
        <>
          <p data-testid="storage-status" className="text-sm text-foreground/80">
            {persistenceText(status)}
            {status.usage !== null && ` In use: ${formatBytes(status.usage)}.`}
          </p>
          <p className="text-sm text-muted-foreground">
            On iPhone and iPad, Safari may also clear it after 7 days of using Safari without opening Sambandh, unless it
            is installed to the Home Screen.
          </p>
          {status.canAsk && (
            <Button variant="outline" className="self-start" onClick={ask}>
              Ask the browser to keep the data
            </Button>
          )}
          {asked === false && (
            <p role="status" className="text-sm text-muted-foreground">
              The browser did not agree. Installing the app usually helps.
            </p>
          )}
        </>
      )}
    </section>
  );
}
