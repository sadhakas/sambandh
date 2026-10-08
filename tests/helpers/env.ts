export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing env var ${name}`);
  return value;
}

export const env = {
  url: () => requireEnv('SUPABASE_URL'),
  anonKey: () => requireEnv('SUPABASE_ANON_KEY'),
  serviceKey: () => requireEnv('SUPABASE_SERVICE_ROLE_KEY'),
  mailpit: () => requireEnv('MAILPIT_URL'),
};
