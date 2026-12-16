import { useCallback, useEffect, useId, useState, type FormEvent } from 'react';
import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { LocalDb } from '@/db/local';
import { deviceTimeZone } from '@/mutations';
import { MIN_PASSWORD, PASSWORD_TOO_SHORT } from '@/screens/auth/messages';
import { useLocalQuery, useRuntime, useScope, useSession } from '@/shell';
import { useAdminAction, useOnline } from '../admin/useAdminAction';
import { rowClass, rowHelpClass, rowTitleClass, SettingsSection } from './parts';

const formClass = `${rowClass} flex flex-col gap-x-6 gap-y-2.5 @xl:flex-row @xl:items-start`;
const labelClass = 'flex min-w-0 flex-1 flex-col gap-0.5 @xl:pt-1';
const controlClass = 'flex gap-2 @xl:w-80 @xl:shrink-0';

/** The person's own full name (§1.13): shown to teammates on notes, calls, reminders and member lists. */
function NameForm() {
  const id = useId();
  const { session, state } = useSession();
  const { busy, run } = useAdminAction();
  const online = useOnline();
  const [saved, setSaved] = useState<string | null>(null);
  const [name, setName] = useState('');
  const ready = state.status === 'ready';

  useEffect(() => {
    if (!ready || !online) return;
    let current = true;
    session.adminCall((api) => api.profileName()).then(
      (n) => {
        if (!current) return;
        setSaved(n ?? '');
        setName(n ?? '');
      },
      () => current && setSaved(''),
    );
    return () => {
      current = false;
    };
  }, [session, ready, online]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const next = name.trim();
    if (await run('Saving your name', (api) => api.setProfileName(next), 'Name saved')) setSaved(next);
  };
  return (
    <form onSubmit={(e) => void submit(e)} className={formClass} aria-label="Your name">
      <div className={labelClass}>
        <label htmlFor={id} className={rowTitleClass}>
          Full name
        </label>
        <p className={rowHelpClass}>
          {online ? 'Teammates see this on your notes, calls and reminders.' : 'Changing your name needs a connection.'}
        </p>
      </div>
      <div className={controlClass}>
        <Input
          id={id}
          autoComplete="name"
          maxLength={120}
          placeholder={saved === null && online ? 'Loading…' : 'Your name'}
          disabled={!online}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <Button type="submit" loading={busy} disabled={!online || !name.trim() || name.trim() === saved}>
          Save
        </Button>
      </div>
    </form>
  );
}

/** A password is optional (§1.1): sign-in by emailed code always works, also to replace a forgotten one. */
function PasswordForm() {
  const id = useId();
  const { manager, notices } = useRuntime();
  const { session } = useSession();
  const online = useOnline();
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (password.length < MIN_PASSWORD) return setError(PASSWORD_TOO_SHORT);
    setBusy(true);
    setError(null);
    try {
      await manager.setPassword(session.accountId, password);
      setPassword('');
      notices.push({ kind: 'info', text: 'Password saved' });
    } catch {
      setError('The password was not saved. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={(e) => void submit(e)} className={formClass} aria-label="Password">
      <div className={labelClass}>
        <label htmlFor={id} className={rowTitleClass}>
          Password <span className="font-normal text-muted-foreground">(optional)</span>
        </label>
        {error ? (
          <p id={`${id}-error`} role="alert" className="text-sm leading-relaxed font-medium text-danger-foreground mouse:text-[13px]">
            {error}
          </p>
        ) : (
          <p id={`${id}-hint`} className={rowHelpClass}>
            Sign in faster with a password. An emailed code always works too.
          </p>
        )}
      </div>
      <div className={controlClass}>
        <Input
          id={id}
          type="password"
          autoComplete="new-password"
          placeholder="New password"
          disabled={!online}
          aria-invalid={error !== null}
          aria-describedby={error ? `${id}-error` : `${id}-hint`}
          className="aria-invalid:border-danger"
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            setError(null);
          }}
        />
        <Button type="submit" variant="outline" loading={busy} disabled={!online || !password}>
          Set
        </Button>
      </div>
    </form>
  );
}

/** The name sync delivered for this account, so the picture here matches the one in the account menu. */
function useLocalName(accountId: string): string | null {
  const query = useCallback(
    (db: LocalDb) =>
      db.query<{ full_name: string }>("SELECT full_name FROM org_members WHERE user_id = ? AND trim(coalesce(full_name, '')) <> '' LIMIT 1", [accountId]),
    [accountId],
  );
  return useLocalQuery(query).data?.[0]?.full_name.trim() ?? null;
}

/** Who is signed in, their name and password, and the time zone new reminders are saved with (§1.9, §1.13, §6.5). */
export function AccountSection() {
  const { session } = useSession();
  const { org } = useScope();
  const email = session.account.email;
  const name = useLocalName(session.accountId);
  return (
    <SettingsSection titleId="account-title" title="Account" description="Switch, add or sign out of accounts from the account menu at the top.">
      <div className={`${rowClass} flex items-center gap-3.5`}>
        <Avatar name={name ?? email} className="size-11 text-[15px]" />
        <p className="min-w-0 text-sm leading-snug text-muted-foreground mouse:text-[13px]">
          Signed in as <span className="block text-[15px] font-medium wrap-anywhere text-foreground mouse:text-sm">{email}</span>
          {org?.role && (
            <span className="block">
              <span className="sr-only">, </span>
              {org.role} of <span className="font-medium text-foreground">{org.name}</span>
            </span>
          )}
          <span className="sr-only">.</span>
        </p>
      </div>
      <NameForm />
      <PasswordForm />
      <p data-testid="time-zone" className={`${rowClass} text-sm leading-relaxed text-muted-foreground mouse:text-[13px]`}>
        Time zone: <span className="font-medium text-foreground">{deviceTimeZone()}</span>. New reminders are due at their time in this zone, as set
        on this device.
      </p>
    </SettingsSection>
  );
}
