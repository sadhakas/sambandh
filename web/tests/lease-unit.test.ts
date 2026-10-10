import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountManager, memoryKv, type KvStore } from '@/auth';
import { writeRegistry } from '@/auth/registry';
import type { LocalDbDriver } from '@/db/local';
import { memoryDriver } from '@/db/local/memory';
import { migrateLocalSchema } from '@/db/schema';
import { AccountLease, LEASE_MS, LeaseGuard } from '@/lease';
import { LiveSync, alwaysOnline, type RealtimeSource } from '@/sync';
import type { ForegroundTarget } from '@/version';

const A = 'a0000000-0000-4000-8000-000000000001';
const B = 'b0000000-0000-4000-8000-000000000002';
const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.parse('2026-01-01T00:00:00Z');

function clock(start = T0) {
  let t = start;
  return { now: () => t, advance: (ms: number) => (t += ms), at: (ms: number) => new Date(start + ms) };
}

describe('AccountLease', () => {
  it('expires exactly 14 days after the last sync, per account', () => {
    const c = clock();
    const lease = new AccountLease({ store: memoryKv(), now: c.now });
    expect(LEASE_MS).toBe(14 * DAY);
    expect(lease.state(A)).toBeNull();
    expect(lease.expired(A)).toBe(false);
    lease.begin(A);
    c.advance(3 * DAY);
    lease.begin(B);
    lease.begin(A);
    expect(lease.state(A)).toEqual({
      lastSyncAt: new Date(T0).toISOString(),
      expiresAt: new Date(T0 + LEASE_MS).toISOString(),
      locked: false,
    });
    c.advance(11 * DAY - 1);
    expect(lease.expired(A)).toBe(false);
    c.advance(1);
    expect(lease.expired(A)).toBe(true);
    expect(lease.expired(B)).toBe(false);
  });

  it('is renewed by a completed sync and kept across restarts', () => {
    const c = clock();
    const store = memoryKv();
    const lease = new AccountLease({ store, now: c.now });
    lease.begin(A);
    c.advance(13 * DAY);
    lease.synced(A, c.at(13 * DAY));
    lease.synced(A, c.at(12 * DAY));
    c.advance(13 * DAY);
    const restarted = new AccountLease({ store, now: c.now });
    expect(restarted.state(A)?.lastSyncAt).toBe(c.at(13 * DAY).toISOString());
    expect(restarted.expired(A)).toBe(false);
    c.advance(DAY);
    expect(restarted.expired(A)).toBe(true);
  });

  it('does not let a sync renew a lease that has already run out; the data is wiped first', () => {
    const c = clock();
    const lease = new AccountLease({ store: memoryKv(), now: c.now });
    lease.begin(A);
    c.advance(15 * DAY);
    lease.synced(A, c.at(15 * DAY));
    expect(lease.expired(A)).toBe(true);
  });

  it('unlocks only after the wipe and a sync started after the lock', () => {
    const c = clock();
    const store = memoryKv();
    const lease = new AccountLease({ store, now: c.now });
    lease.begin(A);
    c.advance(14 * DAY);
    const before = c.at(14 * DAY - 1);
    lease.lock(A);
    expect(lease.state(A)?.locked).toBe(true);
    expect(lease.expired(A)).toBe(false);
    expect(lease.expiresAt(A)).toBeNull();
    expect(lease.needsWipe(A)).toBe(true);

    c.advance(1);
    lease.synced(A, c.at(14 * DAY + 1));
    expect(lease.state(A)?.locked).toBe(true);

    lease.wiped(A);
    expect(new AccountLease({ store, now: c.now }).needsWipe(A)).toBe(false);
    lease.synced(A, before);
    expect(lease.state(A)?.locked).toBe(true);

    lease.synced(A, c.at(14 * DAY + 1));
    expect(lease.state(A)).toMatchObject({ locked: false, lastSyncAt: c.at(14 * DAY + 1).toISOString() });
    expect(lease.needsWipe(A)).toBe(false);
  });

  it('notifies listeners of changes', () => {
    const lease = new AccountLease({ store: memoryKv(), now: clock().now });
    const seen: string[] = [];
    lease.subscribe((id) => seen.push(id));
    lease.begin(A);
    lease.begin(A);
    lease.lock(B);
    lease.synced(B, new Date(T0));
    expect(seen).toEqual([A, B]);
  });
});

