import { useEffect, useId, useState, type FormEvent } from 'react';
import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/Skeleton';
import { rememberReturn } from '@/auth';
import { InviteError, peekInvite, rememberJoin, type InvitePeek } from '@/invites';
import { AuthFrame, errorClass } from '@/screens/auth/AuthFrame';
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
          <Skeleton className="h-20 w-full rounded-xl" />
          <Skeleton className="h-12 w-full rounded-xl" />
          <Skeleton className="h-12 w-full rounded-xl" />
        </div>
      </AuthFrame>
    );
  }
  if (peek.kind === 'failed') {
    return (
      <AuthFrame title="Invite" state={{ notice: null, error: null }}>
        <p role="alert" className={errorClass}>
          {peek.offline ? 'Cannot reach the server. Opening an invite needs a connection.' : 'The invite could not be loaded.'}
        </p>
        <Button
          size="lg"
          className="w-full"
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
        <p role="status" data-testid="invite-closed" className="text-sm leading-relaxed text-muted-foreground">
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
      <div className="flex items-start gap-3 rounded-xl border border-border bg-muted/50 p-4">
        <Avatar name={invite.inviterName ?? 'Someone'} className="size-9 text-[13px]" />
        <p className="min-w-0 self-center text-sm leading-relaxed" data-testid="invite-summary">
          <strong className="font-semibold">{invite.inviterName ?? 'Someone'}</strong> invited you to{' '}
          {invite.createsOrg ? 'be the first owner of' : 'join'} <strong className="font-semibold">{invite.orgName}</strong> as{' '}
          <span className="font-medium wrap-anywhere">{invite.invitedEmail}</span>.
        </p>
      </div>
      <form className="flex flex-col gap-4" onSubmit={join} noValidate>
        {!invite.hasAccount && (
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-name`} className="text-sm font-medium mouse:text-[13px]">
              Your full name
            </label>
            <Input
              id={`${id}-name`}
              autoComplete="name"
              autoFocus
              maxLength={120}
              className="h-12 aria-invalid:border-danger mouse:h-10"
              aria-invalid={nameError !== null}
              aria-describedby={nameError ? `${id}-name-error` : undefined}
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setNameError(null);
              }}
            />
            {nameError && (
              <p id={`${id}-name-error`} role="alert" className="text-sm font-medium text-danger-foreground mouse:text-[13px]">
                {nameError}
              </p>
            )}
          </div>
        )}
        <Button type="submit" size="lg" className="h-auto min-h-12 w-full py-2 whitespace-normal mouse:h-auto mouse:min-h-10" loading={busy}>
          Join {invite.orgName}
        </Button>
        <p className="text-center text-[13px] text-muted-foreground">We will email a 6-digit code to confirm it is you.</p>
      </form>
    </AuthFrame>
  );
}
