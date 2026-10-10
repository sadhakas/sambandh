function required(name: string, value: string | undefined): string {
  if (!value) throw new Error(`Missing ${name}`);
  return value;
}

export const config = {
  supabaseUrl: () => required('VITE_SUPABASE_URL', import.meta.env.VITE_SUPABASE_URL),
  supabaseAnonKey: () => required('VITE_SUPABASE_ANON_KEY', import.meta.env.VITE_SUPABASE_ANON_KEY),
  /** This build's version (web package.json), checked against the server minimum (§9.1). */
  appVersion: () => required('VITE_APP_VERSION', import.meta.env.VITE_APP_VERSION),
};
