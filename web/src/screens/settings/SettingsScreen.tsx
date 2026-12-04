import { Button } from '@/components/ui/button';
import { config } from '@/lib/env';
import { AppUpdateAction, useApp, useRuntime } from '@/shell';
import { ThemeSegments } from '@/theme';
import { AccountSection } from './AccountSection';
import { AppLockSection } from './AppLockSection';
import { DataSection } from './DataSection';
import { InstallSection } from './InstallSection';
import { NotificationsSection } from './NotificationsSection';
import { OrgSection } from './OrgSection';

/** Settings of this device and the active account. */
export function SettingsScreen() {
  const runtime = useRuntime();
  const { updateAvailable, appUpdate } = useApp();
  return (
    <section className="mx-auto flex max-w-2xl flex-col gap-6 p-4 pb-6" aria-labelledby="settings-title">
      <h1 id="settings-title" className="text-lg font-semibold">
        Settings
      </h1>
      <AccountSection />
      <section aria-labelledby="appearance-title" className="flex flex-col gap-2">
        <h2 id="appearance-title" className="text-base font-semibold">
          Appearance
        </h2>
        <ThemeSegments />
        <p className="text-sm text-muted-foreground">Also in the header, one tap away. Kept on this device.</p>
      </section>
      <OrgSection />
      <InstallSection />
      <NotificationsSection />
      <AppLockSection />
      <DataSection />
      <section aria-labelledby="about-title" className="flex flex-col gap-2">
        <h2 id="about-title" className="text-base font-semibold">
          About
        </h2>
        <p className="text-sm text-foreground/80">Version {config.appVersion()}</p>
        <p className="text-sm text-muted-foreground">
          {updateAvailable
            ? 'A new version is ready. Reloading keeps your data and unsent changes on this device.'
            : 'Updates are checked each time the app comes to the foreground.'}
        </p>
        {updateAvailable && (
          <Button className="self-start" onClick={() => void runtime.applyUpdate()}>
            Update and reload
          </Button>
        )}
        {appUpdate && (
          <>
            <p className="text-sm text-muted-foreground">
              Version {appUpdate.version} of the app is available. Installing it keeps your data and unsent changes on
              this device.
            </p>
            <AppUpdateAction app={appUpdate} className="self-start" />
          </>
        )}
      </section>
    </section>
  );
}
