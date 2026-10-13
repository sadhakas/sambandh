import { fromBase64Url, toBase64Url } from './pin';

/** COSE algorithm ids the app accepts: ES256 and RS256. */
export type KeyAlgorithm = -7 | -257;

/** A platform credential (fingerprint, face or screen lock) registered on this device only. */
export interface DeviceKey {
  id: string;
  /** SubjectPublicKeyInfo, base64url. */
  publicKey: string;
  alg: KeyAlgorithm;
}

export interface Assertion {
  authenticatorData: ArrayBuffer;
  clientDataJSON: ArrayBuffer;
  signature: ArrayBuffer;
}

/** WebAuthn as the app lock needs it; the browser one is `browserAuthenticator`. */
export interface Authenticator {
  /** A user-verifying platform authenticator is there (§0.2 "WebAuthn where supported"). */
  available(): Promise<boolean>;
  create(challenge: Uint8Array<ArrayBuffer>): Promise<DeviceKey>;
  get(key: DeviceKey, challenge: Uint8Array<ArrayBuffer>): Promise<Assertion>;
  /** The origin and relying party the signature must name. */
  readonly origin: string;
  readonly rpId: string;
}

/** `invalidated`: the key is gone for good (new fingerprints on Android), so the PIN is the way in. */
export type DeviceKeyReason = 'unavailable' | 'cancelled' | 'invalid' | 'invalidated';

export class DeviceKeyError extends Error {
  constructor(readonly reason: DeviceKeyReason) {
    super(`device key ${reason}`);
  }
}

const sha256 = async (data: BufferSource) => new Uint8Array(await crypto.subtle.digest('SHA-256', data));

const equal = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);

/** DER `SEQUENCE { INTEGER r, INTEGER s }` to the fixed-width r‖s WebCrypto verifies. */
export function derToRaw(der: Uint8Array, size = 32): Uint8Array<ArrayBuffer> {
  if (der[0] !== 0x30) throw new DeviceKeyError('invalid');
  let at = der[1]! & 0x80 ? 2 + (der[1]! & 0x7f) : 2;
  const out = new Uint8Array(size * 2);
  for (let part = 0; part < 2; part++) {
    if (der[at] !== 0x02) throw new DeviceKeyError('invalid');
    const len = der[at + 1]!;
    let int = der.subarray(at + 2, at + 2 + len);
    while (int.length > size && int[0] === 0) int = int.subarray(1);
    if (int.length > size) throw new DeviceKeyError('invalid');
    out.set(int, part * size + size - int.length);
    at += 2 + len;
  }
  return out;
}

async function importKey(key: DeviceKey): Promise<CryptoKey> {
  const spki = fromBase64Url(key.publicKey);
  return key.alg === -7
    ? crypto.subtle.importKey('spki', spki, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
    : crypto.subtle.importKey('spki', spki, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
}

/**
 * Checks an assertion against the stored public key: a fresh challenge for this origin and
 * relying party, the user present and verified, and a valid signature. Nothing is trusted
 * just because the browser call resolved.
 */
export async function verifyAssertion(
  key: DeviceKey,
  challenge: Uint8Array,
  assertion: Assertion,
  expect: { origin: string; rpId: string }
): Promise<boolean> {
  try {
    const client = JSON.parse(new TextDecoder().decode(assertion.clientDataJSON)) as Record<string, unknown>;
    if (
      client.type !== 'webauthn.get' ||
      client.challenge !== toBase64Url(challenge) ||
      client.origin !== expect.origin
    ) {
      return false;
    }
    const auth = new Uint8Array(assertion.authenticatorData);
    if (auth.length < 37 || !equal(auth.subarray(0, 32), await sha256(new TextEncoder().encode(expect.rpId))))
      return false;
    const flags = auth[32]!;
    if ((flags & 0x01) === 0 || (flags & 0x04) === 0) return false;
    const signed = new Uint8Array(auth.length + 32);
    signed.set(auth);
    signed.set(await sha256(assertion.clientDataJSON), auth.length);
    const signature = new Uint8Array(assertion.signature);
    return key.alg === -7
      ? await crypto.subtle.verify(
          { name: 'ECDSA', hash: 'SHA-256' },
          await importKey(key),
          derToRaw(signature),
          signed
        )
      : await crypto.subtle.verify('RSASSA-PKCS1-v1_5', await importKey(key), signature, signed);
  } catch {
    return false;
  }
}

const cancelled = (e: unknown) =>
  e instanceof DOMException && (e.name === 'NotAllowedError' || e.name === 'AbortError')
    ? new DeviceKeyError('cancelled')
    : new DeviceKeyError('unavailable');

/** The browser's WebAuthn with a platform authenticator and required user verification. */
export function browserAuthenticator(): Authenticator {
  const rpId = location.hostname;
  return {
    origin: location.origin,
    rpId,
    async available() {
      if (!window.isSecureContext || typeof PublicKeyCredential === 'undefined') return false;
      return PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable().catch(() => false);
    },
    async create(challenge) {
      let credential: Credential | null;
      try {
        credential = await navigator.credentials.create({
          publicKey: {
            rp: { id: rpId, name: 'Sambandh' },
            user: {
              id: crypto.getRandomValues(new Uint8Array(16)),
              name: 'Sambandh app lock',
              displayName: 'Sambandh app lock',
            },
            challenge,
            pubKeyCredParams: [
              { type: 'public-key', alg: -7 },
              { type: 'public-key', alg: -257 },
            ],
            authenticatorSelection: {
              authenticatorAttachment: 'platform',
              userVerification: 'required',
              residentKey: 'discouraged',
            },
            attestation: 'none',
            timeout: 60_000,
          },
        });
      } catch (e) {
        throw cancelled(e);
      }
      if (!(credential instanceof PublicKeyCredential)) throw new DeviceKeyError('unavailable');
      const response = credential.response as AuthenticatorAttestationResponse;
      const publicKey = response.getPublicKey?.();
      const alg = response.getPublicKeyAlgorithm?.();
      if (!publicKey || (alg !== -7 && alg !== -257)) throw new DeviceKeyError('unavailable');
      return { id: toBase64Url(credential.rawId), publicKey: toBase64Url(publicKey), alg };
    },
    async get(key, challenge) {
      let credential: Credential | null;
      try {
        credential = await navigator.credentials.get({
          publicKey: {
            rpId,
            challenge,
            allowCredentials: [{ type: 'public-key', id: fromBase64Url(key.id) }],
            userVerification: 'required',
            timeout: 60_000,
          },
        });
      } catch (e) {
        throw cancelled(e);
      }
      if (!(credential instanceof PublicKeyCredential)) throw new DeviceKeyError('invalid');
      const r = credential.response as AuthenticatorAssertionResponse;
      return { authenticatorData: r.authenticatorData, clientDataJSON: r.clientDataJSON, signature: r.signature };
    },
  };
}
