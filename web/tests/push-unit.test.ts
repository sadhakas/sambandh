import { describe, expect, it } from 'vitest';
import type { LocalDb } from '@/db/local';
import { memoryDriver } from '@/db/local/memory';
import { localTable, migrateLocalSchema, upsertStatement } from '@/db/schema';
import {
  applyChanges,
  enqueue,
  purgeContacts,
  PushEngine,
  SyncError,
  type NewMutation,
  type PushEvent,
  type PushItem,
  type PushResult,
  type PushTransport,
} from '@/sync';

const ORG = '00000000-0000-4000-8000-000000000001';
const ORG2 = '00000000-0000-4000-8000-000000000009';
const C = '00000000-0000-4000-8000-0000000000c1';

let seq = 0;
async function localDb(): Promise<LocalDb> {
  const db = await memoryDriver().open(`push-unit-${++seq}`);
  await migrateLocalSchema(db);
  return db;
}

const contactRow = (over: Record<string, unknown> = {}) => ({
  id: C, org_id: ORG, full_name: 'Server', address: 'Old street', photo_path: null, level_id: null,
  source: 'manual', source_ref: null, archived: false, archived_at: null, created_by: null,
  created_at: '2026-01-01T00:00:00+00:00', updated_at: '2026-01-01T00:00:00+00:00', ...over,
});

async function seedContact(db: LocalDb, over: Record<string, unknown> = {}) {
  const s = upsertStatement(localTable('contacts')!, contactRow(over));
  await db.run(s.sql, s.params);
}

const rename = (name: string, org = ORG): NewMutation => ({
  org_id: org,
  type: 'update_contact',
  args: { p_contact_id: C, p_full_name: name },
  contact_id: C,
  effects: [{ table: 'contacts', key: [C], op: 'patch', values: { full_name: name } }],
});
const archive = (): NewMutation => ({
  org_id: ORG,
  type: 'set_contact_archived',
  args: { p_contact_id: C, p_archived: true },
  contact_id: C,
  effects: [{ table: 'contacts', key: [C], op: 'patch', values: { archived: true } }],
});
const addPhone = (id: string, value: string): NewMutation => ({
  org_id: ORG,
  type: 'add_contact_phone',
  args: { p_id: id, p_contact_id: C, p_value: value },
  contact_id: C,
  effects: [
    {
      table: 'contact_phones',
      key: [id],
      op: 'put',
      row: { id, contact_id: C, org_id: ORG, value, label: '', position: 0, normalised: null },
    },
  ],
});

const queue = (db: LocalDb, m: NewMutation) => db.transaction((tx) => enqueue(tx, m));
const contact = async (db: LocalDb) =>
  (await db.query<{ full_name: string; address: string; archived: number }>(
    'SELECT full_name, address, archived FROM contacts WHERE id = ?',
    [C],
  ))[0];
const count = async (db: LocalDb, table: string) =>
  (await db.query<{ n: number }>(`SELECT count(*) AS n FROM ${table}`))[0]?.n ?? 0;

type Respond = (org: string, batch: readonly PushItem[]) => PushResult[] | Promise<PushResult[]>;
const applyAll: Respond = (_org, batch) => batch.map((m) => ({ id: m.id, status: 'applied', reason: null }));

function fakePush(respond: Respond = applyAll) {
  const calls: { org: string; ids: string[] }[] = [];
  const transport: PushTransport = {
    async push(org, batch) {
      calls.push({ org, ids: batch.map((m) => m.id) });
      return respond(org, batch);
    },
  };
  return { transport, calls };
}

function engine(db: LocalDb, transport: PushTransport, opts: { batchSize?: number; now?: () => Date } = {}) {
  const e = new PushEngine({ db, transport, backoffMs: (n) => 1000 * n, ...opts });
  const events: PushEvent[] = [];
  e.subscribe((ev) => events.push(ev));
  return { e, events };
}

