export type SyncErrorCode =
  | 'offline'
  | 'forbidden'
  | 'unsupported_protocol'
  | 'client_too_old'
  | 'native_too_old'
  | 'server';

const KNOWN: readonly SyncErrorCode[] = ['forbidden', 'unsupported_protocol', 'client_too_old'];

export class SyncError extends Error {
  constructor(readonly code: SyncErrorCode) {
    super(code);
    this.name = 'SyncError';
  }
}

/**
 * Maps a PostgREST / fetch error to a sync error code. Server messages are reason codes; the
 * too-old one names the part in its detail ('web' or 'native', §9.1), which decides whether a
 * new web bundle or a new APK is needed.
 */
export function syncError(
  error: { message?: string; code?: string; details?: string | null } | null | undefined,
): SyncError {
  const message = error?.message ?? '';
  const known = KNOWN.find((k) => message === k);
  if (known === 'client_too_old' && error?.details === 'native') return new SyncError('native_too_old');
  if (known) return new SyncError(known);
  return new SyncError(error?.code ? 'server' : 'offline');
}
