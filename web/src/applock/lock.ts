import type { KvStore } from '@/auth/kv';
import type { ForegroundTarget } from '@/version/watch';
import { DeviceKeyError, type DeviceKey } from './deviceKey';
import { hashPin, validPin, verifyPin, type PinHash } from './pin';
import type { DeviceUnlock } from './unlock';

/** Device-wide: one lock covers every account on the device (Appendix B). */
const KEY = 'sambandh.applock';

/** Wrong PINs allowed before waits start, and the total before the device signs out of every account. */
export const FREE_ATTEMPTS = 5;
export const MAX_ATTEMPTS = 10;
const FIRST_WAIT_MS = 30_000;

export const RELOCK_CHOICES = [0, 60_000, 5 * 60_000, 15 * 60_000] as const;
export const DEFAULT_RELOCK_MS = 60_000;

export interface AppLockState {
  enabled: boolean;
  locked: boolean;
  deviceKey: boolean;
  /** How long the app may stay in the background before it locks again. */
  relockMs: number;
  failures: number;
  /** No PIN is checked before this time (ms). */
  waitUntil: number | null;
}

export type PinResult =
  | { kind: 'ok' }
  | { kind: 'wrong'; left: number; waitUntil: number | null }
  | { kind: 'wait'; until: number }
  | { kind: 'erased' };

interface Stored {
  pin: PinHash;
  key: DeviceKey | null;
  relockMs: number;
  failures: number;
  waitUntil: number | null;
}

export interface AppLockOptions {
  store: KvStore;
  /** Fingerprint, face or screen lock on this build (§0.2); absent where the device has none. */
  unlock?: DeviceUnlock;
  /** Signs out of every account on the device and purges their data (too many wrong PINs, forgotten PIN). */
  erase: () => Promise<void>;
  now?: () => number;
}

/**
 * Optional app lock (§8.5): a PIN, plus the device's own check where it has one (WebAuthn in
 * the browser, fingerprint or face in the Android app). The app opens locked and locks again
 * after a time in the background. In the PWA the data itself stays in plain browser storage;
 * this only keeps the screens closed.
 */
