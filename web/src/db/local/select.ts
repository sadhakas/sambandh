import { nativeDriver } from './native';
import { capacitorSqlite, isNativeApp, NATIVE_SQLITE_PLUGIN } from './native/capacitor';
import { opfsDriver } from './opfs';
import type { LocalDbDriver } from './types';

export { NATIVE_SQLITE_PLUGIN };

/**
 * The driver this build runs on: encrypted SQLite through the native plugin inside the Android
 * app, OPFS in the browser. Vitest opens the memory driver directly.
 */
export function appLocalDbDriver(): LocalDbDriver {
  return isNativeApp() ? nativeDriver(capacitorSqlite()) : opfsDriver();
}
