/** Due dates and times of reminders (§6.5): a calendar date, an optional wall time and the IANA zone they are in. */
export interface DueSpec {
  /** `YYYY-MM-DD`. */
  dueDate: string;
  /** `HH:MM:SS` as the server stores it; null for a whole day. */
  dueTime: string | null;
  timeZone: string;
  /** The instant the server derived (T28); null until the reminder has synced. */
  dueAt: string | null;
}

const DAY_MS = 86_400_000;

function wallParts(ms: number, zone: string): number[] {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(new Date(ms));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return [get('year'), get('month'), get('day'), get('hour'), get('minute'), get('second')];
}

function safeZone(zone: string): string {
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone });
    return zone;
  } catch {
    return 'UTC';
  }
}

/** The zone's offset from UTC at an instant, in ms. */
function offsetAt(ms: number, zone: string): number {
  const [y = 0, mo = 1, d = 1, h = 0, mi = 0, s = 0] = wallParts(ms, zone);
  return Date.UTC(y, mo - 1, d, h, mi, s) - Math.floor(ms / 1000) * 1000;
}

function wallMs(date: string, time: string | null): number {
  const [y = 0, mo = 1, d = 1] = date.split('-').map(Number);
  const [h = 0, mi = 0, s = 0] = (time ?? '').split(':').map(Number);
  return Date.UTC(y, mo - 1, d, h, mi, s);
}

/** A wall date and time in a zone as an instant (ms). Used only to order and classify reminders not yet synced. */
export function zonedInstant(date: string, time: string | null, zone: string): number {
  const z = safeZone(zone);
  const wall = wallMs(date, time);
  const guess = wall - offsetAt(wall, z);
  return wall - offsetAt(guess, z);
}

/** The calendar day (`YYYY-MM-DD`) an instant falls on in a zone. */
export function dayIn(now: Date, zone: string): string {
  const [y = 0, mo = 1, d = 1] = wallParts(now.getTime(), safeZone(zone));
  return `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** When the reminder is due: the server's instant once synced, else its date and time read in its own zone. */
export function dueMs(r: DueSpec): number {
  const t = r.dueAt ? Date.parse(r.dueAt) : NaN;
  return Number.isNaN(t) ? zonedInstant(r.dueDate, r.dueTime, r.timeZone) : t;
}

/**
 * Overdue: a reminder with a time once that time has passed; a whole-day reminder once its day
 * is over in its zone (it is due, not overdue, during the day itself).
 */
export function isOverdue(r: DueSpec, now: Date): boolean {
  return r.dueTime ? dueMs(r) < now.getTime() : r.dueDate < dayIn(now, r.timeZone);
}

function shiftDay(day: string, days: number): string {
  return new Date(wallMs(day, null) + days * DAY_MS).toISOString().slice(0, 10);
}

export interface DueTextOptions {
  now: Date;
  locale?: string;
  /** This device's zone: a reminder whose zone keeps another clock then names its zone. */
  deviceZone?: string;
}

/**
 * Whether two zones read the same clock at an instant. One zone goes by several names
 * (a browser may say Asia/Calcutta where another says Asia/Kolkata), so names alone do not tell.
 */
function sameClock(a: string, b: string, ms: number): boolean {
  return a === b || offsetAt(ms, safeZone(a)) === offsetAt(ms, safeZone(b));
}

/** "Today", "Tomorrow, 09:30" or "Tue, 15 Jan 2030, 18:00 (Europe/London)", read in the reminder's own zone. */
export function dueText(r: Pick<DueSpec, 'dueDate' | 'dueTime' | 'timeZone'>, opts: DueTextOptions): string {
  const today = dayIn(opts.now, r.timeZone);
  const relative: Record<string, string> = {
    [today]: 'Today',
    [shiftDay(today, 1)]: 'Tomorrow',
    [shiftDay(today, -1)]: 'Yesterday',
  };
  const day =
    relative[r.dueDate] ??
    new Date(wallMs(r.dueDate, null)).toLocaleDateString(opts.locale, {
      timeZone: 'UTC',
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  const time = r.dueTime
    ? new Date(wallMs('1970-01-01', r.dueTime)).toLocaleTimeString(opts.locale, {
        timeZone: 'UTC',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '';
  const elsewhere = opts.deviceZone && !sameClock(opts.deviceZone, r.timeZone, zonedInstant(r.dueDate, r.dueTime, r.timeZone));
  const zone = elsewhere ? ` (${r.timeZone})` : '';
  return `${day}${time ? `, ${time}` : ''}${zone}`;
}
