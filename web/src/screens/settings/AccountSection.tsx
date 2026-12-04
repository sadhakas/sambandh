import { useEffect, useId, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { deviceTimeZone } from '@/mutations';
import { MIN_PASSWORD, PASSWORD_TOO_SHORT } from '@/screens/auth/messages';
import { useRuntime, useScope, useSession } from '@/shell';
import { useAdminAction, useOnline } from '../admin/useAdminAction';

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
    <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-1" aria-label="Your name">
      <label htmlFor={id} className="text-sm font-medium">
        Full name
      </label>
      <div className="flex gap-2">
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
      <p className="text-xs text-muted-foreground">
        {online ? 'Teammates see this on your notes, calls and reminders.' : 'Changing your name needs a connection.'}
      </p>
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
    <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-1" aria-label="Password">
      <label htmlFor={id} className="text-sm font-medium">
        Password <span className="font-normal text-muted-foreground">(optional)</span>
      </label>
      <div className="flex gap-2">
        <Input
          id={id}
          type="password"
          autoComplete="new-password"
          placeholder="New password"
          disabled={!online}
          aria-invalid={error !== null}
          aria-describedby={error ? `${id}-error` : `${id}-hint`}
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
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-xs text-red-700 dark:text-red-300">
          {error}
        </p>
      ) : (
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          Sign in faster with a password. An emailed code always works too.
        </p>
      )}
    </form>
  );
}

/** Who is signed in, their name and password, and the time zone new reminders are saved with (§1.9, §1.13, §6.5). */
export function AccountSection() {
  const { session } = useSession();
  const { org } = useScope();
  return (
    <section aria-labelledby="account-title" className="flex flex-col gap-3">
      <h2 id="account-title" className="text-base font-semibold">
        Account
      </h2>
      <p className="text-sm text-foreground/80">
        Signed in as <span className="font-medium break-all">{session.account.email}</span>
        {org?.role && (
          <>
            , {org.role} of <span className="font-medium">{org.name}</span>
          </>
        )}
        .
      </p>
      <NameForm />
      <PasswordForm />
      <p data-testid="time-zone" className="text-sm text-foreground/80">
        Time zone: {deviceTimeZone()}. New reminders are due at their time in this zone, as set on this device.
      </p>
      <p className="text-sm text-muted-foreground">Switch, add or sign out of accounts from the account menu at the top.</p>
    </section>
  );
}