describe('outbox (unit)', () => {
  it('writes the local effect and the queue entry in one step', async () => {
    const db = await localDb();
    await seedContact(db);
    const id = await queue(db, rename('Local'));
    expect((await contact(db))?.full_name).toBe('Local');
    const [row] = await db.query<{ id: string; org_id: string; type: string; args: string; contact_id: string }>(
      'SELECT id, org_id, type, args, contact_id FROM outbox',
    );
    expect(row).toEqual({
      id,
      org_id: ORG,
      type: 'update_contact',
      args: JSON.stringify({ p_contact_id: C, p_full_name: 'Local' }),
      contact_id: C,
    });
    const [base] = await db.query<{ row: string }>('SELECT row FROM outbox_base');
    expect(JSON.parse(base!.row).full_name).toBe('Server');
  });

  it('rolls back the local effect with the transaction when queuing fails', async () => {
    const db = await localDb();
    await seedContact(db);
    const id = await queue(db, rename('One'));
    await expect(queue(db, { ...rename('Two'), id })).rejects.toThrow();
    expect((await contact(db))?.full_name).toBe('One');
    expect(await count(db, 'outbox')).toBe(1);
  });

  it('re-applies pending edits on top of rows a pull delivers', async () => {
    const db = await localDb();
    await seedContact(db);
    await queue(db, rename('Local'));
    await db.transaction((tx) =>
      applyChanges(tx, 'sync', [
        { seq: 1, entity: 'contacts', key: [C], op: 'upsert', data: contactRow({ full_name: 'Remote', address: 'New street' }) },
      ]),
    );
    expect(await contact(db)).toMatchObject({ full_name: 'Local', address: 'New street' });
    const [base] = await db.query<{ row: string }>('SELECT row FROM outbox_base');
    expect(JSON.parse(base!.row)).toMatchObject({ full_name: 'Remote', address: 'New street' });
  });

  it('keeps a pending create when a pull has not delivered it yet, and patches only existing rows', async () => {
    const db = await localDb();
    await seedContact(db);
    const p = '00000000-0000-4000-8000-0000000000a1';
    await queue(db, addPhone(p, '+911'));
    await queue(db, {
      ...rename('x'),
      effects: [{ table: 'contact_phones', key: ['00000000-0000-4000-8000-0000000000ff'], op: 'patch', values: { label: 'x' } }],
    });
    expect(await count(db, 'contact_phones')).toBe(1);
    await db.transaction((tx) =>
      applyChanges(tx, 'sync', [{ seq: 1, entity: 'contacts', key: [C], op: 'upsert', data: contactRow() }]),
    );
    expect(await count(db, 'contact_phones')).toBe(1);
  });

  it('drops bases of discarded edits so a purge cannot be undone by a later rebase', async () => {
    const db = await localDb();
    await seedContact(db);
    await queue(db, rename('Local'));
    await db.transaction((tx) => purgeContacts(tx, [C]));
    expect(await count(db, 'outbox')).toBe(0);
    expect(await count(db, 'outbox_rows')).toBe(0);
    expect(await count(db, 'outbox_base')).toBe(0);
    expect(await count(db, 'contacts')).toBe(0);
  });
});

