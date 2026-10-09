import type { SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { adminClient, clientFor, createUser } from '../../tests/helpers/clients';
import type { LocalDb } from '@/db/local';
import { memoryDriver } from '@/db/local/memory';
import { migrateLocalSchema } from '@/db/schema';
import {
  enqueue,
  PullEngine,
  PushEngine,
  SyncError,
  SyncRunner,
  supabaseTransport,
  type NewMutation,
  type PushEvent,
  type PushTransport,
} from '@/sync';

type Role = 'viewer' | 'editor' | 'admin';

function must<T extends { error: { message: string } | null }>(r: T): T {
  if (r.error) throw new Error(r.error.message);
  return r;
}

interface World {
  org: string;
  pool: string;
  owner: SupabaseClient;
  contact: string;
  users: Record<'a' | 'b' | 'v', SupabaseClient>;
}

/** A fresh org with one pool, editors `a` and `b`, viewer `v`, and one contact (seeded with the service role). */
async function world(): Promise<World> {
  const admin = adminClient();
  const ownerUser = await createUser('push-owner');
  const people = { a: await createUser('push-a'), b: await createUser('push-b'), v: await createUser('push-v') };
  const org = (must(await admin.from('orgs').insert({ name: 'Push' }).select('id').single()).data as { id: string }).id;
  must(
    await admin.from('org_members').insert([
      { org_id: org, user_id: ownerUser.id, role: 'owner' },
      ...Object.values(people).map((u) => ({ org_id: org, user_id: u.id, role: 'member' })),
    ]),
  );
  const pool = (must(await admin.from('pools').insert({ org_id: org, name: 'P' }).select('id').single()).data as { id: string })
    .id;
  const owner = await clientFor(ownerUser);
  const roles: Record<'a' | 'b' | 'v', Role> = { a: 'editor', b: 'editor', v: 'viewer' };
  for (const [k, role] of Object.entries(roles)) {
    must(await owner.rpc('set_pool_member', { p_pool_id: pool, p_user_id: people[k as 'a'].id, p_role: role }));
  }
  const contact = randomUUID();
  must(await owner.rpc('create_contact', { p_id: contact, p_pool_id: pool, p_full_name: 'Start', p_address: 'Start street' }));
  return {
    org,
    pool,
    owner,
    contact,
    users: { a: await clientFor(people.a), b: await clientFor(people.b), v: await clientFor(people.v) },
  };
}

let dbSeq = 0;
interface Device {
  db: LocalDb;
  runner: SyncRunner;
  events: PushEvent[];
  queue(m: NewMutation): Promise<string>;
}

async function device(client: SupabaseClient, wrap: (t: PushTransport) => PushTransport = (t) => t): Promise<Device> {
  const db = await memoryDriver().open(`push-${++dbSeq}`);
  await migrateLocalSchema(db);
  const transport = supabaseTransport(client, { clientVersion: '0.0.0' });
  const push = new PushEngine({ db, transport: wrap(transport), backoffMs: () => 0 });
  const events: PushEvent[] = [];
  push.subscribe((e) => events.push(e));
  const runner = new SyncRunner(push, new PullEngine({ db, transport }));
  await runner.run();
  return { db, runner, events, queue: (m) => db.transaction((tx) => enqueue(tx, m)) };
}

const m = {
  update: (w: World, values: { full_name?: string; address?: string }): NewMutation => ({
    org_id: w.org,
    type: 'update_contact',
    args: {
      p_contact_id: w.contact,
      ...(values.full_name !== undefined && { p_full_name: values.full_name }),
      ...(values.address !== undefined && { p_address: values.address }),
    },
    contact_id: w.contact,
    effects: [{ table: 'contacts', key: [w.contact], op: 'patch', values }],
  }),
  archive: (w: World): NewMutation => ({
    org_id: w.org,
    type: 'set_contact_archived',
    args: { p_contact_id: w.contact, p_archived: true },
    contact_id: w.contact,
    effects: [{ table: 'contacts', key: [w.contact], op: 'patch', values: { archived: true } }],
  }),
  addPhone: (w: World, id: string, value: string): NewMutation => ({
    org_id: w.org,
    type: 'add_contact_phone',
    args: { p_id: id, p_contact_id: w.contact, p_value: value },
    contact_id: w.contact,
    effects: [
      {
        table: 'contact_phones',
        key: [id],
        op: 'put',
        row: { id, contact_id: w.contact, org_id: w.org, value, label: '', position: 0, normalised: null },
      },
    ],
  }),
  removePhone: (w: World, id: string): NewMutation => ({
    org_id: w.org,
    type: 'remove_contact_phone',
    args: { p_id: id },
    contact_id: w.contact,
    effects: [{ table: 'contact_phones', key: [id], op: 'delete' }],
  }),
  addTag: (w: World, tag: string): NewMutation => ({
    org_id: w.org,
    type: 'add_contact_tag',
    args: { p_contact_id: w.contact, p_tag: tag },
    contact_id: w.contact,
    effects: [{ table: 'contact_tags', key: [w.contact, tag], op: 'put', row: { contact_id: w.contact, org_id: w.org, tag } }],
  }),
  note: (w: World, body: string): NewMutation => ({
    org_id: w.org,
    type: 'add_note',
    args: { p_id: randomUUID(), p_contact_id: w.contact, p_body: body },
    contact_id: w.contact,
    effects: [],
  }),
};

async function snapshot(d: Device, contact: string) {
  const [c] = await d.db.query<{ full_name: string; address: string; archived: number }>(
    'SELECT full_name, address, archived FROM contacts WHERE id = ?',
    [contact],
  );
  const col = async (sql: string) => (await d.db.query<{ v: string }>(sql, [contact])).map((r) => r.v).sort();
  return {
    ...c,
    phones: await col('SELECT value AS v FROM contact_phones WHERE contact_id = ?'),
    tags: await col('SELECT tag AS v FROM contact_tags WHERE contact_id = ?'),
    outbox: (await d.db.query('SELECT id FROM outbox')).length,
  };
}

describe('outbox and push (real backend)', () => {
  it('reconciles offline edits of two clients: later accepted wins per field, set additions all survive', async () => {
    const w = await world();
    const [a, b] = [await device(w.users.a), await device(w.users.b)];

    await a.queue(m.update(w, { full_name: 'Alpha', address: 'A street' }));
    await a.queue(m.addPhone(w, randomUUID(), '+911111111111'));
    await a.queue(m.addTag(w, 'from-a'));
    await b.queue(m.update(w, { full_name: 'Beta' }));
    await b.queue(m.addPhone(w, randomUUID(), '+922222222222'));
    await b.queue(m.addTag(w, 'from-b'));
    expect(await snapshot(a, w.contact)).toMatchObject({ full_name: 'Alpha', phones: ['+911111111111'], tags: ['from-a'] });

    // Offline until here; a reconnects first, so b's writes are accepted later.
    expect((await a.runner.run()).push).toEqual({ applied: 3, rejected: 0, deferred: [] });
    const midB = await b.runner.run();
    expect(midB.push).toEqual({ applied: 3, rejected: 0, deferred: [] });
    await a.runner.run();

    const expected = {
      full_name: 'Beta',
      address: 'A street',
      archived: 0,
      phones: ['+911111111111', '+922222222222'],
      tags: ['from-a', 'from-b'],
      outbox: 0,
    };
    expect(await snapshot(a, w.contact)).toEqual(expected);
    expect(await snapshot(b, w.contact)).toEqual(expected);
    expect(a.events).toEqual([]);
    expect(b.events).toEqual([]);
  });

  it('archive beats an edit accepted before it', async () => {
    const w = await world();
    const [a, b] = [await device(w.users.a), await device(w.users.b)];
    await a.queue(m.archive(w));
    await b.queue(m.update(w, { full_name: 'Edited' }));
    await b.runner.run();
    await a.runner.run();
    await b.runner.run();
    for (const d of [a, b]) expect(await snapshot(d, w.contact)).toMatchObject({ full_name: 'Edited', archived: 1, outbox: 0 });
  });

  it('archive beats an edit accepted after it: the edit is rejected, undone locally and reported', async () => {
    const w = await world();
    const [a, b] = [await device(w.users.a), await device(w.users.b)];
    await a.queue(m.archive(w));
    const edit = await b.queue(m.update(w, { full_name: 'Too late' }));
    const tag = await b.queue(m.addTag(w, 'late'));
    expect(await snapshot(b, w.contact)).toMatchObject({ full_name: 'Too late', tags: ['late'] });
    await a.runner.run();
    expect((await b.runner.run()).push).toEqual({ applied: 0, rejected: 2, deferred: [] });
    expect(b.events).toEqual([
      {
        type: 'rejected',
        mutations: [
          { id: edit, org_id: w.org, type: 'update_contact', contact_id: w.contact, reason: 'contact_archived' },
          { id: tag, org_id: w.org, type: 'add_contact_tag', contact_id: w.contact, reason: 'contact_archived' },
        ],
      },
    ]);
    await a.runner.run();
    for (const d of [a, b]) {
      expect(await snapshot(d, w.contact)).toEqual({
        full_name: 'Start', address: 'Start street', archived: 1, phones: [], tags: [], outbox: 0,
      });
    }
  });

  it('undoes and reports an edit the database refuses (viewer)', async () => {
    const w = await world();
    const v = await device(w.users.v);
    await v.queue(m.update(w, { full_name: 'Viewer edit' }));
    expect((await snapshot(v, w.contact)).full_name).toBe('Viewer edit');
    expect((await v.runner.run()).push).toMatchObject({ applied: 0, rejected: 1 });
    expect((await snapshot(v, w.contact)).full_name).toBe('Start');
    const [e] = v.events;
    expect(e?.type === 'rejected' && e.mutations[0]?.reason).toBeTruthy();
  });

  it('applies a queue in order across batches', async () => {
    const w = await world();
    const a = await device(w.users.a);
    const [p1, p2] = [randomUUID(), randomUUID()];
    await a.queue(m.addPhone(w, p1, '+933333333333'));
    await a.queue(m.removePhone(w, p1));
    await a.queue(m.addPhone(w, p2, '+944444444444'));
    await a.queue(m.update(w, { full_name: 'First' }));
    await a.queue(m.update(w, { full_name: 'Second' }));
    expect(await snapshot(a, w.contact)).toMatchObject({ full_name: 'Second', phones: ['+944444444444'] });
    await a.runner.run();
    expect(await snapshot(a, w.contact)).toMatchObject({ full_name: 'Second', phones: ['+944444444444'], outbox: 0 });
    const b = await device(w.users.b);
    expect(await snapshot(b, w.contact)).toMatchObject({ full_name: 'Second', phones: ['+944444444444'] });
  });

  it('retries a batch whose response was lost without applying it twice', async () => {
    const w = await world();
    let lose = true;
    const a = await device(w.users.a, (t) => ({
      async push(org, batch) {
        const results = await t.push(org, batch);
        if (lose) {
          lose = false;
          throw new SyncError('offline');
        }
        return results;
      },
    }));
    const note = await a.queue(m.note(w, 'once'));
    await a.queue(m.update(w, { full_name: 'Retried' }));
    const first = await a.runner.run();
    expect(first.push).toEqual({ applied: 0, rejected: 0, deferred: [w.org] });
    expect(a.events).toMatchObject([{ type: 'deferred', org: w.org, error: 'offline' }]);
    expect((await snapshot(a, w.contact)).full_name).toBe('Retried');

    expect((await a.runner.run()).push).toEqual({ applied: 2, rejected: 0, deferred: [] });
    const notes = await a.db.query<{ body: string }>(
      "SELECT body FROM timeline_entries WHERE contact_id = ? AND kind = 'note'",
      [w.contact],
    );
    expect(notes).toEqual([{ body: 'once' }]);
    const server = must(await w.users.a.from('timeline_entries').select('id').eq('contact_id', w.contact).eq('kind', 'note'));
    expect(server.data).toHaveLength(1);
    expect(note).toBeTruthy();
    expect((await snapshot(a, w.contact)).full_name).toBe('Retried');
  });
});
