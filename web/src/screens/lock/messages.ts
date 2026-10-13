import { DeviceKeyError, PIN_MAX, PIN_MIN, type DeviceUnlockKind, type PinResult } from '@/applock';

export const PIN_HINT = `${PIN_MIN} to ${PIN_MAX} digits.`;

export const FORGET_DETAIL =
  'Every account on this device is signed out and its data here is removed, including changes not yet sent. Sign in again with your email to get your data back.';

export function waitText(until: number, now: number): string {
  const seconds = Math.max(1, Math.ceil((until - now) / 1000));
  const wait = seconds < 60 ? `${seconds} s` : `${Math.ceil(seconds / 60)} min`;
  return `Too many wrong PINs. Try again in ${wait}.`;
}

/** Text for a refused PIN; null when it was right. A wait that follows is shown live by `waitText`. */
export function pinResultText(result: PinResult, now: number): string | null {
  switch (result.kind) {
    case 'ok':
      return null;
    case 'wait':
      return waitText(result.until, now);
    case 'erased':
      return 'Too many wrong PINs. Every account on this device was signed out.';
    case 'wrong':
      return `Wrong PIN. ${result.left} ${
        result.left === 1 ? 'try' : 'tries'
      } left before every account on this device is signed out.`;
  }
}

/** What the device's own check is called here: the phone's own words in the app (§0.2). */
export function deviceKeyName(kind: DeviceUnlockKind | undefined): string {
  return kind === 'biometric' ? 'fingerprint or face' : 'fingerprint, face or screen lock';
}

export function deviceKeyErrorText(e: unknown, kind?: DeviceUnlockKind): string {
  const reason = e instanceof DeviceKeyError ? e.reason : null;
  if (reason === 'cancelled') return 'Cancelled. Try again or use your PIN.';
  if (reason === 'invalid') return 'This device could not confirm it is you. Use your PIN.';
  if (reason === 'invalidated')
    return `This device no longer recognises the ${deviceKeyName(kind)} it had. Use your PIN and set it up again.`;
  return `${deviceKeyName(kind).replace(/^./, (c) => c.toUpperCase())} is not available here. Use your PIN.`;
}

export function relockLabel(ms: number): string {
  if (ms === 0) return 'As soon as it leaves the screen';
  const minutes = Math.round(ms / 60_000);
  return `After ${minutes} ${minutes === 1 ? 'minute' : 'minutes'} in the background`;
}
