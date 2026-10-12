/**
 * What a Web Push message carries (§6.5). The server-side sender is not built yet (T23 leaves
 * sending to a scheduler); this is the contract it must follow: JSON `{ title, body?, url?, tag? }`.
 * Anything else is shown as plain text so a malformed message still reaches the user.
 */
export interface PushMessage {
  title: string;
  body?: string;
  url?: string;
  tag?: string;
}

export interface ShownNotification {
  title: string;
  options: { body?: string; tag?: string; icon: string; badge: string; data: { url: string } };
}

const FALLBACK_TITLE = 'Sambandh';
const DEFAULT_URL = '/reminders';

/** Only a path inside the app is opened; anything else falls back to the reminders. */
export function appPath(url: unknown): string {
  if (typeof url !== 'string' || !url.startsWith('/') || url.startsWith('//') || url.includes('\\')) return DEFAULT_URL;
  return url;
}

const text = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

function parse(payload: string | null): Partial<Record<keyof PushMessage, unknown>> {
  try {
    const parsed: unknown = payload ? JSON.parse(payload) : null;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
  } catch {
    // Plain text below.
  }
  return { body: text(payload) };
}

export function notificationFor(payload: string | null): ShownNotification {
  const message = parse(payload);
  return {
    title: text(message.title) ?? FALLBACK_TITLE,
    options: {
      body: text(message.body),
      tag: text(message.tag),
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      data: { url: appPath(message.url) },
    },
  };
}

/** Where a tapped notification leads, as an absolute URL on this origin. */
export function notificationTarget(data: unknown, origin: string): string {
  const url = data && typeof data === 'object' ? (data as { url?: unknown }).url : undefined;
  return new URL(appPath(url), origin).href;
}
