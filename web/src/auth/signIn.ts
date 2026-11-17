import type { EmailOtpType, Session, SupabaseClient } from '@supabase/supabase-js';
import type { AuthError } from '@supabase/supabase-js';
import { AuthFlowError, flowError, isOffline } from './errors';
import { INVITE_NOTICE } from './notice';
import type { Account } from './registry';

const LINK_TYPES: readonly EmailOtpType[] = ['magiclink', 'signup', 'invite', 'recovery', 'email', 'email_change'];

/**
 * One sign-in attempt on a throwaway client. Requests (link and code, sign-up, reset) ignore
 * the server's answer and return the generic notice; completions hand the session to `adopt`,
 * which stores it under its own account.
 */
export class SignInFlow {
  constructor(
    private readonly client: SupabaseClient,
    private readonly adopt: (session: Session) => Promise<Account>,
    private readonly redirectTo?: string,
  ) {}

  /**
   * Sends the sign-in email (magic link plus 6-digit code). Whether the email is invited or known
   * is never shown; only "no connection" and "too many tries" are reported, which say nothing
   * about the address (§1.1).
   */
  async requestEmail(email: string): Promise<string> {
    let error: AuthError | null;
    try {
      ({ error } = await this.client.auth.signInWithOtp({ email: normalise(email), options: { emailRedirectTo: this.redirectTo } }));
    } catch {
      throw new AuthFlowError('offline');
    }
    if (error && isOffline(error)) throw new AuthFlowError('offline');
    if (error?.status === 429) throw new AuthFlowError('rate_limited');
    return INVITE_NOTICE;
  }

  async signUp(email: string, password: string): Promise<string> {
    await ignore(
      this.client.auth.signUp({ email: normalise(email), password, options: { emailRedirectTo: this.redirectTo } }),
    );
    return INVITE_NOTICE;
  }

  async requestReset(email: string): Promise<string> {
    await ignore(this.client.auth.resetPasswordForEmail(normalise(email), { redirectTo: this.redirectTo }));
    return INVITE_NOTICE;
  }

  /** Completes sign-in (or a first sign-up confirmation) with the emailed code. */
  verifyCode(email: string, code: string): Promise<Account> {
    return this.verify(email, code, 'email');
  }

  /** Signs in with a reset code; follow with `AccountManager.setPassword`. */
  verifyResetCode(email: string, code: string): Promise<Account> {
    return this.verify(email, code, 'recovery');
  }

  async password(email: string, password: string): Promise<Account> {
    const { data, error } = await this.client.auth.signInWithPassword({ email: normalise(email), password });
    if (error) throw flowError(error, 'invalid_credentials');
    if (!data.session) throw new AuthFlowError('invalid_credentials');
    return this.adopt(data.session);
  }

  /**
   * Completes a magic, confirmation or reset link: either the redirect target carrying the
   * session in its fragment, or a link carrying `token_hash` and `type`.
   */
  async completeLink(link: string): Promise<Account> {
    let url: URL;
    try {
      url = new URL(link);
    } catch {
      throw new AuthFlowError('invalid_link');
    }
    const fragment = new URLSearchParams(url.hash.replace(/^#/, ''));
    const accessToken = fragment.get('access_token');
    const refreshToken = fragment.get('refresh_token');
    if (accessToken && refreshToken) {
      const { data, error } = await this.client.auth.setSession({ access_token: accessToken, refresh_token: refreshToken });
      if (error) throw flowError(error, 'invalid_link');
      if (!data.session) throw new AuthFlowError('invalid_link');
      return this.adopt(data.session);
    }
    const tokenHash = url.searchParams.get('token_hash');
    const type = url.searchParams.get('type');
    const otpType = LINK_TYPES.find((t) => t === type);
    if (tokenHash && otpType) {
      const { data, error } = await this.client.auth.verifyOtp({ token_hash: tokenHash, type: otpType });
      if (error) throw flowError(error, 'invalid_link');
      if (!data.session) throw new AuthFlowError('invalid_link');
      return this.adopt(data.session);
    }
    throw new AuthFlowError('invalid_link');
  }

  private async verify(email: string, code: string, type: 'email' | 'recovery'): Promise<Account> {
    const token = code.replace(/\s+/g, '');
    if (!/^\d{6}$/.test(token)) throw new AuthFlowError('invalid_code');
    const { data, error } = await this.client.auth.verifyOtp({ email: normalise(email), token, type });
    if (error) throw flowError(error, 'invalid_code');
    if (!data.session) throw new AuthFlowError('invalid_code');
    return this.adopt(data.session);
  }
}

function normalise(email: string): string {
  return email.trim().toLowerCase();
}

async function ignore(request: Promise<unknown>): Promise<void> {
  try {
    await request;
  } catch {
    // The answer is never shown (§1.1): even network failures end in the same notice.
  }
}
