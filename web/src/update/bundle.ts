import type { AppDownload, BuildUpdates, UpdatesState } from '@/version/updates';
import type { UpdaterErrorCode, UpdaterPlugin } from './plugin';
import { ReleaseError, planUpdate, verifyRelease, type ReleaseAsset, type ReleaseErrorCode } from './release';

export interface BundleUpdatesOptions {
  plugin: UpdaterPlugin;
  /** Where `latest.json` is published. */
  manifestUrl: string;
  /** The bundle signing public key built into the app (base64 SPKI, P-256). */
  publicKey: string;
  /** The version of the bundle running now. */
  appVersion: string;
  /** This APK's native version. */
  nativeVersion: number;
}

/** Why the last check or download stopped; kept for diagnostics, never shown as an error screen. */
export type UpdateProblem = ReleaseErrorCode | UpdaterErrorCode;

const CODES: readonly UpdaterErrorCode[] = [
  'offline',
  'digest_mismatch',
  'too_large',
  'bad_bundle',
  'not_found',
  'not_allowed',
  'failed',
];

function codeOf(error: unknown): UpdaterErrorCode {
  const code = (error as { code?: unknown } | null)?.code;
  return CODES.includes(code as UpdaterErrorCode) ? (code as UpdaterErrorCode) : 'failed';
}

function same(got: { sha256: string; size: number }, asset: ReleaseAsset): boolean {
  return got.sha256 === asset.sha256 && got.size === asset.size;
}

/**
 * Updates of the Android app (§0.3, §9.1): on start and foreground it reads `latest.json`,
 * accepts it only with a valid signature from the key built into the app, downloads a newer web
 * bundle built for this APK and offers "Update available, reload"; a release with a newer native
 * version is offered as an APK to download and install. The bytes must match the signed digests,
 * checked by the plugin as they arrive and again here. Queued edits live in the local db, which
 * no update touches (§9.2).
 */
export class BundleUpdates implements BuildUpdates {
  private readonly listeners = new Set<(s: UpdatesState) => void>();
  private current: UpdatesState = { available: false, app: null };
  private downloaded: string | null = null;
  private apk: ReleaseAsset | null = null;
  private rolledBack: string | null = null;
  private confirming: Promise<void> | null = null;
  private inflight: Promise<void> | null = null;
  private problem: UpdateProblem | null = null;

  constructor(private readonly opts: BundleUpdatesOptions) {}

  get state(): UpdatesState {
    return this.current;
  }

  /** Why the last attempt stopped, or null when it went through. */
  get lastProblem(): UpdateProblem | null {
    return this.problem;
  }

  subscribe(listener: (s: UpdatesState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Tells the phone this bundle started, so it is not rolled back; learns which bundle was. */
  confirm(): Promise<void> {
    this.confirming ??= this.opts.plugin.ready().then(
      (slots) => void (this.rolledBack = slots.rolledBack),
      () => undefined,
    );
    return this.confirming;
  }

  check(): Promise<void> {
    this.inflight ??= this.run().finally(() => (this.inflight = null));
    return this.inflight;
  }

  /** Reloads into the downloaded bundle; with none yet, looks for one first. */
  async apply(): Promise<void> {
    if (!this.downloaded) await this.check();
    if (!this.downloaded) return;
    try {
      await this.opts.plugin.applyBundle({ version: this.downloaded });
    } catch (e) {
      this.problem = codeOf(e);
    }
  }

  async installApp(): Promise<void> {
    const apk = this.apk;
    const app = this.current.app;
    if (!apk || !app || app.status === 'downloading') return;
    this.setApp({ ...app, status: 'downloading' });
    let got;
    try {
      got = await this.opts.plugin.downloadApk({ url: apk.url, sha256: apk.sha256, size: apk.size });
    } catch (e) {
      this.problem = codeOf(e);
      return this.setApp({ ...app, status: this.problem === 'offline' ? 'offline' : 'failed' });
    }
    if (!same(got, apk)) {
      this.problem = 'digest_mismatch';
      return this.setApp({ ...app, status: 'failed' });
    }
    try {
      await this.opts.plugin.installApk();
      this.problem = null;
      this.setApp({ ...app, status: 'available' });
    } catch (e) {
      this.problem = codeOf(e);
      this.setApp({ ...app, status: this.problem === 'not_allowed' ? 'not_allowed' : 'failed' });
    }
  }

  private async run(): Promise<void> {
    await this.confirm();
    let release;
    try {
      const { text } = await this.opts.plugin.fetchManifest({ url: this.opts.manifestUrl });
      release = await verifyRelease(text, this.opts.publicKey);
    } catch (e) {
      this.problem = e instanceof ReleaseError ? e.code : codeOf(e);
      return;
    }
    const plan = planUpdate({
      release,
      appVersion: this.opts.appVersion,
      nativeVersion: this.opts.nativeVersion,
      rolledBack: this.rolledBack,
    });
    this.apk = plan.app ? release.apk : null;
    const app = this.current.app;
    this.setApp(
      plan.app && release.apk
        ? app?.version === release.version
          ? app
          : { version: release.version, status: 'available', url: release.apk.url }
        : null,
    );
    this.problem = null;
    if (!plan.bundle || this.downloaded === release.version) return;
    const { bundle } = release;
    let got;
    try {
      got = await this.opts.plugin.downloadBundle({
        url: bundle.url,
        version: release.version,
        sha256: bundle.sha256,
        size: bundle.size,
      });
    } catch (e) {
      this.problem = codeOf(e);
      return;
    }
    if (!same(got, bundle)) {
      this.problem = 'digest_mismatch';
      return;
    }
    this.downloaded = release.version;
    this.set({ ...this.current, available: true });
  }

  private setApp(app: AppDownload | null): void {
    const was = this.current.app;
    if (was === app || (was && app && was.version === app.version && was.status === app.status)) return;
    this.set({ ...this.current, app });
  }

  private set(next: UpdatesState): void {
    this.current = next;
    for (const l of this.listeners) l(next);
  }
}
