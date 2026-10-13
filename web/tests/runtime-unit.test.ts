import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AppRuntime,
  Notices,
  loadOrgs,
  noTabLock,
  readSelection,
  actionErrorText,
  adminErrorText,
  inviteRefusalText,
  markErrorText,
  photoErrorText,
  readFormGroups,
  saveErrorText,
  rejectedText,
  resolveSelection,
  roleLabel,
  writeSelection,
  type AccountSession,
  type SessionSync,
  type TabLock,
} from '@/runtime';
import { AdminError, type AdminApi } from '@/admin';
import { AccountManager, authClientFactory, memoryKv, type KvStore } from '@/auth';
import { writeRegistry } from '@/auth/registry';
import type { LocalDb, LocalDbDriver } from '@/db/local';
import { memoryDriver } from '@/db/local/memory';
import { migrateLocalSchema } from '@/db/schema';
import { AccountLease, LEASE_MS } from '@/lease';
import { MutationError } from '@/mutations';
import type { PlatformApi } from '@/platform';
import { readGlobalAdmin } from '@/runtime/globalAdmin';
import { SyncError, type LiveState, type PullEvent, type PushEvent } from '@/sync';
import { VersionGate, type BuildUpdates, type ForegroundTarget, type UpdatesState } from '@/version';
import type { InstallPrompt } from '@/pwa';
import type { DevicePush } from '@/push';
import type { ReminderNotifications } from '@/notify';
import { AppLock } from '@/applock';

const A = 'a0000000-0000-4000-8000-000000000001';
const B = 'b0000000-0000-4000-8000-000000000002';
const ORG1 = '01000000-0000-4000-8000-000000000001';
const ORG2 = '02000000-0000-4000-8000-000000000002';
const P1 = 'p1000000-0000-4000-8000-000000000001';
const P2 = 'p2000000-0000-4000-8000-000000000002';
const P3 = 'p3000000-0000-4000-8000-000000000003';
const P4 = 'p4000000-0000-4000-8000-000000000004';
const T0 = Date.parse('2026-01-01T00:00:00Z');

async function freshDb(): Promise<LocalDb> {
  const db = await memoryDriver().open('app-unit');
  await migrateLocalSchema(db);
  return db;
}

async function seedOrgs(db: LocalDb, userId = A): Promise<void> {
  await db.batch([
    { sql: "INSERT INTO orgs (id, name, created_at) VALUES (?, 'Zeta', 'x'), (?, 'alpha', 'x')", params: [ORG1, ORG2] },
    {
      sql: "INSERT INTO org_members (org_id, user_id, role, created_at) VALUES (?, ?, 'admin', 'x'), (?, ?, 'member', 'x')",
      params: [ORG1, userId, ORG2, userId],
    },
    {
      sql: `INSERT INTO pools (id, org_id, name, description, color, archived, created_at) VALUES
        (?, ?, 'North', '', '#f00', 0, 'x'), (?, ?, 'archived one', '', '#0f0', 1, 'x'),
        (?, ?, 'Field', '', '#00f', 0, 'x'), (?, ?, 'Office', '', '#000', 0, 'x')`,
      params: [P1, ORG1, P2, ORG1, P3, ORG2, P4, ORG2],
    },
    {
      sql: `INSERT INTO my_pool_roles (pool_id, org_id, role, implicit) VALUES
        (?, ?, 'admin', 1), (?, ?, 'admin', 1), (?, ?, 'editor', 0), (?, ?, 'viewer', 0)`,
      params: [P1, ORG1, P2, ORG1, P3, ORG2, P4, ORG2],
    },
  ]);
}

describe('orgs and pools', () => {
  it('labels an implicit role "admin (org)" and an explicit one by its name', () => {
    expect(roleLabel('admin', true)).toBe('admin (org)');
    expect(roleLabel('admin', false)).toBe('admin');
    expect(roleLabel('viewer', false)).toBe('viewer');
  });

  it('lists the orgs by name with the pools holding a role, archived pools left out', async () => {
    const db = await freshDb();
    await seedOrgs(db);
    const orgs = await loadOrgs(db, A);
    expect(orgs.map((o) => [o.name, o.role])).toEqual([
      ['alpha', 'member'],
      ['Zeta', 'admin'],
    ]);
    expect(orgs[0]!.pools.map((p) => [p.name, p.label])).toEqual([
      ['Field', 'editor'],
      ['Office', 'viewer'],
    ]);
    expect(orgs[1]!.pools.map((p) => [p.name, p.label, p.implicit])).toEqual([['North', 'admin (org)', true]]);
  });

  it('shows a pool whose row has not synced yet under a placeholder name', async () => {
    const db = await freshDb();
    await db.run("INSERT INTO orgs (id, name, created_at) VALUES (?, 'Org', 'x')", [ORG1]);
    await db.run("INSERT INTO my_pool_roles (pool_id, org_id, role, implicit) VALUES (?, ?, 'viewer', 0)", [P1, ORG1]);
    const [org] = await loadOrgs(db, A);
    expect(org!.role).toBeNull();
    expect(org!.pools).toEqual([{ id: P1, name: 'Pool', color: null, role: 'viewer', implicit: false, label: 'viewer' }]);
  });
});

