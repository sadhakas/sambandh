import { useState, type FormEvent } from 'react';
import { Check, Fingerprint, LockKeyhole } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { RELOCK_CHOICES, validPin, type PinResult } from '@/applock';
import { useRuntime } from '@/shell';
import { selectClass } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import {
  deviceKeyErrorText,
  deviceKeyName,
  PinInput,
  pinResultText,
  relockLabel,
  useAppLockState,
  useDeviceKeyAvailable,
} from '../lock';
import { alertClass, bodyClass, rowClass, rowHelpClass, rowTitleClass, SettingsSection, splitClass, StateDot } from './parts';

type Mode = 'idle' | 'enable' | 'change' | 'disable';

const OFF_TEXT = 'App lock is off. Anyone who can open this browser can open Sambandh.';
const OFF_TEXT_APP = 'App lock is off. Anyone who can open this phone can open Sambandh.';
const ON_TEXT =
  'App lock is on for every account on this device. Sambandh asks for the PIN when it opens and when it comes back from the background.';

/** Checks a new PIN and its repeat; returns the problem or null. */
export function newPinProblem(pin: string, repeat: string): string | null {
  if (!validPin(pin)) return 'The PIN needs 4 to 8 digits.';
  if (pin !== repeat) return 'The two PINs are not the same.';
  return null;
}

/** Optional PIN lock, plus the device's own check where it has one: WebAuthn in the browser, fingerprint or face in the app (§8.5, §0.2). */
export function AppLockSection() {
  const { appLock } = useRuntime();
  const state = useAppLockState();
  const deviceKeyAvailable = useDeviceKeyAvailable();
  const kind = appLock?.deviceUnlock?.kind;
  const name = deviceKeyName(kind);
  const [mode, setMode] = useState<Mode>('idle');
  const [current, setCurrent] = useState('');
  const [pin, setPin] = useState('');
  const [repeat, setRepeat] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  if (!appLock) return null;

  const open = (next: Mode) => {
    setMode(next);
    setCurrent('');
    setPin('');
    setRepeat('');
    setError(null);
    setDone(null);
  };

  const run = (call: () => Promise<PinResult | void>, success: string) => {
    setBusy(true);
    setError(null);
    void call()
      .then((r) => {
        const problem = r ? pinResultText(r, appLock.now()) : null;
        if (problem) return setError(problem);
        open('idle');
        setDone(success);
      })
      .catch((e: unknown) => setError(mode === 'idle' ? deviceKeyErrorText(e, kind) : 'That did not work. Try again.'))
      .finally(() => {
        setCurrent('');
        setBusy(false);
      });
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (mode !== 'disable') {
      const problem = newPinProblem(pin, repeat);
      if (problem) return setError(problem);
    }
    if (mode === 'enable') run(() => appLock.enable(pin), 'App lock is on.');
    if (mode === 'change') run(() => appLock.changePin(current, pin), 'PIN changed.');
    if (mode === 'disable') run(() => appLock.disable(current), 'App lock is off.');
  };

  return (
    <SettingsSection titleId="applock-title" title="App lock">
      <div className={`${rowClass} ${splitClass}`}>
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <StateDot tone={state.enabled ? 'on' : 'off'} />
          <p data-testid="applock-status" className={`${bodyClass} min-w-0`}>
            {state.enabled ? ON_TEXT : kind === 'biometric' ? OFF_TEXT_APP : OFF_TEXT}
          </p>
        </div>
        {mode === 'idle' && !state.enabled && (
          <Button className="self-start @lg:self-center" onClick={() => open('enable')}>
            <LockKeyhole aria-hidden className="size-4" />
            Set a PIN
          </Button>
        )}
      </div>
      {done && (
        <p role="status" className={cn(rowClass, 'flex items-center gap-2 py-3 text-sm font-medium text-success-foreground')}>
          <Check aria-hidden className="size-4 shrink-0" />
          {done}
        </p>
      )}
      {mode === 'idle' && state.enabled && (
        <>
          <label className={cn(rowClass, rowTitleClass, 'flex flex-col gap-x-4 gap-y-2 py-3 @lg:flex-row @lg:items-center @lg:justify-between')}>
            Lock again
            <select
              className={`${selectClass} w-full font-normal @lg:w-auto`}
              value={state.relockMs}
              onChange={(e) => appLock.setRelock(Number(e.target.value))}
            >
              {RELOCK_CHOICES.map((ms) => (
                <option key={ms} value={ms}>
                  {relockLabel(ms)}
                </option>
              ))}
            </select>
          </label>
          <div className={`${rowClass} flex flex-col gap-3`}>
            {!state.deviceKey && !deviceKeyAvailable && (
              <p className={rowHelpClass}>
                {kind === 'biometric'
                  ? 'This phone has no fingerprint or face set up for Sambandh; the PIN unlocks.'
                  : 'This browser offers no fingerprint, face or screen lock here; the PIN unlocks.'}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              {state.deviceKey ? (
                <Button
                  variant="outline"
                  className="whitespace-normal"
                  onClick={() => {
                    appLock.removeDeviceKey();
                    setDone('Only the PIN unlocks now.');
                  }}
                >
                  <Fingerprint aria-hidden className="size-4" />
                  Stop using {name}
                </Button>
              ) : (
                deviceKeyAvailable && (
                  <Button
                    variant="outline"
                    className="whitespace-normal"
                    disabled={busy}
                    onClick={() =>
                      run(() => appLock.addDeviceKey(), `${name.replace(/^./, (c) => c.toUpperCase())} also unlocks now.`)
                    }
                  >
                    <Fingerprint aria-hidden className="size-4" />
                    Also unlock with {name}
                  </Button>
                )
              )}
              <Button variant="outline" onClick={() => appLock.lock()}>
                Lock now
              </Button>
              <Button variant="outline" onClick={() => open('change')}>
                Change PIN
              </Button>
              <Button variant="outline" onClick={() => open('disable')}>
                Turn off app lock
              </Button>
            </div>
          </div>
        </>
      )}
      {mode !== 'idle' && (
        <form
          className={`${rowClass} flex flex-col gap-4 sm:max-w-sm`}
          onSubmit={submit}
          aria-label={mode === 'enable' ? 'Set a PIN' : mode === 'change' ? 'Change PIN' : 'Turn off app lock'}
        >
          {mode !== 'enable' && (
            <PinInput label="Current PIN" value={current} onChange={setCurrent} autoFocus disabled={busy} />
          )}
          {mode !== 'disable' && (
            <>
              <PinInput
                label="New PIN"
                value={pin}
                onChange={setPin}
                hint
                autoFocus={mode === 'enable'}
                disabled={busy}
                autoComplete="new-password"
              />
              <PinInput
                label="Repeat new PIN"
                value={repeat}
                onChange={setRepeat}
                disabled={busy}
                autoComplete="new-password"
              />
            </>
          )}
          {mode === 'enable' && (
            <p className="rounded-lg bg-warning-soft px-3 py-2.5 text-sm leading-relaxed text-warning-foreground">
              If you forget it, the only way back in is to sign out of every account on this device, which removes their
              data here, including changes not yet sent.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={busy}>
              {mode === 'enable' ? 'Turn on app lock' : mode === 'change' ? 'Change PIN' : 'Turn off app lock'}
            </Button>
            <Button type="button" variant="outline" disabled={busy} onClick={() => open('idle')}>
              Cancel
            </Button>
          </div>
        </form>
      )}
      {error && (
        <p role="alert" className={alertClass}>
          {error}
        </p>
      )}
    </SettingsSection>
  );
}
