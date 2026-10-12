/** Why an org admin call (§1.4, §1.6, §2.2, §2.4) was refused, or that it could not be made. */
export type AdminErrorCode =
  | 'forbidden'
  | 'role_not_allowed'
  | 'invalid_email'
  | 'already_member'
  | 'pending_invite'
  | 'invalid_pool_roles'
  | 'cannot_resend'
  | 'cannot_revoke'
  | 'rate_limited'
  | 'last_owner'
  | 'not_found'
  | 'pool_archived'
  | 'not_org_member'
  | 'invalid_name'
  | 'offline'
  | 'server';

export class AdminError extends Error {
  constructor(readonly code: AdminErrorCode) {
    super(code);
    this.name = 'AdminError';
  }
}

/** Server messages of the invite, member and pool functions (migrations 9, 10, 13, 15, 16). */
const MESSAGES: [RegExp, AdminErrorCode][] = [
  [/^forbidden$/, 'forbidden'],
  [/^use leave_org$/, 'forbidden'],
  [/^role not allowed$/, 'role_not_allowed'],
  [/^invalid email$/, 'invalid_email'],
  [/^already a member$/, 'already_member'],
  [/^pending invite exists$/, 'pending_invite'],
  [/^invalid pool roles$/, 'invalid_pool_roles'],
  [/^invite cannot be resent$/, 'cannot_resend'],
  [/^invite cannot be revoked$/, 'cannot_revoke'],
  [/^rate_limited$/, 'rate_limited'],
  [/^last owner cannot be removed or demoted$/, 'last_owner'],
  [/^member not found$/, 'not_found'],
  [/^pool_archived$/, 'pool_archived'],
  [/^not_org_member$/, 'not_org_member'],
  [/pools_name_check/, 'invalid_name'],
];

/** A message with a Postgres code is a server answer; one without is a failed request. */
export function adminError(error: { message?: string; code?: string }): AdminError {
  return new AdminError(messageCode(error.message ?? '') ?? (error.code ? 'server' : 'offline'));
}

/** The code for a per-item error message of `create_invites`. */
export function messageCode(message: string): AdminErrorCode | null {
  return MESSAGES.find(([re]) => re.test(message))?.[1] ?? null;
}