describe('selection', () => {
  it('is kept per account and falls back to the first org and all pools when gone', async () => {
    const store = memoryKv();
    expect(readSelection(store, A)).toEqual({ orgId: null, poolId: null });
    writeSelection(store, A, { orgId: ORG1, poolId: P1 });
    expect(readSelection(store, B)).toEqual({ orgId: null, poolId: null });
    expect(readSelection(store, A)).toEqual({ orgId: ORG1, poolId: P1 });

    const db = await freshDb();
    await seedOrgs(db);
    const orgs = await loadOrgs(db, A);
    expect(resolveSelection(orgs, { orgId: ORG1, poolId: P1 })).toMatchObject({ org: { id: ORG1 }, pool: { id: P1 } });
    expect(resolveSelection(orgs, { orgId: ORG1, poolId: P3 })).toMatchObject({ org: { id: ORG1 }, pool: null });
    expect(resolveSelection(orgs, { orgId: 'gone', poolId: P1 })).toMatchObject({ org: { id: ORG2 }, pool: null });
    expect(resolveSelection([], { orgId: ORG1, poolId: null })).toEqual({ org: null, pool: null });
  });
});

describe('Notices', () => {
  afterEach(() => vi.useRealTimers());

  it('keeps errors until dismissed, drops info after a while and never shows the same text twice', () => {
    vi.useFakeTimers();
    const notices = new Notices();
    const seen = vi.fn();
    notices.subscribe(seen);
    const err = notices.push({ kind: 'error', text: 'Broken' });
    expect(notices.push({ kind: 'error', text: 'Broken' })).toBe(err);
    notices.push({ kind: 'info', text: 'Saved' });
    expect(notices.current.map((n) => n.text)).toEqual(['Broken', 'Saved']);
    vi.advanceTimersByTime(6_000);
    expect(notices.current.map((n) => n.text)).toEqual(['Broken']);
    notices.dismiss(err);
    expect(notices.current).toEqual([]);
    expect(seen).toHaveBeenCalledTimes(4);
  });

  it('describes a refused edit with its action, contact and reason', () => {
    const m = { id: 'm', org_id: ORG1, type: 'add_note', contact_id: 'c', reason: 'contact_archived' };
    expect(rejectedText(m, 'Asha Rao')).toBe('Note for Asha Rao was not saved: the contact is archived.');
    expect(rejectedText({ ...m, type: 'assign_reminder', reason: 'invalid_assignee' }, 'Asha Rao')).toBe(
      'Reminder assignment for Asha Rao was not saved: that person cannot see this contact.',
    );
    expect(rejectedText({ ...m, type: 'something_new', reason: 'error_23505' }, null)).toBe(
      'Change was not saved: the server refused it.',
    );
  });

  it('says why a note, call log or timeline change was not saved', () => {
    expect(actionErrorText('add_note', new MutationError('contact_archived'))).toBe('Note was not saved: the contact is archived.');
    expect(actionErrorText('log_call', new MutationError('invalid_reminder'))).toBe('Call log was not saved: the reminder is not valid.');
    expect(actionErrorText('delete_timeline_entry', new Error('x'))).toBe('Note deletion was not saved. Try again.');
  });

  it('says why a match mark was not stored', () => {
    expect(markErrorText(new SyncError('offline'))).toBe('Marking needs a connection. Try again when you are online.');
    expect(markErrorText(new MutationError('forbidden'))).toBe('The mark was not saved: you do not have permission for this.');
    expect(markErrorText(new SyncError('server'))).toBe('The mark was not saved. Try again later.');
  });
});

interface FakeSync extends SessionSync {
  setLive(patch: Partial<LiveState>): void;
  emitPull(e: PullEvent): void;
  emitPush(e: PushEvent): void;
  onSynced: (startedAt: Date) => void;
  db: LocalDb;
  started: boolean;
}

function fakeSyncs() {
  const made: FakeSync[] = [];
  const factory = (_id: string, db: LocalDb, onSynced: (startedAt: Date) => void): SessionSync => {
    const live = new Set<(s: LiveState) => void>();
    const pull = new Set<(e: PullEvent) => void>();
    const push = new Set<(e: PushEvent) => void>();
    let state: LiveState = {
      network: 'offline',
      realtime: 'disconnected',
      syncing: false,
      lastSyncAt: null,
      error: null,
      updateRequired: false,
    };
    const sync: FakeSync = {
      db,
      onSynced,
      started: false,
      live: {
        get state() {
          return state;
        },
        start: () => {
          sync.started = true;
          sync.setLive({ network: 'online' });
        },
        stop: () => {
          sync.started = false;
        },
        subscribe: (l) => (live.add(l), () => live.delete(l)),
        request: vi.fn(),
        resume: vi.fn(),
      },
      pull: { subscribe: (l) => (pull.add(l), () => pull.delete(l)) },
      push: { subscribe: (l) => (push.add(l), () => push.delete(l)) },
      marks: { notSamePerson: vi.fn(async () => 'mark-1'), ignoreValue: vi.fn(async () => 'mark-2') },
      photoUrl: vi.fn(async (path: string) => `https://photos.test/${path}`),
      setLive(patch) {
        state = { ...state, ...patch };
        for (const l of live) l(state);
      },
      emitPull: (e) => pull.forEach((l) => l(e)),
      emitPush: (e) => push.forEach((l) => l(e)),
    };
    made.push(sync);
    return sync;
  };
  return { made, factory };
}

interface Setup {
  store?: KvStore;
  driver?: LocalDbDriver;
  accounts?: string[];
  tabLock?: TabLock;
  now?: () => number;
  push?: DevicePush;
  notifications?: ReminderNotifications;
  install?: InstallPrompt;
  target?: ForegroundTarget;
  appLock?: (store: KvStore, erase: () => Promise<void>) => AppLock;
  sw?: BuildUpdates;
}

