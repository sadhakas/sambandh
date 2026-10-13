/** Codes the plugin rejects with; anything else is read as `failed`. */
export type UpdaterErrorCode =
  | 'offline'
  | 'digest_mismatch'
  | 'too_large'
  | 'bad_bundle'
  | 'not_found'
  | 'not_allowed'
  | 'failed';

/** Which bundles the phone holds; `null` is the one built into the APK. */
export interface BundleSlots {
  /** The bundle the WebView is serving now. */
  current: string | null;
  /** The bundle `current` replaced, kept to fall back to. */
  previous: string | null;
  /** A bundle that was applied, never confirmed by `ready`, and was reverted at the next start. */
  rolledBack: string | null;
}

/**
 * Over-the-air web bundles and the APK download (§0.3, §9.1). Implemented in Java by the
 * `SambandhUpdater` Capacitor plugin (`android/app/src/main/java/app/sambandh/update/`) and in
 * tests by `fakeUpdater`. The native side moves bytes: it downloads over HTTPS (GitHub release
 * assets send no CORS headers, so the WebView cannot fetch them itself), refuses bytes whose
 * SHA-256 or size differs from the one it was given, unpacks and swaps bundles, and hands an
 * APK to the Android installer. Whether a release is trusted is decided here, in TypeScript,
 * by the signature over `latest.json`; the digests the plugin is given come from that signature.
 *
 * A bundle applied with `applyBundle` is on trial until the app calls `ready`: if the app starts
 * again before that, the native side reverts to the previous bundle and reports it as `rolledBack`.
 */
export interface UpdaterPlugin {
  /** GET a small text file (the release manifest). */
  fetchManifest(options: { url: string }): Promise<{ text: string }>;
  /** Downloads and unpacks a web bundle; returns the digest and size of what arrived. */
  downloadBundle(options: { url: string; version: string; sha256: string; size: number }): Promise<{
    sha256: string;
    size: number;
  }>;
  /** Serves a downloaded bundle from now on (the WebView reloads into it), keeping the current one as previous. */
  applyBundle(options: { version: string }): Promise<void>;
  /** The running bundle started: it stops being on trial. Returns the slots. */
  ready(): Promise<BundleSlots>;
  /** Goes back to the previous bundle (or the built-in one) and reloads. */
  rollback(): Promise<void>;
  /** Downloads the APK into the app's cache; returns the digest and size of what arrived. */
  downloadApk(options: { url: string; sha256: string; size: number }): Promise<{ sha256: string; size: number }>;
  /** Hands the downloaded APK to the Android installer; `not_allowed` when the user has not let the app install apps. */
  installApk(): Promise<void>;
}
