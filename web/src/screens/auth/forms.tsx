import { useEffect, useId, useState, type FormEvent, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { AuthMethod, AuthStep, SignInController } from './controller';
import { MIN_PASSWORD } from './messages';

function Field({ label, children }: { label: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      {children(id)}
    </div>
  );
}

function submit(action: () => void) {
  return (e: FormEvent) => {
    e.preventDefault();
    action();
  };
}

export const linkClass = 'rounded text-foreground/80 underline underline-offset-2 focus-visible:outline-2 disabled:opacity-50';

const SUBMIT: Record<AuthMethod, string> = {
  code: 'Email me a code',
  password: 'Sign in',
  signup: 'Create password',
  reset: 'Email me a reset code',
};

/** Email, plus a password for password sign-in and sign-up. */
export function StartForm({
  controller,
  method,
  busy,
  email,
  onEmail,
}: {
  controller: SignInController;
  method: AuthMethod;
  busy: boolean;
  email: string;
  onEmail: (email: string) => void;
}) {
  const [password, setPassword] = useState('');
  const send = () => {
    if (method === 'code') void controller.requestCode(email);
    else if (method === 'password') void controller.password(email, password);
    else if (method === 'signup') void controller.signUp(email, password);
    else void controller.requestReset(email);
  };
  const withPassword = method === 'password' || method === 'signup';
  return (
    <form className="flex flex-col gap-3" onSubmit={submit(send)}>
      <Field label="Email">
        {(id) => (
          <Input
            id={id}
            type="email"
            autoComplete="email"
            required
            autoFocus
            value={email}
            onChange={(e) => onEmail(e.target.value)}
          />
        )}
      </Field>
      {withPassword && (
        <Field label="Password">
          {(id) => (
            <Input
              id={id}
              type="password"
              required
              minLength={method === 'signup' ? MIN_PASSWORD : undefined}
              autoComplete={method === 'signup' ? 'new-password' : 'current-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          )}
        </Field>
      )}
      <Button type="submit" loading={busy}>
        {SUBMIT[method]}
      </Button>
    </form>
  );
}

/** The emailed 6-digit code; a reset also sets the new password here. */
export function CodeForm({ controller, step, busy }: { controller: SignInController; step: Extract<AuthStep, { kind: 'code' }>; busy: boolean }) {
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const reset = step.method === 'reset';
  // Six digits are the whole code: no button to press (a reset still needs its new password).
  const digits = code.replace(/\D/g, '');
  useEffect(() => {
    if (!reset && digits.length === 6) void controller.verifyCode(digits);
  }, [digits, reset, controller]);
  return (
    <form className="flex flex-col gap-3" onSubmit={submit(() => void controller.verifyCode(code, password))}>
      <p className="text-sm text-muted-foreground">
        Enter the 6-digit code from the email sent to <span className="font-medium">{step.email}</span>, or open the link
        in that email on this device.
      </p>
      <Field label="6-digit code">
        {(id) => (
          <Input
            id={id}
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9 ]*"
            required
            autoFocus
            maxLength={12}
            className="text-center text-xl tracking-[0.4em] sm:text-xl"
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
        )}
      </Field>
      {reset && (
        <Field label="New password">
          {(id) => (
            <Input
              id={id}
              type="password"
              autoComplete="new-password"
              required
              minLength={MIN_PASSWORD}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          )}
        </Field>
      )}
      <Button type="submit" loading={busy}>
        {reset ? 'Set password and sign in' : 'Sign in'}
      </Button>
      <div className="flex justify-between text-sm">
        <button type="button" className={linkClass} disabled={busy} onClick={() => void controller.resend()}>
          Send again
        </button>
        <button type="button" className={linkClass} disabled={busy} onClick={() => controller.back()}>
          Use another email
        </button>
      </div>
    </form>
  );
}

export function NewPasswordForm({ controller, busy }: { controller: SignInController; busy: boolean }) {
  const [password, setPassword] = useState('');
  return (
    <form className="flex flex-col gap-3" onSubmit={submit(() => void controller.setPassword(password))}>
      <Field label="New password">
        {(id) => (
          <Input
            id={id}
            type="password"
            autoComplete="new-password"
            required
            autoFocus
            minLength={MIN_PASSWORD}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        )}
      </Field>
      <Button type="submit" loading={busy}>
        Save password
      </Button>
    </form>
  );
}
