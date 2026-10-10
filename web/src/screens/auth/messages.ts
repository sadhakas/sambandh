import { AuthFlowError } from '@/auth';

export type AuthErrorContext = 'code' | 'password' | 'link' | 'new-password';

export const MIN_PASSWORD = 6;

export const PASSWORD_TOO_SHORT = `Use at least ${MIN_PASSWORD} characters for the password.`;

const REFUSED: Record<AuthErrorContext, string> = {
  code: 'That code is wrong or has expired. Check the newest email or ask for a new code.',
  password: 'Email or password is incorrect.',
  link: 'This sign-in link is invalid or has expired. Ask for a new one below.',
  'new-password': `The new password was not accepted. ${PASSWORD_TOO_SHORT}`,
};

/** Never says whether an email is invited or known (§1.1). */
export function authErrorText(error: unknown, context: AuthErrorContext): string {
  if (!(error instanceof AuthFlowError)) return 'Something went wrong. Try again.';
  if (error.code === 'offline') return 'Cannot reach the server. Check your connection and try again.';
  if (error.code === 'rate_limited') return 'Too many attempts. Wait a few minutes and try again.';
  return REFUSED[context];
}
