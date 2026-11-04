import { describe, expect, it } from 'vitest';
import { releaseManifest, type ReleaseManifest } from '../../scripts/release/manifest.ts';
import { generateSigningKeyPair, sha256Hex, signManifest } from '../../scripts/release/sign.ts';
import { migrate } from '@/db/local';
import { nativeDriver } from '@/db/local/native/driver';
import { fakeNativeSqlite } from '@/db/local/native/fake';
import { LOCAL_MIGRATIONS, migrateLocalSchema } from '@/db/schema';
import {
  BundleUpdates,
  ReleaseError,
  compareVersions,
  dropServiceWorkers,
  fakeUpdater,
  nativeBuildUpdates,
  planUpdate,
  verifyRelease,
  type FakeUpdater,
} from '@/update';
import { VersionGate, watchVersion, type ForegroundTarget, type UpdatesState } from '@/version';
import { memoryKv } from '@/auth';
import { appUpdateStatusText } from '@/shell/screens';

/** Throwaway keys, signed with the release script itself: what the workflow signs, the app must accept. */
const keys = generateSigningKeyPair();
const otherKeys = generateSigningKeyPair();
const MANIFEST_URL = 'https://github.com/o/r/releases/latest/download/latest.json';
const NATIVE = 4;

const bytes = (text: string) => new TextEncoder().encode(text);

interface Release {
  manifest: ReleaseManifest;
  bundle: Uint8Array;
  apk: Uint8Array;
}

function release(version: string, nativeVersion = NATIVE, privateKeyPem = keys.privateKeyPem): Release {
  const bundle = bytes(`PK bundle ${version}`);
  const apk = bytes(`PK apk ${version} native ${nativeVersion}`);
  const base = `https://github.com/o/r/releases/download/v${version}`;
  const manifest = signManifest(
    releaseManifest({
      version,
      nativeVersion,
      releasedAt: '2026-10-13T09:00:00.000Z',
      bundle: { file: `sambandh-web-${version}.zip`, url: `${base}/sambandh-web-${version}.zip`, sha256: sha256Hex(bundle), size: bundle.length },
      apk: { file: `sambandh-${version}.apk`, url: `${base}/sambandh-${version}.apk`, sha256: sha256Hex(apk), size: apk.length },
    }),
    privateKeyPem,
  );
  return { manifest, bundle, apk };
}

function publish(fake: FakeUpdater, r: Release, manifest: unknown = r.manifest): void {
  fake.files.set(MANIFEST_URL, JSON.stringify(manifest));
  fake.files.set(r.manifest.bundle.url, r.bundle);
  if (r.manifest.apk) fake.files.set(r.manifest.apk.url, r.apk);
}

function updates(fake: FakeUpdater, appVersion = '1.0.0', publicKey = keys.publicKeySpkiBase64) {
  return new BundleUpdates({ plugin: fake, manifestUrl: MANIFEST_URL, publicKey, appVersion, nativeVersion: NATIVE });
}

