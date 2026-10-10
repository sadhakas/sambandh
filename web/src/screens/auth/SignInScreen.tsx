import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { cn } from '@/lib/utils';
import { useApp } from '@/shell';
import { AuthFrame } from './AuthFrame';
import type { AuthMethod, AuthStep } from './controller';
import { CodeForm, linkClass, NewPasswordForm, StartForm } from './forms';
import { useSignIn } from './useSignIn';

const TITLES: Record<AuthMethod, string> = {
  code: 'Sign in',
  password: 'Sign in',
  signup: 'Create a password',
  reset: 'Reset password',
};

function titleOf(step: AuthStep, adding: boolean): string {
  if (step.kind === 'new-password') return 'Choose a new password';
  if (step.kind === 'done') return 'Signed in';
  if (adding && (step.method === 'code' || step.method === 'password')) return 'Add account';
  return TITLES[step.method];
}

/** Where to go after signing in: back to the page that sent us here, else the contacts. */
export function returnPath(state: unknown): string {
  const from = (state as { from?: unknown } | null)?.from;
  return typeof from === 'string' && /^\/(?!\/)/.test(from) && !from.startsWith('/signin') ? from : '/contacts';
}

/** An email to start with, e.g. the invited email when adding its account from an invite (§1.8). */
export function initialEmail(state: unknown): string {
  const email = (state as { email?: unknown } | null)?.email;
  return typeof email === 'string' ? email : '';
}

/**
 * Sign in by emailed code or link, or by password; create a password; reset it (§1.1, §1.11).
 * With an account already signed in this is "Add account" (§1.9).
 */
export function SignInScreen() {
  const { accounts } = useApp();
  const navigate = useNavigate();
  const location = useLocation();
  const { controller, state } = useSignIn();
  const [email, setEmail] = useState(() => initialEmail(location.state));
  const { step, busy } = state;
  const adding = accounts.length > 0;

  useEffect(() => {
    if (step.kind === 'done') navigate(returnPath(location.state), { replace: true });
  }, [step, navigate, location.state]);

  const methodTab = (method: 'code' | 'password', label: string) => (
    <button
      type="button"
      aria-pressed={step.kind === 'start' && step.method === method}
      onClick={() => controller.choose(method)}
      className={cn(
        'flex-1 rounded-md px-3 py-2 text-sm focus-visible:outline-2',
        step.kind === 'start' && step.method === method ? 'bg-background font-medium shadow-sm' : 'text-neutral-600',
      )}
    >
      {label}
    </button>
  );

  const signingIn = step.kind === 'start' && (step.method === 'code' || step.method === 'password');
  const footer = (
    <>
      {signingIn && (
        <>
          <button type="button" className={linkClass} onClick={() => controller.choose('reset')}>
            Forgot password?
          </button>
          <button type="button" className={linkClass} onClick={() => controller.choose('signup')}>
            Invited? Create a password
          </button>
        </>
      )}
      {step.kind === 'start' && !signingIn && (
        <button type="button" className={linkClass} onClick={() => controller.choose('code')}>
          Back to sign in
        </button>
      )}
      {adding && step.kind !== 'new-password' && (
        <Link to="/contacts" className={linkClass}>
          Cancel
        </Link>
      )}
    </>
  );

  return (
    <AuthFrame title={titleOf(step, adding)} state={state} footer={footer}>
      {signingIn && (
        <div className="flex gap-1 rounded-lg bg-muted p-1" role="group" aria-label="Sign-in method">
          {methodTab('code', 'Email code or link')}
          {methodTab('password', 'Password')}
        </div>
      )}
      {step.kind === 'start' && (
        <StartForm key={step.method} controller={controller} method={step.method} busy={busy} email={email} onEmail={setEmail} />
      )}
      {step.kind === 'code' && <CodeForm key={step.method} controller={controller} step={step} busy={busy} />}
      {step.kind === 'new-password' && <NewPasswordForm controller={controller} busy={busy} />}
    </AuthFrame>
  );
}
