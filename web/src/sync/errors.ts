export type SyncErrorCode = 'offline' | 'forbidden' | 'unsupported_protocol' | 'client_too_old' | 'server';

const KNOWN: readonly SyncErrorCode[] = ['forbidden', 'unsupported_protocol', 'client_too_old'];

export class SyncError extends Error {
  constructor(readonly code: SyncErrorCode) {
    super(code);
    this.name = 'SyncError';
  }
}

/** Maps a PostgREST / fetch error to a sync error code. Server messages are reason codes. */
export function syncError(error: { message?: string; code?: string } | null | undefined): SyncError {
  const message = error?.message ?? '';
  const known = KNOWN.find((k) => message === k);
  if (known) return new SyncError(known);
  return new SyncError(error?.code ? 'server' : 'offline');
}
