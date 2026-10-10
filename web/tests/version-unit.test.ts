import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryKv } from '@/auth/kv';
import { migrate, type LocalDb } from '@/db/local';
import { memoryDriver } from '@/db/local/memory';
import { LOCAL_MIGRATIONS, migrateLocalSchema } from '@/db/schema';
import { config } from '@/lib/env';
import {
  enqueue,
  LiveSync,
  PushEngine,
  SyncError,
  upgradeOutbox,
  type NetworkMonitor,
  type OutboxUpgrade,
  type PushItem,
  type PushTransport,
  type RealtimeSource,
} from '@/sync';
import {
  ServiceWorkerUpdates,
  VersionGate,
  parseVersionVerdict,
  watchVersion,
  type ForegroundTarget,
  type SwRegistrar,
  type VersionVerdict,
} from '@/version';

const ORG = '00000000-0000-4000-8000-000000000001';

const ok: VersionVerdict = { ok: true, required: [], minWebVersion: '0.0.0', minProtocol: 1, maxProtocol: 1 };
const tooOld: VersionVerdict = { ok: false, required: ['web'], minWebVersion: '9.0.0', minProtocol: 1, maxProtocol: 1 };

let seq = 0;
async function localDb(): Promise<LocalDb> {
  const db = await memoryDriver().open(`version-unit-${++seq}`);
  await migrateLocalSchema(db);
  return db;
}

const note = (body: string) => ({
  org_id: ORG,
  type: 'add_note',
  args: { p_id: `n-${body}`, p_contact_id: 'c1', p_body: body },
  contact_id: 'c1',
  effects: [],
});

describe('build version', () => {
  it('comes from the web package version', () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
    expect(config.appVersion()).toBe(pkg.version);
    expect(config.appVersion()).toMatch(/^\d+\.\d+\.\d+$/);
  });
});

describe('parseVersionVerdict', () => {
  it('reads the check_version answer', () => {
    expect(
      parseVersionVerdict({
        ok: false,
        update_required: ['web', 'protocol'],
        min_web_version: '1.2.0',
        min_native_version: '0.0.0',
        min_protocol_version: 2,
        max_protocol_version: 3,
      }),
    ).toEqual({ ok: false, required: ['web', 'protocol'], minWebVersion: '1.2.0', minProtocol: 2, maxProtocol: 3 });
  });

  it('refuses a malformed answer', () => {
    expect(() => parseVersionVerdict({ ok: 'yes' })).toThrow(SyncError);
    expect(() => parseVersionVerdict(null)).toThrow(SyncError);
  });
});

describe('VersionGate', () => {
  it('is unknown until checked and lets sync run meanwhile (the server still enforces)', () => {
    const gate = new VersionGate({ appVersion: '1.0.0', check: async () => ok, store: memoryKv() });
    expect(gate.state.status).toBe('unknown');
    expect(gate.blocked()).toBe(false);
  });

  it('blocks on update_required and unblocks when a later check passes', async () => {
    let verdict = tooOld;
    const store = memoryKv();
    const gate = new VersionGate({ appVersion: '1.0.0', check: async () => verdict, store });
    const seen: string[] = [];
    gate.subscribe((s) => seen.push(s.status));

    await gate.check();
    expect(gate.state).toMatchObject({ status: 'update_required', required: ['web'], minWebVersion: '9.0.0' });
    expect(gate.blocked()).toBe(true);

    verdict = ok;
    await gate.check();
    expect(gate.state.status).toBe('ok');
    expect(gate.blocked()).toBe(false);
    expect(seen).toEqual(['update_required', 'ok']);
    expect(store.keys()).toEqual([]);
  });

  it('stays blocked across a restart of the same build, even offline', async () => {
    const store = memoryKv();
    await new VersionGate({ appVersion: '1.0.0', check: async () => tooOld, store }).check();

    const offline = async (): Promise<VersionVerdict> => {
      throw new SyncError('offline');
    };
    const again = new VersionGate({ appVersion: '1.0.0', check: offline, store });
    expect(again.blocked()).toBe(true);
    await again.check();
    expect(again.blocked()).toBe(true);
    expect(again.state.required).toEqual(['web']);
  });

  it('does not carry a block over to a new build', async () => {
    const store = memoryKv();
    await new VersionGate({ appVersion: '1.0.0', check: async () => tooOld, store }).check();
    const updated = new VersionGate({ appVersion: '9.0.0', check: async () => ok, store });
    expect(updated.blocked()).toBe(false);
    await updated.check();
    expect(updated.state.status).toBe('ok');
  });

  it('keeps its state when the check cannot reach the server', async () => {
    let fail = false;
    const gate = new VersionGate({
      appVersion: '1.0.0',
      check: async () => {
        if (fail) throw new SyncError('offline');
        return ok;
      },
      store: memoryKv(),
    });
    await gate.check();
    fail = true;
    await expect(gate.check()).resolves.toMatchObject({ status: 'ok' });
  });

  it('blocks when sync is refused as too old or for its protocol, and persists that', () => {
    const store = memoryKv();
    const gate = new VersionGate({ appVersion: '1.0.0', check: async () => ok, store });
    gate.report('offline');
    gate.report('server');
    expect(gate.blocked()).toBe(false);
    gate.report('client_too_old');
    expect(gate.state).toMatchObject({ status: 'update_required', required: ['web'] });
    gate.report('unsupported_protocol');
    expect(gate.state.required).toEqual(['web', 'protocol']);
    expect(new VersionGate({ appVersion: '1.0.0', check: async () => ok, store }).blocked()).toBe(true);
  });

  it('coalesces concurrent checks into one call', async () => {
    const check = vi.fn(async () => ok);
    const gate = new VersionGate({ appVersion: '1.0.0', check, store: memoryKv() });
    await Promise.all([gate.check(), gate.check(), gate.check()]);
    expect(check).toHaveBeenCalledTimes(1);
  });
});

