import { useEffect, useId, useState, type FormEvent, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { AuthMethod, AuthStep, SignInController } from './controller';
import { MIN_PASSWORD } from './messages';

function Field({ label, children }: { label: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium mouse:text-[13px]">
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

export const linkClass =
  'inline-flex min-h-11 cursor-pointer items-center rounded-lg px-2 text-sm font-medium text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline focus-visible:outline-2 disabled:pointer-events-none disabled:opacity-50 mouse:min-h-8';

/** Sign-in boxes are a size up: one field, one button, nothing else on the page. */
const inputClass = 'h-12 mouse:h-10';
const formClass = 'flex flex-col gap-4';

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
    <form className={formClass} onSubmit={submit(send)}>
      <Field label="Email">
        {(id) => (
          <Input
            id={id}
            type="email"
            autoComplete="email"
            className={inputClass}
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
              className={inputClass}
              required
              minLength={method === 'signup' ? MIN_PASSWORD : undefined}
              autoComplete={method === 'signup' ? 'new-password' : 'current-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          )}
        </Field>
      )}
      <Button type="submit" size="lg" className="mt-1 w-full" loading={busy}>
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
    <form className={formClass} onSubmit={submit(() => void controller.verifyCode(code, password))}>
      <p className="text-sm leading-relaxed text-muted-foreground">
        Enter the 6-digit code from the email sent to <span className="font-medium wrap-anywhere text-foreground">{step.email}</span>, or open the link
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
            className="h-14 px-2 text-center indent-[0.4em] text-[1.625rem] font-semibold tracking-[0.4em] tabular-nums mouse:h-14 mouse:px-2 mouse:text-[1.625rem]"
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
              className={inputClass}
              required
              minLength={MIN_PASSWORD}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          )}
        </Field>
      )}
      <Button type="submit" size="lg" className="mt-1 w-full" loading={busy}>
        {reset ? 'Set password and sign in' : 'Sign in'}
      </Button>
      <div className="-mx-2 -mb-2 flex justify-between text-sm">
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
    <form className={formClass} onSubmit={submit(() => void controller.setPassword(password))}>
      <Field label="New password">
        {(id) => (
          <Input
            id={id}
            type="password"
            autoComplete="new-password"
            className={inputClass}
            required
            autoFocus
            minLength={MIN_PASSWORD}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        )}
      </Field>
      <Button type="submit" size="lg" className="mt-1 w-full" loading={busy}>
        Save password
      </Button>
    </form>
  );
}
