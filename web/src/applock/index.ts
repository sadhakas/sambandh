export {
  AppLock,
  DEFAULT_RELOCK_MS,
  FREE_ATTEMPTS,
  MAX_ATTEMPTS,
  RELOCK_CHOICES,
  type AppLockOptions,
  type AppLockState,
  type PinResult,
} from './lock';
export {
  DeviceKeyError,
  browserAuthenticator,
  derToRaw,
  verifyAssertion,
  type Assertion,
  type Authenticator,
  type DeviceKey,
  type DeviceKeyReason,
  type KeyAlgorithm,
} from './deviceKey';
export { webauthnUnlock, type DeviceUnlock, type DeviceUnlockKind } from './unlock';
export { nativeUnlock } from './native/biometric';
export { fakeBiometric, type FakeBiometric, type FakeBiometricOptions } from './native/fake';
export { BIOMETRIC_PLUGIN } from './native/capacitor';
export type { BiometricErrorCode, BiometricPlugin, BiometricStatus } from './native/plugin';
export { appDeviceUnlock } from './select';
export { PIN_MAX, PIN_MIN, fromBase64Url, hashPin, toBase64Url, validPin, verifyPin, type PinHash } from './pin';