class FakeRegistrar {
  needRefresh: (() => void) | null = null;
  updates = 0;
  reloads: boolean[] = [];
  readonly register: SwRegistrar = (h) => {
    this.needRefresh = h.onNeedRefresh;
    h.onRegistered({
      update: async () => {
        this.updates++;
      },
    });
    return async (reload) => {
      this.reloads.push(reload ?? false);
    };
  };
}

describe('ServiceWorkerUpdates', () => {
  it('reports a waiting build and applies it with a reload', async () => {
    const reg = new FakeRegistrar();
    const sw = new ServiceWorkerUpdates(reg.register);
    const seen: boolean[] = [];
    sw.subscribe((s) => seen.push(s.available));
    expect(sw.state.available).toBe(false);
    reg.needRefresh?.();
    expect(sw.state.available).toBe(true);
    await sw.apply();
    expect(reg.reloads).toEqual([true]);
    expect(seen).toEqual([true]);
  });

  it('asks the registration for a new build on check and ignores failures', async () => {
    const reg = new FakeRegistrar();
    const sw = new ServiceWorkerUpdates(reg.register);
    await sw.check();
    await sw.check();
    expect(reg.updates).toBe(2);

    const failing = new ServiceWorkerUpdates((h) => {
      h.onRegistered({ update: () => Promise.reject(new Error('network')) });
      return async () => undefined;
    });
    await expect(failing.check()).resolves.toBeUndefined();
  });

  it('does nothing without a registration (no service worker support)', async () => {
    const sw = new ServiceWorkerUpdates((h) => {
      h.onRegistered(undefined);
      return async () => undefined;
    });
    await expect(sw.check()).resolves.toBeUndefined();
  });
});

class FakeDocument implements ForegroundTarget {
  visibilityState: DocumentVisibilityState = 'visible';
  private readonly listeners = new Set<() => void>();
  addEventListener(_type: 'visibilitychange', l: () => void): void {
    this.listeners.add(l);
  }
  removeEventListener(_type: 'visibilitychange', l: () => void): void {
    this.listeners.delete(l);
  }
  show(state: DocumentVisibilityState): void {
    this.visibilityState = state;
    for (const l of this.listeners) l();
  }
}

describe('watchVersion', () => {
  it('checks the version and the service worker at start and on every foreground', async () => {
    const check = vi.fn(async () => ok);
    const gate = new VersionGate({ appVersion: '1.0.0', check, store: memoryKv() });
    const reg = new FakeRegistrar();
    const sw = new ServiceWorkerUpdates(reg.register);
    const doc = new FakeDocument();

    const stop = watchVersion({ gate, sw, target: doc });
    await vi.waitFor(() => expect(check).toHaveBeenCalledTimes(1));
    expect(reg.updates).toBe(1);
    // A foreground during a running check joins it; let the start check finish first.
    await new Promise((r) => setTimeout(r, 0));

    doc.show('hidden');
    doc.show('visible');
    await vi.waitFor(() => expect(check).toHaveBeenCalledTimes(2));
    expect(reg.updates).toBe(2);

    stop();
    doc.show('hidden');
    doc.show('visible');
    await Promise.resolve();
    expect(check).toHaveBeenCalledTimes(2);
  });

  it('looks for the new build as soon as an update is required', async () => {
    const gate = new VersionGate({ appVersion: '1.0.0', check: async () => ok, store: memoryKv() });
    const reg = new FakeRegistrar();
    const sw = new ServiceWorkerUpdates(reg.register);
    const stop = watchVersion({ gate, sw, target: new FakeDocument() });
    await vi.waitFor(() => expect(reg.updates).toBe(1));
    gate.report('client_too_old');
    await vi.waitFor(() => expect(reg.updates).toBe(2));
    stop();
  });
});