describe('push engine (unit)', () => {
  it('sends each org its queue in order, in batches that are prefixes, and empties the queue', async () => {
    const db = await localDb();
    await seedContact(db);
    const ids = [];
    for (const [i, org] of [ORG, ORG2, ORG, ORG, ORG2].entries()) ids.push(await queue(db, rename(`n${i}`, org)));
    const { transport, calls } = fakePush();
    const { e } = engine(db, transport, { batchSize: 2 });
    expect(await e.push()).toEqual({ applied: 5, rejected: 0, deferred: [] });
    expect(calls).toEqual([
      { org: ORG, ids: [ids[0], ids[2]] },
      { org: ORG, ids: [ids[3]] },
      { org: ORG2, ids: [ids[1], ids[4]] },
    ]);
    expect(await count(db, 'outbox')).toBe(0);
    expect(await count(db, 'outbox_base')).toBe(0);
    expect((await contact(db))?.full_name).toBe('n4');
  });

  it('undoes only the rejected edit, keeps later ones, and reports it', async () => {
    const db = await localDb();
    await seedContact(db);
    const first = await queue(db, rename('Rejected'));
    await queue(db, { ...rename('x'), args: {}, effects: [{ table: 'contacts', key: [C], op: 'patch', values: { address: 'Kept' } }] });
    const { transport } = fakePush((_o, batch) =>
      batch.map((m) =>
        m.id === first ? { id: m.id, status: 'rejected', reason: 'forbidden' } : { id: m.id, status: 'applied', reason: null },
      ),
    );
    const { e, events } = engine(db, transport, { batchSize: 1 });
    await e.push();
    expect(await contact(db)).toMatchObject({ full_name: 'Server', address: 'Kept' });
    expect(events).toEqual([
      { type: 'rejected', mutations: [{ id: first, org_id: ORG, type: 'update_contact', contact_id: C, reason: 'forbidden' }] },
    ]);
  });

  it('keeps an applied edit when a later edit to the same row is rejected', async () => {
    const db = await localDb();
    await seedContact(db);
    await queue(db, rename('Applied'));
    const second = await queue(db, archive());
    const { transport } = fakePush((_o, batch) =>
      batch.map((m) => ({ id: m.id, status: m.id === second ? 'rejected' : 'applied', reason: m.id === second ? 'x' : null })),
    );
    await engine(db, transport).e.push();
    expect(await contact(db)).toMatchObject({ full_name: 'Applied', archived: 0 });
  });

  it('backs off after a network failure and retries the same mutation ids', async () => {
    const db = await localDb();
    await seedContact(db);
    const id = await queue(db, rename('Later'));
    let now = new Date('2026-01-01T00:00:00Z');
    let offline = true;
    const { transport, calls } = fakePush((o, b) => {
      if (offline) throw new SyncError('offline');
      return applyAll(o, b);
    });
    const { e, events } = engine(db, transport, { now: () => now });
    expect(await e.push()).toEqual({ applied: 0, rejected: 0, deferred: [ORG] });
    expect(events).toEqual([{ type: 'deferred', org: ORG, error: 'offline', retryAt: '2026-01-01T00:00:01.000Z' }]);
    const [row] = await db.query<{ attempts: number; last_error: string }>('SELECT attempts, last_error FROM outbox');
    expect(row).toEqual({ attempts: 1, last_error: 'offline' });
    expect((await contact(db))?.full_name).toBe('Later');

    offline = false;
    await e.push();
    expect(calls).toHaveLength(1);
    now = new Date('2026-01-01T00:00:01Z');
    expect(await e.push()).toEqual({ applied: 1, rejected: 0, deferred: [] });
    expect(calls.map((c) => c.ids)).toEqual([[id], [id]]);
  });

  it('treats a replayed result as applied without touching newer pulled state', async () => {
    const db = await localDb();
    await seedContact(db);
    await queue(db, rename('Mine'));
    // A pull after the lost response already holds a later edit by someone else.
    await db.transaction((tx) =>
      applyChanges(tx, 'sync', [{ seq: 9, entity: 'contacts', key: [C], op: 'upsert', data: contactRow({ full_name: 'Later' }) }]),
    );
    await queue(db, archive());
    const { transport } = fakePush((_o, batch) =>
      batch.map((m, i) =>
        i === 0
          ? { id: m.id, status: 'applied', reason: null, replayed: true }
          : { id: m.id, status: 'rejected', reason: 'x' },
      ),
    );
    await engine(db, transport).e.push();
    expect(await contact(db)).toMatchObject({ full_name: 'Later', archived: 0 });
  });

  it('stops without retry bookkeeping when the app is too old, keeping the queue', async () => {
    const db = await localDb();
    await seedContact(db);
    await queue(db, rename('Kept'));
    const { transport } = fakePush(() => {
      throw new SyncError('client_too_old');
    });
    await expect(engine(db, transport).e.push()).rejects.toMatchObject({ code: 'client_too_old' });
    expect(await db.query('SELECT attempts, next_attempt_at FROM outbox')).toEqual([{ attempts: 0, next_attempt_at: null }]);
    expect((await contact(db))?.full_name).toBe('Kept');
  });

  it('keeps mutations the server did not answer for a later push', async () => {
    const db = await localDb();
    await seedContact(db);
    await queue(db, rename('a'));
    const kept = await queue(db, rename('b'));
    const { transport } = fakePush((_o, batch) => [{ id: batch[0]!.id, status: 'applied', reason: null }]);
    expect(await engine(db, transport).e.push()).toEqual({ applied: 1, rejected: 0, deferred: [ORG] });
    expect(await db.query('SELECT id FROM outbox')).toEqual([{ id: kept }]);
  });

  it('coalesces concurrent pushes and picks up edits queued during a run', async () => {
    const db = await localDb();
    await seedContact(db);
    await queue(db, rename('a'));
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { transport, calls } = fakePush(async (o, b) => {
      await gate;
      return applyAll(o, b);
    });
    const { e } = engine(db, transport);
    const first = e.push();
    await new Promise((r) => setTimeout(r, 10));
    await queue(db, rename('b'));
    const second = e.push();
    const third = e.push();
    release();
    await Promise.all([first, second, third]);
    expect(calls).toHaveLength(2);
    expect(await count(db, 'outbox')).toBe(0);
  });
});
