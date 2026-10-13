import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import type { UpdatePart } from '@/version';
import { useApp, useRuntime } from './context';

function FullScreen({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-3 p-6 text-center">
      <h1 className="text-xl font-semibold">{title}</h1>
      {children}
    </main>
  );
}

const KEPT = 'Your changes are kept on this device and will be sent after the update.';

/**
 * What a blocked build must do (§9.1). A web bundle or protocol below the minimum is fixed by
 * reloading into the new build; a native version below the minimum needs a new app, which no
 * reload can deliver, so the app asks for it instead.
 */
export function updateRequiredPlan(required: readonly UpdatePart[]): { text: string; reload: boolean } {
  if (required.includes('native')) {
    return { text: `This version of the Sambandh app is too old. Install the latest app to continue. ${KEPT}`, reload: false };
  }
  return { text: `This version of Sambandh is no longer supported. ${KEPT}`, reload: true };
}

/** §9.1: this build is below the minimum; sync is stopped and queued edits are kept (§9.2). */
export function UpdateRequiredScreen() {
  const runtime = useRuntime();
  const { updateAvailable, gate } = useApp();
  const plan = updateRequiredPlan(gate.required);
  return (
    <FullScreen title="Update required">
      <p className="text-sm text-neutral-600">{plan.text}</p>
      {plan.reload && (
        <Button className="mx-auto" onClick={() => void runtime.applyUpdate()}>
          {updateAvailable ? 'Update and reload' : 'Reload'}
        </Button>
      )}
    </FullScreen>
  );
}

/** §8.5: the lease ran out; data was wiped and comes back with the next sync. */
export function LeaseLockedScreen({ status }: { status: ReactNode }) {
  return (
    <FullScreen title="Locked">
      <p className="text-sm text-neutral-600">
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
      <p className="text-sm text-neutral-600">
        {email} is open in another tab or window. Close it there and this tab continues by itself.
      </p>
    </FullScreen>
  );
}

export function LoadingScreen() {
  return (
    <FullScreen title="Sambandh">
      <p role="status" className="text-sm text-neutral-600">
        Opening your data…
      </p>
    </FullScreen>
  );
}

export function FailedScreen() {
  return (
    <FullScreen title="Could not open your data">
      <p className="text-sm text-neutral-600">The data on this device could not be opened.</p>
      <Button className="mx-auto" onClick={() => location.reload()}>
        Reload
      </Button>
    </FullScreen>
  );
}

export function NotFoundScreen() {
  return (
    <div className="p-6">
      <h1 className="text-lg font-semibold">Page not found</h1>
      <Link to="/contacts" className="mt-2 inline-block text-sm underline">
        Go to contacts
      </Link>
    </div>
  );
}

export function UpdateBanner() {
  const runtime = useRuntime();
  return (
    <div role="status" className="flex items-center justify-center gap-3 bg-sky-50 px-3 py-2 text-sm text-sky-900">
      <span>Update available</span>
      <Button size="sm" variant="outline" onClick={() => void runtime.applyUpdate()}>
        Reload
      </Button>
    </div>
  );
}
