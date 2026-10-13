import {
  createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify,
} from 'node:crypto';
import { signedPayload, type ReleaseManifest } from './manifest.ts';

/**
 * Signing the web bundle a release publishes (C4-06).
 *
 * ECDSA P-256 with SHA-256, signature in IEEE P-1363 (raw r‖s) and the public key as SPKI:
 * exactly the shapes `crypto.subtle.verify` takes, because the app checks the signature with
 * WebCrypto before it applies an over-the-air bundle (§0.3). The private half lives only in
 * the Actions secret `BUNDLE_SIGNING_KEY`; the public half is built into the app.
 */

const CURVE = 'prime256v1';
const ALGORITHM = { dsaEncoding: 'ieee-p1363' } as const;

export interface SigningKeyPair {
  /** PKCS#8 PEM. Secret: never written into the repository or printed by the workflow. */
  privateKeyPem: string;
  /** Base64 SPKI DER, the form the app embeds and WebCrypto imports. */
  publicKeySpkiBase64: string;
}

export function sha256Hex(data: Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

export function generateSigningKeyPair(): SigningKeyPair {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: CURVE });
  return {
    privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    publicKeySpkiBase64: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
  };
}

/** The public key that goes with a private key, so the owner keeps one secret, not two. */
export function publicKeyFromPrivate(privateKeyPem: string): string {
  const key = createPublicKey(privateKey(privateKeyPem));
  return key.export({ type: 'spki', format: 'der' }).toString('base64');
}

function privateKey(pem: string) {
  let key;
  try {
    key = createPrivateKey(pem);
  } catch {
    throw new Error('signing key: not a PEM private key');
  }
  if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== CURVE) {
    throw new Error(`signing key: expected an EC ${CURVE} key, got ${key.asymmetricKeyType ?? 'unknown'}`);
  }
  return key;
}

export function signManifest(
  unsigned: Omit<ReleaseManifest, 'signature'>,
  privateKeyPem: string,
): ReleaseManifest {
  const payload = Buffer.from(signedPayload(unsigned), 'utf8');
  const signature = sign('sha256', payload, { key: privateKey(privateKeyPem), ...ALGORITHM });
  return { ...unsigned, signature: signature.toString('base64') };
}

export function verifyManifest(manifest: ReleaseManifest, publicKeySpkiBase64: string): boolean {
  let key;
  try {
    key = createPublicKey({
      key: Buffer.from(publicKeySpkiBase64, 'base64'), format: 'der', type: 'spki',
    });
  } catch {
    return false;
  }
  const payload = Buffer.from(signedPayload(manifest), 'utf8');
  try {
    return verify('sha256', payload, { key, ...ALGORITHM }, Buffer.from(manifest.signature, 'base64'));
  } catch {
    return false;
  }
}
