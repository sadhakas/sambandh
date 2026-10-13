import type { KvStore } from '@/auth/kv';
import type { LocalDbOps } from '@/db/local';
import type { LocalNotifier } from './notifier';
import { planDiff, planReminders, type PlannedNotification } from './plan';
import { dueReminderRows } from './query';

const PLAN_KEY = 'sambandh.notify';

export interface ReminderNotificationsOptions {
  notifier: LocalNotifier;
  store: KvStore;
  now?: () => Date;
  /** Where a tapped notification takes the user (an app path). */
  open?: (url: string) => void;
}

/**
 * The phone's reminder alarms (§0.2, §6.5): the active account's open reminders are scheduled as
 * local notifications, so they fire without a connection, and are brought back in step after every
 * sync and every local change. The alarms belong to the device, so one account's are held at a
 * time: signing out, a wipe or a switch replaces them (§1.9).
 */
export class ReminderNotifications {
  private chain: Promise<unknown> = Promise.resolve();
  private stopOpen: (() => Promise<void>) | null = null;

  constructor(private readonly opts: ReminderNotificationsOptions) {}

  /** Starts listening for taps. */
  start(): Promise<void> {
    return this.serial(async () => {
      if (this.stopOpen) return;
      this.stopOpen = await this.opts.notifier.onOpen((url) => {
        if (url) this.opts.open?.(url);
      });
    });
  }

  stop(): Promise<void> {
    return this.serial(async () => {
      const stop = this.stopOpen;
      this.stopOpen = null;
      await stop?.().catch(() => undefined);
    });
  }

  /** Brings the phone's alarms in line with what the account holds locally. Never throws. */
  refresh(db: LocalDbOps, userId: string): Promise<void> {
    return this.serial(async () => {
      const { notifier } = this.opts;
      if ((await notifier.permission()) !== 'granted') return this.cancelAll();
      let rows;
      try {
        rows = await dueReminderRows(db, userId);
      } catch {
        // The db was closed by a sign-out or a wipe; the alarms are dealt with there.
        return;
      }
      const planned = planReminders(rows, { userId, now: this.now() });
      const { schedule, cancel } = planDiff(planned, await notifier.pending(), this.last());
      if (cancel.length > 0) await notifier.cancel(cancel);
      if (schedule.length > 0) await notifier.schedule(schedule);
      this.save(planned);
    });
  }

  /** Sign-out, revocation or a lease wipe: the account's alarms leave the device with its data. */
  clear(): Promise<void> {
    return this.serial(() => this.cancelAll());
  }

  private async cancelAll(): Promise<void> {
    const { notifier } = this.opts;
    const ids = [...new Set([...this.last().map((p) => p.id), ...(await notifier.pending())])];
    if (ids.length > 0) await notifier.cancel(ids);
    this.save([]);
  }

  private now(): Date {
    return this.opts.now?.() ?? new Date();
  }

  /** What was last scheduled, so a restart does not ask the phone for alarms it already holds. */
  private last(): PlannedNotification[] {
    const raw = this.opts.store.getItem(PLAN_KEY);
    if (!raw) return [];
    try {
      const value: unknown = JSON.parse(raw);
      return Array.isArray(value) ? (value as PlannedNotification[]) : [];
    } catch {
      return [];
    }
  }

  private save(planned: readonly PlannedNotification[]): void {
    if (planned.length === 0) this.opts.store.removeItem(PLAN_KEY);
    else this.opts.store.setItem(PLAN_KEY, JSON.stringify(planned));
  }

  private serial<T>(run: () => Promise<T>): Promise<T> {
    const next = this.chain.then(run, run);
    this.chain = next.catch(() => undefined);
    return next;
  }
}
