import { Page } from '@/components/Page';
import { Button } from '@/components/ui/button';
import { config } from '@/lib/env';
import { AppUpdateAction, useApp, useRuntime, PageHeader } from '@/shell';
import { ThemeSegments } from '@/theme';
import { AccountSection } from './AccountSection';
import { AppLockSection } from './AppLockSection';
import { DataSection } from './DataSection';
import { InstallSection } from './InstallSection';
import { NotificationsSection } from './NotificationsSection';
import { OrgSection } from './OrgSection';
import { bodyClass, rowClass, SettingsRow, SettingsSection } from './parts';

/** Settings of this device and the active account. */
export function SettingsScreen() {
  const runtime = useRuntime();
  const { updateAvailable, appUpdate } = useApp();
  return (
    <Page role="region" aria-labelledby="settings-title" className="max-w-5xl gap-7 pb-10 md:gap-9 md:pb-12">
      <PageHeader titleId="settings-title" title="Settings" />
      <AccountSection />
      <SettingsSection titleId="appearance-title" title="Appearance" description="Kept on this device.">
        <SettingsRow title="Theme" help="Also in the account menu, one tap away.">
          <div className="w-full @lg:w-64">
            <ThemeSegments stretch />
          </div>
        </SettingsRow>
      </SettingsSection>
      <OrgSection />
      <InstallSection />
      <NotificationsSection />
      <AppLockSection />
      <DataSection />
      <SettingsSection titleId="about-title" title="About">
        <SettingsRow
          title={<span className="tabular-nums">Version {config.appVersion()}</span>}
          help={
            updateAvailable
              ? 'A new version is ready. Reloading keeps your data and unsent changes on this device.'
              : 'Updates are checked each time the app comes to the foreground.'
          }
        >
          {updateAvailable && <Button onClick={() => void runtime.applyUpdate()}>Update and reload</Button>}
        </SettingsRow>
        {appUpdate && (
          <div className={`${rowClass} flex flex-col items-start gap-3`}>
            <p className={bodyClass}>
              Version {appUpdate.version} of the app is available. Installing it keeps your data and unsent changes on
              this device.
            </p>
            <AppUpdateAction app={appUpdate} />
          </div>
        )}
      </SettingsSection>
    </Page>
  );
}
