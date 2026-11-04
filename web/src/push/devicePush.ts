import type { KvStore } from '@/auth/kv';
import { PushError, type PushApi } from './api';
import type { DeviceSubscription, PushDevice } from './device';
import type { PushSupport } from './support';

/**
 * Notifications for one account on this device. `other_account`: a device has a single push
 * registration (one browser subscription, one FCM token), and the server keeps one owner per
 * endpoint, so it notifies one account at a time.
 */
export type PushStatus =
  | { kind: 'on' }
  | { kind: 'off' }
  | { kind: 'other_account'; accountId: string }
  | { kind: 'blocked' }
  | { kind: Exclude<PushSupport, 'available'> };

interface Holder {
  accountId: string;
  id: string;
  endpoint: string;
}

const HOLDER_KEY = 'sambandh.push';
const DEVICE_KEY = 'sambandh.device';
const RELEASE_WAIT_MS = 5000;

export interface DevicePushOptions {
  store: KvStore;
  device: PushDevice;
  api: (accountId: string) => PushApi;
  support: PushSupport;
  newId?: () => string;
}

/**
 * Turns push on and off per account (§6.5) and keeps the server's row in step with this device's
 * registration: Web Push in the browser, FCM in the Android app, behind one `PushDevice`.
 */
export class DevicePush {
  private readonly listeners = new Set<() => void>();
  private chain: Promise<unknown> = Promise.resolve();
  private readonly newId: () => string;

  constructor(private readonly opts: DevicePushOptions) {
    this.newId = opts.newId ?? (() => crypto.randomUUID());
  }

  status(accountId: string): PushStatus {
    const { device } = this.opts;
    const support = this.support();
    if (support !== 'available' && support !== 'local_only') return { kind: support };
    if (device.permission() === 'denied') return { kind: 'blocked' };
    if (support === 'local_only') return device.permission() === 'granted' ? { kind: 'local_only' } : { kind: 'off' };
    const holder = this.holder();
    if (!holder) return { kind: 'off' };
    return holder.accountId === accountId ? { kind: 'on' } : { kind: 'other_account', accountId: holder.accountId };
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Asks for permission (needs a tap), registers this device and claims it for the account. Online only. */
  enable(accountId: string): Promise<void> {
    return this.serial(async () => {
      const { device } = this.opts;
      const support = this.support();
      if (support !== 'available' && support !== 'local_only') throw new PushError(support);
      let permission = device.permission();
      if (permission === 'default') permission = await device.requestPermission().catch(() => 'default' as const);
      if (permission !== 'granted') throw new PushError('denied');
      // Without server push the permission is all there is to turn on: the phone's own alarms use it.
      if (support === 'local_only') return;
      let sub: DeviceSubscription;
      try {
        sub = await this.deviceSubscription();
      } catch (error) {
        if (this.support() === 'local_only') return;
        throw error;
      }
      const deviceId = this.deviceId();
      const holder = this.holder();
      const id = holder?.accountId === accountId ? holder.id : this.newId();
      await this.opts.api(accountId).register({ id, deviceId, platform: device.platform, ...sub });
      this.save({ accountId, id, endpoint: sub.endpoint });
    });
  }

  /** Removes the account's registration, then this device's subscription. Online only. */
  disable(accountId: string): Promise<void> {
    return this.serial(async () => {
      const holder = this.holder();
      if (holder?.accountId !== accountId) return;
      await this.opts.api(accountId).remove(holder.id);
      await this.forget();
    });
  }

  /** Sign-out: try to remove the server row while the session still exists; the device's subscription goes regardless. */
  release(accountId: string): Promise<void> {
    return this.serial(async () => {
      const holder = this.holder();
      if (holder?.accountId !== accountId) return;
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        this.opts.api(accountId).remove(holder.id).catch(() => undefined),
        new Promise((resolve) => (timer = setTimeout(resolve, RELEASE_WAIT_MS))),
      ]);
      clearTimeout(timer);
      await this.forget();
    });
  }

  /**
   * The account list changed: an account removed from the device (signed out, revoked) must
   * not keep notifying it, so the device's subscription is dropped and its endpoint dies.
   */
  reconcile(accountIds: readonly string[]): Promise<void> {
    return this.serial(async () => {
      const holder = this.holder();
      if (holder && !accountIds.includes(holder.accountId)) await this.forget();
    });
  }

  /** Start and foreground: follow a revoked permission or a subscription the device replaced. */
  refresh(accountId: string): Promise<void> {
    return this.serial(async () => {
      const { device } = this.opts;
      // The Android permission is read over the bridge, so `status` only knows it after this.
      await device.sync?.().catch(() => undefined);
      const holder = this.holder();
      if (holder?.accountId !== accountId || this.support() !== 'available') return;
      try {
        if (device.permission() !== 'granted') {
          await this.opts.api(accountId).remove(holder.id).catch(() => undefined);
          await this.forget();
          return;
        }
        const current = await device.current();
        if (current?.endpoint === holder.endpoint) return;
        const sub = current ?? (await device.subscribe());
        await this.opts.api(accountId).register({ id: holder.id, deviceId: this.deviceId(), platform: device.platform, ...sub });
        this.save({ ...holder, endpoint: sub.endpoint });
      } catch {
        // Tried again on the next start or foreground.
      }
    });
  }

  /** The build's support, narrowed to `local_only` once the device says server push cannot reach it. */
  private support(): PushSupport {
    const { support, device } = this.opts;
    return support === 'available' && device.serverPush?.() === false ? 'local_only' : support;
  }

  private async deviceSubscription(): Promise<DeviceSubscription> {
    try {
      return (await this.opts.device.current()) ?? (await this.opts.device.subscribe());
    } catch {
      throw new PushError('failed');
    }
  }

  private async forget(): Promise<void> {
    await this.opts.device.unsubscribe().catch(() => undefined);
    this.save(null);
  }

  private holder(): Holder | null {
    const raw = this.opts.store.getItem(HOLDER_KEY);
    if (!raw) return null;
    try {
      const h = JSON.parse(raw) as Partial<Holder>;
      return h.accountId && h.id && h.endpoint ? (h as Holder) : null;
    } catch {
      return null;
    }
  }

  private save(holder: Holder | null): void {
    if (holder) this.opts.store.setItem(HOLDER_KEY, JSON.stringify(holder));
    else this.opts.store.removeItem(HOLDER_KEY);
    this.emit();
  }

  /** One id per device, shared by its accounts (the server keys rows by user and device). */
  private deviceId(): string {
    let id = this.opts.store.getItem(DEVICE_KEY);
    if (!id) {
      id = this.newId();
      this.opts.store.setItem(DEVICE_KEY, id);
    }
    return id;
  }

  private serial<T>(run: () => Promise<T>): Promise<T> {
    const next = this.chain.then(run, run);
    this.chain = next.catch(() => undefined);
    return next.finally(() => this.emit());
  }

  private emit(): void {
    for (const l of this.listeners) l();
  }
}
