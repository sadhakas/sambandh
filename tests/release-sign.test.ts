import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  RELEASE_SCHEMA, releaseManifest, signedPayload, type ReleaseManifest,
} from '../scripts/release/manifest.ts';
import {
  generateSigningKeyPair, publicKeyFromPrivate, sha256Hex, signManifest, verifyManifest,
} from '../scripts/release/sign.ts';

/** A throwaway key pair: never a real signing key, and never written to the repo. */
const keys = generateSigningKeyPair();
const otherKeys = generateSigningKeyPair();

const BUNDLE = new TextEncoder().encode('PK\u0003\u0004 pretend this is sambandh-web-1.2.3.zip');
const APK = new TextEncoder().encode('PK\u0003\u0004 pretend this is sambandh-1.2.3.apk');

const unsigned = (over: Partial<Omit<ReleaseManifest, 'signature'>> = {}) => releaseManifest({
  version: '1.2.3',
  nativeVersion: 4,
  releasedAt: '2026-10-13T09:00:00.000Z',
  bundle: {
    file: 'sambandh-web-1.2.3.zip',
    url: 'https://github.com/o/r/releases/download/v1.2.3/sambandh-web-1.2.3.zip',
    sha256: sha256Hex(BUNDLE),
    size: BUNDLE.byteLength,
  },
  apk: {
    file: 'sambandh-1.2.3.apk',
    url: 'https://github.com/o/r/releases/download/v1.2.3/sambandh-1.2.3.apk',
    sha256: sha256Hex(APK),
    size: APK.byteLength,
  },
  ...over,
});

const signed = () => signManifest(unsigned(), keys.privateKeyPem);

describe('release manifest', () => {
  it('describes the bundle and the APK the release publishes', () => {
    const m = signed();
    expect(m.schema).toBe(RELEASE_SCHEMA);
    expect(m.version).toBe('1.2.3');
    expect(m.nativeVersion).toBe(4);
    expect(m.bundle.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(m.apk?.sha256).toBe(sha256Hex(APK));
    expect(m.signature).toMatch(/^[A-Za-z0-9+/]+=*$/);
  });

  it('binds the metadata to the bundle, so a signature cannot be moved to another release', () => {
    const payload = signedPayload(unsigned());
    expect(payload.split('\n')).toEqual([
      'sambandh-release-v1',
      'version=1.2.3',
      'native=4',
      `bundle_sha256=${sha256Hex(BUNDLE)}`,
      `bundle_size=${BUNDLE.byteLength}`,
      `apk_sha256=${sha256Hex(APK)}`,
    ]);
  });

  it('writes a dash for the APK digest when the release carries no APK', () => {
    expect(signedPayload(unsigned({ apk: null })).endsWith('\napk_sha256=-')).toBe(true);
  });

  it('refuses input that would make an unusable manifest', () => {
    expect(() => unsigned({ version: 'v1.2.3' })).toThrow(/version/);
    expect(() => unsigned({ nativeVersion: 0 })).toThrow(/native version/);
    expect(() => unsigned({ nativeVersion: 1.5 })).toThrow(/native version/);
    expect(() => unsigned({ releasedAt: 'yesterday' })).toThrow(/releasedAt/);
    expect(() => unsigned({ bundle: { ...unsigned().bundle, sha256: 'nothex' } })).toThrow(/sha256/);
    expect(() => unsigned({ bundle: { ...unsigned().bundle, size: 0 } })).toThrow(/size/);
    expect(() => unsigned({ bundle: { ...unsigned().bundle, url: 'ftp://x/y.zip' } })).toThrow(/url/);
  });
});

describe('signing and verifying', () => {
  it('accepts a manifest signed by the matching key', () => {
    expect(verifyManifest(signed(), keys.publicKeySpkiBase64)).toBe(true);
  });

  it('derives the same public key from the private key alone', () => {
    expect(publicKeyFromPrivate(keys.privateKeyPem)).toBe(keys.publicKeySpkiBase64);
  });

  it('rejects a manifest signed by another key', () => {
    expect(verifyManifest(signed(), otherKeys.publicKeySpkiBase64)).toBe(false);
    expect(verifyManifest(signManifest(unsigned(), otherKeys.privateKeyPem), keys.publicKeySpkiBase64)).toBe(false);
  });

  it('rejects every field the signature covers once it is tampered with', () => {
    const m = signed();
    const tampered: ReleaseManifest[] = [
      { ...m, version: '1.2.4' },
      { ...m, nativeVersion: 3 },
      { ...m, bundle: { ...m.bundle, sha256: sha256Hex(new Uint8Array([1, 2, 3])) } },
      { ...m, bundle: { ...m.bundle, size: m.bundle.size + 1 } },
      { ...m, apk: null },
      { ...m, signature: Buffer.from(Buffer.from(m.signature, 'base64').reverse()).toString('base64') },
    ];
    for (const t of tampered) expect(verifyManifest(t, keys.publicKeySpkiBase64)).toBe(false);
  });

  it('rejects a signature that is not a signature at all', () => {
    expect(verifyManifest({ ...signed(), signature: 'not base64 !!' }, keys.publicKeySpkiBase64)).toBe(false);
    expect(verifyManifest({ ...signed(), signature: '' }, keys.publicKeySpkiBase64)).toBe(false);
  });

  it('catches a bundle whose bytes changed under an untouched manifest', () => {
    const m = signed();
    const swapped = new TextEncoder().encode('PK\u0003\u0004 a different bundle');
    expect(verifyManifest(m, keys.publicKeySpkiBase64)).toBe(true);
    expect(sha256Hex(swapped)).not.toBe(m.bundle.sha256);
  });

  // The app verifies with WebCrypto (C4-07), so the key and signature formats the script
  // produces have to be the ones `crypto.subtle` takes: SPKI for the key, IEEE P-1363 for
  // the signature. Verifying here with WebCrypto proves it before the app depends on it.
  it('verifies in WebCrypto with the public key as the app embeds it', async () => {
    const m = signed();
    const key = await crypto.subtle.importKey(
      'spki', Buffer.from(keys.publicKeySpkiBase64, 'base64'),
      { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'],
    );
    const data = new TextEncoder().encode(signedPayload(m));
    const ok = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' }, key, Buffer.from(m.signature, 'base64'), data,
    );
    expect(ok).toBe(true);
    const bad = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' }, key, Buffer.from(m.signature, 'base64'),
      new TextEncoder().encode(signedPayload({ ...m, version: '9.9.9' })),
    );
    expect(bad).toBe(false);
  });
});

