import type { definitions } from '@/db/types.gen';

type Tables = definitions;

/** Fails to typecheck unless `C` plus `O` lists every column of the backend row `T`. */
type Complete<T, C extends readonly string[], O extends readonly string[]> = [
  Exclude<keyof T & string, C[number] | O[number]>,
] extends [never]
  ? C
  : { missing: Exclude<keyof T & string, C[number] | O[number]> };

/**
 * Where a local table's rows come from:
 * - `sync`: the per-org `sync_pull` stream (entity name equals the server table name),
 * - `marks`: the per-user `sync_pull_marks` stream,
 * - `read`: plain table reads or RPCs refreshed outside the change stream.
 */
export type Source = 'sync' | 'marks' | 'read';

export type LocalTable = {
  readonly table: string;
  readonly source: Source;
  readonly key: readonly string[];
  /** Server row columns stored locally, in server order. */
  readonly columns: readonly string[];
  /** Server jsonb columns, stored as JSON text. */
  readonly json: readonly string[];
  /** Server booleans, stored as 0/1. */
  readonly bool: readonly string[];
};

function mirror<
  T extends keyof Tables & string,
  const C extends readonly (keyof Tables[T] & string)[],
  const O extends readonly (keyof Tables[T] & string)[] = [],
>(
  table: T,
  source: Source,
  spec: {
    key: readonly C[number][];
    columns: C & Complete<Tables[T], C, O>;
    omit?: O;
    json?: readonly C[number][];
    bool?: readonly C[number][];
  },
): LocalTable {
  return { table, source, key: spec.key, columns: spec.columns, json: spec.json ?? [], bool: spec.bool ?? [] };
}

export const LOCAL_TABLES = [
  mirror('orgs', 'read', { key: ['id'], columns: ['id', 'name', 'created_at', 'default_country'] }),
  mirror('org_members', 'read', {
    key: ['org_id', 'user_id'],
    columns: ['org_id', 'user_id', 'role', 'created_at', 'email', 'full_name'],
  }),
  mirror('former_members', 'read', {
    key: ['org_id', 'user_id'],
    columns: ['org_id', 'user_id', 'email', 'removed_at', 'full_name'],
  }),
  mirror('pool_members', 'read', { key: ['pool_id', 'user_id'], columns: ['pool_id', 'user_id', 'role', 'created_at'] }),
  mirror('pools', 'sync', {
    key: ['id'],
    columns: ['id', 'org_id', 'name', 'description', 'color', 'archived', 'created_at'],
    bool: ['archived'],
  }),
  mirror('levels', 'sync', { key: ['id'], columns: ['id', 'org_id', 'name', 'position', 'created_at'] }),
  mirror('field_definitions', 'sync', {
    key: ['id'],
    columns: ['id', 'org_id', 'name', 'type', 'archived', 'position', 'created_at'],
    bool: ['archived'],
  }),
  mirror('field_options', 'sync', {
    key: ['id'],
    columns: ['id', 'field_id', 'org_id', 'label', 'archived', 'position'],
    bool: ['archived'],
  }),
  mirror('field_groups', 'sync', { key: ['id'], columns: ['id', 'org_id', 'name', 'created_at'] }),
  mirror('field_group_members', 'sync', { key: ['group_id', 'field_id'], columns: ['group_id', 'field_id', 'org_id'] }),
  mirror('contacts', 'sync', {
    key: ['id'],
    columns: [
      'id',
      'org_id',
      'full_name',
      'address',
      'photo_path',
      'level_id',
      'source',
      'source_ref',
      'archived',
      'archived_at',
      'created_by',
      'created_at',
      'updated_at',
      'about',
      'assignee_id',
    ],
    bool: ['archived'],
  }),
  mirror('contact_pools', 'sync', {
    key: ['contact_id', 'pool_id'],
    columns: ['contact_id', 'pool_id', 'org_id', 'added_by', 'added_at'],
  }),
  mirror('contact_phones', 'sync', {
    key: ['id'],
    columns: ['id', 'contact_id', 'org_id', 'value', 'label', 'position', 'normalised', 'country_code', 'national_number'],
  }),
  mirror('contact_emails', 'sync', {
    key: ['id'],
    columns: ['id', 'contact_id', 'org_id', 'value', 'label', 'position', 'normalised'],
  }),
  mirror('contact_tags', 'sync', { key: ['contact_id', 'tag'], columns: ['contact_id', 'org_id', 'tag'] }),
  mirror('contact_field_values', 'sync', {
    key: ['contact_id', 'field_id'],
    columns: ['contact_id', 'field_id', 'org_id', 'value', 'updated_at'],
    json: ['value'],
  }),
  mirror('timeline_entries', 'sync', {
    key: ['id'],
    columns: [
      'id',
      'org_id',
      'contact_id',
      'kind',
      'event_type',
      'data',
      'body',
      'call_outcome',
      'author_id',
      'created_at',
      'occurred_at',
      'occurred_at_changed',
      'edited_at',
      'deleted_at',
      'deleted_by',
      'bulk_operation_id',
      'call_channel',
    ],
    json: ['data'],
    bool: ['occurred_at_changed'],
  }),
  mirror('reminders', 'sync', {
    key: ['id'],
    columns: [
      'id',
      'org_id',
      'contact_id',
      'title',
      'due_date',
      'due_time',
      'visibility',
      'owner_id',
      'assignee_id',
      'done',
      'done_at',
      'done_by',
      'created_at',
      'timezone',
      'due_at',
    ],
    bool: ['done'],
  }),
  // The marks stream never carries user_id: the local db already belongs to one account.
  mirror('match_marks', 'marks', {
    key: ['id'],
    columns: ['id', 'kind', 'contact_a', 'contact_b', 'value', 'created_at'],
    omit: ['user_id'],
  }),
] as const satisfies readonly LocalTable[];

/** Local-only tables (not mirrored from the server). */
export const LOCAL_ONLY_TABLES = ['my_pool_roles', 'outbox', 'outbox_rows', 'outbox_base', 'sync_cursor', 'kv'] as const;

export function localTable(table: string): LocalTable | undefined {
  return LOCAL_TABLES.find((t) => t.table === table);
}