describe('release signature', () => {
  it('accepts a latest.json signed by the release key', async () => {
    const r = release('1.2.0');
    const m = await verifyRelease(JSON.stringify(r.manifest), keys.publicKeySpkiBase64);
    expect(m.version).toBe('1.2.0');
    expect(m.bundle.sha256).toBe(sha256Hex(r.bundle));
  });

  it('refuses a release signed by any other key', async () => {
    const r = release('1.2.0', NATIVE, otherKeys.privateKeyPem);
    await expect(verifyRelease(JSON.stringify(r.manifest), keys.publicKeySpkiBase64)).rejects.toEqual(
      new ReleaseError('bad_signature'),
    );
  });

  it.each([
    ['version', (m: ReleaseManifest) => ({ ...m, version: '9.9.9' })],
    ['native version', (m: ReleaseManifest) => ({ ...m, nativeVersion: 3 })],
    ['bundle digest', (m: ReleaseManifest) => ({ ...m, bundle: { ...m.bundle, sha256: 'a'.repeat(64) } })],
    ['bundle size', (m: ReleaseManifest) => ({ ...m, bundle: { ...m.bundle, size: m.bundle.size + 1 } })],
    ['APK digest', (m: ReleaseManifest) => ({ ...m, apk: { ...m.apk!, sha256: 'b'.repeat(64) } })],
    ['APK dropped', (m: ReleaseManifest) => ({ ...m, apk: null })],
  ])('refuses a manifest whose %s was changed after signing', async (_what, tamper) => {
    const r = release('1.2.0');
    await expect(verifyRelease(JSON.stringify(tamper(r.manifest)), keys.publicKeySpkiBase64)).rejects.toEqual(
      new ReleaseError('bad_signature'),
    );
  });

  it('refuses a mangled signature, a missing one, and a key that is not one', async () => {
    const r = release('1.2.0');
    const text = (signature: string) => JSON.stringify({ ...r.manifest, signature });
    await expect(verifyRelease(text('not base64 !!'), keys.publicKeySpkiBase64)).rejects.toThrow('bad_signature');
    await expect(verifyRelease(text('AAAA'), keys.publicKeySpkiBase64)).rejects.toThrow('bad_signature');
    await expect(verifyRelease(text(''), keys.publicKeySpkiBase64)).rejects.toThrow('bad_manifest');
    await expect(verifyRelease(JSON.stringify(r.manifest), 'AAAA')).rejects.toThrow('bad_signature');
  });

  it('refuses what is not a release manifest', async () => {
    for (const text of ['<html>', '{}', JSON.stringify({ ...release('1.2.0').manifest, schema: 2 })]) {
      await expect(verifyRelease(text, keys.publicKeySpkiBase64)).rejects.toThrow('bad_manifest');
    }
  });
});

describe('update plan', () => {
  it('orders versions, a pre-release before its release', () => {
    expect(compareVersions('1.2.0', '1.10.0')).toBe(-1);
    expect(compareVersions('2.0.0', '1.99.99')).toBe(1);
    expect(compareVersions('1.2.3', '1.2.3')).toBe(0);
    expect(compareVersions('1.2.3-rc.1', '1.2.3')).toBe(-1);
    expect(compareVersions('1.2.3-rc.2', '1.2.3-rc.1')).toBe(1);
  });

  it('takes a newer bundle over the air only when it was built for this APK', () => {
    const plan = (version: string, native: number, rolledBack: string | null = null) =>
      planUpdate({ release: release(version, native).manifest, appVersion: '1.1.0', nativeVersion: NATIVE, rolledBack });
    expect(plan('1.2.0', NATIVE)).toEqual({ bundle: true, app: false });
    expect(plan('1.1.0', NATIVE)).toEqual({ bundle: false, app: false });
    expect(plan('1.0.0', NATIVE)).toEqual({ bundle: false, app: false });
    expect(plan('1.2.0', NATIVE + 1)).toEqual({ bundle: false, app: true });
    expect(plan('1.2.0', NATIVE - 1)).toEqual({ bundle: false, app: false });
    expect(plan('1.2.0', NATIVE, '1.2.0')).toEqual({ bundle: false, app: false });
  });
});

