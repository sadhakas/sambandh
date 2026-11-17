import { normalisePhone as normalise } from '@/phone/parts';

/**
 * E.164 form of a phone number, mirroring the server's `normalise_phone` (§3.8). Null when the
 * value cannot be normalised (such numbers never match).
 */
export const normalisePhone = normalise;

// Postgres btrim(text) strips spaces only.
const btrim = (v: string) => v.replace(/^ +| +$/g, '');

/** Lowercased email, mirroring the server's `normalise_email`. */
export function normaliseEmail(value: string | null | undefined): string | null {
  return btrim(value ?? '').toLowerCase() || null;
}
