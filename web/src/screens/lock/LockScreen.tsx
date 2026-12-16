import { useState, type FormEvent } from 'react';
import { Fingerprint, LockKeyhole } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { BrandFrame } from '@/screens/auth/AuthFrame';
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
    <BrandFrame
      labelledBy="lock-title"
      footer={
        !forgetting && (
          <button
            type="button"
            className="inline-flex min-h-11 cursor-pointer items-center rounded-lg px-2 text-sm font-medium text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline focus-visible:outline-2 mouse:min-h-8"
            onClick={() => setForgetting(true)}
          >
            Forgot PIN?
          </button>
        )
      }
    >
      <div className="flex flex-col items-center gap-3 text-center">
        <span aria-hidden className="flex size-11 items-center justify-center rounded-full bg-accent text-accent-foreground">
          <LockKeyhole className="size-5" />
        </span>
        <h1 id="lock-title" className="text-[1.375rem] leading-7 font-semibold tracking-tight">
          Sambandh is locked
        </h1>
      </div>
      <form className="flex flex-col gap-4" onSubmit={submit}>
        <PinInput label="PIN" value={pin} onChange={setPin} autoFocus disabled={busy || waiting} />
        <Button type="submit" size="lg" className="w-full" disabled={busy || waiting || !pin}>
          Unlock
        </Button>
      </form>
      {state.deviceKey && appLock?.deviceUnlock && (
        <Button variant="outline" size="lg" className="-mt-2 h-auto min-h-12 w-full py-2 whitespace-normal mouse:h-auto mouse:min-h-10" disabled={busy} onClick={useDeviceKey}>
          <Fingerprint aria-hidden className="size-4" />
          Use {deviceKeyName(appLock.deviceUnlock.kind)}
        </Button>
      )}
      <div role="alert" className="text-center text-sm leading-relaxed font-medium text-danger-foreground empty:-mt-5">
        {error && <p>{error}</p>}
        {waiting && state.waitUntil !== null && <p>{waitText(state.waitUntil, now)}</p>}
      </div>
      {forgetting && (
        <ConfirmBar
          question="Sign out of every account on this device?"
          detail={FORGET_DETAIL}
          confirm="Sign out of all accounts"
          danger
          busy={busy}
          onConfirm={forget}
          onCancel={() => setForgetting(false)}
        />
      )}
    </BrandFrame>
  );
}
