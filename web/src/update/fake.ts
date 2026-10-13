import type { BundleSlots, UpdaterErrorCode, UpdaterPlugin } from './plugin';

export interface FakeUpdater extends UpdaterPlugin {
  /** What the release host serves, by URL. */
  files: Map<string, Uint8Array | string>;
  /** Every download fails as if the phone had no connection. */
  offline: boolean;
  /** The user has not allowed this app to install apps. */
  installAllowed: boolean;
  /** Bundles unpacked on the phone. */
  readonly bundles: Set<string>;
  readonly slots: BundleSlots & { trial: boolean };
  /** Times the WebView was reloaded into another bundle. */
  reloads: number;
  /** APKs handed to the Android installer, by digest. */
  readonly installed: string[];
  /** Every method called across the bridge, in order. */
  readonly calls: string[];
  /** The process starts again: a bundle still on trial is reverted. */
  restart(): void;
  /** A new APK was installed: its built-in bundle replaces every downloaded one. */
  newBinary(): void;
}

class BridgeError extends Error {
  constructor(readonly code: UpdaterErrorCode) {
    super(code);
  }
}

async function digest(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(hash, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * The `SambandhUpdater` plugin without a phone. It keeps the native side's rules: bytes that
 * differ from the digest or size it was given are refused, an applied bundle stays on trial
 * until `ready`, a restart during the trial reverts to the previous bundle, only the current
 * and the previous bundle are kept, and everything crossing the bridge is JSON.
 */
export function fakeUpdater(): FakeUpdater {
  const json = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
  let apk: string | null = null;

  const get = async (url: string): Promise<Uint8Array<ArrayBuffer>> => {
    if (fake.offline) throw new BridgeError('offline');
    const file = fake.files.get(url);
    if (file === undefined) throw new BridgeError('not_found');
    return typeof file === 'string' ? new TextEncoder().encode(file) : new Uint8Array(file);
  };

  const receive = async (options: { url: string; sha256: string; size: number }) => {
    const bytes = await get(options.url);
    if (bytes.length > options.size) throw new BridgeError('too_large');
    const sha256 = await digest(bytes);
    if (sha256 !== options.sha256 || bytes.length !== options.size) throw new BridgeError('digest_mismatch');
    return { sha256, size: bytes.length };
  };

  const keepOnly = (...versions: (string | null)[]) => {
    for (const v of [...fake.bundles]) if (!versions.includes(v)) fake.bundles.delete(v);
  };

  const fake: FakeUpdater = {
    files: new Map(),
    offline: false,
    installAllowed: true,
    bundles: new Set(),
    slots: { current: null, previous: null, rolledBack: null, trial: false },
    reloads: 0,
    installed: [],
    calls: [],

    async fetchManifest(options) {
      fake.calls.push('fetchManifest');
      const { url } = json(options);
      return json({ text: new TextDecoder().decode(await get(url)) });
    },

    async downloadBundle(options) {
      fake.calls.push('downloadBundle');
      const o = json(options);
      if (!/^[0-9A-Za-z.-]+$/.test(o.version)) throw new BridgeError('bad_bundle');
      const got = await receive(o);
      fake.bundles.add(o.version);
      keepOnly(fake.slots.current, fake.slots.previous, o.version);
      return json({ sha256: got.sha256, size: got.size });
    },

    async applyBundle(options) {
      fake.calls.push('applyBundle');
      const { version } = json(options);
      if (!fake.bundles.has(version)) throw new BridgeError('not_found');
      const s = fake.slots;
      if (s.current !== version) {
        s.previous = s.current;
        s.current = version;
      }
      s.trial = true;
      keepOnly(s.current, s.previous);
      fake.reloads++;
    },

    async ready() {
      fake.calls.push('ready');
      fake.slots.trial = false;
      const { current, previous, rolledBack } = fake.slots;
      return json({ current, previous, rolledBack });
    },

    async rollback() {
      fake.calls.push('rollback');
      const s = fake.slots;
      s.current = s.previous;
      s.previous = null;
      s.trial = false;
      keepOnly(s.current);
      fake.reloads++;
    },

    async downloadApk(options) {
      fake.calls.push('downloadApk');
      const got = await receive(json(options));
      apk = got.sha256;
      return json({ sha256: got.sha256, size: got.size });
    },

    async installApk() {
      fake.calls.push('installApk');
      if (!apk) throw new BridgeError('not_found');
      if (!fake.installAllowed) throw new BridgeError('not_allowed');
      fake.installed.push(apk);
    },

    restart() {
      const s = fake.slots;
      if (!s.trial) return;
      s.rolledBack = s.current;
      s.current = s.previous;
      s.previous = null;
      s.trial = false;
      keepOnly(s.current);
    },

    newBinary() {
      Object.assign(fake.slots, { current: null, previous: null, rolledBack: null, trial: false });
      fake.bundles.clear();
      apk = null;
    },
  };
  return fake;
}
