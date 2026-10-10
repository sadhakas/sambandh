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
    return 'The photo was not saved: it needs a connection. Add it from Edit when you are online.';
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
