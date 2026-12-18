import { supabaseAdmin } from '@/admin';
import { AppLock, appDeviceUnlock } from '@/applock';
import { appBackButton } from '@/back';
import { supabasePlatform } from '@/platform';
import { AccountManager, authClientFactory, browserKv } from '@/auth';
import { QuickCaptures, appQuickCapture } from '@/capture';
import { PHOTO_BUCKET, supabasePhotos } from '@/contacts';
import { appLocalDbDriver } from '@/db/local/select';
import { AccountLease } from '@/lease';
import { appForeground } from '@/lifecycle';
import { appIncomingLinks } from '@/links';
import { config } from '@/lib/env';
import { isNativeApp } from '@/lib/native';
import { appPublicOrigin } from '@/lib/origin';
import { MatchMarks, supabaseMarks } from '@/matching';
import { ReminderNotifications, appNotifier } from '@/notify';
import { accountSync, browserNetwork } from '@/sync';
import { dropServiceWorkers, nativeBuildUpdates } from '@/update';
import { capacitorUpdater } from '@/update/capacitor';
import { ServiceWorkerUpdates, VersionGate, supabaseVersionCheck, watchVersion, type BuildUpdates } from '@/version';
import { pwaRegistrar } from '@/version/pwa';
import { InstallPrompt, browserPlatform } from '@/pwa';
import { DevicePush, appPushDevice, browserHasPush, supabasePush } from '@/push';
import { AppRuntime } from './runtime';
import { webTabLock } from './tabLock';

const PHOTO_LINK_SECONDS = 60 * 60;

/** The runtime wired to the browser: localStorage, the local db of this build (OPFS, or encrypted SQLite in the Android app), its updates and the network. */
export function createBrowserRuntime(): AppRuntime {
  const store = browserKv();
  const appVersion = config.appVersion();
  const nativeVersion = config.nativeVersion();
  const createClient = authClientFactory();
  const manager = new AccountManager({
    store,
    driver: appLocalDbDriver(),
    createClient,
    redirectTo: `${appPublicOrigin() ?? location.origin}/auth/callback`,
  });
  const gate = new VersionGate({
    appVersion,
    check: supabaseVersionCheck(createClient(null), { appVersion, nativeVersion: nativeVersion ?? undefined }),
    store,
  });
  const sw = appBuildUpdates(appVersion, nativeVersion);
  const network = browserNetwork();
  const platform = browserPlatform();
  const { device: pushDevice, support: pushSupported } = appPushDevice({
    ...platform,
    hasPush: browserHasPush(),
    serverKey: config.pushServerKey(),
  });
  const push = new DevicePush({
    store,
    device: pushDevice,
    api: (id) => supabasePush(manager.client(id)),
    support: pushSupported,
  });
  const notifier = appNotifier();
  const notifications = notifier
    ? new ReminderNotifications({ store, notifier, open: (url) => openPath(url) })
    : undefined;
  const foreground = appForeground();
  const appLock = new AppLock({ store, unlock: appDeviceUnlock(), erase: () => runtime.signOutAll() });
  const capturePlugin = appQuickCapture();
  const captures: QuickCaptures | undefined = capturePlugin
    ? new QuickCaptures({ plugin: capturePlugin, notices: { push: (n) => runtime.notices.push(n) }, open: openPath })
    : undefined;
  const runtime: AppRuntime = new AppRuntime({
    store,
    appLock,
    manager,
    gate,
    sw,
    lease: new AccountLease({ store }),
    tabLock: webTabLock(),
    target: foreground,
    watchVersion: () => watchVersion({ gate, sw, target: foreground }),
    verify: (id) => manager.verify(id),
    install: new InstallPrompt(platform, window),
    push,
    notifications,
    captures,
    sync: (id, db, onSynced) => {
      const client = manager.client(id);
      const sync = accountSync(client, db, { clientVersion: appVersion, nativeVersion, network, gate, onSynced });
      return {
        ...sync,
        marks: new MatchMarks({ db, transport: supabaseMarks(client), pull: () => sync.pull.pullMarks() }),
        photos: supabasePhotos(client),
        admin: supabaseAdmin(client),
        platform: supabasePlatform(client),
        photoUrl: async (path) => {
          const { data } = await client.storage.from(PHOTO_BUCKET).createSignedUrl(path, PHOTO_LINK_SECONDS);
          return data?.signedUrl ?? null;
        },
      };
    },
  });
  appIncomingLinks()?.start(openPath);
  appBackButton()?.start(history);
  return runtime;
}

/** The service worker in the PWA; signed over-the-air bundles and the APK in the Android app (§0.3). */
function appBuildUpdates(appVersion: string, nativeVersion: string | null): BuildUpdates {
  if (!isNativeApp()) return new ServiceWorkerUpdates(pwaRegistrar);
  void dropServiceWorkers(navigator.serviceWorker);
  return nativeBuildUpdates({
    plugin: capacitorUpdater(),
    appVersion,
    nativeVersion,
    publicKey: config.bundlePublicKey(),
    manifestUrl: config.updateUrl(),
  });
}

/** A tapped reminder notification opens the contact inside the running app, without a reload. */
function openPath(url: string): void {
  history.pushState({}, '', url);
  dispatchEvent(new PopStateEvent('popstate'));
}
