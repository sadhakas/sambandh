import { deviceTimeZone } from '@/mutations';
import { useScope, useSession } from '@/shell';

/** Who is signed in, in which org, and the time zone new reminders are saved with (§1.9, §6.5). */
export function AccountSection() {
  const { session } = useSession();
  const { org } = useScope();
  return (
    <section aria-labelledby="account-title" className="flex flex-col gap-2">
      <h2 id="account-title" className="text-base font-semibold">
        Account
      </h2>
      <p className="text-sm text-neutral-700">
        Signed in as <span className="font-medium break-all">{session.account.email}</span>
        {org?.role && (
          <>
            , {org.role} of <span className="font-medium">{org.name}</span>
          </>
        )}
        .
      </p>
      <p data-testid="time-zone" className="text-sm text-neutral-700">
        Time zone: {deviceTimeZone()}. New reminders are due at their time in this zone, as set on this device.
      </p>
      <p className="text-sm text-neutral-600">Switch, add or sign out of accounts from the account menu at the top.</p>
    </section>
  );
}
