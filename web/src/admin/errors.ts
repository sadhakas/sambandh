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
  | 'invalid_options'
  | 'unknown_field'
  | 'invalid_order'
  | 'invalid_target_level'
  | 'level_in_use'
  | 'invalid_level'
  | 'invalid_field'
  | 'invalid_value'
  | 'field_archived'
  | 'batch_too_large'
  | 'org_not_found'
  | 'not_promotable'
  | 'id_in_use'
  | 'invalid_input'
  | 'contact_not_found'
  | 'contact_not_archived'
  | 'invalid_country'
  | 'offline'
  | 'server';

export class AdminError extends Error {
  constructor(readonly code: AdminErrorCode) {
    super(code);
    this.name = 'AdminError';
  }
}

/** Server messages of the global admin, invite, member, pool, field, level, import and bulk functions (migrations 7, 9, 10, 13, 15, 16, 18, 22, 31, 48, 55). */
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
  [/^invalid_options$/, 'invalid_options'],
  [/^unknown_field$/, 'unknown_field'],
  [/^invalid_order$/, 'invalid_order'],
  [/^invalid_target_level$/, 'invalid_target_level'],
  [/^level_in_use$/, 'level_in_use'],
  [/^invalid_level$/, 'invalid_level'],
  [/^invalid_field$/, 'invalid_field'],
  [/^invalid_value$/, 'invalid_value'],
  [/^field_archived$/, 'field_archived'],
  [/^batch_too_large$/, 'batch_too_large'],
  [/^org not found$/, 'org_not_found'],
  [/^not a member$/, 'not_found'],
  [/^only org admins can be promoted$/, 'not_promotable'],
  [/^id already in use$/, 'id_in_use'],
  [/^invalid arguments$/, 'invalid_input'],
  [/^not_found$/, 'contact_not_found'],
  [/^contact_not_archived$/, 'contact_not_archived'],
  [/^invalid_country$/, 'invalid_country'],
  [/(pools|field_definitions|field_groups|levels)_name_check|field_options_label_check/, 'invalid_name'],
];

/** A message with a Postgres code is a server answer; one without is a failed request. */
export function adminError(error: { message?: string; code?: string }): AdminError {
  return new AdminError(messageCode(error.message ?? '') ?? (error.code ? 'server' : 'offline'));
}

/** The code for a per-item error message of `create_invites`. */
export function messageCode(message: string): AdminErrorCode | null {
  return MESSAGES.find(([re]) => re.test(message))?.[1] ?? null;
}
