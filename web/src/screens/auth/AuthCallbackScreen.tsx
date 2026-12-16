import { useEffect, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { LoaderCircle } from 'lucide-react';
import { takeReturn } from '@/auth';
import { AuthFrame } from './AuthFrame';
import { NewPasswordForm, linkClass } from './forms';
import { useSignIn } from './useSignIn';

/** Landing page of the emailed sign-in links (and of confirmation and reset links sent by older builds). */
export function AuthCallbackScreen() {
  const navigate = useNavigate();
  const { controller, state } = useSignIn();
  const started = useRef(false);
  const { step, busy } = state;

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const href = window.location.href;
    // The tokens must not stay in the address bar or the history.
    window.history.replaceState(window.history.state, '', window.location.pathname);
    void controller.completeLink(href);
  }, [controller]);

  useEffect(() => {
    // Back to where the person was heading when they asked for the link (an invite, usually).
    if (step.kind === 'done') navigate(takeReturn() ?? '/contacts', { replace: true });
  }, [step, navigate]);

  if (step.kind === 'new-password') {
    return (
      <AuthFrame title="Choose a new password" state={state}>
        <NewPasswordForm controller={controller} busy={busy} />
      </AuthFrame>
    );
  }
  return (
    <AuthFrame
      title={state.error ? 'Sign-in link' : 'Signing in…'}
      state={state}
      footer={
        state.error && (
          <Link to="/signin" className={linkClass}>
            Sign in again
          </Link>
        )
      }
    >
      {!state.error && (
        <p role="status" className="flex items-center gap-2.5 text-sm text-muted-foreground">
          <LoaderCircle aria-hidden className="size-4 animate-spin motion-reduce:animate-none" />
          Checking the link…
        </p>
      )}
    </AuthFrame>
  );
}
