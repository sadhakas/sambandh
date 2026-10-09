import { isAuthRetryableFetchError, isAuthSessionMissingError, type AuthError } from '@supabase/supabase-js';

export type AuthFlowErrorCode = 'invalid_code' | 'invalid_credentials' | 'invalid_link' | 'rate_limited' | 'offline';

/** Generic sign-in failure; never says whether the email is invited or known. */
export class AuthFlowError extends Error {
  readonly code: AuthFlowErrorCode;
  constructor(code: AuthFlowErrorCode) {
    super(code);
    this.name = 'AuthFlowError';
    this.code = code;
  }
}

export function isOffline(error: AuthError): boolean {
  return isAuthRetryableFetchError(error) || error.status === 0 || (error.status ?? 0) >= 500;
}

export function flowError(error: AuthError, fallback: AuthFlowErrorCode): AuthFlowError {
  if (isOffline(error)) return new AuthFlowError('offline');
  if (error.status === 429) return new AuthFlowError('rate_limited');
  return new AuthFlowError(fallback);
}

/** Server answers meaning this session or user is gone for good (revoked, deleted, banned). */
const REVOKED = new Set([
  'session_not_found',
  'session_expired',
  'user_not_found',
  'user_banned',
  'refresh_token_not_found',
  'refresh_token_already_used',
]);

export function isRevoked(error: AuthError): boolean {
  // supabase-js reports the server's session_not_found as a missing session and drops it.
  if (isAuthSessionMissingError(error)) return true;
  return !isOffline(error) && error.code !== undefined && REVOKED.has(error.code);
}
