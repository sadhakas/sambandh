import { PushError, type PushErrorCode } from '@/push';
import { AdminError, type AdminErrorCode } from '@/admin';
import { MutationError } from '@/mutations';
import { SyncError, type DiscardedMutation, type RejectedMutation } from '@/sync';

const ACTIONS: Record<string, string> = {
  create_contact: 'New contact',
  update_contact: 'Contact edit',
  set_contact_level: 'Level change',
  set_contact_field_value: 'Field change',
  add_contact_to_pool: 'Pool addition',
  remove_contact_from_pool: 'Pool removal',
  set_contact_archived: 'Archive change',
  set_contact_assignee: 'Assignee change',
  add_contact_phone: 'New phone number',
  remove_contact_phone: 'Phone number removal',
  add_contact_email: 'New email',
  remove_contact_email: 'Email removal',
  add_contact_tag: 'New tag',
  remove_contact_tag: 'Tag removal',
  add_note: 'Note',
  log_call: 'Call log',
  edit_timeline_entry: 'Note edit',
  change_timeline_time: 'Time change',
  delete_timeline_entry: 'Note deletion',
  create_reminder: 'Reminder',
  assign_reminder: 'Reminder assignment',
  set_reminder_done: 'Reminder update',
};

const REASONS: Record<string, string> = {
  forbidden: 'you do not have permission for this',
  not_found: 'it no longer exists',
  contact_archived: 'the contact is archived',
  pool_archived: 'the pool is archived',
  last_pool: 'a contact must stay in at least one pool',
  invalid_value: 'the value is not valid',
  duplicate_phone: 'another contact in this organisation already has that phone number',
  invalid_level: 'the level no longer exists',
  invalid_field: 'the field no longer exists',
  field_archived: 'the field is archived',
  empty_note: 'the note is empty',
  invalid_outcome: 'the call outcome is not valid',
  invalid_time: 'the time is not valid',
  invalid_reminder: 'the reminder is not valid',
  invalid_timezone: 'the time zone is not valid',
  invalid_assignee: 'that person cannot see this contact',
  invalid_mark: 'the mark is not valid',
};

export function actionText(type: string): string {
  return ACTIONS[type] ?? 'Change';
}

export function reasonText(reason: string): string {
  return REASONS[reason] ?? 'the server refused it';
}

/** One line per refused edit (§8.4); the local effect is already undone. */
export function rejectedText(m: RejectedMutation, contactName: string | null): string {
  const on = contactName ? ` for ${contactName}` : '';
  return `${actionText(m.type)}${on} was not saved: ${reasonText(m.reason)}.`;
}

export function rejectedSummary(count: number): string {
  return `${count} changes were not saved because the server refused them. They were undone on this device.`;
}

/** Offline edits dropped because the data left this account's view (§8.4). */
export function discardedText(mutations: readonly DiscardedMutation[]): string {
  const n = mutations.length;
  return n === 1
    ? 'A change you made offline was discarded because you no longer have access to that contact.'
    : `${n} changes you made offline were discarded because you no longer have access to those contacts.`;
}

export function orgRemovedText(orgName: string | null): string {
  return `You no longer have access to ${orgName ?? 'an organisation'}. Its data was removed from this device.`;
}

/** A match mark (§3.8) is an online action: say why it was not stored. */
export function markErrorText(error: unknown): string {
  if (error instanceof SyncError && error.code === 'offline') return 'Marking needs a connection. Try again when you are online.';
  if (error instanceof MutationError) return `The mark was not saved: ${reasonText(error.code)}.`;
  return 'The mark was not saved. Try again later.';
}

/** A contact photo is stored online only (§3.1): say why it was not. */
export function photoErrorText(error: unknown): string {
  if (error instanceof SyncError && error.code === 'offline')
    return 'The photo was not saved: it needs a connection. Add it from the contact when you are online.';
  if (error instanceof MutationError) return `The photo was not saved: ${reasonText(error.code)}.`;
  return 'The photo was not saved. Try again later.';
}

/** A form save refused before anything was written (local precheck, §7.1 UX only). */
export function saveErrorText(error: unknown): string {
  if (error instanceof MutationError) return `The contact was not saved: ${reasonText(error.code)}.`;
  return 'The contact was not saved. Try again.';
}

