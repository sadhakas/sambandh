import { Capacitor, registerPlugin } from '@capacitor/core';
import type { NativeSqlitePlugin } from './plugin';

/** Must match `@CapacitorPlugin(name = ...)` in `LocalSqlitePlugin.java`. */
export const NATIVE_SQLITE_PLUGIN = 'SambandhSqlite';

export function isNativeApp(): boolean {
  return Capacitor.isNativePlatform();
}

export function capacitorSqlite(): NativeSqlitePlugin {
  return registerPlugin<NativeSqlitePlugin>(NATIVE_SQLITE_PLUGIN);
}
