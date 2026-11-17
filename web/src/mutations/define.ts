import type { definitions, paths } from '@/db/types.gen';
import type { NewMutation, RowEffect } from '@/sync';

/** Mutation types `sync_push` accepts (backend allowlist `sync_mutation_function`). */
export type PushType =
  | 'create_contact'
  | 'update_contact'
  | 'set_contact_level'
  | 'set_contact_field_value'
  | 'add_contact_to_pool'
  | 'remove_contact_from_pool'
  | 'set_contact_archived'
  | 'set_contact_assignee'
  | 'add_contact_phone'
  | 'remove_contact_phone'
  | 'add_contact_email'
  | 'remove_contact_email'
  | 'add_contact_tag'
  | 'remove_contact_tag'
  | 'add_note'
  | 'log_call'
  | 'edit_timeline_entry'
  | 'change_timeline_time'
  | 'delete_timeline_entry'
  | 'create_reminder'
  | 'assign_reminder'
  | 'set_reminder_done';

/** The RPC's named parameters, from the generated backend types. */
export type ArgsOf<T extends PushType> = paths[`/rpc/${T}`]['post']['parameters']['body']['args'];

type Synced =
  | 'contacts'
  | 'contact_pools'
  | 'contact_phones'
  | 'contact_emails'
  | 'contact_tags'
  | 'contact_field_values'
  | 'timeline_entries'
  | 'reminders';

/** RPC arguments; null is sent as JSON null, which the dispatcher passes on as SQL NULL. */
export type PushArgs<T extends PushType> = { [K in keyof ArgsOf<T>]: ArgsOf<T>[K] | null };

/** Server-shaped columns of a synced row; null marks a server-written value not known yet. */
export type RowOf<T extends Synced> = { [K in keyof definitions[T]]?: definitions[T][K] | null };

export const put = <T extends Synced>(table: T, key: string[], row: RowOf<T>): RowEffect => ({
  table,
  key,
  op: 'put',
  row,
});

export const patch = <T extends Synced>(table: T, key: string[], values: RowOf<T>): RowEffect => ({
  table,
  key,
  op: 'patch',
  values,
});

export const remove = (table: Synced, key: string[]): RowEffect => ({ table, key, op: 'delete' });

export function mutation<T extends PushType>(
  type: T,
  scope: { org: string; contact: string },
  args: PushArgs<T>,
  effects: RowEffect[],
): NewMutation {
  return { org_id: scope.org, type, args: { ...args }, contact_id: scope.contact, effects };
}
