import { AccountManager, authClientFactory, browserKv } from '@/auth';
import { opfsDriver } from '@/db/local/opfs';
import { AccountLease } from '@/lease';
import { config } from '@/lib/env';
import { accountSync, browserNetwork } from '@/sync';
import { ServiceWorkerUpdates, VersionGate, supabaseVersionCheck, watchVersion } from '@/version';
import { pwaRegistrar } from '@/version/pwa';
import { AppRuntime } from './runtime';
import { webTabLock } from './tabLock';

/** The runtime wired to the browser: localStorage, OPFS, the service worker and the network. */
export function createBrowserRuntime(): AppRuntime {
  const store = browserKv();
  const appVersion = config.appVersion();
  const createClient = authClientFactory();
  const manager = new AccountManager({
    store,
    driver: opfsDriver(),
    createClient,
    redirectTo: `${location.origin}/auth/callback`,
  });
  const gate = new VersionGate({ appVersion, check: supabaseVersionCheck(createClient(null), { appVersion }), store });
  const sw = new ServiceWorkerUpdates(pwaRegistrar);
  const network = browserNetwork();
  return new AppRuntime({
    store,
    manager,
    gate,
    sw,
    lease: new AccountLease({ store }),
    tabLock: webTabLock(),
    target: document,
    watchVersion: () => watchVersion({ gate, sw, target: document }),
    verify: (id) => manager.verify(id),
    sync: (id, db, onSynced) => accountSync(manager.client(id), db, { clientVersion: appVersion, network, gate, onSynced }),
  });
}
