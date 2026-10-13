import { parseManifest, signedPayload, type ReleaseManifest } from '../../../scripts/release/manifest.ts';

export type { ReleaseAsset, ReleaseManifest } from '../../../scripts/release/manifest.ts';

export type ReleaseErrorCode = 'bad_manifest' | 'bad_signature';

export class ReleaseError extends Error {
  constructor(readonly code: ReleaseErrorCode) {
    super(code);
  }
}

function fromBase64(value: string): Uint8Array<ArrayBuffer> | null {
  try {
    return Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

/**
 * Reads a `latest.json` and checks its signature against the public key built into the app
 * (§0.3). Nothing in it is used before this passes: the digests it carries are what the
 * downloaded bundle and APK are held to, so trusting them is trusting the bytes.
 */
export async function verifyRelease(text: string, publicKeySpki: string): Promise<ReleaseManifest> {
  let manifest: ReleaseManifest;
  try {
    manifest = parseManifest(text);
  } catch {
    throw new ReleaseError('bad_manifest');
  }
  const spki = fromBase64(publicKeySpki);
  const signature = fromBase64(manifest.signature);
  if (!spki || !signature) throw new ReleaseError('bad_signature');
  let ok: boolean;
  try {
    const key = await crypto.subtle.importKey('spki', spki, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    ok = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      key,
      signature,
      new TextEncoder().encode(signedPayload(manifest)),
    );
  } catch {
    ok = false;
  }
  if (!ok) throw new ReleaseError('bad_signature');
  return manifest;
}

/** Orders `major.minor.patch[-pre]` versions; a pre-release sorts before its release. */
export function compareVersions(a: string, b: string): number {
  const split = (v: string) => {
    const [core = '', pre = ''] = v.split(/-(.*)/s, 2);
    return { nums: core.split('.').map((n) => Number.parseInt(n, 10) || 0), pre };
  };
  const x = split(a);
  const y = split(b);
  for (let i = 0; i < 3; i++) {
    const d = (x.nums[i] ?? 0) - (y.nums[i] ?? 0);
    if (d !== 0) return Math.sign(d);
  }
  if (x.pre === y.pre) return 0;
  if (!x.pre) return 1;
  if (!y.pre) return -1;
  return x.pre < y.pre ? -1 : 1;
}

export interface UpdatePlan {
  /** A newer web bundle built for this APK: download it over the air. */
  bundle: boolean;
  /** A newer APK: offer to download and install it. */
  app: boolean;
}

export interface PlanInput {
  release: ReleaseManifest;
  /** The version of the bundle running now. */
  appVersion: string;
  /** This APK's native version. */
  nativeVersion: number;
  /** A bundle that was rolled back on this phone; never offered again. */
  rolledBack: string | null;
}

/**
 * What a verified release means for this phone. A bundle is taken over the air only when it
 * was built for exactly this native version: it calls the native plugins of the APK it shipped
 * in, so a bundle for a newer APK could call code this one lacks. A release with a newer native
 * version is an APK update instead.
 */
export function planUpdate({ release, appVersion, nativeVersion, rolledBack }: PlanInput): UpdatePlan {
  const app = release.apk !== null && release.nativeVersion > nativeVersion;
  const bundle =
    release.nativeVersion === nativeVersion &&
    compareVersions(release.version, appVersion) > 0 &&
    release.version !== rolledBack;
  return { bundle, app };
}