class NoRealtime implements RealtimeSource {
  channel(): () => void {
    return () => undefined;
  }
}
const online: NetworkMonitor = { online: () => true, subscribe: () => () => undefined };

describe('LiveSync with a version gate', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('does not sync while the gate blocks and catches up once it opens', async () => {
    const db = await localDb();
    let verdict = tooOld;
    const gate = new VersionGate({ appVersion: '1.0.0', check: async () => verdict, store: memoryKv() });
    await gate.check();
    const run = vi.fn(async () => undefined);
    const live = new LiveSync({ db, run, realtime: new NoRealtime(), network: online, gate });

    live.start();
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    live.request();
    live.resume();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(run).not.toHaveBeenCalled();
    expect(live.state.updateRequired).toBe(true);

    verdict = ok;
    await gate.check();
    await vi.advanceTimersByTimeAsync(10);
    expect(run).toHaveBeenCalledTimes(1);
    expect(live.state.updateRequired).toBe(false);
    live.stop();
  });

  it('closes the gate when sync is refused as too old and keeps the queue', async () => {
    const db = await localDb();
    await db.transaction((tx) => enqueue(tx, note('kept')));
    const gate = new VersionGate({ appVersion: '1.0.0', check: async () => ok, store: memoryKv() });
    const transport: PushTransport = {
      push: async () => {
        throw new SyncError('client_too_old');
      },
    };
    const push = new PushEngine({ db, transport });
    const run = vi.fn(() => push.push());
    const live = new LiveSync({ db, run, realtime: new NoRealtime(), network: online, gate });

    live.start();
    await vi.advanceTimersByTimeAsync(10);
    expect(run).toHaveBeenCalledTimes(1);
    expect(gate.state).toMatchObject({ status: 'update_required', required: ['web'] });
    expect(live.state).toMatchObject({ updateRequired: true, error: 'client_too_old' });
    expect(await db.query('SELECT type, attempts FROM outbox')).toEqual([{ type: 'add_note', attempts: 0 }]);

    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(run).toHaveBeenCalledTimes(1);
    live.stop();
  });
});

class Recording implements PushTransport {
  batches: PushItem[][] = [];
  async push(_org: string, batch: readonly PushItem[]) {
    this.batches.push([...batch]);
    return batch.map((m) => ({ id: m.id, status: 'applied' as const, reason: null, replayed: false }));
  }
}

describe('queued edits across a sync protocol upgrade (§9.2)', () => {
  const renameNote: OutboxUpgrade = {
    from: 1,
    upgrade: (m) => (m.type === 'add_note' ? { type: 'add_note_v2', args: { ...m.args, p_format: 'plain' } } : m),
  };

  it('stamps new mutations with the protocol of this build', async () => {
    const db = await localDb();
    await db.transaction((tx) => enqueue(tx, note('a')));
    expect(await db.query('SELECT protocol FROM outbox')).toEqual([{ protocol: 1 }]);
  });

  it('migrates queued mutations step by step before pushing, keeping order and ids', async () => {
    const db = await localDb();
    const ids: string[] = [];
    for (const b of ['a', 'b']) ids.push(await db.transaction((tx) => enqueue(tx, note(b))));
    await db.transaction((tx) =>
      enqueue(tx, { org_id: ORG, type: 'add_contact_tag', args: { p_contact_id: 'c1', p_tag: 'x' }, contact_id: 'c1', effects: [] }),
    );
    const toThree: OutboxUpgrade = { from: 2, upgrade: (m) => ({ ...m, args: { ...m.args, p_v3: true } }) };
    const transport = new Recording();
    const push = new PushEngine({ db, transport, protocol: 3, upgrades: [toThree, renameNote] });

    expect(await push.push()).toMatchObject({ applied: 3, rejected: 0 });
    expect(transport.batches).toHaveLength(1);
    expect(transport.batches[0]!.map((m) => [m.type, m.args])).toEqual([
      ['add_note_v2', { p_id: 'n-a', p_contact_id: 'c1', p_body: 'a', p_format: 'plain', p_v3: true }],
      ['add_note_v2', { p_id: 'n-b', p_contact_id: 'c1', p_body: 'b', p_format: 'plain', p_v3: true }],
      ['add_contact_tag', { p_contact_id: 'c1', p_tag: 'x', p_v3: true }],
    ]);
    expect(transport.batches[0]!.slice(0, 2).map((m) => m.id)).toEqual(ids);
  });

  it('upgrades in place and is a no-op once current', async () => {
    const db = await localDb();
    await db.transaction((tx) => enqueue(tx, note('a')));
    expect(await upgradeOutbox(db, 2, [renameNote])).toBe(1);
    expect(await upgradeOutbox(db, 2, [renameNote])).toBe(0);
    expect(await db.query('SELECT type, protocol FROM outbox')).toEqual([{ type: 'add_note_v2', protocol: 2 }]);
  });

  it('never discards a mutation it cannot upgrade: the push fails and the queue stays', async () => {
    const db = await localDb();
    await db.transaction((tx) => enqueue(tx, note('a')));
    const transport = new Recording();
    const push = new PushEngine({ db, transport, protocol: 2, upgrades: [] });
    await expect(push.push()).rejects.toThrow(/no outbox upgrade from protocol 1/);
    expect(transport.batches).toEqual([]);
    expect(await db.query('SELECT type, protocol FROM outbox')).toEqual([{ type: 'add_note', protocol: 1 }]);
  });
});

