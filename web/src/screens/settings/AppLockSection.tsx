import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { RELOCK_CHOICES, validPin, type PinResult } from '@/applock';
import { useRuntime } from '@/shell';
import { selectClass } from '../admin/parts';
import {
  deviceKeyErrorText,
  deviceKeyName,
  PinInput,
  pinResultText,
  relockLabel,
  useAppLockState,
  useDeviceKeyAvailable,
} from '../lock';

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
    <section aria-labelledby="applock-title" className="flex flex-col gap-2">
      <h2 id="applock-title" className="text-base font-semibold">
        App lock
      </h2>
      <p data-testid="applock-status" className="text-sm text-foreground">
        {state.enabled ? ON_TEXT : kind === 'biometric' ? OFF_TEXT_APP : OFF_TEXT}
      </p>
      {done && (
        <p role="status" className="text-sm text-muted-foreground">
          {done}
        </p>
      )}
      {mode === 'idle' && !state.enabled && (
        <Button className="self-start" onClick={() => open('enable')}>
          Set a PIN
        </Button>
      )}
      {mode === 'idle' && state.enabled && (
        <>
          <label className="flex flex-col gap-1 text-sm font-medium">
            Lock again
            <select
              className={selectClass}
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
          {state.deviceKey ? (
            <Button
              variant="outline"
              className="self-start"
              onClick={() => {
                appLock.removeDeviceKey();
                setDone('Only the PIN unlocks now.');
              }}
            >
              Stop using {name}
            </Button>
          ) : deviceKeyAvailable ? (
            <Button
              variant="outline"
              className="self-start"
              disabled={busy}
              onClick={() =>
                run(() => appLock.addDeviceKey(), `${name.replace(/^./, (c) => c.toUpperCase())} also unlocks now.`)
              }
            >
              Also unlock with {name}
            </Button>
          ) : (
            <p className="text-sm text-muted-foreground">
              {kind === 'biometric'
                ? 'This phone has no fingerprint or face set up for Sambandh; the PIN unlocks.'
                : 'This browser offers no fingerprint, face or screen lock here; the PIN unlocks.'}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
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
        </>
      )}
      {mode !== 'idle' && (
        <form
          className="flex max-w-xs flex-col gap-3"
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
            <p className="text-sm text-muted-foreground">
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
        <p role="alert" className="text-sm text-red-800 dark:text-red-200">
          {error}
        </p>
      )}
    </section>
  );
}