function setup(opts: Setup = {}) {
  const store = opts.store ?? memoryKv();
  const ids = opts.accounts ?? [A, B];
  writeRegistry(store, { accounts: ids.map((id) => ({ id, email: `${id.slice(0, 1)}@example.test` })), activeId: ids[0]! });
  const driver = opts.driver ?? memoryDriver();
  const manager = new AccountManager({
    store,
    driver,
    createClient: authClientFactory({ url: 'http://127.0.0.1:9', anonKey: 'unused', autoRefresh: false }),
  });
  const gate = new VersionGate({
    appVersion: '0.1.0',
    store,
    check: async () => ({ ok: true, required: [], minWebVersion: '0.1.0', minProtocol: 1, maxProtocol: 1 }),
  });
  const lease = new AccountLease({ store, now: opts.now });
  const syncs = fakeSyncs();
  const appLock = opts.appLock?.(store, () => runtime.signOutAll());
  const runtime: AppRuntime = new AppRuntime({
    store,
    manager,
    gate,
    lease,
    sync: syncs.factory,
    tabLock: opts.tabLock ?? noTabLock,
    push: opts.push,
    notifications: opts.notifications,
    install: opts.install,
    target: opts.target,
    appLock,
    sw: opts.sw,
  });
  return { store, driver, manager, lease, runtime, syncs, appLock };
}

async function ready(runtime: AppRuntime): Promise<AccountSession> {
  await vi.waitFor(() => expect(runtime.snapshot.session?.state.status).toBe('ready'));
  return runtime.snapshot.session!;
}