describe('over-the-air bundle', () => {
  it('downloads a signed newer bundle, offers it, and reloads into it on apply', async () => {
    const fake = fakeUpdater();
    publish(fake, release('1.2.0'));
    const u = updates(fake);
    const seen: UpdatesState[] = [];
    u.subscribe((s) => seen.push(s));
    await u.check();
    expect(u.state).toEqual({ available: true, app: null });
    expect(seen).toHaveLength(1);
    expect(fake.bundles).toEqual(new Set(['1.2.0']));
    expect(fake.calls).toEqual(['ready', 'fetchManifest', 'downloadBundle']);
    await u.apply();
    expect(fake.slots).toMatchObject({ current: '1.2.0', previous: null, trial: true });
    expect(fake.reloads).toBe(1);
  });

  it('downloads nothing when the signature is not the release key', async () => {
    const fake = fakeUpdater();
    publish(fake, release('1.2.0', NATIVE, otherKeys.privateKeyPem));
    const u = updates(fake);
    await u.check();
    expect(u.state.available).toBe(false);
    expect(u.lastProblem).toBe('bad_signature');
    expect(fake.calls).not.toContain('downloadBundle');
    await u.apply();
    expect(fake.calls).not.toContain('applyBundle');
  });

  it('downloads nothing when a field was changed after signing', async () => {
    const fake = fakeUpdater();
    const r = release('1.2.0');
    publish(fake, r, { ...r.manifest, version: '1.3.0' });
    const u = updates(fake);
    await u.check();
    expect(u.lastProblem).toBe('bad_signature');
    expect(fake.calls).not.toContain('downloadBundle');
  });

  it('refuses a bundle whose bytes were swapped on the host', async () => {
    const fake = fakeUpdater();
    const r = release('1.2.0');
    publish(fake, r);
    fake.files.set(r.manifest.bundle.url, bytes('PK bundle 6.6.6'));
    const u = updates(fake);
    await u.check();
    expect(u.state.available).toBe(false);
    expect(u.lastProblem).toBe('digest_mismatch');
    expect(fake.bundles.size).toBe(0);
  });

  it('refuses a bundle when the plugin reports a digest other than the signed one', async () => {
    const fake = fakeUpdater();
    const r = release('1.2.0');
    publish(fake, r);
    const real = fake.downloadBundle.bind(fake);
    fake.downloadBundle = async (o) => ({ ...(await real(o)), sha256: 'c'.repeat(64) });
    const u = updates(fake);
    await u.check();
    expect(u.state.available).toBe(false);
    expect(u.lastProblem).toBe('digest_mismatch');
    await u.apply();
    expect(fake.calls).not.toContain('applyBundle');
  });

  it('ignores the network being down and tries again on the next check', async () => {
    const fake = fakeUpdater();
    publish(fake, release('1.2.0'));
    fake.offline = true;
    const u = updates(fake);
    await u.check();
    expect(u.lastProblem).toBe('offline');
    expect(u.state.available).toBe(false);
    fake.offline = false;
    await u.check();
    expect(u.state.available).toBe(true);
    expect(u.lastProblem).toBeNull();
  });

  it('joins a check already running and downloads a release once', async () => {
    const fake = fakeUpdater();
    publish(fake, release('1.2.0'));
    const u = updates(fake);
    await Promise.all([u.check(), u.check()]);
    await u.check();
    expect(fake.calls.filter((c) => c === 'downloadBundle')).toHaveLength(1);
  });

  it('leaves the running bundle alone when it is the newest', async () => {
    const fake = fakeUpdater();
    publish(fake, release('1.2.0'));
    const u = updates(fake, '1.2.0');
    await u.check();
    expect(u.state).toEqual({ available: false, app: null });
    expect(fake.calls).not.toContain('downloadBundle');
  });

  it('checks before applying when the gate asks for a reload and nothing is downloaded yet', async () => {
    const fake = fakeUpdater();
    publish(fake, release('1.2.0'));
    const u = updates(fake);
    await u.apply();
    expect(fake.slots.current).toBe('1.2.0');
  });
});

describe('rollback', () => {
  it('keeps the bundle that started and the one before it', async () => {
    const fake = fakeUpdater();
    publish(fake, release('1.2.0'));
    await updates(fake).apply();
    await updates(fake, '1.2.0').confirm();
    publish(fake, release('1.3.0'));
    const u = updates(fake, '1.2.0');
    await u.apply();
    expect(fake.slots).toMatchObject({ current: '1.3.0', previous: '1.2.0' });
    expect(fake.bundles).toEqual(new Set(['1.2.0', '1.3.0']));
    await updates(fake, '1.3.0').confirm();
    fake.restart();
    expect(fake.slots).toMatchObject({ current: '1.3.0', rolledBack: null });
  });

  it('a bundle that never started is reverted at the next start and not offered again', async () => {
    const fake = fakeUpdater();
    publish(fake, release('1.2.0'));
    await updates(fake).confirm();
    await updates(fake).apply();
    // 1.2.0 never reaches `confirm`: the app is started again.
    fake.restart();
    expect(fake.slots).toMatchObject({ current: null, previous: null, rolledBack: '1.2.0' });
    expect(fake.bundles.size).toBe(0);
    const after = updates(fake);
    await after.check();
    expect(after.state.available).toBe(false);
    expect(fake.calls.filter((c) => c === 'downloadBundle')).toHaveLength(1);
    // A later release is taken again.
    publish(fake, release('1.2.1'));
    await after.check();
    expect(after.state.available).toBe(true);
  });

  it('a failed bundle goes back to the previous downloaded bundle, not the built-in one', async () => {
    const fake = fakeUpdater();
    publish(fake, release('1.2.0'));
    await updates(fake).apply();
    await updates(fake, '1.2.0').confirm();
    publish(fake, release('1.3.0'));
    await updates(fake, '1.2.0').apply();
    fake.restart();
    expect(fake.slots).toMatchObject({ current: '1.2.0', rolledBack: '1.3.0' });
    expect(fake.bundles).toEqual(new Set(['1.2.0']));
  });

  it('a new APK starts from its own bundle', async () => {
    const fake = fakeUpdater();
    publish(fake, release('1.2.0'));
    await updates(fake).apply();
    fake.newBinary();
    expect(fake.slots).toMatchObject({ current: null, previous: null, rolledBack: null });
    expect(fake.bundles.size).toBe(0);
  });
});

