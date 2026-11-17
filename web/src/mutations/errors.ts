/**
 * A user action refused before anything was written. Codes reuse the server's reject
 * reasons, so the UI has one vocabulary for local prechecks and rejected pushes (§8.4).
 */
export type MutationErrorCode =
  | 'not_found'
  | 'forbidden'
  | 'contact_archived'
  | 'pool_archived'
  | 'last_pool'
  | 'invalid_value'
  | 'duplicate_phone'
  | 'invalid_assignee'
  | 'invalid_mark'
  | 'invalid_level'
  | 'invalid_field'
  | 'field_archived'
  | 'empty_note'
  | 'invalid_outcome'
  | 'invalid_time'
  | 'invalid_reminder'
  | 'invalid_timezone';

export class MutationError extends Error {
  constructor(readonly code: MutationErrorCode) {
    super(code);
    this.name = 'MutationError';
  }
}

export function fail(code: MutationErrorCode): never {
  throw new MutationError(code);
}