describe('AppRuntime', () => {
  const runtimes: AppRuntime[] = [];
  afterEach(async () => {
    await Promise.all(runtimes.splice(0).map((r) => r.stop()));
  });
  const track = <T extends { runtime: AppRuntime }>(s: T): T => (runtimes.push(s.runtime), s);

  it('opens the active account after the lease check and starts its sync', async () => {
    const { runtime, syncs } = track(setup());
    runtime.start();
    expect(runtime.snapshot.active?.id).toBe(A);
    expect(runtime.snapshot.session?.state.status).toBe('starting');
    const session = await ready(runtime);
    expect(syncs.made).toHaveLength(1);
    expect(syncs.made[0]!.started).toBe(true);
    expect(session.state.live.network).toBe('online');
    expect(session.database()).toBe(syncs.made[0]!.db);
    expect(await session.database()!.query('SELECT count(*) AS n FROM orgs')).toEqual([{ n: 0 }]);
  });

  it('switching accounts stops the first account and opens the second with its own db and selection', async () => {
    const { runtime, manager, syncs } = track(setup());
    runtime.start();
    const first = await ready(runtime);
    first.select({ orgId: ORG1, poolId: P1 });
    await seedOrgs(first.database()!, A);

    manager.switchTo(B);
    const second = await ready(runtime);
    expect(second.accountId).toBe(B);
    expect(syncs.made[0]!.started).toBe(false);
    expect(syncs.made[1]!.started).toBe(true);
    expect(second.state.selection).toEqual({ orgId: null, poolId: null });
    expect(await second.database()!.query('SELECT count(*) AS n FROM orgs')).toEqual([{ n: 0 }]);

    manager.switchTo(A);
    const again = await ready(runtime);
    expect(again.state.selection).toEqual({ orgId: ORG1, poolId: P1 });
    expect(await again.database()!.query('SELECT count(*) AS n FROM orgs')).toEqual([{ n: 2 }]);
  });

  it('an accepted invite selects the joined org and syncs at once; for another account only its choice is stored', async () => {
    const { runtime, store, syncs } = track(setup());
    runtime.start();
    const session = await ready(runtime);
    runtime.joinedOrg(A, ORG2);
    expect(session.state.selection).toEqual({ orgId: ORG2, poolId: null });
    expect(readSelection(store, A)).toEqual({ orgId: ORG2, poolId: null });
    expect(syncs.made[0]!.live.resume).toHaveBeenCalledTimes(1);

    runtime.joinedOrg(B, ORG1);
    expect(readSelection(store, B)).toEqual({ orgId: ORG1, poolId: null });
    expect(session.state.selection).toEqual({ orgId: ORG2, poolId: null });
    expect(syncs.made[0]!.live.resume).toHaveBeenCalledTimes(1);
  });

  it('turns rejected and discarded edits and an org removal into notices', async () => {
    const { runtime, syncs } = track(setup());
    runtime.start();
    const session = await ready(runtime);
    const db = session.database()!;
    await seedOrgs(db);
    await db.run("INSERT INTO contacts (id, org_id, full_name, address, source, archived) VALUES ('c1', ?, 'Asha Rao', '', 'manual', 0)", [ORG1]);
    const sync = syncs.made[0]!;
    sync.setLive({ lastSyncAt: '2026-01-01T00:00:00.000Z' });

    const before = session.state.version;
    sync.emitPush({
      type: 'rejected',
      mutations: [{ id: 'm1', org_id: ORG1, type: 'update_contact', contact_id: 'c1', reason: 'forbidden' }],
    });
    expect(session.state.version).toBeGreaterThan(before);
    await vi.waitFor(() =>
      expect(runtime.notices.current.map((n) => n.text)).toEqual([
        'Contact edit for Asha Rao was not saved: you do not have permission for this.',
      ]),
    );

    sync.emitPush({
      type: 'rejected',
      mutations: ['a', 'b', 'c', 'd'].map((id) => ({ id, org_id: ORG1, type: 'add_note', contact_id: 'c1', reason: 'forbidden' })),
    });
    sync.emitPull({ type: 'discarded', reason: 'access_revoked', mutations: [{ id: 'x', org_id: ORG1, type: 'add_note', contact_id: 'c1' }] });
    await db.run('DELETE FROM orgs WHERE id = ?', [ORG1]);
    sync.emitPull({ type: 'org_removed', org: ORG1 });
    expect(runtime.notices.current.slice(1).map((n) => [n.kind, n.text])).toEqual([
      ['error', '4 changes were not saved because the server refused them. They were undone on this device.'],
      ['warning', 'A change you made offline was discarded because you no longer have access to that contact.'],
      ['warning', 'You no longer have access to Zeta. Its data was removed from this device.'],
    ]);
  });

  it('reports pull progress across org streams and clears it when the sync ends', async () => {
    const { runtime, syncs } = track(setup());
    runtime.start();
    const session = await ready(runtime);
    const sync = syncs.made[0]!;
    sync.setLive({ syncing: true });
    sync.emitPull({ type: 'progress', stream: `org:${ORG1}`, start: 0, cursor: 50, head: 100 });
    expect(session.state.progress).toBe(0.5);
    sync.emitPull({ type: 'progress', stream: `org:${ORG2}`, start: 100, cursor: 100, head: 400 });
    expect(session.state.progress).toBe(0.125);
    const version = session.state.version;
    sync.setLive({ syncing: false, lastSyncAt: '2026-01-01T00:00:00.000Z' });
    expect(session.state.progress).toBeNull();
    expect(session.state.version).toBe(version + 1);
  });

  it('during a sync, pages refresh the screens at most every 2 s, so their reads do not hold up the next page; the end of the sync always refreshes', async () => {
    const { runtime, syncs } = track(setup());
    runtime.start();
    const session = await ready(runtime);
    const sync = syncs.made[0]!;
    let now = 1_000_000;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
    try {
      sync.setLive({ syncing: true });
      const start = session.state.version;
      const page = (cursor: number) => sync.emitPull({ type: 'progress', stream: `org:${ORG1}`, start: 0, cursor, head: 1000 });
      page(100);
      expect(session.state.version).toBe(start + 1);
      now += 500;
      page(200);
      now += 1000;
      page(300);
      expect(session.state.version).toBe(start + 1);
      expect(session.state.progress).toBe(0.3);
      now += 600;
      page(400);
      expect(session.state.version).toBe(start + 2);
      now += 100;
      page(500);
      sync.setLive({ syncing: false, lastSyncAt: '2026-01-01T00:00:00.000Z' });
      expect(session.state.version).toBe(start + 3);
      sync.emitPull({ type: 'discarded', reason: 'access_revoked', mutations: [{ id: 'x', org_id: ORG1, type: 'add_note', contact_id: 'c1' }] });
      expect(session.state.version).toBe(start + 4);
    } finally {
      clock.mockRestore();
    }
  });

  it('the mutation context requests a sync and refreshes screens', async () => {
    const { runtime, syncs } = track(setup());
    runtime.start();
    const session = await ready(runtime);
    const ctx = session.mutationContext()!;
    expect(ctx.userId).toBe(A);
    const version = session.state.version;
    ctx.onQueued?.();
    expect(syncs.made[0]!.live.request).toHaveBeenCalledTimes(1);
    expect(session.state.version).toBe(version + 1);
  });

  it('sets match marks through the account and refreshes screens; reads photo links with its client', async () => {
    const { runtime, syncs } = track(setup());
    runtime.start();
    const session = await ready(runtime);
    const sync = syncs.made[0]!;
    const version = session.state.version;
    await session.notSamePerson('c1', 'c2');
    expect(sync.marks!.notSamePerson).toHaveBeenCalledWith('c1', 'c2');
    expect(session.state.version).toBe(version + 1);
    await session.ignoreForMatching('+919845012345');
    expect(sync.marks!.ignoreValue).toHaveBeenCalledWith('+919845012345');
    expect(session.state.version).toBe(version + 2);
    expect(await session.photoUrl('org/c1/p')).toBe('https://photos.test/org/c1/p');
  });

  it('without an online stack marks fail as offline and photos have no link', async () => {
    const { runtime, syncs } = track(setup());
    runtime.start();
    const session = await ready(runtime);
    const sync = syncs.made[0]!;
    delete sync.marks;
    delete sync.photoUrl;
    await expect(session.notSamePerson('c1', 'c2')).rejects.toMatchObject({ code: 'offline' });
    expect(await session.photoUrl('org/c1/p')).toBeNull();
  });

  async function photoSetup(createdAt: string | null = 'x', pool = P1) {
    const { runtime, syncs, store, manager } = track(setup());
    runtime.start();
    const session = await ready(runtime);
    const sync = syncs.made[0]!;
    const db = session.database()!;
    await seedOrgs(db);
    const org = pool === P1 ? ORG1 : ORG2;
    await db.run(
      `INSERT INTO contacts (id, org_id, full_name, address, photo_path, source, archived, created_at)
       VALUES ('c1', ?, 'Asha', '', ?, 'manual', 0, ?)`,
      [org, `${org}/c1/old`, createdAt],
    );
    await db.run('INSERT INTO contact_pools (contact_id, pool_id, org_id) VALUES (?, ?, ?)', ['c1', pool, org]);
    sync.photos = {
      upload: vi.fn(async (o: string, c: string) => `${o}/${c}/new`),
      set: vi.fn(async () => undefined),
      remove: vi.fn(async () => undefined),
    };
    return { session, sync, db, store, manager };
  }

  it('stores a photo for a contact the server holds, deletes the old object and asks for a sync', async () => {
    const { session, sync } = await photoSetup();
    const photo = new Blob(['x'], { type: 'image/jpeg' });
    await session.setPhoto('c1', photo);
    expect(sync.photos!.upload).toHaveBeenCalledWith(ORG1, 'c1', photo);
    expect(sync.photos!.set).toHaveBeenCalledWith('c1', `${ORG1}/c1/new`);
    expect(sync.photos!.remove).toHaveBeenCalledWith(`${ORG1}/c1/old`);
    expect(sync.live.request).toHaveBeenCalledTimes(1);

    await session.setPhoto('c1', null);
    expect(sync.photos!.upload).toHaveBeenCalledTimes(1);
    expect(sync.photos!.set).toHaveBeenLastCalledWith('c1', null);
  });

  it('syncs a contact created offline before its photo, and gives up as offline if it never reaches the server', async () => {
    const { session, sync, db } = await photoSetup(null);
    let n = 0;
    vi.mocked(sync.live.request).mockImplementation(() => {
      void (async () => {
        if (++n === 2) await db.run("UPDATE contacts SET created_at = 'now' WHERE id = 'c1'");
        sync.setLive({ lastSyncAt: `sync-${n}` });
      })();
    });
    await session.setPhoto('c1', new Blob(['x']));
    expect(n).toBe(3);
    expect(sync.photos!.set).toHaveBeenCalledWith('c1', `${ORG1}/c1/new`);

    await db.run("UPDATE contacts SET created_at = NULL WHERE id = 'c1'");
    vi.mocked(sync.photos!.upload).mockClear();
    await expect(session.setPhoto('c1', new Blob(['x']))).rejects.toMatchObject({ code: 'offline' });
    expect(sync.photos!.upload).not.toHaveBeenCalled();
  });

  it('refuses a photo offline, without an online stack, or for a contact the account cannot edit', async () => {
    const viewer = await photoSetup('x', P4);
    await expect(viewer.session.setPhoto('c1', null)).rejects.toMatchObject({ code: 'forbidden' });
    viewer.sync.setLive({ network: 'offline' });
    await expect(viewer.session.setPhoto('c1', null)).rejects.toMatchObject({ code: 'offline' });
    delete viewer.sync.photos;
    viewer.sync.setLive({ network: 'online' });
    await expect(viewer.session.setPhoto('c1', null)).rejects.toBeInstanceOf(SyncError);
    expect(photoErrorText(new SyncError('offline'))).toBe(
      'The photo was not saved: it needs a connection. Add it from Edit when you are online.',
    );
    expect(photoErrorText(new MutationError('contact_archived'))).toBe('The photo was not saved: the contact is archived.');
    expect(saveErrorText(new MutationError('forbidden'))).toBe('The contact was not saved: you do not have permission for this.');
  });

  it('runs org admin changes online, then waits for a sync before refreshing the screens', async () => {
    const { runtime, syncs } = track(setup());
    runtime.start();
    const session = await ready(runtime);
    const sync = syncs.made[0]!;
    const api = { listInvites: vi.fn(async () => []), removeMember: vi.fn(async () => undefined) };
    sync.admin = api as unknown as AdminApi;
    vi.mocked(sync.live.request).mockImplementation(() => queueMicrotask(() => sync.setLive({ lastSyncAt: 'after-change' })));

    expect(await session.adminCall((a) => a.listInvites(ORG1))).toEqual([]);
    expect(sync.live.request).not.toHaveBeenCalled();

    const version = session.state.version;
    await session.adminChange((a) => a.removeMember(ORG1, B));
    expect(api.removeMember).toHaveBeenCalledWith(ORG1, B);
    expect(sync.live.request).toHaveBeenCalledTimes(1);
    expect(session.state.live.lastSyncAt).toBe('after-change');
    expect(session.state.version).toBeGreaterThan(version);
  });

  it('asks once per session after a sync whether the account is the global admin, and remembers it per account', async () => {
    const store = memoryKv();
    const first = track(setup({ store }));
    first.runtime.start();
    const session = await ready(first.runtime);
    expect(session.state.globalAdmin).toBe(false);
    const sync = first.syncs.made[0]!;
    const isGlobalAdmin = vi.fn(async () => true);
    sync.platform = { isGlobalAdmin } as unknown as PlatformApi;
    sync.setLive({ lastSyncAt: 'one' });
    await vi.waitFor(() => expect(session.state.globalAdmin).toBe(true));
    sync.setLive({ lastSyncAt: 'two' });
    expect(isGlobalAdmin).toHaveBeenCalledTimes(1);
    expect(readGlobalAdmin(store, A)).toBe(true);
    expect(readGlobalAdmin(store, B)).toBe(false);
    await first.runtime.stop();

    const second = track(setup({ store }));
    second.runtime.start();
    const again = await ready(second.runtime);
    expect(again.state.globalAdmin).toBe(true);
    const next = second.syncs.made[0]!;
    const failing = vi.fn(async () => Promise.reject(new AdminError('offline')));
    next.platform = { isGlobalAdmin: failing } as unknown as PlatformApi;
    next.setLive({ lastSyncAt: 'one' });
    await vi.waitFor(() => expect(failing).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 0));
    expect(again.state.globalAdmin).toBe(true);
    next.platform = { isGlobalAdmin: vi.fn(async () => false) } as unknown as PlatformApi;
    next.setLive({ lastSyncAt: 'two' });
    await vi.waitFor(() => expect(again.state.globalAdmin).toBe(false));
    expect(readGlobalAdmin(store, A)).toBe(false);
  });

  it('runs console calls online only', async () => {
    const { runtime, syncs } = track(setup());
    runtime.start();
    const session = await ready(runtime);
    const sync = syncs.made[0]!;
    await expect(session.platformCall((p) => p.listOrgs(''))).rejects.toEqual(new AdminError('offline'));
    sync.platform = { listOrgs: vi.fn(async () => []) } as unknown as PlatformApi;
    expect(await session.platformCall((p) => p.listOrgs(''))).toEqual([]);
    sync.setLive({ network: 'offline' });
    await expect(session.platformCall((p) => p.listOrgs(''))).rejects.toEqual(new AdminError('offline'));
  });

  it('refuses org admin calls offline or without an online stack, and a refused change syncs nothing', async () => {
    const { runtime, syncs } = track(setup());
    runtime.start();
    const session = await ready(runtime);
    const sync = syncs.made[0]!;
    await expect(session.adminCall((a) => a.listInvites(ORG1))).rejects.toEqual(new AdminError('offline'));
    sync.admin = { removeMember: vi.fn(async () => Promise.reject(new AdminError('last_owner'))) } as unknown as AdminApi;
    await expect(session.adminChange((a) => a.removeMember(ORG1, B))).rejects.toEqual(new AdminError('last_owner'));
    expect(sync.live.request).not.toHaveBeenCalled();
    sync.setLive({ network: 'offline' });
    await expect(session.adminChange((a) => a.removeMember(ORG1, B))).rejects.toEqual(new AdminError('offline'));

    expect(adminErrorText('Removing the member', new AdminError('offline'))).toBe(
      'Removing the member needs a connection. Try again when you are online.',
    );
    expect(adminErrorText('Removing the member', new AdminError('last_owner'))).toBe(
      'Removing the member failed: an organisation must keep at least one owner.',
    );
    expect(adminErrorText('Inviting', new AdminError('server'))).toBe('Inviting failed. Try again later.');
    expect(adminErrorText('Inviting', new Error('boom'))).toBe('Inviting failed. Try again later.');
    expect(inviteRefusalText('already_member')).toBe('Already a member of this organisation.');
    expect(inviteRefusalText('server')).toBe('The server refused it.');
  });

  it('remembers form group chips per account and org on this device, and forgets them with the account', async () => {
    const { session, store, manager } = await photoSetup();
    expect(session.formGroups(ORG1)).toEqual([]);
    session.setFormGroups(ORG1, ['g1', 'g2', 'g1']);
    expect(session.formGroups(ORG1)).toEqual(['g1', 'g2']);
    expect(session.formGroups(ORG2)).toEqual([]);
    expect(readFormGroups(store, B, ORG1)).toEqual([]);
    session.setFormGroups(ORG1, []);
    expect(session.formGroups(ORG1)).toEqual([]);
    session.setFormGroups(ORG2, ['g3']);
    await manager.purge(A);
    expect(readFormGroups(store, A, ORG2)).toEqual([]);
  });

  it('keeps a pending call prompt per account across a restart, waiting for the return only in the tab that dialled', async () => {
    const { runtime, syncs, store, manager } = track(setup());
    runtime.start();
    const session = await ready(runtime);
    expect(session.state.pendingCall).toBeNull();
    session.startCall('c1', '+91 98450 12345');
    expect(session.state.pendingCall).toMatchObject({ contactId: 'c1', phone: '+91 98450 12345', waiting: true });
    const startedAt = session.state.pendingCall!.startedAt;
    expect(Number.isNaN(Date.parse(startedAt))).toBe(false);
    session.callReturned();
    expect(session.state.pendingCall).toMatchObject({ contactId: 'c1', waiting: false });
    session.startCall('c1', '+91 98450 12345');
    await runtime.stop();
    expect(syncs.made[0]!.started).toBe(false);

    // The app was killed during the call: the next start asks at once.
    const again = track(setup({ store }));
    again.runtime.start();
    const reopened = await ready(again.runtime);
    expect(reopened.state.pendingCall).toMatchObject({ contactId: 'c1', phone: '+91 98450 12345', waiting: false });
    again.manager.switchTo(B);
    const other = await ready(again.runtime);
    expect(other.accountId).toBe(B);
    expect(other.state.pendingCall).toBeNull();
    again.manager.switchTo(A);
    const back = await ready(again.runtime);
    expect(back.accountId).toBe(A);
    back.endCall();
    expect(back.state.pendingCall).toBeNull();
    back.startCall('c2', '080 2222');
    await manager.purge(A);
    const fresh = track(setup({ store, accounts: [A] }));
    fresh.runtime.start();
    expect((await ready(fresh.runtime)).state.pendingCall).toBeNull();
  });

  it('waits while the account is open in another tab and takes over when that tab lets go', async () => {
    let grant: (() => void) | null = null;
    const tabLock: TabLock = {
      tryAcquire: async () => null,
      acquire: (_name, signal) =>
        new Promise((resolve, reject) => {
          grant = () => resolve(() => undefined);
          signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        }),
    };
    const { runtime, syncs } = track(setup({ tabLock }));
    runtime.start();
    await vi.waitFor(() => expect(runtime.snapshot.session?.state.status).toBe('busy'));
    expect(syncs.made).toHaveLength(0);
    grant!();
    await ready(runtime);
    expect(syncs.made).toHaveLength(1);
  });

  it('a lease that ran out wipes the account before anything is shown and stays locked until a sync', async () => {
    let now = T0;
    const store = memoryKv();
    const driver = memoryDriver();
    const prepared = await driver.open(`acct-${A}`);
    await migrateLocalSchema(prepared);
    await seedOrgs(prepared);
    await prepared.close();
    new AccountLease({ store, now: () => T0 }).begin(A);
    now = T0 + LEASE_MS + 1;

    const { runtime, lease, syncs } = track(setup({ store, driver, now: () => now }));
    runtime.start();
    const session = await ready(runtime);
    expect(session.state.locked).toBe(true);
    expect(await session.database()!.query('SELECT count(*) AS n FROM orgs')).toEqual([{ n: 0 }]);

    syncs.made[0]!.onSynced(new Date(now + 1));
    expect(lease.state(A)?.locked).toBe(false);
    expect(session.state.locked).toBe(false);
  });

  it('a lease running out while open stops sync, wipes and restarts on a fresh db', async () => {
    let now = T0;
    const { runtime, syncs } = track(setup({ now: () => now }));
    runtime.start();
    const session = await ready(runtime);
    await seedOrgs(session.database()!);
    now += LEASE_MS + 1;
    await runtime.guard.check();
    await ready(runtime);
    expect(syncs.made).toHaveLength(2);
    expect(syncs.made[0]!.started).toBe(false);
    expect(syncs.made[1]!.started).toBe(true);
    expect(session.state.locked).toBe(true);
    expect(await session.database()!.query('SELECT count(*) AS n FROM orgs')).toEqual([{ n: 0 }]);
  });

  it('signing out the active account stops its sync before the purge and opens the other account', async () => {
    const { runtime, manager, driver, syncs } = track(setup());
    runtime.start();
    const first = await ready(runtime);
    await seedOrgs(first.database()!, A);
    manager.switchTo(B);
    await seedOrgs((await ready(runtime)).database()!, B);
    manager.switchTo(A);
    await ready(runtime);
    const stoppedFirst: boolean[] = [];
    const destroy = driver.destroy.bind(driver);
    driver.destroy = async (name) => {
      stoppedFirst.push(!syncs.made[2]!.started);
      return destroy(name);
    };

    await runtime.signOut(A);

    expect(stoppedFirst).toEqual([true]);
    expect(manager.accounts().map((a) => a.id)).toEqual([B]);
    const next = await ready(runtime);
    expect(next.accountId).toBe(B);
    expect(await next.database()!.query('SELECT count(*) AS n FROM orgs')).toEqual([{ n: 2 }]);
  });

  it('signing out an account that is not active leaves the active session running', async () => {
    const { runtime, manager, syncs } = track(setup());
    runtime.start();
    const session = await ready(runtime);
    await runtime.signOut(B);
    expect(manager.accounts().map((a) => a.id)).toEqual([A]);
    expect(runtime.snapshot.session).toBe(session);
    expect(syncs.made[0]!.started).toBe(true);
  });

  it('a signed-out last account leaves no session', async () => {
    const { runtime, manager, syncs } = track(setup({ accounts: [A] }));
    runtime.start();
    await ready(runtime);
    await manager.purge(A);
    expect(runtime.snapshot.session).toBeNull();
    expect(runtime.snapshot.active).toBeNull();
    expect(syncs.made[0]!.started).toBe(false);
  });

  describe('app lock (§8.5, Appendix B)', () => {
    const withLock = (store: KvStore, erase: () => Promise<void>) => new AppLock({ store, erase });

    it('a forgotten PIN signs out every account on the device, then the lock is gone', async () => {
      const s = track(setup({ appLock: withLock }));
      await s.appLock!.enable('1357');
      s.runtime.start();
      await ready(s.runtime);
      expect(s.runtime.appLock).toBe(s.appLock);
      await s.appLock!.forget();
      expect(s.manager.accounts()).toEqual([]);
      expect(s.runtime.snapshot.session).toBeNull();
      expect(s.appLock!.state.enabled).toBe(false);
    });

    it('is removed when the last account leaves the device, kept while one is left', async () => {
      const s = track(setup({ appLock: withLock }));
      await s.appLock!.enable('1357');
      s.runtime.start();
      await ready(s.runtime);
      await s.runtime.signOut(A);
      expect(s.appLock!.state.enabled).toBe(true);
      await s.manager.purge(B);
      expect(s.appLock!.state.enabled).toBe(false);
    });

    it('locks again from the background through the runtime’s foreground signal until stopped', async () => {
      const listeners = new Set<() => void>();
      const target = {
        visibilityState: 'visible' as DocumentVisibilityState,
        addEventListener: (_: 'visibilitychange', l: () => void) => void listeners.add(l),
        removeEventListener: (_: 'visibilitychange', l: () => void) => void listeners.delete(l),
      };
      const flip = (v: DocumentVisibilityState) => {
        target.visibilityState = v;
        listeners.forEach((l) => l());
      };
      const s = setup({ appLock: withLock, target });
      await s.appLock!.enable('1357');
      s.appLock!.setRelock(0);
      s.runtime.start();
      await ready(s.runtime);
      flip('hidden');
      flip('visible');
      expect(s.appLock!.state.locked).toBe(true);
      await s.runtime.stop();
      expect(listeners.size).toBe(0);
    });
  });

  describe('Web Push and install (§6.5, §0.2)', () => {
    function fakePush(accounts: () => string[]) {
      const calls: string[] = [];
      const push = {
        release: vi.fn(async (id: string) => void calls.push(`release ${id} known=${accounts().includes(id)}`)),
        reconcile: vi.fn(async (ids: readonly string[]) => void calls.push(`reconcile ${ids.join(',')}`)),
        refresh: vi.fn(async (id: string) => void calls.push(`refresh ${id}`)),
      };
      return { calls, push, asPush: push as unknown as DevicePush };
    }

    function foreground() {
      const listeners = new Set<() => void>();
      const target = {
        visibilityState: 'visible' as DocumentVisibilityState,
        addEventListener: (_: 'visibilitychange', l: () => void) => void listeners.add(l),
        removeEventListener: (_: 'visibilitychange', l: () => void) => void listeners.delete(l),
      };
      return { target, show: () => listeners.forEach((l) => l()) };
    }

    it('removes the push registration while the account is still signed in, then signs out', async () => {
      let ids = () => [] as string[];
      const fake = fakePush(() => ids());
      const s = track(setup({ push: fake.asPush }));
      ids = () => s.manager.accounts().map((a) => a.id);
      s.runtime.start();
      await ready(s.runtime);
      await s.runtime.signOut(A);
      expect(fake.calls).toContain(`release ${A} known=true`);
      expect(fake.calls.indexOf(`release ${A} known=true`)).toBeLessThan(fake.calls.lastIndexOf(`reconcile ${B}`));
      expect(s.manager.accounts().map((a) => a.id)).toEqual([B]);
    });

    it('drops the device subscription of an account that left the device by any path', async () => {
      const fake = fakePush(() => []);
      const s = track(setup({ push: fake.asPush }));
      s.runtime.start();
      await ready(s.runtime);
      expect(fake.push.reconcile).toHaveBeenLastCalledWith([A, B]);
      await s.manager.purge(B);
      expect(fake.push.reconcile).toHaveBeenLastCalledWith([A]);
    });

    it('checks the active account on start, on switch and on every foreground', async () => {
      const fake = fakePush(() => []);
      const fg = foreground();
      const s = track(setup({ push: fake.asPush, target: fg.target }));
      s.runtime.start();
      await ready(s.runtime);
      expect(fake.push.refresh).toHaveBeenLastCalledWith(A);
      s.manager.switchTo(B);
      await ready(s.runtime);
      expect(fake.push.refresh).toHaveBeenLastCalledWith(B);
      const before = fake.push.refresh.mock.calls.length;
      fg.show();
      expect(fake.push.refresh.mock.calls.length).toBe(before + 1);
      fg.target.visibilityState = 'hidden';
      fg.show();
      expect(fake.push.refresh.mock.calls.length).toBe(before + 1);
    });

  describe('reminder alarms on the phone (§0.2, §6.5)', () => {
    function fakeNotifications() {
      const calls: string[] = [];
      const notifications = {
        start: vi.fn(async () => void calls.push('start')),
        stop: vi.fn(async () => void calls.push('stop')),
        refresh: vi.fn(async (_db: unknown, id: string) => void calls.push(`refresh ${id}`)),
        clear: vi.fn(async () => void calls.push('clear')),
      };
      return { calls, notifications, asNotifications: notifications as unknown as ReminderNotifications };
    }

    it('schedules the active account\'s reminders once its data is open, and listens for taps', async () => {
      const fake = fakeNotifications();
      const s = track(setup({ notifications: fake.asNotifications }));
      s.runtime.start();
      await ready(s.runtime);
      expect(fake.calls).toEqual(['start', `refresh ${A}`]);
      await s.runtime.stop();
      expect(fake.calls).toContain('stop');
    });

    it('follows local changes once they settle, in one pass per burst', async () => {
      vi.useFakeTimers();
      try {
        const fake = fakeNotifications();
        const s = track(setup({ notifications: fake.asNotifications }));
        s.runtime.start();
        await vi.waitFor(() => expect(s.runtime.snapshot.session?.state.status).toBe('ready'));
        const session = s.runtime.snapshot.session!;
        const before = fake.notifications.refresh.mock.calls.length;
        session.touch();
        session.touch();
        expect(fake.notifications.refresh.mock.calls.length).toBe(before);
        await vi.advanceTimersByTimeAsync(2000);
        expect(fake.notifications.refresh.mock.calls.length).toBe(before + 1);
      } finally {
        vi.useRealTimers();
      }
    });

    it('takes the alarms off the phone when the account that holds them signs out (§1.9)', async () => {
      const fake = fakeNotifications();
      const s = track(setup({ notifications: fake.asNotifications }));
      s.runtime.start();
      await ready(s.runtime);
      await s.runtime.signOut(B);
      expect(fake.calls).not.toContain('clear');
      await s.runtime.signOut(A);
      expect(fake.calls.filter((c) => c === 'clear')).toHaveLength(1);
    });
  });

    it('listens for the install prompt from start to stop', async () => {
      const stop = vi.fn();
      const install = { start: vi.fn(() => stop) } as unknown as InstallPrompt;
      const s = setup({ install });
      expect(s.runtime.install).toBe(install);
      s.runtime.start();
      expect(install.start).toHaveBeenCalledTimes(1);
      await s.runtime.stop();
      expect(stop).toHaveBeenCalledTimes(1);
    });
  });
});

