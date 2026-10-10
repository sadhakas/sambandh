import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LocalDb } from '@/db/local';
import { memoryDriver } from '@/db/local/memory';
import { localTable, migrateLocalSchema, upsertStatement } from '@/db/schema';
import {
  browserNetwork,
  enqueue,
  LiveSync,
  SyncError,
  type ChannelHandlers,
  type ChannelStatus,
  type LiveState,
  type NetworkMonitor,
  type RealtimeSource,
} from '@/sync';

const ORG = '00000000-0000-4000-8000-000000000001';
const P1 = '00000000-0000-4000-8000-0000000000a1';
const P2 = '00000000-0000-4000-8000-0000000000a2';

let seq = 0;
async function localDb(): Promise<LocalDb> {
  const db = await memoryDriver().open(`live-unit-${++seq}`);
  await migrateLocalSchema(db);
  const org = upsertStatement(localTable('orgs')!, {
    id: ORG, name: 'Org', default_country: 'IN', archived: false, created_at: '2026-01-01T00:00:00+00:00',
  });
  await db.run(org.sql, org.params);
  await grant(db, P1);
  return db;
}

const grant = (db: LocalDb, pool: string) =>
  db.run("INSERT INTO my_pool_roles (pool_id, org_id, role, implicit) VALUES (?, ?, 'editor', 0)", [pool, ORG]);

class FakeRealtime implements RealtimeSource {
  readonly open = new Map<string, ChannelHandlers>();
  opened: string[] = [];
  closed: string[] = [];

  channel(topic: string, handlers: ChannelHandlers): () => void {
    this.open.set(topic, handlers);
    this.opened.push(topic);
    return () => {
      this.open.delete(topic);
      this.closed.push(topic);
    };
  }

  status(topic: string, s: ChannelStatus): void {
    this.open.get(topic)?.status(s);
  }

  ping(topic: string): void {
    this.open.get(topic)?.ping({ seq: 1, entity: 'contacts' });
  }

  subscribeAll(): void {
    for (const t of [...this.open.keys()]) this.status(t, 'subscribed');
  }
}

class FakeNetwork implements NetworkMonitor {
  private on = true;
  private readonly listeners = new Set<(online: boolean) => void>();
  online(): boolean {
    return this.on;
  }
  subscribe(l: (online: boolean) => void): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }
  set(online: boolean): void {
    this.on = online;
    for (const l of this.listeners) l(online);
  }
}

interface Rig {
  db: LocalDb;
  live: LiveSync;
  rt: FakeRealtime;
  net: FakeNetwork;
  runs: () => number;
  states: LiveState[];
  fail: (e: unknown) => void;
}

async function rig(opts: { pollMs?: number; online?: boolean } = {}): Promise<Rig> {
  const db = await localDb();
  const rt = new FakeRealtime();
  const net = new FakeNetwork();
  if (opts.online === false) net.set(false);
  let count = 0;
  let failure: unknown = null;
  const live = new LiveSync({
    db,
    run: async () => {
      count++;
      if (failure) throw failure;
    },
    realtime: rt,
    network: net,
    debounceMs: 100,
    pollMs: opts.pollMs ?? 60_000,
    retryMs: (n) => 1_000 * n,
  });
  const states: LiveState[] = [];
  live.subscribe((s) => states.push(s));
  return { db, live, rt, net, runs: () => count, states, fail: (e) => (failure = e) };
}