describe('queued edits across local schema upgrades (§9.2, §9.3)', () => {
  it('keeps a v1 outbox through every migration and pushes it unchanged', async () => {
    const driver = memoryDriver();
    const db = await driver.open('version-unit-v1-outbox');
    await migrate(db, LOCAL_MIGRATIONS.slice(0, 1));
    await db.run(
      `INSERT INTO outbox (id, org_id, type, args, contact_id, created_at, attempts, next_attempt_at, last_error)
       VALUES ('m1', ?, 'update_contact', '{"p_contact_id":"c1","p_full_name":"Asha"}', 'c1', '2026-01-01T00:00:00Z', 2, NULL, 'offline'),
              ('m2', ?, 'add_contact_tag', '{"p_contact_id":"c1","p_tag":"donor"}', 'c1', '2026-01-01T00:00:01Z', 0, NULL, NULL)`,
      [ORG, ORG],
    );

    expect(await migrateLocalSchema(db)).toBe(LOCAL_MIGRATIONS.length);
    expect(await db.query('SELECT id, type, attempts, last_error, effects, protocol FROM outbox ORDER BY ord')).toEqual([
      { id: 'm1', type: 'update_contact', attempts: 2, last_error: 'offline', effects: '[]', protocol: 1 },
      { id: 'm2', type: 'add_contact_tag', attempts: 0, last_error: null, effects: '[]', protocol: 1 },
    ]);

    const transport = new Recording();
    expect(await new PushEngine({ db, transport }).push()).toMatchObject({ applied: 2 });
    expect(transport.batches[0]).toEqual([
      { id: 'm1', type: 'update_contact', args: { p_contact_id: 'c1', p_full_name: 'Asha' } },
      { id: 'm2', type: 'add_contact_tag', args: { p_contact_id: 'c1', p_tag: 'donor' } },
    ]);
    expect(await db.query('SELECT count(*) AS n FROM outbox')).toEqual([{ n: 0 }]);
  });

  it('keeps a v3 outbox with its effects, bases and row links', async () => {
    const driver = memoryDriver();
    const db = await driver.open('version-unit-v3-outbox');
    await migrate(db, LOCAL_MIGRATIONS.slice(0, 3));
    await db.run(
      `INSERT INTO outbox (id, org_id, type, args, contact_id, created_at, effects)
       VALUES ('m1', ?, 'update_contact', '{"p_contact_id":"c1","p_address":"New"}', 'c1', '2026-01-01T00:00:00Z',
               '[{"table":"contacts","key":["c1"],"op":"patch","values":{"address":"New"}}]')`,
      [ORG],
    );
    await db.run(`INSERT INTO outbox_rows (mutation_id, tbl, key) VALUES ('m1', 'contacts', '["c1"]')`);
    await db.run(`INSERT INTO outbox_base (tbl, key, row) VALUES ('contacts', '["c1"]', '{"id":"c1","address":"Old"}')`);

    await migrateLocalSchema(db);
    expect(await db.query('SELECT id, effects, protocol FROM outbox')).toEqual([
      {
        id: 'm1',
        effects: '[{"table":"contacts","key":["c1"],"op":"patch","values":{"address":"New"}}]',
        protocol: 1,
      },
    ]);
    expect(await db.query('SELECT mutation_id, tbl, key FROM outbox_rows')).toEqual([
      { mutation_id: 'm1', tbl: 'contacts', key: '["c1"]' },
    ]);
    expect(await db.query('SELECT row FROM outbox_base')).toEqual([{ row: '{"id":"c1","address":"Old"}' }]);
  });
});
