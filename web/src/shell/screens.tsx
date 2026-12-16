import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Compass } from 'lucide-react';
import { Button, buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { AppDownload, AppDownloadStatus, UpdatePart } from '@/version';
import { useApp, useRuntime } from './context';

function FullScreen({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col items-center justify-center gap-3 p-6 text-center">
      <img src="/icons/icon.svg" alt="" className="mb-2 size-12 rounded-[0.875rem] shadow-md" />
      <h1 className="text-xl font-semibold">{title}</h1>
      {children}
    </main>
  );
}

const KEPT = 'Your changes are kept on this device and will be sent after the update.';

/**
 * What a blocked build must do (§9.1). A web bundle or protocol below the minimum is fixed by
 * reloading into the new build; a native version below the minimum needs a new app, which no
 * reload can deliver: the app downloads and installs it when a release offers one (§0.3), and
 * otherwise asks for it.
 */
export function updateRequiredPlan(
  required: readonly UpdatePart[],
  app: AppDownload | null = null,
): { text: string; reload: boolean; install: boolean } {
  if (required.includes('native')) {
    return app
      ? {
          text: `This version of the Sambandh app is too old. Download and install version ${app.version} to continue. ${KEPT}`,
          reload: false,
          install: true,
        }
      : { text: `This version of the Sambandh app is too old. Install the latest app to continue. ${KEPT}`, reload: false, install: false };
  }
  return { text: `This version of Sambandh is no longer supported. ${KEPT}`, reload: true, install: false };
}

/** What the APK download is doing, or null when there is nothing to say. */
export function appUpdateStatusText(status: AppDownloadStatus): string | null {
  switch (status) {
    case 'downloading':
      return 'Downloading the update…';
    case 'not_allowed':
      return 'Allow Sambandh to install apps in the settings that opened, then try again.';
    case 'offline':
      return 'The update could not be downloaded. Check your connection and try again.';
    case 'failed':
      return 'The update could not be downloaded or installed from here. Try again later, or download it in your browser.';
    case 'available':
      return null;
  }
}

/** "Download and install" for a newer APK (§0.3), with what the download is doing. */
export function AppUpdateAction({ app, className }: { app: AppDownload; className?: string }) {
  const runtime = useRuntime();
  const status = appUpdateStatusText(app.status);
  return (
    <>
      <Button className={className} disabled={app.status === 'downloading'} onClick={() => void runtime.installAppUpdate()}>
        Download and install
      </Button>
      {status && (
        <p role="status" className="text-sm text-muted-foreground">
          {status}
        </p>
      )}
      {app.status === 'failed' && app.url && (
        // An address outside the app: Capacitor hands it to the phone's browser.
        <a className="text-sm font-medium text-primary underline-offset-4 hover:underline" href={app.url}>
          Download Sambandh {app.version} in the browser
        </a>
      )}
    </>
  );
}

/** §9.1: this build is below the minimum; sync is stopped and queued edits are kept (§9.2). */
export function UpdateRequiredScreen() {
  const runtime = useRuntime();
  const { updateAvailable, appUpdate, gate } = useApp();
  const plan = updateRequiredPlan(gate.required, appUpdate);
  return (
    <FullScreen title="Update required">
      <p className="text-sm text-muted-foreground">{plan.text}</p>
      {plan.reload && (
        <Button className="mx-auto" onClick={() => void runtime.applyUpdate()}>
          {updateAvailable ? 'Update and reload' : 'Reload'}
        </Button>
      )}
      {plan.install && appUpdate && <AppUpdateAction app={appUpdate} className="mx-auto" />}
    </FullScreen>
  );
}

/** §8.5: the lease ran out; data was wiped and comes back with the next sync. */
export function LeaseLockedScreen({ status }: { status: ReactNode }) {
  return (
    <FullScreen title="Locked">
      <p className="text-sm text-muted-foreground">
        This device has not synced for 14 days, so its data for this account was removed. Connect to the internet to
        unlock; your data will be downloaded again.
      </p>
      <div className="flex justify-center">{status}</div>
    </FullScreen>
  );
}

export function OtherTabScreen({ email }: { email: string }) {
  return (
    <FullScreen title="Open in another tab">
      <p className="text-sm text-muted-foreground">
        {email} is open in another tab or window. Close it there and this tab continues by itself.
      </p>
    </FullScreen>
  );
}

export function LoadingScreen() {
  return (
    <FullScreen title="Sambandh">
      <p role="status" className="text-sm text-muted-foreground">
        Opening your data…
      </p>
    </FullScreen>
  );
}

export function FailedScreen() {
  return (
    <FullScreen title="Could not open your data">
      <p className="text-sm text-muted-foreground">The data on this device could not be opened.</p>
      <Button className="mx-auto" onClick={() => location.reload()}>
        Reload
      </Button>
    </FullScreen>
  );
}

export function NotFoundScreen() {
  return (
    <div className="mx-auto flex max-w-sm flex-col items-center gap-1 px-6 py-20 text-center">
      <span aria-hidden className="mb-3 flex size-11 items-center justify-center rounded-2xl bg-muted text-muted-foreground shadow-xs ring-1 ring-border">
        <Compass className="size-5" />
      </span>
      <h1 className="text-[15px] font-semibold">Page not found</h1>
      <p className="text-sm text-muted-foreground">This address does not lead anywhere in Sambandh.</p>
      <Link to="/contacts" className={cn(buttonVariants({ variant: 'outline' }), 'mt-4')}>
        Go to contacts
      </Link>
    </div>
  );
}

/** A newer APK is published (§0.3); the app keeps working until the user installs it. */
export function AppUpdateBanner({ app }: { app: AppDownload }) {
  const runtime = useRuntime();
  const status = appUpdateStatusText(app.status);
  return (
    <div role="status" className="flex flex-wrap items-center justify-center gap-3 border-b border-info/20 bg-info-soft px-3 py-1.5 text-sm font-medium text-info-foreground">
      <span>{status ?? `A new version of the app (${app.version}) is available`}</span>
      <Button
        size="sm"
        variant="outline"
        disabled={app.status === 'downloading'}
        onClick={() => void runtime.installAppUpdate()}
      >
        Download and install
      </Button>
    </div>
  );
}

export function UpdateBanner() {
  const runtime = useRuntime();
  return (
    <div role="status" className="flex flex-wrap items-center justify-center gap-3 border-b border-info/20 bg-info-soft px-3 py-1.5 text-sm font-medium text-info-foreground">
      <span>Update available</span>
      <Button size="sm" variant="outline" onClick={() => void runtime.applyUpdate()}>
        Reload
      </Button>
    </div>
  );
}
