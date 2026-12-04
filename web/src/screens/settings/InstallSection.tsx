import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { useRuntime } from '@/shell';
import { useInstallState } from './usePwa';

const KEEPS_DATA =
  'Installed, Sambandh opens like an app, works offline and its data on this device is less likely to be cleared by the browser.';

/** Install guidance per platform (§0.2: installing to the Home Screen is recommended, and needed for push on iPhone). */
export function InstallSection() {
  const { install } = useRuntime();
  const state = useInstallState();
  const [dismissed, setDismissed] = useState(false);
  return (
    <section aria-labelledby="install-title" className="flex flex-col gap-2">
      <h2 id="install-title" className="text-base font-semibold">
        Install the app
      </h2>
      {state === 'installed' && <p className="text-sm text-foreground/80">Sambandh is installed on this device.</p>}
      {state === 'prompt' && (
        <>
          <p className="text-sm text-foreground/80">{KEEPS_DATA}</p>
          <Button className="self-start" onClick={() => void install?.install().then((r) => setDismissed(r === 'dismissed'))}>
            Install Sambandh
          </Button>
        </>
      )}
      {state === 'ios' && (
        <>
          <p className="text-sm text-foreground/80">{KEEPS_DATA} On iPhone and iPad it is also needed for notifications.</p>
          <ol className="list-decimal pl-5 text-sm text-foreground/80">
            <li>Open this page in Safari.</li>
            <li>Tap the Share button.</li>
            <li>Tap Add to Home Screen, then Add.</li>
            <li>Open Sambandh from the Home Screen and sign in there.</li>
          </ol>
        </>
      )}
      {state === 'manual' && (
        <p className="text-sm text-foreground/80">
          {KEEPS_DATA} Use your browser’s menu: Install app, or Add to Home screen.
        </p>
      )}
      {dismissed && state !== 'installed' && (
        <p role="status" className="text-sm text-muted-foreground">
          Not installed. You can still install it from your browser’s menu.
        </p>
      )}
    </section>
  );
}
