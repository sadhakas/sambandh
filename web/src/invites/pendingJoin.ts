const KEY = 'sambandh.pendingJoin';
const MAX_AGE_MS = 60 * 60 * 1000;

/**
 * "Join" was tapped on the invite page before signing in (§1.8): that tap is the explicit accept,
 * so once the code or link has signed the person in, the invite is accepted without asking again.
 * Kept in local storage for an hour because the emailed link may finish sign-in in another tab.
 */
export function rememberJoin(token: string, fullName: string, now = Date.now()): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ token, fullName: fullName.trim(), at: now }));
  } catch {
    // Storage is blocked: the invite then shows Accept after sign-in.
  }
}

/** The pending join for this invite token, once; null when there is none or it is stale. */
export function takeJoin(token: string, now = Date.now()): { fullName: string } | null {
  try {
    const raw = localStorage.getItem(KEY);
    const v = raw ? (JSON.parse(raw) as { token?: unknown; fullName?: unknown; at?: unknown }) : null;
    if (!v || v.token !== token) return null;
    localStorage.removeItem(KEY);
    return typeof v.at === 'number' && now - v.at < MAX_AGE_MS ? { fullName: typeof v.fullName === 'string' ? v.fullName : '' } : null;
  } catch {
    return null;
  }
}
