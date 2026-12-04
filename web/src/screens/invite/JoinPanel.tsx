import { useEffect, useId, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/Skeleton';
import { rememberReturn } from '@/auth';
import { InviteError, peekInvite, rememberJoin, type InvitePeek } from '@/invites';
import { AuthFrame } from '@/screens/auth/AuthFrame';
import { CodeForm } from '@/screens/auth/forms';
import { useSignedInElsewhere } from '@/screens/auth/useSignedInElsewhere';
import { useSignIn } from '@/screens/auth/useSignIn';
import { useRuntime } from '@/shell';
import { CLOSED_TITLE, closedText } from './messages';

type Peek = { kind: 'loading' } | { kind: 'failed'; offline: boolean } | { kind: 'ready'; invite: InvitePeek };

/**
 * The invite page for someone not signed in (§1.8): who invited them and to what, their full
 * name, and one button. Join is the explicit accept: it sends the code to the invited email, and
 * once the code (or the link in the same mail) signs them in, the invite screen finishes the job.
 */
export function JoinPanel({ token, path }: { token: string; path: string }) {
  const { manager } = useRuntime();
  const id = useId();
  const { controller, state } = useSignIn();
  const [peek, setPeek] = useState<Peek>({ kind: 'loading' });
  const [name, setName] = useState('');
  const [nameError, setNameError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const { step, busy } = state;

  useEffect(() => {
    let current = true;
    peekInvite(manager.anonClient(), token).then(
      (invite) => current && setPeek({ kind: 'ready', invite }),
      (e: unknown) => current && setPeek({ kind: 'failed', offline: e instanceof InviteError && e.code === 'offline' }),
    );
    return () => {
      current = false;
    };
  }, [manager, token, attempt]);

  useSignedInElsewhere(step.kind === 'code', path);

  if (peek.kind === 'loading') {
    return (
      <AuthFrame title="Invite" state={{ notice: null, error: null }}>
        <div role="status" aria-label="Checking the invite…" className="flex flex-col gap-3">
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
      </AuthFrame>
    );
  }
  if (peek.kind === 'failed') {
    return (
      <AuthFrame title="Invite" state={{ notice: null, error: null }}>
        <p role="alert" className="rounded-md bg-red-50 dark:bg-red-950/40 p-3 text-sm text-red-900 dark:text-red-200">
          {peek.offline ? 'Cannot reach the server. Opening an invite needs a connection.' : 'The invite could not be loaded.'}
        </p>
        <Button
          onClick={() => {
            setPeek({ kind: 'loading' });
            setAttempt((n) => n + 1);
          }}
        >
          Try again
        </Button>
      </AuthFrame>
    );
  }
  const { invite } = peek;
  if (invite.state !== 'pending') {
    const reason = invite.state === 'revoked' ? 'not_found' : invite.state;
    return (
      <AuthFrame title={CLOSED_TITLE[reason]} state={{ notice: null, error: null }}>
        <p role="status" data-testid="invite-closed" className="text-sm">
          {closedText(reason, invite.state === 'not_found' ? null : invite.orgName)}
        </p>
      </AuthFrame>
    );
  }

  const join = (e: FormEvent) => {
    e.preventDefault();
    if (!invite.hasAccount && !name.trim()) return setNameError('Enter your name.');
    rememberJoin(token, invite.hasAccount ? '' : name);
    rememberReturn(path);
    void controller.requestCode(invite.invitedEmail);
  };

  if (step.kind === 'code') {
    return (
      <AuthFrame title="Check your email" state={{ notice: null, error: state.error }}>
        <CodeForm controller={controller} step={step} busy={busy} />
      </AuthFrame>
    );
  }
  return (
    <AuthFrame title={`Join ${invite.orgName}`} state={{ notice: null, error: state.error }}>
      <p className="rounded-xl bg-muted p-4 text-sm" data-testid="invite-summary">
        <strong>{invite.inviterName ?? 'Someone'}</strong> invited you to{' '}
        {invite.createsOrg ? 'be the first owner of' : 'join'} <strong>{invite.orgName}</strong> as{' '}
        <span className="font-medium break-all">{invite.invitedEmail}</span>.
      </p>
      <form className="flex flex-col gap-3" onSubmit={join} noValidate>
        {!invite.hasAccount && (
          <div className="flex flex-col gap-1">
            <label htmlFor={`${id}-name`} className="text-sm font-medium">
              Your full name
            </label>
            <Input
              id={`${id}-name`}
              autoComplete="name"
              autoFocus
              maxLength={120}
              aria-invalid={nameError !== null}
              aria-describedby={nameError ? `${id}-name-error` : undefined}
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setNameError(null);
              }}
            />
            {nameError && (
              <p id={`${id}-name-error`} role="alert" className="text-sm text-red-700 dark:text-red-300">
                {nameError}
              </p>
            )}
          </div>
        )}
        <Button type="submit" loading={busy}>
          Join {invite.orgName}
        </Button>
        <p className="text-center text-xs text-muted-foreground">We will email a 6-digit code to confirm it is you.</p>
      </form>
    </AuthFrame>
  );
}
