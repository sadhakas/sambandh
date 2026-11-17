import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { rememberReturn, takeReturn } from '@/auth';
import { useApp } from '@/shell';
import { AuthFrame } from './AuthFrame';
import type { AuthStep } from './controller';
import { CodeForm, linkClass, NewPasswordForm, StartForm } from './forms';
import { useSignedInElsewhere } from './useSignedInElsewhere';
import { useSignIn } from './useSignIn';

function titleOf(step: AuthStep, adding: boolean): string {
  if (step.kind === 'new-password') return 'Choose a new password';
  if (step.kind === 'done') return 'Signed in';
  if (step.kind === 'code') return 'Check your email';
  return adding ? 'Add account' : 'Sign in';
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
 * Sign in with a code sent by email (the same mail carries a link), or with a password by those
 * who set one in Settings (§1.1). A forgotten password needs no reset: sign in with a code and
 * set a new one. With an account already signed in this is "Add account" (§1.9).
 */
export function SignInScreen() {
  const { accounts } = useApp();
  const navigate = useNavigate();
  const location = useLocation();
  const { controller, state } = useSignIn();
  const [email, setEmail] = useState(() => initialEmail(location.state));
  const { step, busy } = state;
  const adding = accounts.length > 0;
  const target = returnPath(location.state);

  // The link in the mail may be opened instead of typing the code: it lands on the same page.
  useEffect(() => {
    if (target !== '/contacts') rememberReturn(target);
  }, [target]);
  useSignedInElsewhere(step.kind === 'code', target);

  useEffect(() => {
    if (step.kind !== 'done') return;
    takeReturn();
    navigate(target, { replace: true });
  }, [step, navigate, target]);

  const method = step.kind === 'start' ? step.method : null;
  const footer = (
    <>
      {method === 'code' && (
        <button type="button" className={linkClass} onClick={() => controller.choose('password')}>
          Use a password instead
        </button>
      )}
      {method === 'password' && (
        <button type="button" className={linkClass} onClick={() => controller.choose('code')}>
          Forgot it? Sign in with an emailed code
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
      {step.kind === 'start' && (
        <StartForm
          key={step.method}
          controller={controller}
          method={step.method === 'password' ? 'password' : 'code'}
          busy={busy}
          email={email}
          onEmail={setEmail}
        />
      )}
      {step.kind === 'code' && <CodeForm key={step.method} controller={controller} step={step} busy={busy} />}
      {step.kind === 'new-password' && <NewPasswordForm controller={controller} busy={busy} />}
    </AuthFrame>
  );
}
