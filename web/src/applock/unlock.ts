import { verifyAssertion, type Authenticator, type DeviceKey } from './deviceKey';

/** How this device proves the user is present besides the PIN (§0.2, §8.5). */
export type DeviceUnlockKind = 'webauthn' | 'biometric';

/**
 * The second way into the app lock: WebAuthn in the browser, the phone's fingerprint or face
 * in the Android app. Both register a key held by the device and answer a fresh challenge with
 * a signature the app checks against the public key it stored; a resolved call is never enough.
 */
export interface DeviceUnlock {
  readonly kind: DeviceUnlockKind;
  /** This device has one and it is set up. */
  available(): Promise<boolean>;
  /** Registers the key; throws a `DeviceKeyError`. */
  create(): Promise<DeviceKey>;
  /** Asks the device to confirm it is the user; false when the answer does not check out. */
  verify(key: DeviceKey): Promise<boolean>;
  /** Drops the key where the platform lets the app do that (the Android keystore). */
  forget?(key: DeviceKey): Promise<void>;
}

/** The browser's platform authenticator (C3-08), behind the same interface as the phone's. */
export function webauthnUnlock(authenticator: Authenticator): DeviceUnlock {
  return {
    kind: 'webauthn',
    available: () => authenticator.available(),
    create: () => authenticator.create(crypto.getRandomValues(new Uint8Array(32))),
    async verify(key) {
      const challenge = crypto.getRandomValues(new Uint8Array(32));
      const assertion = await authenticator.get(key, challenge);
      return verifyAssertion(key, challenge, assertion, authenticator);
    },
  };
}
