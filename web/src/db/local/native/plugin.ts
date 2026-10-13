/** Base64 for blobs: the Capacitor bridge is JSON, so bytes cannot cross it as they are. */
export type WireValue = string | number | null | { blob: string };
export type WireRow = Record<string, WireValue>;
export type WireStatement = { sql: string; params: readonly WireValue[] };

export type WireRequest =
  /** A script arrives already split: Android's `execSQL` runs one statement per call. */
  | { op: 'exec'; statements: readonly string[] }
  | { op: 'run'; sql: string; params: readonly WireValue[] }
  | { op: 'query'; sql: string; params: readonly WireValue[] }
  | { op: 'batch'; statements: readonly WireStatement[] };

export type WireResponse = { changes?: number; rows?: readonly WireRow[] };

/**
 * The native half of the local database: one SQLCipher connection per account, its key
 * generated once and kept in the Android keystore (§1.9, §8.5). Implemented in Java by the
 * `SambandhSqlite` Capacitor plugin (`android/app/src/main/java/app/sambandh/localdb/`) and
 * in tests by `fakeNativeSqlite`. Statements arrive with `?` placeholders only; the adapter
 * rewrites named parameters because Android's binding API has no equivalent.
 */
export interface NativeSqlitePlugin {
  /**
   * Opens the account's database, creating and keying it on first use. `cipherVersion` is
   * SQLCipher's own version string; an empty one means the file is not encrypted.
   */
  open(options: { name: string }): Promise<{ handle: string; cipherVersion: string }>;
  execute(options: { handle: string; request: WireRequest }): Promise<WireResponse>;
  close(options: { handle: string }): Promise<void>;
  /** Deletes everything stored for `name`, closing it first when open. */
  destroy(options: { name: string }): Promise<void>;
}
