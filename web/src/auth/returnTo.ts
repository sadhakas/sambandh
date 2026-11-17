const KEY = 'sambandh.returnTo';
const MAX_AGE_MS = 60 * 60 * 1000;

const safe = (path: unknown): path is string =>
  typeof path === 'string' && /^\/(?!\/)/.test(path) && !path.startsWith('/signin') && !path.startsWith('/auth/');

/**
 * Where to go once signed in. Kept in local storage for an hour, so the emailed link, which
 * usually opens in another tab or brings the app to the front, lands where the person was
 * heading (an invite) instead of the contact list.
 */
export function rememberReturn(path: string, now = Date.now()): void {
  if (!safe(path)) return;
  try {
    localStorage.setItem(KEY, JSON.stringify({ path, at: now }));
  } catch {
    // Storage is full or blocked: sign-in then ends on the contact list.
  }
}

/** The remembered destination, once. */
export function takeReturn(now = Date.now()): string | null {
  try {
    const raw = localStorage.getItem(KEY);
    localStorage.removeItem(KEY);
    const v = raw ? (JSON.parse(raw) as { path?: unknown; at?: unknown }) : null;
    return v && safe(v.path) && typeof v.at === 'number' && now - v.at < MAX_AGE_MS ? v.path : null;
  } catch {
    return null;
  }
}