describe('AppRuntime and build updates', () => {
  function fakeUpdates() {
    const listeners = new Set<(s: UpdatesState) => void>();
    const calls: string[] = [];
    let state: UpdatesState = { available: false, app: null };
    const updates: BuildUpdates & { emit(s: UpdatesState): void } = {
      get state() {
        return state;
      },
      subscribe: (l) => (listeners.add(l), () => listeners.delete(l)),
      check: async () => void calls.push('check'),
      apply: async () => void calls.push('apply'),
      installApp: async () => void calls.push('installApp'),
      confirm: async () => void calls.push('confirm'),
      emit(s) {
        state = s;
        for (const l of listeners) l(s);
      },
    };
    return { updates, calls };
  }

  it('confirms the running build on start, so a bundle on trial is kept', async () => {
    const { updates, calls } = fakeUpdates();
    const { runtime } = setup({ sw: updates });
    runtime.start();
    expect(calls).toEqual(['confirm']);
    await runtime.stop();
  });

  it('shows a newer APK and hands the install to the updates', async () => {
    const { updates, calls } = fakeUpdates();
    const { runtime } = setup({ sw: updates });
    runtime.start();
    expect(runtime.snapshot.appUpdate).toBeNull();
    updates.emit({ available: false, app: { version: '2.0.0', status: 'available' } });
    expect(runtime.snapshot.appUpdate).toEqual({ version: '2.0.0', status: 'available' });
    await runtime.installAppUpdate();
    await runtime.applyUpdate();
    expect(calls).toEqual(['confirm', 'installApp', 'apply']);
    await runtime.stop();
  });
});
