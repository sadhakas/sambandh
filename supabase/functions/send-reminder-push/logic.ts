// Delivery logic for reminder push notifications (SPEC 6.5). Plain TypeScript with injected
// dependencies so the same code runs in the Edge Function (index.ts) and under Vitest.

export interface Device {
  id: string;
  platform: 'web' | 'fcm';
  device_id: string;
  endpoint: string;
  keys: { p256dh?: string; auth?: string } | null;
}

export interface DueRow {
  kind: 'due' | 'done' | 'assigned';
  reminder_id: string;
  contact_id: string;
  recipient_id: string;
  title: string;
  due_at: string;
  done_by: string | null;
  devices: Device[];
}

/** The message body the app's service worker shows (docs/CLIENT-ARCH.md "Web Push message contract"). */
export interface PushMessage {
  title: string;
  body?: string;
  url?: string;
  tag?: string;
}

export type SendResult = { ok: true } | { ok: false; gone: boolean; status?: number };

export interface Deps {
  now(): Date;
  due(now: Date, limit: number): Promise<DueRow[]>;
  /** `delivered` false on an assignment makes the database email the assignee instead (SPEC 6.5). */
  mark(reminderId: string, kind: DueRow['kind'], delivered: boolean): Promise<void>;
  dropSubscription(id: string): Promise<void>;
  /** Web Push (VAPID); absent when the server has no key pair, which skips web devices. */
  sendWeb?(device: Device, message: PushMessage): Promise<SendResult>;
  /** FCM for the Android app; absent without a service account, which skips its devices. */
  sendFcm?(device: Device, message: PushMessage): Promise<SendResult>;
}

export interface Summary {
  selected: number;
  sent: number;
  gone: number;
  retry: number;
  skipped: number;
  marked: number;
}

/** After this long past the due time a transient failure is no longer retried. */
const GIVE_UP_MS = 24 * 60 * 60 * 1000;

export function messageFor(row: DueRow): PushMessage {
  const url = `/contacts/${row.contact_id}`;
  if (row.kind === 'due') return { title: row.title, body: 'Reminder due', url, tag: row.reminder_id };
  if (row.kind === 'assigned') return { title: row.title, body: 'Assigned to you', url, tag: `${row.reminder_id}-assigned` };
  return { title: row.title, body: 'Marked done', url, tag: `${row.reminder_id}-done` };
}

/** The sender for a device, or undefined when it cannot be sent to (no keys, no configuration). */
function senderFor(deps: Deps, device: Device): ((d: Device, m: PushMessage) => Promise<SendResult>) | undefined {
  if (device.platform === 'fcm') return deps.sendFcm?.bind(deps);
  return device.keys?.p256dh && device.keys.auth ? deps.sendWeb?.bind(deps) : undefined;
}

/**
 * Sends every due notification once. A reminder is marked notified when it reached a device, when
 * it has nothing left to try (no devices, gone endpoints, a platform this server cannot send to),
 * or when it is a day past due; only transient failures leave it for the next run.
 */
export async function processDue(deps: Deps, limit = 200): Promise<Summary> {
  const now = deps.now();
  const rows = await deps.due(now, limit);
  const s: Summary = { selected: rows.length, sent: 0, gone: 0, retry: 0, skipped: 0, marked: 0 };
  for (const row of rows) {
    const message = messageFor(row);
    let sent = 0;
    let retry = 0;
    for (const device of row.devices) {
      const send = senderFor(deps, device);
      if (!send) {
        s.skipped += 1;
        continue;
      }
      const r = await send(device, message);
      if (r.ok) {
        sent += 1;
        s.sent += 1;
      } else if (r.gone) {
        await deps.dropSubscription(device.id);
        s.gone += 1;
      } else {
        retry += 1;
        s.retry += 1;
      }
    }
    const stale = now.getTime() - new Date(row.due_at).getTime() > GIVE_UP_MS;
    if (sent > 0 || retry === 0 || stale) {
      await deps.mark(row.reminder_id, row.kind, sent > 0);
      s.marked += 1;
    }
  }
  return s;
}
