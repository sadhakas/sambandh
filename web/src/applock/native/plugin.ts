/** What the phone can do right now; only `available` lets a key be registered. */
export type BiometricStatus = 'available' | 'not_enrolled' | 'no_hardware' | 'unavailable';

/** Codes the plugin rejects with; anything else is read as `unavailable`. */
export type BiometricErrorCode = 'cancelled' | 'invalidated' | 'unavailable';

/**
 * The phone's biometric unlock (§0.2 "PIN and biometric"). Implemented in Java by the
 * `SambandhBiometric` Capacitor plugin (`android/app/src/main/java/app/sambandh/lock/`) and in
 * tests by `fakeBiometric`. The key lives in the Android keystore and may only be used after a
 * strong biometric confirmed the user, so a signature over the app's challenge is the proof.
 * Everything crossing the bridge is JSON; keys and signatures are base64url.
 */
export interface BiometricPlugin {
  status(): Promise<{ status: BiometricStatus }>;
  /** Creates the keystore key and returns its public half (SPKI, base64url) and COSE algorithm. */
  enrol(): Promise<{ id: string; publicKey: string; alg: number }>;
  /** Shows the system prompt and signs the challenge (DER, base64url). */
  sign(options: { id: string; challenge: string }): Promise<{ signature: string }>;
  remove(options: { id: string }): Promise<void>;
}