describe('the release CLI', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'sambandh-release-'));
  const bundlePath = path.join(dir, 'sambandh-web-1.2.3.zip');
  const apkPath = path.join(dir, 'sambandh-1.2.3.apk');
  const outPath = path.join(dir, 'latest.json');
  const cli = path.join(import.meta.dirname, '..', 'scripts', 'release', 'cli.ts');
  writeFileSync(bundlePath, BUNDLE);
  writeFileSync(apkPath, APK);
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const run = (args: string[], env: NodeJS.ProcessEnv = {}) =>
    execFileSync(process.execPath, [cli, ...args], {
      encoding: 'utf8', env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'],
    });

  const signArgs = [
    'sign',
    '--version', '1.2.3',
    '--native-version', '4',
    '--bundle', bundlePath,
    '--bundle-url', 'https://github.com/o/r/releases/download/v1.2.3/sambandh-web-1.2.3.zip',
    '--apk', apkPath,
    '--apk-url', 'https://github.com/o/r/releases/download/v1.2.3/sambandh-1.2.3.apk',
    '--released-at', '2026-10-13T09:00:00.000Z',
    '--out', outPath,
  ];

  it('signs a bundle into latest.json with the key from the environment', () => {
    run(signArgs, { BUNDLE_SIGNING_KEY: keys.privateKeyPem });
    const m = JSON.parse(readFileSync(outPath, 'utf8')) as ReleaseManifest;
    // ECDSA signatures are randomised, so only the signed content is comparable.
    expect({ ...m, signature: '' }).toEqual({ ...signed(), signature: '' });
    expect(verifyManifest(m, keys.publicKeySpkiBase64)).toBe(true);
  });

  it('never prints the private key', () => {
    const out = run(signArgs, { BUNDLE_SIGNING_KEY: keys.privateKeyPem });
    expect(out).not.toContain('PRIVATE KEY');
    expect(out).toContain(keys.publicKeySpkiBase64);
  });

  it('stops when the signing key is missing or unusable', () => {
    expect(() => run(signArgs, { BUNDLE_SIGNING_KEY: '' })).toThrow(/BUNDLE_SIGNING_KEY/);
    expect(() => run(signArgs, { BUNDLE_SIGNING_KEY: 'not a pem' })).toThrow(/signing key/i);
  });

  it('verifies a manifest against the files on disk', () => {
    run(signArgs, { BUNDLE_SIGNING_KEY: keys.privateKeyPem });
    const out = run(['verify', '--manifest', outPath, '--bundle', bundlePath, '--apk', apkPath,
      '--public-key', keys.publicKeySpkiBase64]);
    expect(out).toMatch(/1\.2\.3/);
  });

  it('fails verification when the bundle no longer matches the manifest', () => {
    run(signArgs, { BUNDLE_SIGNING_KEY: keys.privateKeyPem });
    const swapped = path.join(dir, 'swapped.zip');
    writeFileSync(swapped, Buffer.concat([Buffer.from(BUNDLE), Buffer.from('x')]));
    expect(() => run(['verify', '--manifest', outPath, '--bundle', swapped,
      '--public-key', keys.publicKeySpkiBase64])).toThrow(/sha256/);
  });

  it('fails verification when the manifest was re-written after signing', () => {
    run(signArgs, { BUNDLE_SIGNING_KEY: keys.privateKeyPem });
    const m = JSON.parse(readFileSync(outPath, 'utf8')) as ReleaseManifest;
    const forged = path.join(dir, 'forged.json');
    writeFileSync(forged, JSON.stringify({ ...m, nativeVersion: 99 }));
    expect(() => run(['verify', '--manifest', forged, '--bundle', bundlePath, '--apk', apkPath,
      '--public-key', keys.publicKeySpkiBase64])).toThrow(/signature/i);
  });

  it('generates a key pair without touching the repo', () => {
    const out = run(['keygen']);
    expect(out).toContain('BEGIN PRIVATE KEY');
    const publicKey = /BUNDLE_PUBLIC_KEY=(\S+)/.exec(out)?.[1];
    const privateKey = /-----BEGIN PRIVATE KEY-----[\s\S]+?-----END PRIVATE KEY-----\n/.exec(out)?.[0];
    expect(publicKey).toBeTruthy();
    expect(privateKey).toBeTruthy();
    expect(publicKeyFromPrivate(privateKey!)).toBe(publicKey);
    expect(verifyManifest(signManifest(unsigned(), privateKey!), publicKey!)).toBe(true);
  });

  it('explains itself instead of guessing when the arguments are wrong', () => {
    expect(() => run(['sign', '--version', '1.2.3'], { BUNDLE_SIGNING_KEY: keys.privateKeyPem }))
      .toThrow(/--bundle/);
    expect(() => run(['publish'])).toThrow(/usage/i);
  });
});