interface Device {
  store: KvStore;
  driver: LocalDbDriver;
  manager: AccountManager;
}

function device(): Device {
  const store = memoryKv();
  writeRegistry(store, { accounts: [{ id: A, email: 'a@x.test' }, { id: B, email: 'b@x.test' }], activeId: A });
  store.setItem(`sambandh.session.${A}.auth`, 'session-a');
  const driver = memoryDriver();
  return { store, driver, manager: managerOn(store, driver) };
}

function managerOn(store: KvStore, driver: LocalDbDriver): AccountManager {
  return new AccountManager({
    store,
    driver,
    createClient: () => {
      throw new Error('no network in this test');
    },
  });
}

async function seed(d: Device, id: string, value: string) {
  const db = await d.manager.db(id);
  await db.run("INSERT INTO kv (key, value) VALUES ('probe', ?)", [value]);
}

async function probe(d: Device, id: string) {
  const db = await d.manager.db(id);
  return (await db.query<{ value: string }>("SELECT value FROM kv WHERE key = 'probe'"))[0]?.value ?? null;
}

describe('LeaseGuard', () => {
  it('locks and wipes only the expired account, keeping it signed in, and only once', async () => {
    const d = device();
    const c = clock();
    const lease = new AccountLease({ store: d.store, now: c.now });
    const wipe = vi.fn((id: string) => d.manager.reset(id));
    const guard = new LeaseGuard({ lease, accounts: () => d.manager.accounts().map((a) => a.id), wipe });
    await seed(d, A, 'data-a');
    await seed(d, B, 'data-b');
    expect(await guard.check()).toEqual([]);

    c.advance(10 * DAY);
    lease.synced(B, c.at(10 * DAY));
    c.advance(4 * DAY);
    expect(await guard.check()).toEqual([A]);
    expect(wipe).toHaveBeenCalledTimes(1);
    expect(lease.state(A)?.locked).toBe(true);
    expect(lease.state(B)?.locked).toBe(false);
    expect(await probe(d, A)).toBeNull();
    expect(await probe(d, B)).toBe('data-b');
    expect(d.manager.accounts().map((a) => a.id)).toEqual([A, B]);
    expect(d.store.getItem(`sambandh.session.${A}.auth`)).toBe('session-a');
    const tables = await (await d.manager.db(A)).query("SELECT name FROM sqlite_master WHERE name = 'contacts'");
    expect(tables).toHaveLength(1);

    await d.manager.close();
    const after = managerOn(d.store, d.driver);
    const restarted = new LeaseGuard({
      lease: new AccountLease({ store: d.store, now: c.now }),
      accounts: () => after.accounts().map((a) => a.id),
      wipe,
    });
    expect(await restarted.check()).toEqual([]);
    expect(wipe).toHaveBeenCalledTimes(1);
    await after.close();
  });

  it('redoes a wipe that failed or was interrupted, and still handles the other accounts', async () => {
    const d = device();
    const c = clock();
    const lease = new AccountLease({ store: d.store, now: c.now });
    await seed(d, A, 'data-a');
    await seed(d, B, 'data-b');
    let fail = true;
    const guard = new LeaseGuard({
      lease,
      accounts: () => [A, B],
      wipe: async (id) => {
        if (id === A && fail) throw new Error('disk busy');
        await d.manager.reset(id);
      },
    });
    await guard.check();
    c.advance(14 * DAY);
    await expect(guard.check()).rejects.toThrow('disk busy');
    expect(lease.state(A)?.locked).toBe(true);
    expect(lease.needsWipe(A)).toBe(true);
    expect(lease.needsWipe(B)).toBe(false);
    expect(await probe(d, B)).toBeNull();

    lease.synced(A, c.at(14 * DAY + 1));
    expect(lease.state(A)?.locked).toBe(true);
    fail = false;
    expect(await guard.check()).toEqual([A]);
    expect(await probe(d, A)).toBeNull();
    await d.manager.close();
  });

  it('forgets the lease when the account is signed out or purged', async () => {
    const d = device();
    const lease = new AccountLease({ store: d.store, now: clock().now });
    lease.begin(A);
    lease.begin(B);
    await d.manager.purge(A);
    expect(lease.state(A)).toBeNull();
    expect(lease.state(B)).not.toBeNull();
    await d.manager.close();
  });

  describe('while started (fake clock)', () => {
    beforeEach(() => {
      vi.useFakeTimers();
      vi.setSystemTime(T0);
    });
    afterEach(() => vi.useRealTimers());

    function foreground(): ForegroundTarget & { fire(state: DocumentVisibilityState): void } {
      let listener: (() => void) | null = null;
      const t = {
        visibilityState: 'visible' as DocumentVisibilityState,
        addEventListener: (_: 'visibilitychange', l: () => void) => (listener = l),
        removeEventListener: () => (listener = null),
        fire(state: DocumentVisibilityState) {
          t.visibilityState = state;
          listener?.();
        },
      };
      return t;
    }

    it('locks at the moment the lease runs out while the app stays open, re-arming after a renewal', async () => {
      const lease = new AccountLease({ store: memoryKv() });
      const wiped: string[] = [];
      const guard = new LeaseGuard({ lease, accounts: () => [A, B], wipe: async (id) => void wiped.push(id) });
      guard.start();
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(5 * DAY);
      lease.synced(B, new Date());
      await vi.advanceTimersByTimeAsync(9 * DAY - 1);
      expect(wiped).toEqual([]);
      await vi.advanceTimersByTimeAsync(1);
      expect(wiped).toEqual([A]);
      expect(lease.state(A)?.locked).toBe(true);
      await vi.advanceTimersByTimeAsync(5 * DAY - 1);
      expect(wiped).toEqual([A]);
      await vi.advanceTimersByTimeAsync(1);
      expect(wiped).toEqual([A, B]);
      guard.stop();
    });

    it('checks on every foreground and stops checking when stopped', async () => {
      const lease = new AccountLease({ store: memoryKv() });
      const target = foreground();
      const wiped: string[] = [];
      const guard = new LeaseGuard({ lease, accounts: () => [A], wipe: async (id) => void wiped.push(id), target });
      guard.start();
      await vi.advanceTimersByTimeAsync(0);
      guard.stop();
      vi.setSystemTime(T0 + 20 * DAY);
      target.fire('visible');
      await vi.advanceTimersByTimeAsync(0);
      expect(wiped).toEqual([]);

      guard.start();
      await vi.advanceTimersByTimeAsync(0);
      expect(wiped).toEqual([A]);
      lease.synced(A, new Date());
      vi.setSystemTime(Date.now() + 15 * DAY);
      target.fire('hidden');
      await vi.advanceTimersByTimeAsync(0);
      expect(lease.state(A)?.locked).toBe(false);
      target.fire('visible');
      await vi.advanceTimersByTimeAsync(0);
      expect(wiped).toEqual([A, A]);
      guard.stop();
    });
  });
});

describe('LiveSync lease hook', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('reports each completed sync with its start time, and no failed one', async () => {
    const db = await memoryDriver().open('lease-live');
    await migrateLocalSchema(db);
    const realtime: RealtimeSource = { channel: () => () => undefined };
    let fail = false;
    const synced: Date[] = [];
    const live = new LiveSync({
      db,
      realtime,
      network: alwaysOnline,
      debounceMs: 10,
      retryMs: () => 1_000,
      onSynced: (at) => synced.push(at),
      run: async () => {
        vi.setSystemTime(Date.now() + 500);
        if (fail) throw new Error('down');
      },
    });
    const t = Date.now();
    live.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(synced.map((d) => d.getTime())).toEqual([t]);
    expect(Date.parse(live.state.lastSyncAt ?? '')).toBe(t + 500);
    fail = true;
    live.request();
    await vi.advanceTimersByTimeAsync(20);
    expect(synced).toHaveLength(1);
    expect(live.state.error).toBe('server');
    live.stop();
    await db.close();
  });
});
