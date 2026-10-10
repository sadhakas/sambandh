import type { SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { adminClient, clientFor, createUser } from '../../tests/helpers/clients';
import type { LocalDb, SqlValue } from '@/db/local';
import { memoryDriver } from '@/db/local/memory';
import { LOCAL_TABLES, migrateLocalSchema } from '@/db/schema';
import {
  addContactPhone,
  addContactTag,
  addNote,
  createContact,
  createReminder,
  deleteTimelineEntry,
  editTimelineEntry,
  logCall,
  setReminderDone,
  updateContact,
  type MutationContext,
} from '@/mutations';
import {
  accountSync,
  PullEngine,
  SyncError,
  supabaseTransport,
  type AccountSync,
  type DiscardedMutation,
  type NetworkMonitor,
  type RejectedMutation,
  type SyncTransport,
} from '@/sync';

/**
 * Scripted multi-device scenarios against the real backend: each device is the full client stack
 * (its own anon-key session, local db, mutation API and live sync with realtime), and every
 * scenario ends with the devices' local data identical to each other and to a fresh initial sync.
 */
const SETTLE_MS = 15_000;
const POLL_MS = 10 * 60_000;

function must<T extends { error: { message: string } | null }>(r: T): T {
  if (r.error) throw new Error(r.error.message);
  return r;
}

type Role = 'viewer' | 'editor' | 'admin';
interface User {
  id: string;
  client: SupabaseClient;
  login: { email: string; password: string };
}

interface World {
  org: string;
  pools: string[];
  owner: SupabaseClient;
  users: User[];
}

/** A fresh org with `poolCount` pools and one member per entry of `roles` (pool index to role). */
async function world(poolCount: number, roles: Record<number, Role>[]): Promise<World> {
  const admin = adminClient();
  const ownerUser = await createUser('dev-owner');
  const people = await Promise.all(roles.map((_, i) => createUser(`dev-${i}`)));
  const org = (
    must(await admin.from('orgs').insert({ name: 'Devices', default_country: 'IN' }).select('id').single()).data as {
      id: string;
    }
  ).id;
  must(
    await admin.from('org_members').insert([
      { org_id: org, user_id: ownerUser.id, role: 'owner' },
      ...people.map((u) => ({ org_id: org, user_id: u.id, role: 'member' })),
    ]),
  );
  const pools: string[] = [];
  for (let i = 0; i < poolCount; i++) {
    pools.push(
      (must(await admin.from('pools').insert({ org_id: org, name: `P${i}` }).select('id').single()).data as { id: string })
        .id,
    );
  }
  const owner = await clientFor(ownerUser);
  for (const [i, u] of people.entries()) {
    for (const [pool, role] of Object.entries(roles[i] ?? {})) {
      must(await owner.rpc('set_pool_member', { p_pool_id: pools[Number(pool)], p_user_id: u.id, p_role: role }));
    }
  }
  const users = await Promise.all(people.map(async (u) => ({ id: u.id, client: await clientFor(u), login: u })));
  return { org, pools, owner, users };
}

async function ownerContact(w: World, pool: string, name: string, phone?: string): Promise<string> {
  const id = randomUUID();
  must(await w.owner.rpc('create_contact', { p_id: id, p_pool_id: pool, p_full_name: name, p_address: 'Old street' }));
  if (phone) must(await w.owner.rpc('add_contact_phone', { p_id: randomUUID(), p_contact_id: id, p_value: phone }));
  return id;
}

class NetworkSwitch implements NetworkMonitor {
  private on = true;
  private readonly listeners = new Set<(online: boolean) => void>();
  online = () => this.on;
  subscribe(listener: (online: boolean) => void) {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }
  set(on: boolean) {
    this.on = on;
    for (const l of this.listeners) l(on);
  }
}

interface Device {
  name: string;
  db: LocalDb;
  sync: AccountSync;
  ctx: MutationContext;
  net: NetworkSwitch;
  rejected: RejectedMutation[];
  discarded: DiscardedMutation[];
}

let dbSeq = 0;
const running: AccountSync[] = [];

afterEach(() => {
  for (const s of running.splice(0)) s.live.stop();
});

async function freshDb(): Promise<LocalDb> {
  const db = await memoryDriver().open(`two-device-${++dbSeq}`);
  await migrateLocalSchema(db);
  return db;
}

/** A device signed in as `user` on its own session (as a second device of the same account would be). */
async function device(name: string, user: User): Promise<Device> {
  const db = await freshDb();
  const net = new NetworkSwitch();
  const client = await clientFor(user.login);
  const sync = accountSync(client, db, { clientVersion: '0.0.0', pollMs: POLL_MS, network: net, retryMs: () => 200 });
  running.push(sync);
  const d: Device = { name, db, sync, net, rejected: [], discarded: [], ctx: { db, userId: user.id } };
  d.ctx.onQueued = () => sync.live.request();
  sync.push.subscribe((e) => e.type === 'rejected' && d.rejected.push(...e.mutations));
  sync.pull.subscribe((e) => e.type === 'discarded' && d.discarded.push(...e.mutations));
  sync.live.start();
  await until(`${name} online`, () => sync.live.state.realtime === 'connected' && sync.live.state.lastSyncAt !== null);
  return d;
}

async function until(what: string, check: () => boolean | Promise<boolean>, timeoutMs = SETTLE_MS): Promise<void> {
  const start = Date.now();
  while (!(await check())) {
    if (Date.now() - start > timeoutMs) throw new Error(`${what}: not reached within ${timeoutMs} ms`);
    await new Promise((r) => setTimeout(r, 25));
  }
}

const SYNCED = LOCAL_TABLES.filter((t) => t.source === 'sync');

type Snapshot = Record<string, Record<string, SqlValue>[]>;

/** Every synced row, in key order; `skip` leaves out rows only one of the compared devices may see. */
async function snapshot(db: LocalDb, skip: (table: string, row: Record<string, SqlValue>) => boolean = () => false) {
  const out: Snapshot = {};
  for (const t of SYNCED) {
    const rows = await db.query<Record<string, SqlValue>>(
      `SELECT ${t.columns.join(', ')} FROM ${t.table} ORDER BY ${t.key.join(', ')}`,
    );
    out[t.table] = rows.filter((r) => !skip(t.table, r));
  }
  return out;
}

const queued = async (d: Device) => (await d.db.query('SELECT 1 FROM outbox')).length;

/** Waits until no device has queued edits and all hold the same data (after `skip`). */
async function converged(devices: Device[], skip?: (table: string, row: Record<string, SqlValue>) => boolean) {
  let last: Snapshot[] = [];
  await until('devices converge', async () => {
    for (const d of devices) if ((await queued(d)) > 0) return false;
    last = await Promise.all(devices.map((d) => snapshot(d.db, skip)));
    return last.every((s) => JSON.stringify(s) === JSON.stringify(last[0]));
  }).catch((e: unknown) => {
    for (const [i, s] of last.entries()) {
      for (const t of Object.keys(s)) {
        if (JSON.stringify(s[t]) !== JSON.stringify(last[0]?.[t])) console.error(devices[i]?.name, t, s[t], last[0]?.[t]);
      }
    }
    throw e;
  });
}

/** A brand-new device's initial sync must hold exactly what `d` built up incrementally. */
async function matchesFreshSync(d: Device, user: User) {
  await d.sync.runner.run();
  const db = await freshDb();
  await new PullEngine({ db, transport: supabaseTransport(user.client, { clientVersion: '0.0.0' }) }).sync();
  expect(await snapshot(d.db)).toEqual(await snapshot(db));
}

const row = async (db: LocalDb, sql: string, params: SqlValue[]) =>
  (await db.query<Record<string, SqlValue>>(sql, params))[0];

describe('two devices against the backend', () => {
  it('reconciles a day of offline field work with concurrent edits on another device', async () => {
    const w = await world(1, [{ 0: 'editor' }, { 0: 'editor' }]);
    const [ua, ub] = w.users as [User, User];
    const pool = w.pools[0]!;
    const x = await ownerContact(w, pool, 'Xavier', '9800000001');
    const y = await ownerContact(w, pool, 'Yamini');
    const a = await device('A', ua);
    const b = await device('B', ub);

    a.net.set(false);
    await updateContact(a.ctx, x, { fullName: 'Xavier Field' });
    await addContactPhone(a.ctx, x, { value: '9800000002' });
    const note = await addNote(a.ctx, x, { body: 'Met at the market' });
    const call = await logCall(a.ctx, x, {
      outcome: 'call_back',
      followUp: { title: 'Call back', dueDate: '2030-01-02', dueTime: '10:00', visibility: 'shared' },
    });
    const secret = await createReminder(a.ctx, { contactId: x, title: 'Private', dueDate: '2030-01-03' });
    const z = await createContact(a.ctx, { poolId: pool, fullName: 'Zoya New', phones: [{ value: '9800000003' }] });
    await updateContact(a.ctx, y, { address: 'From A' });
    expect(await queued(a)).toBe(8);
    // Local-first: everything is visible on A at once, server-written fields still empty.
    expect(await row(a.db, 'SELECT author_id, created_at FROM timeline_entries WHERE id = ?', [note])).toEqual({
      author_id: null,
      created_at: null,
    });

    await updateContact(b.ctx, x, { address: 'From B' });
    await addContactTag(b.ctx, x, 'vip');
    await addContactPhone(b.ctx, x, { value: '9800000004' });
    must(await w.owner.rpc('set_contact_archived', { p_contact_id: y, p_archived: true }));
    await until('B sees the archive', async () => (await row(b.db, 'SELECT archived FROM contacts WHERE id = ?', [y]))?.archived === 1);

    a.net.set(true);
    const privateOnA = (table: string, r: Record<string, SqlValue>) => table === 'reminders' && r.id === secret;
    await converged([a, b], privateOnA);

    // Later-accepted wins per field, set-valued additions from both survive, archive beats A's edit.
    expect(await row(a.db, 'SELECT full_name, address FROM contacts WHERE id = ?', [x])).toEqual({
      full_name: 'Xavier Field',
      address: 'From B',
    });
    const phones = await a.db.query('SELECT normalised FROM contact_phones WHERE contact_id = ? ORDER BY normalised', [x]);
    expect(phones.map((p) => p.normalised)).toEqual(['+919800000001', '+919800000002', '+919800000004']);
    expect(await a.db.query('SELECT tag FROM contact_tags WHERE contact_id = ?', [x])).toEqual([{ tag: 'vip' }]);
    expect(a.rejected.map((m) => [m.type, m.contact_id, m.reason])).toEqual([['update_contact', y, 'contact_archived']]);
    expect(await row(a.db, 'SELECT address, archived FROM contacts WHERE id = ?', [y])).toEqual({
      address: 'Old street',
      archived: 1,
    });
    expect(await row(b.db, 'SELECT full_name FROM contacts WHERE id = ?', [z])).toEqual({ full_name: 'Zoya New' });

    // Database-written fields arrive by sync: authors, created times, due times, automatic events.
    for (const db of [a.db, b.db]) {
      const entries = await db.query<{ id: string; author_id: string; created_at: string | null }>(
        'SELECT id, author_id, created_at FROM timeline_entries WHERE id IN (?, ?)',
        [note, call.id],
      );
      expect(entries).toHaveLength(2);
      for (const e of entries) {
        expect(e.author_id).toBe(ua.id);
        expect(e.created_at).not.toBeNull();
      }
      const followUp = await row(db, 'SELECT owner_id, due_at FROM reminders WHERE id = ?', [call.reminderId]);
      expect(followUp?.owner_id).toBe(ua.id);
      expect(followUp?.due_at).not.toBeNull();
      expect(await db.query("SELECT 1 FROM timeline_entries WHERE contact_id = ? AND event_type = 'archived'", [y])).toHaveLength(1);
    }
    expect(await row(a.db, 'SELECT owner_id FROM reminders WHERE id = ?', [secret])).toEqual({ owner_id: ua.id });
    expect(await b.db.query('SELECT 1 FROM reminders WHERE id = ?', [secret])).toEqual([]);

    await matchesFreshSync(a, ua);
    await matchesFreshSync(b, ub);
  });

  it('discards edits queued offline for a contact the device lost meanwhile, and the other device keeps it', async () => {
    const w = await world(2, [{ 0: 'editor' }, { 0: 'editor', 1: 'editor' }]);
    const [ua, ub] = w.users as [User, User];
    const [p0, p1] = w.pools as [string, string];
    const x = await ownerContact(w, p0, 'Moving', '9800000011');
    const stay = await ownerContact(w, p0, 'Staying');
    const a = await device('A', ua);
    const b = await device('B', ub);

    a.net.set(false);
    await updateContact(a.ctx, x, { fullName: 'Renamed offline' });
    await addNote(a.ctx, x, { body: 'Never arrives' });
    await addNote(a.ctx, stay, { body: 'Arrives' });

    must(await w.owner.rpc('add_contact_to_pool', { p_contact_id: x, p_pool_id: p1 }));
    must(await w.owner.rpc('remove_contact_from_pool', { p_contact_id: x, p_pool_id: p0 }));

    a.net.set(true);
    await until('A drops the contact', async () => (await a.db.query('SELECT 1 FROM contacts WHERE id = ?', [x])).length === 0);
    await until('A pushed the rest', async () => (await queued(a)) === 0);
    const lost = [...a.rejected, ...a.discarded].filter((m) => m.contact_id === x).map((m) => m.type).sort();
    expect(lost).toEqual(['add_note', 'update_contact']);
    for (const t of ['contact_phones', 'contact_pools', 'timeline_entries']) {
      expect(await a.db.query(`SELECT 1 FROM ${t} WHERE contact_id = ?`, [x])).toEqual([]);
    }

    await b.sync.runner.run();
    expect(await row(b.db, 'SELECT full_name FROM contacts WHERE id = ?', [x])).toEqual({ full_name: 'Moving' });
    expect(await b.db.query("SELECT 1 FROM timeline_entries WHERE contact_id = ? AND kind = 'note'", [x])).toEqual([]);
    await until('B sees the note on the kept contact', async () =>
      (await b.db.query("SELECT 1 FROM timeline_entries WHERE contact_id = ? AND kind = 'note'", [stay])).length === 1);

    await matchesFreshSync(a, ua);
    await matchesFreshSync(b, ub);
  });

  it('keeps two devices of the same account in step, private reminders included', async () => {
    const w = await world(1, [{ 0: 'editor' }]);
    const [u] = w.users as [User];
    const x = await ownerContact(w, w.pools[0]!, 'Shared person');
    const phone = await device('phone', u);
    const laptop = await device('laptop', u);

    const note = await addNote(phone.ctx, x, { body: 'From the phone' });
    const reminder = await createReminder(phone.ctx, { contactId: x, title: 'Mine', dueDate: '2030-02-01' });
    await converged([phone, laptop]);
    expect(await row(laptop.db, 'SELECT visibility, owner_id FROM reminders WHERE id = ?', [reminder])).toEqual({
      visibility: 'private',
      owner_id: u.id,
    });

    await editTimelineEntry(laptop.ctx, note, { body: 'Edited on the laptop' });
    await setReminderDone(laptop.ctx, reminder, true);
    await converged([phone, laptop]);
    const edited = await row(phone.db, 'SELECT body, edited_at FROM timeline_entries WHERE id = ?', [note]);
    expect(edited?.body).toBe('Edited on the laptop');
    expect(edited?.edited_at).not.toBeNull();
    expect(await row(phone.db, 'SELECT done, done_by FROM reminders WHERE id = ?', [reminder])).toEqual({
      done: 1,
      done_by: u.id,
    });

    await deleteTimelineEntry(phone.ctx, note);
    await converged([phone, laptop]);
    expect(await laptop.db.query('SELECT 1 FROM timeline_entries WHERE id = ?', [note])).toEqual([]);
    await matchesFreshSync(laptop, u);
  });

  it('resumes an initial sync cut off mid-way without losing or duplicating rows', async () => {
    const w = await world(1, [{ 0: 'viewer' }]);
    const [u] = w.users as [User];
    for (let i = 0; i < 30; i++) await ownerContact(w, w.pools[0]!, `Paged ${i}`, `98000001${String(i).padStart(2, '0')}`);

    const db = await freshDb();
    const real = supabaseTransport(u.client, { clientVersion: '0.0.0' });
    let pulls = 0;
    const flaky: SyncTransport = {
      ...real,
      pull: (org, cursor, limit) => {
        if (++pulls > 2) return Promise.reject(new SyncError('offline'));
        return real.pull(org, cursor, limit);
      },
    };
    await expect(new PullEngine({ db, transport: flaky, pageSize: 10 }).sync()).rejects.toThrow(SyncError);
    const partial = (await db.query<{ n: number }>('SELECT count(*) AS n FROM contacts'))[0]?.n ?? 0;
    expect(partial).toBeGreaterThan(0);
    expect(partial).toBeLessThan(30);

    await new PullEngine({ db, transport: real, pageSize: 10 }).sync();
    expect(await db.query('SELECT count(*) AS n FROM contacts')).toEqual([{ n: 30 }]);
    expect(await db.query('SELECT count(*) AS n FROM contact_search')).toEqual([{ n: 30 }]);
    const reference = await freshDb();
    await new PullEngine({ db: reference, transport: real }).sync();
    expect(await snapshot(db)).toEqual(await snapshot(reference));
  });
});
