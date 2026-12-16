import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { isNativeApp } from '@/lib/native';
import { pushErrorText } from '@/runtime';
import { useApp, useRuntime, useSession } from '@/shell';
import type { PushStatus } from '@/push';
import { OfflineNote } from '../admin/parts';
import { useOnline } from '../admin/useAdminAction';
import { alertClass, bodyClass, rowClass, SettingsSection, splitClass, StateDot } from './parts';
import { usePushStatus } from './usePwa';

const WHAT = 'A notification when a reminder you own or are assigned is due, and when someone completes a reminder you created.';

function statusText(status: PushStatus, email: string, otherEmail: string, native: boolean): string {
  switch (status.kind) {
    case 'on':
      return `Reminder notifications are on for ${email} on this device.`;
    case 'off':
      return `Reminder notifications are off for ${email} on this device.`;
    case 'other_account':
      return `This device sends notifications to ${otherEmail}. It notifies one account at a time; turning them on here turns them off there.`;
    case 'blocked':
      return native
        ? 'Notifications are turned off for Sambandh. Allow them in Android’s app settings, then come back.'
        : 'Notifications are blocked for this site. Allow them in your browser’s site settings, then come back.';
    case 'install_first':
      return 'On iPhone and iPad, notifications work once Sambandh is installed to the Home Screen (see above) and opened from there.';
    case 'unsupported':
      return 'This browser cannot show notifications.';
    case 'not_configured':
      return 'Notifications are not set up on this server yet.';
    case 'local_only':
      return 'Reminders you own or are assigned appear on this phone at their due time. Notifications sent by the server, such as a reminder you created being completed, are not set up in this app yet.';
  }
}

/** Push for the active account (§6.5, §0.2): Web Push in the browser, FCM in the app. Turning it on or off needs a connection. */
export function NotificationsSection() {
  const native = isNativeApp();
  const { push } = useRuntime();
  const { accounts } = useApp();
  const { session } = useSession();
  const online = useOnline();
  const status = usePushStatus(session.accountId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const otherEmail =
    status.kind === 'other_account' ? (accounts.find((a) => a.id === status.accountId)?.email ?? 'another account') : '';
  const canToggle = status.kind === 'on' || status.kind === 'off' || status.kind === 'other_account';

  const run = (what: string, call: () => Promise<void> | undefined) => {
    setBusy(true);
    setError(null);
    void Promise.resolve(call())
      .catch((e: unknown) => setError(pushErrorText(what, e)))
      .finally(() => setBusy(false));
  };

  const tone = status.kind === 'on' ? 'on' : status.kind === 'blocked' || status.kind === 'other_account' ? 'warn' : 'off';
  return (
    <SettingsSection
      titleId="notifications-title"
      title="Notifications"
      description={
        <>
          {WHAT}{' '}
          {native
            ? 'They arrive when this device is online; reminders you own or are assigned also appear at their due time without a connection.'
            : 'They arrive when this device is online.'}
        </>
      }
    >
      <div className={`${rowClass} ${splitClass}`}>
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <StateDot tone={tone} />
          <p data-testid="push-status" className={`${bodyClass} min-w-0`}>
            {statusText(status, session.account.email, otherEmail, native)}
          </p>
        </div>
        {canToggle &&
          (status.kind === 'on' ? (
            <Button
              variant="outline"
              className="self-start @lg:self-center"
              disabled={busy || !online}
              onClick={() => run('Turning notifications off', () => push?.disable(session.accountId))}
            >
              Turn off notifications
            </Button>
          ) : (
            <Button
              className="self-start whitespace-normal @lg:max-w-64 @lg:self-center"
              disabled={busy || !online}
              onClick={() => run('Turning notifications on', () => push?.enable(session.accountId))}
            >
              {status.kind === 'other_account' ? `Send them to ${session.account.email}` : 'Turn on notifications'}
            </Button>
          ))}
      </div>
      {canToggle && !online && (
        <div className={rowClass}>
          <OfflineNote>You are offline. Turning notifications on or off needs a connection.</OfflineNote>
        </div>
      )}
      {error && (
        <p role="alert" className={alertClass}>
          {error}
        </p>
      )}
    </SettingsSection>
  );
}
