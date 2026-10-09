import type { SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { adminClient, clientFor, createUser, type TestUser } from '../../tests/helpers/clients';
import type { LocalDb } from '@/db/local';
import { memoryDriver } from '@/db/local/memory';
import { migrateLocalSchema, searchContacts } from '@/db/schema';
import { PullEngine, SyncError, orgStream, readCursor, supabaseTransport, type PullEvent } from '@/sync';

type Role = 'viewer' | 'editor' | 'admin';

function must<T extends { error: { message: string } | null }>(r: T): T {
  if (r.error) throw new Error(r.error.message);
  return r;
}

interface World {
  org: string;
  p1: string;
  p2: string;
  owner: SupabaseClient;
  alice: TestUser;
  aliceClient: SupabaseClient;
}

/** A fresh org with pools P1, P2 and a member `alice` holding `roles` (seeded with the service role). */
async function world(roles: Partial<Record<'p1' | 'p2', Role>>): Promise<World> {
  const admin = adminClient();
  const ownerUser = await createUser('pull-owner');
  const alice = await createUser('pull-alice');
  const org = (must(await admin.from('orgs').insert({ name: 'Pull' }).select('id').single()).data as { id: string }).id;
  must(
    await admin.from('org_members').insert([
      { org_id: org, user_id: ownerUser.id, role: 'owner' },
      { org_id: org, user_id: alice.id, role: 'member' },
    ]),
  );
  const pools = must(
    await admin.from('pools').insert([{ org_id: org, name: 'P1' }, { org_id: org, name: 'P2' }]).select('id, name'),
  ).data as { id: string; name: string }[];
  const p1 = pools.find((p) => p.name === 'P1')!.id;
  const p2 = pools.find((p) => p.name === 'P2')!.id;
  const owner = await clientFor(ownerUser);
  const w = { org, p1, p2, owner, alice, aliceClient: await clientFor(alice) };
  for (const [pool, role] of Object.entries(roles)) await setRole(w, pool === 'p1' ? p1 : p2, role);
  return w;
}

async function setRole(w: World, pool: string, role: Role) {
  must(await w.owner.rpc('set_pool_member', { p_pool_id: pool, p_user_id: w.alice.id, p_role: role }));
}

async function contact(w: World, pools: string[], name = 'Contact'): Promise<string> {
  const id = randomUUID();
  const [first, ...rest] = pools;
  must(await w.owner.rpc('create_contact', { p_id: id, p_pool_id: first, p_full_name: name }));
  for (const p of rest) must(await w.owner.rpc('add_contact_to_pool', { p_contact_id: id, p_pool_id: p }));
  return id;
}

async function addPhone(w: World, contactId: string, value: string): Promise<string> {
  const id = randomUUID();
  must(await w.owner.rpc('add_contact_phone', { p_id: id, p_contact_id: contactId, p_value: value }));
  return id;
}

let dbSeq = 0;
async function localDb(): Promise<LocalDb> {
  const db = await memoryDriver().open(`pull-${++dbSeq}`);
  await migrateLocalSchema(db);
  return db;
}

async function engineFor(client: SupabaseClient, pageSize = 500) {
  const db = await localDb();
  const engine = new PullEngine({ db, transport: supabaseTransport(client, { clientVersion: '0.0.0' }), pageSize });
  const events: PullEvent[] = [];
  engine.subscribe((e) => events.push(e));
  return { db, engine, events };
}

const ids = async (db: LocalDb, sql: string, params: string[] = []) =>
  (await db.query<{ id: string }>(sql, params)).map((r) => r.id).sort();
const count = async (db: LocalDb, table: string, where = '1', params: string[] = []) =>
  (await db.query<{ n: number }>(`SELECT count(*) AS n FROM ${table} WHERE ${where}`, params))[0]?.n ?? 0;

async function queue(db: LocalDb, org: string, contactId: string): Promise<string> {
  const id = randomUUID();
  await db.run(
    'INSERT INTO outbox (id, org_id, type, args, contact_id, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    [id, org, 'update_contact', JSON.stringify({ p_contact_id: contactId }), contactId, new Date().toISOString()],
  );
  return id;
}

describe('initial sync', () => {
  it('pulls everything visible in pages with progress, into searchable local tables', async () => {
    const w = await world({ p1: 'viewer' });
    const level = randomUUID();
    must(await w.owner.rpc('create_level', { p_id: level, p_org_id: w.org, p_name: 'Hot' }));
    const visible: string[] = [];
    for (let i = 0; i < 12; i++) {
      const id = await contact(w, [w.p1], `Initial Person ${i}`);
      await addPhone(w, id, `+91 98450 1${String(i).padStart(4, '0')}`);
      visible.push(id);
    }
    const hidden = await contact(w, [w.p2], 'Hidden Person');

    const { db, engine, events } = await engineFor(w.aliceClient, 7);
    const summary = await engine.sync();

    expect(summary.orgs).toEqual([w.org]);
    expect(await ids(db, 'SELECT id FROM contacts')).toEqual([...visible].sort());
    expect(await count(db, 'contact_phones')).toBe(12);
    expect(await count(db, 'contacts', 'id = ?', [hidden])).toBe(0);
    expect(await ids(db, 'SELECT id FROM pools')).toEqual([w.p1, w.p2].sort());
    expect(await count(db, 'levels', 'id = ?', [level])).toBe(1);
    expect(await ids(db, 'SELECT id FROM orgs')).toEqual([w.org]);
    expect(await db.query('SELECT pool_id, role, implicit FROM my_pool_roles')).toEqual([
      { pool_id: w.p1, role: 'viewer', implicit: 0 },
    ]);
    expect(await count(db, 'org_members', 'org_id = ?', [w.org])).toBe(2);

    const progress = events.filter((e) => e.type === 'progress' && e.stream === orgStream(w.org));
    expect(progress.length).toBeGreaterThan(3);
    const cursors = progress.map((e) => (e.type === 'progress' ? e.cursor : -1));
    expect(cursors).toEqual([...cursors].sort((a, b) => a - b));
    const last = progress.at(-1);
    expect(last?.type === 'progress' && last.cursor === last.head && last.start === 0).toBe(true);
    expect(await readCursor(db, orgStream(w.org))).toBe(cursors.at(-1));

    const hits = await searchContacts(db, { text: 'initial person 7', orgId: w.org });
    expect(hits.map((h) => h.id)).toEqual([visible[7]]);
  });

  it('fails offline without touching local data or cursors', async () => {
    const w = await world({ p1: 'viewer' });
    await contact(w, [w.p1]);
    const { db, engine } = await engineFor(w.aliceClient);
    await engine.sync();
    const cursor = await readCursor(db, orgStream(w.org));

    const session = (await w.aliceClient.auth.getSession()).data.session!;
    const { createClient } = await import('@supabase/supabase-js');
    const dead = createClient('http://127.0.0.1:9', process.env.SUPABASE_ANON_KEY ?? '', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${session.access_token}` } },
    });
    const offline = new PullEngine({ db, transport: supabaseTransport(dead, { clientVersion: '0.0.0' }) });
    await expect(offline.sync()).rejects.toEqual(new SyncError('offline'));
    expect(await count(db, 'contacts')).toBe(1);
    expect(await readCursor(db, orgStream(w.org))).toBe(cursor);
  });
});

describe('incremental sync', () => {
  it('applies later edits, child adds and removals, soft and hard deletes from the cursor on', async () => {
    const w = await world({ p1: 'viewer' });
    const a = await contact(w, [w.p1], 'Before Name');
    const b = await contact(w, [w.p1], 'To Purge');
    const phone = await addPhone(w, a, '+919845011111');
    const note = randomUUID();
    must(await w.owner.rpc('add_note', { p_id: note, p_contact_id: a, p_body: 'first note' }));
    const { db, engine, events } = await engineFor(w.aliceClient);
    await engine.sync();
    expect(await count(db, 'timeline_entries', 'id = ?', [note])).toBe(1);
    const cursor = await readCursor(db, orgStream(w.org));

    must(await w.owner.rpc('update_contact', { p_contact_id: a, p_full_name: 'After Name' }));
    const phone2 = await addPhone(w, a, '+919845022222');
    must(await w.owner.rpc('remove_contact_phone', { p_id: phone }));
    must(await w.owner.rpc('delete_timeline_entry', { p_id: note }));
    must(await w.owner.rpc('set_contact_archived', { p_contact_id: b, p_archived: true }));
    must(await w.owner.rpc('purge_contact', { p_contact_id: b }));
    events.length = 0;
    await engine.sync();

    const progress = events.find((e) => e.type === 'progress' && e.stream === orgStream(w.org));
    expect(progress?.type === 'progress' && progress.start).toBe(cursor);
    expect((await db.query('SELECT full_name FROM contacts WHERE id = ?', [a]))[0]).toEqual({ full_name: 'After Name' });
    expect(await ids(db, 'SELECT id FROM contact_phones')).toEqual([phone2]);
    expect(await count(db, 'timeline_entries', 'id = ?', [note])).toBe(0);
    expect(await count(db, 'contacts', 'id = ?', [b])).toBe(0);
    expect(await count(db, 'timeline_entries', 'contact_id = ?', [b])).toBe(0);
    expect((await searchContacts(db, { text: 'after', orgId: w.org })).map((h) => h.id)).toEqual([a]);
    expect(await searchContacts(db, { text: 'before', orgId: w.org })).toEqual([]);
  });

  it('drops a private reminder once it is reassigned away from this user', async () => {
    const w = await world({ p1: 'editor' });
    const c = await contact(w, [w.p1]);
    const rid = randomUUID();
    must(
      await w.owner.rpc('create_reminder', {
        p_id: rid, p_contact_id: c, p_title: 'private', p_due_date: '2030-01-01', p_visibility: 'private',
        p_assignee_id: w.alice.id, p_timezone: 'Asia/Kolkata',
      }),
    );
    const { db, engine } = await engineFor(w.aliceClient);
    await engine.sync();
    expect(await count(db, 'reminders', 'id = ?', [rid])).toBe(1);
    const other = await createUser('pull-other');
    must(await adminClient().from('org_members').insert({ org_id: w.org, user_id: other.id, role: 'admin' }));
    must(await w.owner.rpc('assign_reminder', { p_id: rid, p_assignee_id: other.id }));
    await engine.sync();
    expect(await count(db, 'reminders', 'id = ?', [rid])).toBe(0);
  });
});

describe('access loss', () => {
  it('purges contacts lost with a pool, keeps those reachable via another pool, discards their queued edits', async () => {
    const w = await world({ p1: 'viewer', p2: 'viewer' });
    const both = await contact(w, [w.p1, w.p2], 'In Both');
    const onlyP1 = await contact(w, [w.p1], 'Only P1');
    await addPhone(w, onlyP1, '+919845033333');
    must(await w.owner.rpc('add_note', { p_id: randomUUID(), p_contact_id: onlyP1, p_body: 'gone soon' }));
    const { db, engine, events } = await engineFor(w.aliceClient);
    await engine.sync();
    must(
      await w.aliceClient.rpc('set_match_mark', {
        p_id: randomUUID(), p_kind: 'not_same_person', p_contact_a: both, p_contact_b: onlyP1,
      }),
    );
    await engine.sync();
    expect(await count(db, 'match_marks')).toBe(1);
    const lostEdit = await queue(db, w.org, onlyP1);
    const keptEdit = await queue(db, w.org, both);

    must(await w.owner.rpc('remove_pool_member', { p_pool_id: w.p1, p_user_id: w.alice.id }));
    events.length = 0;
    await engine.sync();

    expect(await ids(db, 'SELECT id FROM contacts')).toEqual([both]);
    expect(await count(db, 'contact_phones', 'contact_id = ?', [onlyP1])).toBe(0);
    expect(await count(db, 'timeline_entries', 'contact_id = ?', [onlyP1])).toBe(0);
    expect(await count(db, 'contact_pools', 'contact_id = ?', [onlyP1])).toBe(0);
    expect(await count(db, 'match_marks')).toBe(0);
    expect(await searchContacts(db, { text: 'only', orgId: w.org })).toEqual([]);
    expect(await ids(db, 'SELECT id FROM outbox')).toEqual([keptEdit]);
    expect(events.filter((e) => e.type === 'discarded')).toEqual([
      {
        type: 'discarded',
        reason: 'access_revoked',
        mutations: [{ id: lostEdit, org_id: w.org, type: 'update_contact', contact_id: onlyP1 }],
      },
    ]);
    expect(await db.query('SELECT pool_id FROM my_pool_roles')).toEqual([{ pool_id: w.p2 }]);
  });

  it('purges a contact removed from the only pool this user reads', async () => {
    const w = await world({ p1: 'viewer' });
    const c = await contact(w, [w.p1, w.p2]);
    const { db, engine } = await engineFor(w.aliceClient);
    await engine.sync();
    expect(await count(db, 'contacts', 'id = ?', [c])).toBe(1);
    must(await w.owner.rpc('remove_contact_from_pool', { p_contact_id: c, p_pool_id: w.p1 }));
    await engine.sync();
    expect(await count(db, 'contacts', 'id = ?', [c])).toBe(0);
  });

  it('wipes only the removed org and its queued edits', async () => {
    const w = await world({ p1: 'viewer' });
    const kept = await world({ p1: 'viewer' });
    must(await adminClient().from('org_members').insert({ org_id: kept.org, user_id: w.alice.id, role: 'member' }));
    must(await kept.owner.rpc('set_pool_member', { p_pool_id: kept.p1, p_user_id: w.alice.id, p_role: 'viewer' }));
    const lost = await contact(w, [w.p1], 'Lost Org Person');
    await addPhone(w, lost, '+919845044444');
    const stays = await contact(kept, [kept.p1], 'Kept Org Person');
    const { db, engine, events } = await engineFor(w.aliceClient);
    await engine.sync();
    expect(await ids(db, 'SELECT id FROM contacts')).toEqual([lost, stays].sort());
    const lostEdit = await queue(db, w.org, lost);
    const keptEdit = await queue(db, kept.org, stays);

    must(await w.owner.rpc('remove_org_member', { p_org_id: w.org, p_user_id: w.alice.id }));
    events.length = 0;
    const summary = await engine.sync();

    expect(summary.removed).toEqual([w.org]);
    expect(summary.orgs).toEqual([kept.org]);
    expect(events).toContainEqual({ type: 'org_removed', org: w.org });
    expect(events).toContainEqual({
      type: 'discarded',
      reason: 'access_revoked',
      mutations: [{ id: lostEdit, org_id: w.org, type: 'update_contact', contact_id: lost }],
    });
    for (const t of ['contacts', 'contact_pools', 'contact_phones', 'pools', 'org_members', 'my_pool_roles']) {
      expect(await count(db, t, 'org_id = ?', [w.org])).toBe(0);
    }
    expect(await ids(db, 'SELECT id FROM orgs')).toEqual([kept.org]);
    expect(await ids(db, 'SELECT id FROM contacts')).toEqual([stays]);
    expect(await count(db, 'sync_cursor', 'stream = ?', [orgStream(w.org)])).toBe(0);
    expect(await ids(db, 'SELECT id FROM outbox')).toEqual([keptEdit]);
    expect(await searchContacts(db, { text: 'person', orgId: null }).then((h) => h.map((x) => x.id))).toEqual([stays]);

    events.length = 0;
    await engine.sync();
    expect(events.filter((e) => e.type === 'org_removed')).toEqual([]);
  });
});

describe('access gain', () => {
  it('pulls the org from cursor 0 when added to a pool with existing contacts', async () => {
    const w = await world({ p1: 'viewer' });
    const inP2 = await contact(w, [w.p2], 'Earlier In P2');
    await addPhone(w, inP2, '+919845055555');
    const { db, engine } = await engineFor(w.aliceClient);
    await engine.sync();
    expect(await count(db, 'contacts', 'id = ?', [inP2])).toBe(0);

    await setRole(w, w.p2, 'viewer');
    const summary = await engine.sync();
    expect(summary.refetched).toEqual([w.org]);
    expect(await count(db, 'contacts', 'id = ?', [inP2])).toBe(1);
    expect(await count(db, 'contact_phones', 'contact_id = ?', [inP2])).toBe(1);

    expect((await engine.sync()).refetched).toEqual([]);
  });

  it('pulls the org from cursor 0 when promoted to org admin', async () => {
    const w = await world({ p1: 'viewer' });
    const inP2 = await contact(w, [w.p2]);
    const { db, engine } = await engineFor(w.aliceClient);
    await engine.sync();
    must(await adminClient().from('org_members').update({ role: 'admin' }).eq('org_id', w.org).eq('user_id', w.alice.id));
    expect((await engine.sync()).refetched).toEqual([w.org]);
    expect(await count(db, 'contacts', 'id = ?', [inP2])).toBe(1);
    expect(await count(db, 'my_pool_roles', 'implicit = 1')).toBe(2);
  });

  it('fetches a contact added to one of this user\'s pools after its rows were passed', async () => {
    const w = await world({ p1: 'viewer' });
    const moved = await contact(w, [w.p2], 'Moved Later');
    await addPhone(w, moved, '+919845066666');
    const { db, engine } = await engineFor(w.aliceClient);
    await engine.sync();
    must(await w.owner.rpc('add_contact_to_pool', { p_contact_id: moved, p_pool_id: w.p1 }));
    const summary = await engine.sync();
    expect(summary.refetched).toEqual([]);
    expect(await count(db, 'contacts', 'id = ?', [moved])).toBe(1);
    expect(await count(db, 'contact_phones', 'contact_id = ?', [moved])).toBe(1);
  });

  it('pulls a newly joined org from the start', async () => {
    const w = await world({ p1: 'viewer' });
    const other = await world({});
    const c = await contact(other, [other.p1]);
    const { db, engine } = await engineFor(w.aliceClient);
    await engine.sync();
    must(await adminClient().from('org_members').insert({ org_id: other.org, user_id: w.alice.id, role: 'member' }));
    must(await other.owner.rpc('set_pool_member', { p_pool_id: other.p1, p_user_id: w.alice.id, p_role: 'viewer' }));
    const summary = await engine.sync();
    expect(summary.orgs.sort()).toEqual([w.org, other.org].sort());
    expect(await count(db, 'contacts', 'id = ?', [c])).toBe(1);
  });
});

describe('match marks stream', () => {
  it('pulls this user\'s marks across orgs and applies clears', async () => {
    const w = await world({ p1: 'viewer' });
    const a = await contact(w, [w.p1]);
    const b = await contact(w, [w.p1]);
    const pair = randomUUID();
    const ignore = randomUUID();
    must(await w.aliceClient.rpc('set_match_mark', { p_id: pair, p_kind: 'not_same_person', p_contact_a: a, p_contact_b: b }));
    must(await w.aliceClient.rpc('set_match_mark', { p_id: ignore, p_kind: 'ignore_value', p_value: '+919845077777' }));
    const { db, engine } = await engineFor(w.aliceClient);
    await engine.sync();
    expect(await ids(db, 'SELECT id FROM match_marks')).toEqual([pair, ignore].sort());
    expect((await db.query('SELECT kind, value FROM match_marks WHERE id = ?', [ignore]))[0]).toEqual({
      kind: 'ignore_value',
      value: '+919845077777',
    });
    must(await w.aliceClient.rpc('clear_match_mark', { p_id: pair }));
    await engine.sync();
    expect(await ids(db, 'SELECT id FROM match_marks')).toEqual([ignore]);
  });
});
