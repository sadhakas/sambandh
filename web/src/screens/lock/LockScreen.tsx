import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { useRuntime } from '@/shell';
import { ConfirmBar } from '../admin/parts';
import { deviceKeyErrorText, deviceKeyName, FORGET_DETAIL, pinResultText, waitText } from './messages';
import { PinInput } from './PinInput';
import { useAppLockState, useNowUntil } from './useAppLock';

/** Covers the whole app while the app lock is closed (§8.5); nothing of any account is rendered behind it. */
export function LockScreen() {
  const { appLock } = useRuntime();
  const state = useAppLockState();
  const now = useNowUntil(state.waitUntil);
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [forgetting, setForgetting] = useState(false);
  const waiting = state.waitUntil !== null && now < state.waitUntil;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!appLock || busy || waiting || !pin) return;
    setBusy(true);
    setError(null);
    void appLock
      .unlock(pin)
      .then((r) => setError(pinResultText(r, appLock.now())))
      .finally(() => {
        setPin('');
        setBusy(false);
      });
  };

  const useDeviceKey = () => {
    if (!appLock || busy) return;
    setBusy(true);
    setError(null);
    void appLock
      .unlockWithDeviceKey()
      .catch((e: unknown) => setError(deviceKeyErrorText(e, appLock.deviceUnlock?.kind)))
      .finally(() => setBusy(false));
  };

  const forget = () => {
    if (!appLock) return;
    setBusy(true);
    void appLock.forget().finally(() => setBusy(false));
  };

  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-4 p-6" aria-labelledby="lock-title">
      <h1 id="lock-title" className="text-center text-xl font-semibold">
        Sambandh is locked
      </h1>
      <form className="flex flex-col gap-3" onSubmit={submit}>
        <PinInput label="PIN" value={pin} onChange={setPin} autoFocus disabled={busy || waiting} />
        <Button type="submit" disabled={busy || waiting || !pin}>
          Unlock
        </Button>
      </form>
      {state.deviceKey && appLock?.deviceUnlock && (
        <Button variant="outline" disabled={busy} onClick={useDeviceKey}>
          Use {deviceKeyName(appLock.deviceUnlock.kind)}
        </Button>
      )}
      <div role="alert" className="min-h-5 text-center text-sm text-red-800 dark:text-red-200">
        {error && <p>{error}</p>}
        {waiting && state.waitUntil !== null && <p>{waitText(state.waitUntil, now)}</p>}
      </div>
      {forgetting ? (
        <ConfirmBar
          question="Sign out of every account on this device?"
          detail={FORGET_DETAIL}
          confirm="Sign out of all accounts"
          busy={busy}
          onConfirm={forget}
          onCancel={() => setForgetting(false)}
        />
      ) : (
        <button
          type="button"
          className="self-center text-sm underline focus-visible:outline-2"
          onClick={() => setForgetting(true)}
        >
          Forgot PIN?
        </button>
      )}
    </main>
  );
}
