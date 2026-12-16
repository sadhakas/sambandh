import { useState } from 'react';
import { Check, Download } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useRuntime } from '@/shell';
import { bodyClass, rowClass, rowHelpClass, SettingsRow, SettingsSection } from './parts';
import { useInstallState } from './usePwa';

const KEEPS_DATA =
  'Installed, Sambandh opens like an app, works offline and its data on this device is less likely to be cleared by the browser.';

/** Install guidance per platform (§0.2: installing to the Home Screen is recommended, and needed for push on iPhone). */
export function InstallSection() {
  const { install } = useRuntime();
  const state = useInstallState();
  const [dismissed, setDismissed] = useState(false);
  return (
    <SettingsSection titleId="install-title" title="Install the app">
      {state === 'installed' && (
        <p className={`${rowClass} ${bodyClass} flex items-center gap-2.5`}>
          <span aria-hidden className="flex size-5 shrink-0 items-center justify-center rounded-full bg-success-soft text-success-foreground">
            <Check className="size-3.5" />
          </span>
          Sambandh is installed on this device.
        </p>
      )}
      {state === 'prompt' && (
        <SettingsRow help={KEEPS_DATA}>
          <Button onClick={() => void install?.install().then((r) => setDismissed(r === 'dismissed'))}>
            <Download aria-hidden className="size-4" />
            Install Sambandh
          </Button>
        </SettingsRow>
      )}
      {state === 'ios' && (
        <div className={`${rowClass} flex flex-col gap-3`}>
          <p className={bodyClass}>{KEEPS_DATA} On iPhone and iPad it is also needed for notifications.</p>
          <ol className="flex flex-col gap-2 text-sm [counter-reset:step]">
            {['Open this page in Safari.', 'Tap the Share button.', 'Tap Add to Home Screen, then Add.', 'Open Sambandh from the Home Screen and sign in there.'].map((step) => (
              <li
                key={step}
                className="flex items-start gap-2.5 [counter-increment:step] before:flex before:size-5 before:shrink-0 before:items-center before:justify-center before:rounded-full before:bg-accent before:text-xs before:font-semibold before:text-accent-foreground before:content-[counter(step)]"
              >
                {step}
              </li>
            ))}
          </ol>
        </div>
      )}
      {state === 'manual' && (
        <p className={`${rowClass} ${bodyClass}`}>
          {KEEPS_DATA} Use your browser’s menu: Install app, or Add to Home screen.
        </p>
      )}
      {dismissed && state !== 'installed' && (
        <p role="status" className={`${rowClass} ${rowHelpClass}`}>
          Not installed. You can still install it from your browser’s menu.
        </p>
      )}
    </SettingsSection>
  );
}
