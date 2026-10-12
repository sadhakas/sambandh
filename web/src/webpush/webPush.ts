import type { KvStore } from '@/auth/kv';
import { PushError, type PushApi } from './api';
import type { DeviceSubscription, PushDevice } from './device';
import type { PushSupport } from './support';

/**
 * Notifications for one account on this device. `other_account`: the browser has a single push
 * subscription, and the server keeps one owner per endpoint, so it notifies one account at a time.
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

export interface WebPushOptions {
  store: KvStore;
  device: PushDevice;
  api: (accountId: string) => PushApi;
  support: PushSupport;
  serverKey: string | null;
  newId?: () => string;
}

/** Turns Web Push on and off per account (§6.5) and keeps the server's row in step with the browser. */
export class WebPush {
  private readonly listeners = new Set<() => void>();
  private chain: Promise<unknown> = Promise.resolve();
  private readonly newId: () => string;

  constructor(private readonly opts: WebPushOptions) {
    this.newId = opts.newId ?? (() => crypto.randomUUID());
  }

  status(accountId: string): PushStatus {
    const { support, device } = this.opts;
    if (support !== 'available') return { kind: support };
    if (device.permission() === 'denied') return { kind: 'blocked' };
    const holder = this.holder();
    if (!holder) return { kind: 'off' };
    return holder.accountId === accountId ? { kind: 'on' } : { kind: 'other_account', accountId: holder.accountId };
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Asks for permission (needs a tap), subscribes the browser and registers it for the account. Online only. */
  enable(accountId: string): Promise<void> {
    return this.serial(async () => {
      const { support, device, serverKey } = this.opts;
      if (support !== 'available' || !serverKey) throw new PushError(support === 'available' ? 'not_configured' : support);
      let permission = device.permission();
      if (permission === 'default') permission = await device.requestPermission().catch(() => 'default' as const);
      if (permission !== 'granted') throw new PushError('denied');
      const sub = await this.browserSubscription(serverKey);
      const deviceId = this.deviceId();
      const holder = this.holder();
      const id = holder?.accountId === accountId ? holder.id : this.newId();
      await this.opts.api(accountId).register({ id, deviceId, ...sub });
      this.save({ accountId, id, endpoint: sub.endpoint });
    });
  }

  /** Removes the account's registration, then the browser's subscription. Online only. */
  disable(accountId: string): Promise<void> {
    return this.serial(async () => {
      const holder = this.holder();
      if (holder?.accountId !== accountId) return;
      await this.opts.api(accountId).remove(holder.id);
      await this.forget();
    });
  }

  /** Sign-out: try to remove the server row while the session still exists; the browser subscription goes regardless. */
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
   * not keep notifying it, so the browser subscription is dropped and its endpoint dies.
   */
  reconcile(accountIds: readonly string[]): Promise<void> {
    return this.serial(async () => {
      const holder = this.holder();
      if (holder && !accountIds.includes(holder.accountId)) await this.forget();
    });
  }

  /** Start and foreground: follow a revoked permission or a subscription the browser replaced. */
  refresh(accountId: string): Promise<void> {
    return this.serial(async () => {
      const holder = this.holder();
      const { device, serverKey, support } = this.opts;
      if (holder?.accountId !== accountId || support !== 'available' || !serverKey) return;
      try {
        if (device.permission() !== 'granted') {
          await this.opts.api(accountId).remove(holder.id).catch(() => undefined);
          await this.forget();
          return;
        }
        const current = await device.current();
        if (current?.endpoint === holder.endpoint) return;
        const sub = current ?? (await device.subscribe(serverKey));
        await this.opts.api(accountId).register({ id: holder.id, deviceId: this.deviceId(), ...sub });
        this.save({ ...holder, endpoint: sub.endpoint });
      } catch {
        // Tried again on the next start or foreground.
      }
    });
  }

  private async browserSubscription(serverKey: string): Promise<DeviceSubscription> {
    try {
      return (await this.opts.device.current()) ?? (await this.opts.device.subscribe(serverKey));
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

  /** One id per browser, shared by its accounts (the server keys rows by user and device). */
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