/** A note, call log or timeline change refused before anything was written (§7.1 UX only). */
export function actionErrorText(type: string, error: unknown): string {
  if (error instanceof MutationError) return `${actionText(type)} was not saved: ${reasonText(error.code)}.`;
  return `${actionText(type)} was not saved. Try again.`;
}

const ADMIN_REASONS: Record<Exclude<AdminErrorCode, 'offline' | 'server'>, string> = {
  forbidden: 'you do not have permission for this',
  role_not_allowed: 'you cannot give that role',
  invalid_email: 'the email is not valid',
  already_member: 'already a member of this organisation',
  pending_invite: 'an invite for this email is already pending',
  invalid_pool_roles: 'a chosen pool no longer exists',
  cannot_resend: 'only pending or expired invites can be resent',
  cannot_revoke: 'only pending invites can be revoked',
  rate_limited: 'too many invites were sent, try again in an hour',
  last_owner: 'an organisation must keep at least one owner',
  not_found: 'they are no longer a member',
  pool_archived: 'the pool is archived',
  not_org_member: 'they are not a member of this organisation',
  invalid_name: 'a name is needed',
  invalid_options: 'only select and multi-select fields have options',
  unknown_field: 'a chosen field is not in this organisation',
  invalid_order: 'the levels changed meanwhile, try again',
  invalid_target_level: 'the level to move contacts to no longer exists',
  level_in_use: 'contacts still have this level, choose where to move them or clear it',
  invalid_level: 'the level no longer exists',
  invalid_field: 'the field no longer exists',
  invalid_value: 'the value does not fit the field',
  field_archived: 'the field is archived',
  batch_too_large: 'too many contacts at once',
  org_not_found: 'the organisation no longer exists',
  not_promotable: 'only org admins can be made owners',
  id_in_use: 'it was already saved under another name, reload and try again',
  invalid_input: 'a value is missing or not valid',
  contact_not_found: 'the contact is gone, or only an org owner can do this',
  contact_not_archived: 'the contact is no longer archived',
  invalid_country: 'this country is not supported for phone numbers',
};

const IMPORT_REASONS: Record<string, string> = {
  duplicate: 'matches a contact already in the organisation',
  invalid_level: 'the level no longer exists',
  invalid_field: 'a field no longer exists',
  invalid_value: 'a value does not fit its field',
  field_archived: 'a field is archived',
};

/** Why the server skipped or refused one import row (§5.3, §5.5). */
export function importReasonText(reason: string | null): string {
  return reason ? (IMPORT_REASONS[reason] ?? 'the server refused the row') : 'the server refused the row';
}

/** Why the server refused one email of an invite batch (§1.6). */
export function inviteRefusalText(code: AdminErrorCode): string {
  const reason = code === 'offline' || code === 'server' ? 'the server refused it' : ADMIN_REASONS[code];
  return reason.charAt(0).toUpperCase() + reason.slice(1) + '.';
}

/** An org admin action is online only (§1.7, §2.4): say why it did not happen. */
export function adminErrorText(what: string, error: unknown): string {
  const code = error instanceof AdminError ? error.code : 'server';
  if (code === 'offline') return `${what} needs a connection. Try again when you are online.`;
  if (code === 'server') return `${what} failed. Try again later.`;
  return `${what} failed: ${ADMIN_REASONS[code]}.`;
}

const PUSH_REASONS: Record<PushErrorCode, string> = {
  unsupported: 'this browser cannot show notifications',
  not_configured: 'notifications are not set up on this server yet',
  install_first: 'on iPhone and iPad, install Sambandh to the Home Screen first',
  denied: 'notifications are not allowed for this site; allow them in the browser’s site settings',
  offline: 'it needs a connection. Try again when you are online',
  forbidden: 'you are not signed in any more',
  failed: 'the browser or the server did not accept it. Try again later',
};

export function pushErrorText(what: string, error: unknown): string {
  const code = error instanceof PushError ? error.code : 'failed';
  return `${what} failed: ${PUSH_REASONS[code]}.`;
}
