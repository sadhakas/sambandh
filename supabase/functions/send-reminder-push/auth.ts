// Who may run the sender: only this project's server keys. pg_cron sends the key it holds in
// Vault: a legacy service_role key (a JWT) as a Bearer token and in `apikey`, a new secret key
// (sb_secret_…) in `apikey` only, which is the only header Supabase takes it in. Plain TypeScript
// so Vitest covers it; index.ts passes in the environment.

/**
 * The project's server keys, new secret keys first: `SUPABASE_SECRET_KEYS` is a JSON object of
 * key name to key, and the legacy `SUPABASE_SERVICE_ROLE_KEY` stays accepted until it is turned off.
 */
export function serverKeys(secretKeysJson: string, legacyServiceKey: string): string[] {
  const keys: string[] = [];
  if (secretKeysJson) {
    try {
      const parsed = JSON.parse(secretKeysJson) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const byName = parsed as Record<string, unknown>;
        const names = Object.keys(byName).sort((a, b) => Number(b === 'default') - Number(a === 'default'));
        for (const name of names) {
          const key = byName[name];
          if (typeof key === 'string' && key) keys.push(key);
        }
      }
    } catch {
      // A malformed value leaves only the legacy key.
    }
  }
  if (legacyServiceKey) keys.push(legacyServiceKey);
  return keys;
}

function sameSecret(a: string, b: string): boolean {
  if (!a || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** True when the request carries one of the server keys, in `apikey` or as a Bearer token. */
export function isServerCaller(headers: { get(name: string): string | null }, keys: string[]): boolean {
  const bearer = /^Bearer (.+)$/.exec(headers.get('Authorization') ?? '')?.[1] ?? '';
  const presented = [headers.get('apikey') ?? '', bearer].filter(Boolean);
  let match = false;
  for (const p of presented) for (const k of keys) match = sameSecret(p, k) || match;
  return match;
}