describe('APK update', () => {
  it('offers a release for a newer native version as an APK, never as a bundle', async () => {
    const fake = fakeUpdater();
    const r = release('2.0.0', NATIVE + 1);
    publish(fake, r);
    const u = updates(fake);
    await u.check();
    expect(u.state).toEqual({ available: false, app: { version: '2.0.0', status: 'available', url: r.manifest.apk!.url } });
    expect(fake.calls).not.toContain('downloadBundle');
  });

  it('downloads the signed APK and hands it to the installer', async () => {
    const fake = fakeUpdater();
    const r = release('2.0.0', NATIVE + 1);
    publish(fake, r);
    const u = updates(fake);
    await u.check();
    const statuses: (string | undefined)[] = [];
    u.subscribe((s) => statuses.push(s.app?.status));
    await u.installApp();
    expect(fake.installed).toEqual([sha256Hex(r.apk)]);
    expect(statuses).toEqual(['downloading', 'available']);
  });

  it('refuses an APK whose bytes are not the signed ones', async () => {
    const fake = fakeUpdater();
    const r = release('2.0.0', NATIVE + 1);
    publish(fake, r);
    fake.files.set(r.manifest.apk!.url, bytes('PK evil apk'));
    const u = updates(fake);
    await u.check();
    await u.installApp();
    expect(u.state.app?.status).toBe('failed');
    expect(u.lastProblem).toBe('digest_mismatch');
    expect(fake.calls).not.toContain('installApk');
  });

  it('blames the connection only when it was the connection, and keeps the APK address for the browser', async () => {
    const fake = fakeUpdater();
    const r = release('2.0.0', NATIVE + 1);
    publish(fake, r);
    const u = updates(fake);
    await u.check();
    expect(u.state.app?.url).toBe(r.manifest.apk!.url);
    fake.offline = true;
    await u.installApp();
    expect(u.state.app?.status).toBe('offline');
    fake.offline = false;
    fake.files.set(r.manifest.apk!.url, bytes('PK not the signed apk'));
    await u.installApp();
    expect(u.state.app?.status).toBe('failed');
    expect(u.state.app?.url).toBe(r.manifest.apk!.url);
    expect(appUpdateStatusText('offline')).toContain('Check your connection');
    expect(appUpdateStatusText('failed')).not.toContain('connection');
    expect(appUpdateStatusText('failed')).toContain('download it in your browser');
  });

  it('says so when the phone does not let the app install apps', async () => {
    const fake = fakeUpdater();
    publish(fake, release('2.0.0', NATIVE + 1));
    fake.installAllowed = false;
    const u = updates(fake);
    await u.check();
    await u.installApp();
    expect(u.state.app?.status).toBe('not_allowed');
    fake.installAllowed = true;
    await u.installApp();
    expect(u.state.app?.status).toBe('available');
    expect(fake.installed).toHaveLength(1);
  });

  it('offers nothing to install before a release asks for it', async () => {
    const fake = fakeUpdater();
    publish(fake, release('1.2.0'));
    const u = updates(fake);
    await u.check();
    await u.installApp();
    expect(fake.calls).not.toContain('downloadApk');
  });
});

