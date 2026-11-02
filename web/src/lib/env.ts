function required(name: string, value: string | undefined): string {
  if (!value) throw new Error(`Missing ${name}`);
  return value;
}

export const config = {
  supabaseUrl: () => required('VITE_SUPABASE_URL', import.meta.env.VITE_SUPABASE_URL),
  supabaseAnonKey: () => required('VITE_SUPABASE_ANON_KEY', import.meta.env.VITE_SUPABASE_ANON_KEY),
  /** This build's version (web package.json), checked against the server minimum (§9.1). */
  appVersion: () => required('VITE_APP_VERSION', import.meta.env.VITE_APP_VERSION),
  /** The server's Web Push public key (VAPID); null until the server-side sender is set up (§6.5). */
  pushServerKey: (): string | null => import.meta.env.VITE_VAPID_PUBLIC_KEY || null,
  /** The native app's own version (Capacitor build); null in the PWA. Sent as `x-native-version` and to `check_version` (§9.1). */
  nativeVersion: (): string | null => import.meta.env.VITE_NATIVE_VERSION || null,
  /** Public key (base64 SPKI, P-256) the Android app checks over-the-air releases against (§0.3); null in builds that take none. */
  bundlePublicKey: (): string | null => import.meta.env.VITE_BUNDLE_PUBLIC_KEY || null,
  /** Where the Android app reads `latest.json` (§0.3); null in builds that take no updates. */
  updateUrl: (): string | null => import.meta.env.VITE_UPDATE_URL || null,
  /** The website's address, for links the Android app hands out (invites, sign-in mail); null in the PWA, which uses its own. */
  publicUrl: (): string | null => import.meta.env.VITE_PUBLIC_URL || null,
};
