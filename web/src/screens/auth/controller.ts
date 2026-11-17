import { AuthFlowError, INVITE_NOTICE, type Account, type SignInFlow } from '@/auth';
import { authErrorText, MIN_PASSWORD, PASSWORD_TOO_SHORT, type AuthErrorContext } from './messages';

export type SignInPort = Pick<
  SignInFlow,
  'requestEmail' | 'signUp' | 'requestReset' | 'verifyCode' | 'verifyResetCode' | 'password' | 'completeLink'
>;

export type AuthMethod = 'code' | 'password' | 'signup' | 'reset';

export type AuthStep =
  /** Email (and password for password sign-in and sign-up). */
  | { kind: 'start'; method: AuthMethod }
  /** The email was requested; enter the 6-digit code (plus the new password for a reset) or open the link. */
  | { kind: 'code'; method: 'code' | 'signup' | 'reset'; email: string }
  /** Signed in through a reset; the new password is still to be saved. */
  | { kind: 'new-password'; account: Account }
  | { kind: 'done'; account: Account };

export interface AuthViewState {
  step: AuthStep;
  busy: boolean;
  /** Always the generic invite notice after a request (§1.1). */
  notice: string | null;
  error: string | null;
}

export interface SignInControllerOptions {
  flow: SignInPort;
  setPassword: (accountId: string, password: string) => Promise<void>;
}

/** Whether a sign-in link came from a password reset. */
export function linkPurpose(href: string): 'reset' | 'signin' {
  try {
    const url = new URL(href);
    const type = new URLSearchParams(url.hash.replace(/^#/, '')).get('type') ?? url.searchParams.get('type');
    return type === 'recovery' ? 'reset' : 'signin';
  } catch {
    return 'signin';
  }
}

/** The sign-in, sign-up and reset screens' state, outside React. */
export class SignInController {
  private current: AuthViewState = { step: { kind: 'start', method: 'code' }, busy: false, notice: null, error: null };
  private readonly listeners = new Set<() => void>();

  constructor(private readonly opts: SignInControllerOptions) {}

  get state(): AuthViewState {
    return this.current;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  choose(method: AuthMethod): void {
    if (this.current.busy) return;
    this.set({ step: { kind: 'start', method }, notice: null, error: null });
  }

  back(): void {
    const { step } = this.current;
    this.choose(step.kind === 'code' || step.kind === 'start' ? step.method : 'code');
  }

  requestCode(email: string): Promise<void> {
    return this.request(email, 'code', (e) => this.opts.flow.requestEmail(e));
  }

  signUp(email: string, password: string): Promise<void> {
    if (password.length < MIN_PASSWORD) return this.fail(PASSWORD_TOO_SHORT);
    return this.request(email, 'signup', (e) => this.opts.flow.signUp(e, password));
  }

  requestReset(email: string): Promise<void> {
    return this.request(email, 'reset', (e) => this.opts.flow.requestReset(e));
  }

  /** Sends the email of the current code step again. */
  resend(): Promise<void> {
    const { step } = this.current;
    if (step.kind !== 'code') return Promise.resolve();
    return step.method === 'reset' ? this.requestReset(step.email) : this.requestCode(step.email);
  }

  /** Completes the code step; a reset also needs the new password. */
  verifyCode(code: string, newPassword = ''): Promise<void> {
    const { step } = this.current;
    if (step.kind !== 'code') return Promise.resolve();
    if (step.method !== 'reset') {
      return this.run('code', async () => {
        const account = await this.opts.flow.verifyCode(step.email, code);
        this.set({ step: { kind: 'done', account } });
      });
    }
    if (newPassword.length < MIN_PASSWORD) return this.fail(PASSWORD_TOO_SHORT);
    return this.run('code', async () => {
      const account = await this.opts.flow.verifyResetCode(step.email, code);
      this.set({ step: { kind: 'new-password', account }, notice: null });
      await this.savePassword(account, newPassword);
    });
  }

  password(email: string, password: string): Promise<void> {
    const address = email.trim();
    if (!address) return this.fail('Enter your email address.');
    return this.run('password', async () => {
      const account = await this.opts.flow.password(address, password);
      this.set({ step: { kind: 'done', account } });
    });
  }

  completeLink(href: string): Promise<void> {
    return this.run('link', async () => {
      try {
        const account = await this.opts.flow.completeLink(href);
        this.set({ step: linkPurpose(href) === 'reset' ? { kind: 'new-password', account } : { kind: 'done', account } });
      } catch (error) {
        this.set({ step: { kind: 'start', method: 'code' } });
        throw error;
      }
    });
  }

  setPassword(password: string): Promise<void> {
    const { step } = this.current;
    if (step.kind !== 'new-password') return Promise.resolve();
    if (password.length < MIN_PASSWORD) return this.fail(PASSWORD_TOO_SHORT);
    return this.run('new-password', () => this.savePassword(step.account, password));
  }

  private async savePassword(account: Account, password: string): Promise<void> {
    try {
      await this.opts.setPassword(account.id, password);
    } catch (error) {
      this.set({ error: authErrorText(error, 'new-password') });
      return;
    }
    this.set({ step: { kind: 'done', account } });
  }

  private request(
    email: string,
    method: 'code' | 'signup' | 'reset',
    send: (email: string) => Promise<string>,
  ): Promise<void> {
    const address = email.trim();
    if (!address) return this.fail('Enter your email address.');
    return this.run('code', async () => {
      // Whether the email is invited is never shown: every request that reached the server ends in
      // the same notice (§1.1). No connection and too many tries are said, so nobody waits for mail
      // that was never sent.
      try {
        await send(address);
      } catch (error) {
        if (error instanceof AuthFlowError && (error.code === 'offline' || error.code === 'rate_limited')) throw error;
      }
      this.set({ step: { kind: 'code', method, email: address }, notice: INVITE_NOTICE });
    });
  }

  private async run(context: AuthErrorContext, action: () => Promise<void>): Promise<void> {
    if (this.current.busy) return;
    this.set({ busy: true, error: null });
    try {
      await action();
    } catch (error) {
      this.set({ error: authErrorText(error, context) });
    } finally {
      this.set({ busy: false });
    }
  }

  private fail(error: string): Promise<void> {
    if (!this.current.busy) this.set({ error });
    return Promise.resolve();
  }

  private set(patch: Partial<AuthViewState>): void {
    this.current = { ...this.current, ...patch };
    for (const l of this.listeners) l();
  }
}