/** Lets pending promise chains (local db, run) settle without moving the clock. */
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('LiveSync', () => {
  it('syncs on start and subscribes to the org topic and every pool topic it holds a role on', async () => {
    const r = await rig();
    r.live.start();
    await settle();
    expect(r.runs()).toBe(1);
    expect([...r.rt.open.keys()].sort()).toEqual([`org:${ORG}`, `pool:${P1}`]);
    expect(r.live.state.realtime).toBe('connecting');
    r.rt.subscribeAll();
    expect(r.live.state).toMatchObject({ network: 'online', realtime: 'connected', error: null });
    expect(r.live.state.lastSyncAt).not.toBeNull();
    r.live.stop();
  });

  it('pulls after a ping, coalescing a burst of pings into one run', async () => {
    const r = await rig();
    r.live.start();
    await settle();
    r.rt.subscribeAll();
    await vi.advanceTimersByTimeAsync(200);
    const before = r.runs();
    r.rt.ping(`pool:${P1}`);
    r.rt.ping(`pool:${P1}`);
    r.rt.ping(`org:${ORG}`);
    await vi.advanceTimersByTimeAsync(50);
    expect(r.runs()).toBe(before);
    await vi.advanceTimersByTimeAsync(100);
    expect(r.runs()).toBe(before + 1);
    r.live.stop();
  });

  it('follows pool roles gained or lost by a sync', async () => {
    const r = await rig();
    r.live.start();
    await settle();
    await grant(r.db, P2);
    await r.db.run('DELETE FROM my_pool_roles WHERE pool_id = ?', [P1]);
    r.live.request();
    await vi.advanceTimersByTimeAsync(150);
    expect([...r.rt.open.keys()].sort()).toEqual([`org:${ORG}`, `pool:${P2}`]);
    expect(r.rt.closed).toEqual([`pool:${P1}`]);
    r.live.stop();
  });

  it('reopens a failed channel with backoff and catches up once it is subscribed again', async () => {
    const r = await rig();
    r.live.start();
    await settle();
    r.rt.subscribeAll();
    await vi.advanceTimersByTimeAsync(200);
    const before = r.runs();

    r.rt.status(`pool:${P1}`, 'error');
    expect(r.live.state.realtime).toBe('connecting');
    expect(r.rt.open.has(`pool:${P1}`)).toBe(false);
    await vi.advanceTimersByTimeAsync(999);
    expect(r.rt.open.has(`pool:${P1}`)).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(r.rt.open.has(`pool:${P1}`)).toBe(true);

    r.rt.status(`pool:${P1}`, 'closed');
    await vi.advanceTimersByTimeAsync(1_999);
    expect(r.rt.open.has(`pool:${P1}`)).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    r.rt.status(`pool:${P1}`, 'subscribed');
    expect(r.live.state.realtime).toBe('connected');
    await vi.advanceTimersByTimeAsync(150);
    expect(r.runs()).toBe(before + 1);

    // A later failure starts the backoff again from the first step.
    r.rt.status(`pool:${P1}`, 'timed_out');
    await vi.advanceTimersByTimeAsync(1_000);
    expect(r.rt.open.has(`pool:${P1}`)).toBe(true);
    r.live.stop();
  });

  it('goes quiet while the device is offline and reconnects, retries the queue and syncs when it is back', async () => {
    const r = await rig();
    r.live.start();
    await settle();
    r.rt.subscribeAll();
    await r.db.transaction((tx) =>
      enqueue(tx, { org_id: ORG, type: 'update_contact', args: {}, contact_id: null, effects: [] }),
    );
    await r.db.run("UPDATE outbox SET attempts = 3, next_attempt_at = '2999-01-01T00:00:00.000Z'");

    r.net.set(false);
    expect(r.live.state.network).toBe('offline');
    expect(r.live.state.realtime).toBe('disconnected');
    expect(r.rt.open.size).toBe(0);
    const before = r.runs();
    r.live.request();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(r.runs()).toBe(before);

    r.net.set(true);
    await vi.advanceTimersByTimeAsync(150);
    expect(r.runs()).toBe(before + 1);
    expect(r.live.state.network).toBe('online');
    expect([...r.rt.open.keys()].sort()).toEqual([`org:${ORG}`, `pool:${P1}`]);
    expect(await r.db.query('SELECT next_attempt_at, attempts FROM outbox')).toEqual([
      { next_attempt_at: null, attempts: 3 },
    ]);
    r.live.stop();
  });

  it('starts offline without syncing and syncs as soon as the network appears', async () => {
    const r = await rig({ online: false });
    r.live.start();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(r.runs()).toBe(0);
    expect(r.live.state).toMatchObject({ network: 'offline', realtime: 'disconnected' });
    r.net.set(true);
    await vi.advanceTimersByTimeAsync(150);
    expect(r.runs()).toBe(1);
    r.live.stop();
  });

  it('treats an unreachable server as offline and retries with backoff until it answers', async () => {
    const r = await rig();
    r.fail(new SyncError('offline'));
    r.live.start();
    await settle();
    expect(r.runs()).toBe(1);
    expect(r.live.state).toMatchObject({ network: 'offline', error: 'offline' });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(r.runs()).toBe(2);
    await vi.advanceTimersByTimeAsync(1_999);
    expect(r.runs()).toBe(2);
    r.fail(null);
    await vi.advanceTimersByTimeAsync(1);
    expect(r.runs()).toBe(3);
    expect(r.live.state).toMatchObject({ network: 'online', error: null });
    r.live.stop();
  });

  it('stops retrying when the client is too old and keeps the error for the version gate', async () => {
    const r = await rig();
    r.fail(new SyncError('client_too_old'));
    r.live.start();
    await settle();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(r.runs()).toBe(1);
    expect(r.live.state.error).toBe('client_too_old');
    r.live.stop();
  });

  it('polls on an interval for changes that are never broadcast (reminders, access loss)', async () => {
    const r = await rig({ pollMs: 30_000 });
    r.live.start();
    await settle();
    await vi.advanceTimersByTimeAsync(29_999);
    expect(r.runs()).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(r.runs()).toBe(2);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(r.runs()).toBe(3);
    r.live.stop();
  });

  it('runs again when a deferred push becomes due', async () => {
    const r = await rig();
    r.live.start();
    await settle();
    await r.db.transaction((tx) =>
      enqueue(tx, { org_id: ORG, type: 'update_contact', args: {}, contact_id: null, effects: [] }),
    );
    await r.db.run('UPDATE outbox SET next_attempt_at = ?', [new Date(Date.now() + 5_000).toISOString()]);
    r.live.request();
    await vi.advanceTimersByTimeAsync(150);
    const before = r.runs();
    await vi.advanceTimersByTimeAsync(4_800);
    expect(r.runs()).toBe(before);
    await vi.advanceTimersByTimeAsync(100);
    expect(r.runs()).toBe(before + 1);
    r.live.stop();
  });

  it('runs on foreground and stops cleanly', async () => {
    const r = await rig();
    r.live.start();
    await settle();
    r.live.resume();
    await vi.advanceTimersByTimeAsync(150);
    expect(r.runs()).toBe(2);
    r.live.stop();
    expect(r.rt.open.size).toBe(0);
    r.live.request();
    r.net.set(false);
    r.net.set(true);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(r.runs()).toBe(2);
  });
});

describe('browserNetwork', () => {
  it('reads navigator.onLine and reports online and offline events until unsubscribed', () => {
    const target = Object.assign(new EventTarget(), { navigator: { onLine: false } }) as unknown as Window;
    const net = browserNetwork(target);
    expect(net.online()).toBe(false);
    const seen: boolean[] = [];
    const stop = net.subscribe((o) => seen.push(o));
    target.dispatchEvent(new Event('online'));
    target.dispatchEvent(new Event('offline'));
    stop();
    target.dispatchEvent(new Event('online'));
    expect(seen).toEqual([true, false]);
  });
});
