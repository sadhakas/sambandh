/**
 * `latest.json`: what a release tells the app about itself (§0.3, §9.1).
 *
 * The Android app downloads this file from the project's GitHub releases, checks the
 * signature against the public key built into it, and only then downloads the web bundle
 * (or the APK, when the native version is below the server's minimum).
 *
 * Nothing here touches Node: the signing script and the app's update check both read it.
 */

export const RELEASE_SCHEMA = 1;

/** The first line of every signed payload; a new scheme gets a new tag and a new app. */
export const PAYLOAD_TAG = 'sambandh-release-v1';

export interface ReleaseAsset {
  /** Asset name inside the release, e.g. `sambandh-web-1.2.3.zip`. */
  file: string;
  /** Where to download it from. */
  url: string;
  /** Lowercase hex SHA-256 of the file's bytes. */
  sha256: string;
  size: number;
}

export interface ReleaseManifest {
  schema: number;
  /** The web build's version, the same string the client sends as `x-client-version`. */
  version: string;
  /** The APK's version, sent as `x-native-version`; also the Android `versionCode`. */
  nativeVersion: number;
  releasedAt: string;
  bundle: ReleaseAsset;
  /** A release always builds an APK; `null` only for a web-only release. */
  apk: ReleaseAsset | null;
  /** Base64 ECDSA P-256 / SHA-256 signature (IEEE P-1363) over `signedPayload`. */
  signature: string;
}

export type UnsignedManifest = Omit<ReleaseManifest, 'signature' | 'schema'> & { schema?: number };

const HEX64 = /^[0-9a-f]{64}$/;
const VERSION = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;

function fail(what: string): never {
  throw new Error(`release manifest: ${what}`);
}

function checkAsset(asset: ReleaseAsset, which: string): ReleaseAsset {
  if (!asset.file || asset.file.includes('/')) fail(`${which} file must be a plain asset name`);
  if (!/^https:\/\/\S+$/.test(asset.url)) fail(`${which} url must be https`);
  if (!HEX64.test(asset.sha256)) fail(`${which} sha256 must be 64 lowercase hex characters`);
  if (!Number.isSafeInteger(asset.size) || asset.size <= 0) fail(`${which} size must be a positive whole number`);
  return { file: asset.file, url: asset.url, sha256: asset.sha256, size: asset.size };
}

/**
 * Checks the parts of a release and returns them in the order `latest.json` stores them,
 * so the file a run produces depends only on what went into it.
 */
export function releaseManifest(input: UnsignedManifest): Omit<ReleaseManifest, 'signature'> {
  if (!VERSION.test(input.version)) fail(`version ${JSON.stringify(input.version)} is not major.minor.patch`);
  if (!Number.isSafeInteger(input.nativeVersion) || input.nativeVersion < 1) {
    fail('native version must be a whole number of 1 or more');
  }
  if (Number.isNaN(Date.parse(input.releasedAt)) || !input.releasedAt.endsWith('Z')) {
    fail('releasedAt must be a UTC timestamp');
  }
  return {
    schema: RELEASE_SCHEMA,
    version: input.version,
    nativeVersion: input.nativeVersion,
    releasedAt: input.releasedAt,
    bundle: checkAsset(input.bundle, 'bundle'),
    apk: input.apk ? checkAsset(input.apk, 'apk') : null,
  };
}

/**
 * The bytes the signature covers. Every field is bound together, so a signature cannot be
 * lifted onto another release: swapping the bundle, its size, the version or the native
 * version all change the payload. The URLs are not signed — they decide where bytes come
 * from, never whether they are trusted, and the digest settles that on arrival.
 */
export function signedPayload(m: Omit<ReleaseManifest, 'signature'>): string {
  return [
    PAYLOAD_TAG,
    `version=${m.version}`,
    `native=${m.nativeVersion}`,
    `bundle_sha256=${m.bundle.sha256}`,
    `bundle_size=${m.bundle.size}`,
    `apk_sha256=${m.apk?.sha256 ?? '-'}`,
  ].join('\n');
}

/** Reads a `latest.json` that was written somewhere else, checking it before trusting it. */
export function parseManifest(text: string): ReleaseManifest {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    fail('not JSON');
  }
  const m = raw as ReleaseManifest;
  if (!m || typeof m !== 'object') fail('not an object');
  if (m.schema !== RELEASE_SCHEMA) fail(`unknown schema ${String(m.schema)}`);
  if (typeof m.signature !== 'string' || m.signature === '') fail('missing signature');
  return { ...releaseManifest(m), signature: m.signature };
}
