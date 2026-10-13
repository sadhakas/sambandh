import { registerPlugin } from '@capacitor/core';
import { isNativeApp } from '@/lib/native';
import type { NativeSqlitePlugin } from './plugin';

/** Must match `@CapacitorPlugin(name = ...)` in `LocalSqlitePlugin.java`. */
export const NATIVE_SQLITE_PLUGIN = 'SambandhSqlite';

export { isNativeApp };

export function capacitorSqlite(): NativeSqlitePlugin {
  return registerPlugin<NativeSqlitePlugin>(NATIVE_SQLITE_PLUGIN);
}
