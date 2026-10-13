import { DeviceKeyError, derToRaw } from '../deviceKey';
import { fromBase64Url, toBase64Url } from '../pin';
import type { DeviceUnlock } from '../unlock';
import type { BiometricErrorCode, BiometricPlugin } from './plugin';

/** ECDSA P-256, the only key the Android keystore makes here. */
const ES256 = -7;

const CODES: readonly BiometricErrorCode[] = ['cancelled', 'invalidated', 'unavailable'];

/** A rejected bridge call carries a code; anything unexpected is treated as "not available". */
function deviceKeyError(e: unknown): DeviceKeyError {
  if (e instanceof DeviceKeyError) return e;
  const code = (e as { code?: unknown } | null)?.code;
  return new DeviceKeyError(
    CODES.includes(code as BiometricErrorCode) ? (code as 'cancelled' | 'invalidated' | 'unavailable') : 'unavailable',
  );
}

/**
 * Fingerprint or face on the phone as the app lock's second way in (§8.5). The challenge is
 * made here and the signature checked here, so only a key that really needed the user's
 * fingerprint, and really is the one registered, opens the lock.
 */
export function nativeUnlock(plugin: BiometricPlugin): DeviceUnlock {
  return {
    kind: 'biometric',
    async available() {
      try {
        return (await plugin.status()).status === 'available';
      } catch {
        return false;
      }
    },
    async create() {
      let answer;
      try {
        answer = await plugin.enrol();
      } catch (e) {
        throw deviceKeyError(e);
      }
      if (!answer?.id || typeof answer.id !== 'string' || typeof answer.publicKey !== 'string' || answer.alg !== ES256) {
        throw new DeviceKeyError('unavailable');
      }
      return { id: answer.id, publicKey: answer.publicKey, alg: ES256 };
    },
    async verify(key) {
      const challenge = crypto.getRandomValues(new Uint8Array(32));
      let answer;
      try {
        answer = await plugin.sign({ id: key.id, challenge: toBase64Url(challenge) });
      } catch (e) {
        throw deviceKeyError(e);
      }
      if (typeof answer?.signature !== 'string') return false;
      try {
        const publicKey = await crypto.subtle.importKey(
          'spki',
          fromBase64Url(key.publicKey),
          { name: 'ECDSA', namedCurve: 'P-256' },
          false,
          ['verify'],
        );
        const signature = derToRaw(fromBase64Url(answer.signature));
        return await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, publicKey, signature, challenge);
      } catch {
        return false;
      }
    },
    async forget(key) {
      try {
        await plugin.remove({ id: key.id });
      } catch {
        // The key is gone from the app either way; a keystore that refuses is not worth a notice.
      }
    },
  };
}