describe('version watch with bundle updates', () => {
  it('looks for a bundle at start, on foreground and when the gate closes', async () => {
    const fake = fakeUpdater();
    publish(fake, release('1.2.0'));
    const u = updates(fake);
    let verdict = { ok: true, required: [] as ('web' | 'native' | 'protocol')[] };
    const gate = new VersionGate({
      appVersion: '1.0.0',
      store: memoryKv(),
      check: async () => ({ ...verdict, minWebVersion: '1.0.0', minProtocol: 1, maxProtocol: 1 }),
    });
    const listeners = new Set<() => void>();
    const target: ForegroundTarget & { visibilityState: DocumentVisibilityState } = {
      visibilityState: 'visible',
      addEventListener: (_t, l) => listeners.add(l),
      removeEventListener: (_t, l) => listeners.delete(l),
    };
    const stop = watchVersion({ gate, sw: u, target });
    await u.check();
    const fetches = () => fake.calls.filter((c) => c === 'fetchManifest').length;
    expect(fetches()).toBe(1);
    for (const l of listeners) l();
    await u.check();
    expect(fetches()).toBe(2);
    verdict = { ok: false, required: ['web'] };
    await gate.check();
    await u.check();
    expect(fetches()).toBe(3);
    stop();
  });
});

describe('queued edits across an update (§9.2)', () => {
  it('keeps the outbox and migrates it when the new bundle opens the database', async () => {
    const sqlite = fakeNativeSqlite();
    const before = await nativeDriver(sqlite).open('account-1');
    const oldSchema = LOCAL_MIGRATIONS.length - 1;
    await migrate(before, LOCAL_MIGRATIONS.slice(0, oldSchema));
    await before.run(
      `INSERT INTO outbox (id, org_id, type, args, created_at) VALUES ('m1', 'o1', 'contact.update', '{}', '2026-10-13T09:00:00Z')`,
    );
    const fake = fakeUpdater();
    publish(fake, release('1.2.0'));
    await updates(fake).apply();
    await before.close();
    fake.restart();
    // The new bundle opens the same database and brings it to its schema.
    const after = await nativeDriver(sqlite).open('account-1');
    expect(await migrateLocalSchema(after)).toBe(LOCAL_MIGRATIONS.length);
    expect(await after.query<{ id: string }>('SELECT id FROM outbox')).toEqual([{ id: 'm1' }]);
    await after.close();
  });
});

describe('nativeBuildUpdates', () => {
  const base = { appVersion: '1.0.0', nativeVersion: String(NATIVE), publicKey: keys.publicKeySpkiBase64, manifestUrl: MANIFEST_URL };

  it('takes signed updates in a release build', async () => {
    const fake = fakeUpdater();
    publish(fake, release('1.2.0'));
    const u = nativeBuildUpdates({ ...base, plugin: fake });
    await u.check();
    expect(u.state.available).toBe(true);
  });

  it.each([
    ['no release key', { publicKey: null }],
    ['no manifest address', { manifestUrl: null }],
    ['no native version', { nativeVersion: null }],
    ['a native version that is not one', { nativeVersion: 'x' }],
  ])('takes none with %s', async (_what, over) => {
    const fake = fakeUpdater();
    publish(fake, release('1.2.0'));
    const u = nativeBuildUpdates({ ...base, ...over, plugin: fake });
    await u.check();
    await u.apply();
    expect(u.state.available).toBe(false);
    expect(fake.calls).toEqual([]);
  });

  it('unregisters service workers an earlier build left behind', async () => {
    const dropped: string[] = [];
    const reg = (id: string) => ({ unregister: async () => (dropped.push(id), true) });
    await dropServiceWorkers({ getRegistrations: async () => [reg('a'), reg('b')] as unknown as ServiceWorkerRegistration[] });
    expect(dropped).toEqual(['a', 'b']);
    await dropServiceWorkers(undefined);
    await dropServiceWorkers({ getRegistrations: () => Promise.reject(new Error('no')) });
  });
});