export class AppLock {
  private locked: boolean;
  private hiddenAt: number | null = null;
  private current: AppLockState;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly opts: AppLockOptions) {
    this.locked = this.read() !== null;
    this.current = this.compute();
  }

  get state(): AppLockState {
    return this.current;
  }

  get deviceUnlock(): DeviceUnlock | undefined {
    return this.opts.unlock;
  }

  now(): number {
    return this.opts.now?.() ?? Date.now();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Locks again after `relockMs` in the background; returns a stop function. */
  watch(target: ForegroundTarget): () => void {
    const onVisibility = () => {
      if (target.visibilityState !== 'visible') {
        this.hiddenAt ??= this.now();
        return;
      }
      const since = this.hiddenAt;
      this.hiddenAt = null;
      const s = this.read();
      if (s && since !== null && this.now() - since >= s.relockMs) this.lock();
    };
    target.addEventListener('visibilitychange', onVisibility);
    return () => target.removeEventListener('visibilitychange', onVisibility);
  }

  lock(): void {
    if (!this.read() || this.locked) return;
    this.locked = true;
    this.emit();
  }

  async enable(pin: string, relockMs = DEFAULT_RELOCK_MS): Promise<void> {
    if (!validPin(pin)) throw new Error('invalid pin');
    this.write({ pin: await hashPin(pin), key: null, relockMs, failures: 0, waitUntil: null });
  }

  async unlock(pin: string): Promise<PinResult> {
    const result = await this.attempt(pin);
    if (result.kind === 'ok' && this.locked) {
      this.locked = false;
      this.emit();
    }
    return result;
  }

  /** Needs the current PIN, so an unlocked moment is not enough to take the lock over. */
  async changePin(current: string, next: string): Promise<PinResult> {
    if (!validPin(next)) throw new Error('invalid pin');
    const result = await this.attempt(current);
    if (result.kind === 'ok') {
      const s = this.read();
      if (s) this.write({ ...s, pin: await hashPin(next) });
    }
    return result;
  }

  async disable(current: string): Promise<PinResult> {
    const result = await this.attempt(current);
    if (result.kind === 'ok') this.clear();
    return result;
  }

  setRelock(ms: number): void {
    const s = this.read();
    if (s) this.write({ ...s, relockMs: ms });
  }

  /** Registers this device's fingerprint, face or screen lock as a second way to unlock. */
  async addDeviceKey(): Promise<void> {
    const { unlock } = this.opts;
    const s = this.read();
    if (!unlock || !s) throw new DeviceKeyError('unavailable');
    const key = await unlock.create();
    this.write({ ...(this.read() ?? s), key });
  }

  removeDeviceKey(): void {
    const s = this.read();
    if (!s?.key) return;
    void this.opts.unlock?.forget?.(s.key);
    this.write({ ...s, key: null });
  }

  /** Unlocks with the device key; the signature is checked against the stored public key. */
  async unlockWithDeviceKey(): Promise<void> {
    const { unlock } = this.opts;
    const s = this.read();
    if (!unlock || !s?.key) throw new DeviceKeyError('unavailable');
    let ok: boolean;
    try {
      ok = await unlock.verify(s.key);
    } catch (e) {
      // New fingerprints void the key on Android: drop it and leave the PIN as the way in.
      if (e instanceof DeviceKeyError && e.reason === 'invalidated') this.removeDeviceKey();
      throw e;
    }
    if (!ok) throw new DeviceKeyError('invalid');
    this.write({ ...(this.read() ?? s), failures: 0, waitUntil: null });
    this.locked = false;
    this.emit();
  }

  /** Forgotten PIN: sign out of every account here, which also removes the lock. */
  async forget(): Promise<void> {
    await this.opts.erase();
    this.clear();
  }

  /** Removes the lock (turned off, or no account is left on the device). */
  clear(): void {
    if (!this.read() && !this.locked) return;
    this.opts.store.removeItem(KEY);
    this.locked = false;
    this.emit();
  }

  private async attempt(pin: string): Promise<PinResult> {
    const s = this.read();
    if (!s) return { kind: 'ok' };
    const now = this.now();
    if (s.waitUntil !== null && now < s.waitUntil) return { kind: 'wait', until: s.waitUntil };
    if (await verifyPin(pin, s.pin)) {
      if (s.failures > 0 || s.waitUntil !== null) this.write({ ...s, failures: 0, waitUntil: null });
      return { kind: 'ok' };
    }
    const failures = s.failures + 1;
    if (failures >= MAX_ATTEMPTS) {
      this.write({ ...s, failures, waitUntil: null });
      await this.forget();
      return { kind: 'erased' };
    }
    const waitUntil = failures >= FREE_ATTEMPTS ? now + FIRST_WAIT_MS * 2 ** (failures - FREE_ATTEMPTS) : null;
    this.write({ ...s, failures, waitUntil });
    return { kind: 'wrong', left: MAX_ATTEMPTS - failures, waitUntil };
  }

  private read(): Stored | null {
    const raw = this.opts.store.getItem(KEY);
    if (!raw) return null;
    try {
      const s = JSON.parse(raw) as Partial<Stored>;
      const pin = s.pin;
      if (!pin || typeof pin.salt !== 'string' || typeof pin.hash !== 'string' || typeof pin.iterations !== 'number') {
        return null;
      }
      return {
        pin,
        key: s.key && typeof s.key.id === 'string' && typeof s.key.publicKey === 'string' ? s.key : null,
        relockMs: typeof s.relockMs === 'number' ? s.relockMs : DEFAULT_RELOCK_MS,
        failures: typeof s.failures === 'number' ? s.failures : 0,
        waitUntil: typeof s.waitUntil === 'number' ? s.waitUntil : null,
      };
    } catch {
      return null;
    }
  }

  private write(s: Stored): void {
    this.opts.store.setItem(KEY, JSON.stringify(s));
    this.emit();
  }

  private compute(): AppLockState {
    const s = this.read();
    return {
      enabled: s !== null,
      locked: s !== null && this.locked,
      deviceKey: !!s?.key,
      relockMs: s?.relockMs ?? DEFAULT_RELOCK_MS,
      failures: s?.failures ?? 0,
      waitUntil: s?.waitUntil ?? null,
    };
  }

  private emit(): void {
    this.current = this.compute();
    for (const l of this.listeners) l();
  }
}
