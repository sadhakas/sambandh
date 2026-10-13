import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseManifest, releaseManifest, type ReleaseAsset } from './manifest.ts';
import {
  generateSigningKeyPair, publicKeyFromPrivate, sha256Hex, signManifest, verifyManifest,
} from './sign.ts';

/**
 * The release CLI (C4-06). Run by the release workflow; also by the owner once, to make the
 * signing key (docs/RELEASES.md). Plain Node, no build step and no dependencies, so the
 * workflow needs nothing installed beyond Node itself.
 *
 *   keygen
 *   sign   --version V --native-version N --bundle FILE --bundle-url URL
 *          [--apk FILE --apk-url URL] [--released-at ISO] --out latest.json
 *   verify --manifest latest.json --bundle FILE [--apk FILE] --public-key BASE64
 *
 * The private key is read from `BUNDLE_SIGNING_KEY` in the environment and never printed,
 * never written to a file and never passed as an argument (arguments are visible in logs).
 */

const USAGE = `usage:
  node scripts/release/cli.ts keygen
  node scripts/release/cli.ts sign --version V --native-version N \\
      --bundle FILE --bundle-url URL [--apk FILE --apk-url URL] \\
      [--released-at ISO] --out latest.json          (key in $BUNDLE_SIGNING_KEY)
  node scripts/release/cli.ts verify --manifest latest.json --bundle FILE \\
      [--apk FILE] --public-key BASE64`;

function options(argv: string[]): Map<string, string> {
  const out = new Map<string, string>();
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === undefined) continue;
    if (!arg.startsWith('--')) throw new Error(`unexpected argument ${arg}\n${USAGE}`);
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) throw new Error(`${arg} needs a value\n${USAGE}`);
    out.set(arg, value);
    i += 1;
  }
  return out;
}

function required(opts: Map<string, string>, name: string): string {
  const value = opts.get(name);
  if (value === undefined || value === '') throw new Error(`${name} is required\n${USAGE}`);
  return value;
}

function asset(file: string, url: string): ReleaseAsset {
  const bytes = readFileSync(file);
  return { file: path.basename(file), url, sha256: sha256Hex(bytes), size: bytes.byteLength };
}

function signingKey(): string {
  const key = process.env.BUNDLE_SIGNING_KEY;
  if (!key) throw new Error('BUNDLE_SIGNING_KEY is not set: the release cannot be signed');
  return key;
}

function keygen(): string {
  const { privateKeyPem, publicKeySpkiBase64 } = generateSigningKeyPair();
  return [
    'A new bundle signing key pair. Keep the private half out of the repository: paste it',
    'into the Actions secret BUNDLE_SIGNING_KEY, then clear this terminal.',
    '',
    'Actions secret BUNDLE_SIGNING_KEY:',
    privateKeyPem.trimEnd(),
    '',
    'Repository variable (the app embeds this half):',
    `BUNDLE_PUBLIC_KEY=${publicKeySpkiBase64}`,
    '',
  ].join('\n');
}

/** Reports every missing option at once: a release run should not fail one argument at a time. */
function requireAll(opts: Map<string, string>, names: string[]): void {
  const missing = names.filter((n) => !opts.get(n));
  if (missing.length > 0) throw new Error(`missing ${missing.join(' ')}\n${USAGE}`);
}

function signCommand(opts: Map<string, string>): string {
  requireAll(opts, ['--version', '--native-version', '--bundle', '--bundle-url', '--out']);
  const apkFile = opts.get('--apk');
  const unsigned = releaseManifest({
    version: required(opts, '--version'),
    nativeVersion: Number(required(opts, '--native-version')),
    releasedAt: opts.get('--released-at') ?? new Date().toISOString(),
    bundle: asset(required(opts, '--bundle'), required(opts, '--bundle-url')),
    apk: apkFile ? asset(apkFile, required(opts, '--apk-url')) : null,
  });
  const key = signingKey();
  const manifest = signManifest(unsigned, key);
  const publicKey = publicKeyFromPrivate(key);
  if (!verifyManifest(manifest, publicKey)) throw new Error('the signature did not verify after signing');
  const out = required(opts, '--out');
  writeFileSync(out, `${JSON.stringify(manifest, null, 2)}\n`);
  return [
    `${out}: ${manifest.version} (native ${manifest.nativeVersion})`,
    `  bundle ${manifest.bundle.file} ${manifest.bundle.size} bytes sha256 ${manifest.bundle.sha256}`,
    manifest.apk ? `  apk    ${manifest.apk.file} ${manifest.apk.size} bytes sha256 ${manifest.apk.sha256}` : '  apk    none',
    `  signed for BUNDLE_PUBLIC_KEY=${publicKey}`,
  ].join('\n');
}

function verifyCommand(opts: Map<string, string>): string {
  requireAll(opts, ['--manifest', '--bundle', '--public-key']);
  const manifest = parseManifest(readFileSync(required(opts, '--manifest'), 'utf8'));
  const bundle = asset(required(opts, '--bundle'), manifest.bundle.url);
  if (bundle.sha256 !== manifest.bundle.sha256) {
    throw new Error(`bundle sha256 ${bundle.sha256} does not match the manifest's ${manifest.bundle.sha256}`);
  }
  if (bundle.size !== manifest.bundle.size) {
    throw new Error(`bundle is ${bundle.size} bytes, the manifest says ${manifest.bundle.size}`);
  }
  const apkFile = opts.get('--apk');
  if (apkFile) {
    const apk = asset(apkFile, manifest.apk?.url ?? '');
    if (apk.sha256 !== manifest.apk?.sha256) {
      throw new Error(`apk sha256 ${apk.sha256} does not match the manifest's ${manifest.apk?.sha256 ?? 'none'}`);
    }
  }
  if (!verifyManifest(manifest, required(opts, '--public-key'))) {
    throw new Error('the signature does not match this manifest and public key');
  }
  return `${manifest.version} (native ${manifest.nativeVersion}): digests and signature check out`;
}

function main(argv: string[]): string {
  const [command, ...rest] = argv;
  switch (command) {
    case 'keygen': return keygen();
    case 'sign': return signCommand(options(rest));
    case 'verify': return verifyCommand(options(rest));
    default: throw new Error(`${command ? `unknown command ${command}` : 'no command'}\n${USAGE}`);
  }
}

try {
  process.stdout.write(`${main(process.argv.slice(2))}\n`);
} catch (e) {
  process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n`);
  process.exit(1);
}
