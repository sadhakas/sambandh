import type { BuildUpdates } from '@/version/updates';
import { BundleUpdates } from './bundle';
import type { UpdaterPlugin } from './plugin';

export interface NativeUpdatesOptions {
  plugin: UpdaterPlugin;
  appVersion: string;
  nativeVersion: string | null;
  publicKey: string | null;
  manifestUrl: string | null;
}

const NO_UPDATES: BuildUpdates = {
  state: { available: false, app: null },
  subscribe: () => () => undefined,
  check: () => Promise.resolve(),
  apply: () => Promise.resolve(),
};

/**
 * The Android app's updates (§0.3): signed bundles over the air and the APK. A build without
 * the release key or the manifest address (a local debug build) takes no updates at all,
 * rather than trusting an unsigned one.
 */
export function nativeBuildUpdates(o: NativeUpdatesOptions): BuildUpdates {
  const native = Number(o.nativeVersion);
  if (!o.publicKey || !o.manifestUrl || !Number.isSafeInteger(native) || native < 1) return NO_UPDATES;
  return new BundleUpdates({
    plugin: o.plugin,
    publicKey: o.publicKey,
    manifestUrl: o.manifestUrl,
    appVersion: o.appVersion,
    nativeVersion: native,
  });
}

/**
 * The app serves its bundles itself, so a service worker left by an earlier build would answer
 * with cached files from the bundle before and hide every over-the-air update.
 */
export async function dropServiceWorkers(container: Pick<ServiceWorkerContainer, 'getRegistrations'> | undefined): Promise<void> {
  if (!container) return;
  try {
    for (const r of await container.getRegistrations()) await r.unregister();
  } catch {
    // Nothing registered, or no service workers in this WebView.
  }
}
