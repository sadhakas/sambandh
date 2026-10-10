import type { SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { adminClient, clientFor, createUser } from '../../tests/helpers/clients';
import type { LocalDb } from '@/db/local';
import { memoryDriver } from '@/db/local/memory';
import { migrateLocalSchema } from '@/db/schema';
import { createContact, updateContact, type MutationContext } from '@/mutations';
import { accountSync, type AccountSync } from '@/sync';

/** Local write on one device to the change being in another device's local db (§8.2). */
const BUDGET_MS = 3_000;
/** Long enough that only realtime pings, never the poll, can meet the budget. */
const POLL_MS = 10 * 60_000;

function must<T extends { error: { message: string } | null }>(r: T): T {
  if (r.error) throw new Error(r.error.message);
  return r;
}

interface World {
  org: string;
  pool: string;
  owner: SupabaseClient;
  users: Record<'a' | 'b', { id: string; client: SupabaseClient }>;
}

async function world(): Promise<World> {
  const admin = adminClient();
  const ownerUser = await createUser('live-owner');
  const people = { a: await createUser('live-a'), b: await createUser('live-b') };
  const org = (must(await admin.from('orgs').insert({ name: 'Live' }).select('id').single()).data as { id: string }).id;
  must(
    await admin.from('org_members').insert([
      { org_id: org, user_id: ownerUser.id, role: 'owner' },
      ...Object.values(people).map((u) => ({ org_id: org, user_id: u.id, role: 'member' })),
    ]),
  );
  const pool = (must(await admin.from('pools').insert({ org_id: org, name: 'P' }).select('id').single()).data as { id: string })
    .id;
  const owner = await clientFor(ownerUser);
  for (const u of Object.values(people)) {
    must(await owner.rpc('set_pool_member', { p_pool_id: pool, p_user_id: u.id, p_role: 'editor' }));
  }
  return {
    org,
    pool,
    owner,
    users: {
      a: { id: people.a.id, client: await clientFor(people.a) },
      b: { id: people.b.id, client: await clientFor(people.b) },
    },
  };
}

let dbSeq = 0;
const running: AccountSync[] = [];

interface Device {
  db: LocalDb;
  sync: AccountSync;
  ctx: MutationContext;
}

async function device(user: { id: string; client: SupabaseClient }): Promise<Device> {
  const db = await memoryDriver().open(`live-${++dbSeq}`);
  await migrateLocalSchema(db);
  const sync = accountSync(user.client, db, { clientVersion: '0.0.0', pollMs: POLL_MS });
  running.push(sync);
  return { db, sync, ctx: { db, userId: user.id, onQueued: () => sync.live.request() } };
}

/** Starts live sync and waits until the first sync is done and every topic is joined. */
async function online(d: Device): Promise<void> {
  d.sync.live.start();
  await until(() => d.sync.live.state.realtime === 'connected' && d.sync.live.state.lastSyncAt !== null, 15_000);
}

async function until(check: () => boolean | Promise<boolean>, timeoutMs: number): Promise<number> {
  const start = Date.now();
  for (;;) {
    if (await check()) return Date.now() - start;
    if (Date.now() - start > timeoutMs) throw new Error(`not reached within ${timeoutMs} ms`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

const nameOf = async (db: LocalDb, id: string) =>
  (await db.query<{ full_name: string }>('SELECT full_name FROM contacts WHERE id = ?', [id]))[0]?.full_name;

afterEach(() => {
  for (const s of running.splice(0)) s.live.stop();
});

describe('live sync against the backend', () => {
  it(`shows a contact created on one device on another within ${BUDGET_MS} ms, and edits both ways`, async () => {
    const w = await world();
    const a = await device(w.users.a);
    const b = await device(w.users.b);
    await online(a);
    await online(b);

    const id = randomUUID();
    const t0 = Date.now();
    await createContact(a.ctx, { id, poolId: w.pool, fullName: 'Live One', phones: [{ value: '+919800000001' }] });
    expect(await nameOf(a.db, id)).toBe('Live One');
    await until(async () => (await nameOf(b.db, id)) === 'Live One', BUDGET_MS);
    const created = Date.now() - t0;
    const phones = await b.db.query('SELECT value FROM contact_phones WHERE contact_id = ?', [id]);
    expect(phones).toEqual([{ value: '+919800000001' }]);

    const t1 = Date.now();
    await updateContact(b.ctx, id, { fullName: 'Live Two' });
    await until(async () => (await nameOf(a.db, id)) === 'Live Two', BUDGET_MS);
    const edited = Date.now() - t1;
    console.info(`live sync: create seen after ${created} ms, edit seen after ${edited} ms (budget ${BUDGET_MS} ms)`);
  });

  it('delivers org-level changes over the org topic', async () => {
    const w = await world();
    const b = await device(w.users.b);
    await online(b);
    const description = randomUUID();
    must(await w.owner.rpc('update_pool', { p_pool_id: w.pool, p_description: description }));
    await until(
      async () =>
        (await b.db.query<{ description: string }>('SELECT description FROM pools WHERE id = ?', [w.pool]))[0]
          ?.description === description,
      BUDGET_MS,
    );
  });

  it('subscribes to a pool topic gained while running and receives its changes', async () => {
    const w = await world();
    const b = await device(w.users.b);
    await online(b);
    const pool2 = (
      must(await adminClient().from('pools').insert({ org_id: w.org, name: 'P2' }).select('id').single()).data as {
        id: string;
      }
    ).id;
    // The role change pings the org topic; the following pull adds the pool topic.
    must(await w.owner.rpc('set_pool_member', { p_pool_id: pool2, p_user_id: w.users.b.id, p_role: 'viewer' }));
    await until(async () => {
      const r = await b.db.query('SELECT 1 FROM my_pool_roles WHERE pool_id = ?', [pool2]);
      return r.length === 1 && b.sync.live.state.realtime === 'connected';
    }, 10_000);

    const id = randomUUID();
    must(await w.owner.rpc('create_contact', { p_id: id, p_pool_id: pool2, p_full_name: 'In P2' }));
    await until(async () => (await nameOf(b.db, id)) === 'In P2', BUDGET_MS);
  });

  it('catches up on changes made while it was stopped and pushes edits queued meanwhile', async () => {
    const w = await world();
    const a = await device(w.users.a);
    await online(a);
    a.sync.live.stop();

    const remote = randomUUID();
    must(await w.owner.rpc('create_contact', { p_id: remote, p_pool_id: w.pool, p_full_name: 'While Away' }));
    const local = randomUUID();
    await createContact(a.ctx, { id: local, poolId: w.pool, fullName: 'Queued Offline' });
    expect(await a.db.query('SELECT type FROM outbox')).toEqual([{ type: 'create_contact' }]);

    await online(a);
    await until(async () => (await nameOf(a.db, remote)) === 'While Away', BUDGET_MS);
    await until(async () => (await a.db.query('SELECT 1 FROM outbox')).length === 0, BUDGET_MS);
    const server = must(await w.owner.from('contacts').select('full_name').eq('id', local).single()).data;
    expect(server).toEqual({ full_name: 'Queued Offline' });
  });
});
