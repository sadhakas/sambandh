import type { SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { adminClient, clientFor, createUser } from '../../tests/helpers/clients';
import { AccountManager, memoryKv } from '@/auth';
import { writeRegistry } from '@/auth/registry';
import { memoryDriver } from '@/db/local/memory';
import { AccountLease, LEASE_MS, LeaseGuard } from '@/lease';
import { createContact } from '@/mutations';
import { accountSync, type AccountSync } from '@/sync';

const DAY = 24 * 60 * 60 * 1000;

function must<T extends { error: { message: string } | null }>(r: T): T {
  if (r.error) throw new Error(r.error.message);
  return r;
}

async function until(check: () => boolean | Promise<boolean>, timeoutMs = 15_000): Promise<void> {
  const start = Date.now();
  while (!(await check())) {
    if (Date.now() - start > timeoutMs) throw new Error(`not reached within ${timeoutMs} ms`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

const running = new Map<string, AccountSync>();
afterEach(() => {
  for (const s of running.values()) s.live.stop();
  running.clear();
});

describe('14-day lease against the backend', () => {
  it('wipes only the expired account, keeps it signed in, and refills and unlocks it on reconnect', async () => {
    const admin = adminClient();
    const ownerUser = await createUser('lease-owner');
    const people = { a: await createUser('lease-a'), b: await createUser('lease-b') };
    const org = (must(await admin.from('orgs').insert({ name: 'Lease' }).select('id').single()).data as { id: string }).id;
    must(
      await admin.from('org_members').insert([
        { org_id: org, user_id: ownerUser.id, role: 'owner' },
        { org_id: org, user_id: people.a.id, role: 'member' },
        { org_id: org, user_id: people.b.id, role: 'member' },
      ]),
    );
    const pool = (must(await admin.from('pools').insert({ org_id: org, name: 'P' }).select('id').single()).data as { id: string })
      .id;
    const owner = await clientFor(ownerUser);
    for (const u of Object.values(people)) {
      must(await owner.rpc('set_pool_member', { p_pool_id: pool, p_user_id: u.id, p_role: 'editor' }));
    }
    const contact = randomUUID();
    must(await owner.rpc('create_contact', { p_id: contact, p_pool_id: pool, p_full_name: 'Kept On Server' }));
    const clients: Record<string, SupabaseClient> = {
      [people.a.id]: await clientFor(people.a),
      [people.b.id]: await clientFor(people.b),
    };

    // One device with both accounts signed in. The lease runs on a faked clock: real time plus `skew`.
    const store = memoryKv();
    writeRegistry(store, {
      accounts: [
        { id: people.a.id, email: 'a@lease.test' },
        { id: people.b.id, email: 'b@lease.test' },
      ],
      activeId: people.a.id,
    });
    const manager = new AccountManager({
      store,
      driver: memoryDriver(),
      createClient: () => {
        throw new Error('sessions come from the fixture clients');
      },
    });
    let skew = 0;
    const lease = new AccountLease({ store, now: () => Date.now() + skew });
    const startSync = async (id: string) => {
      const sync = accountSync(clients[id]!, await manager.db(id), {
        clientVersion: '0.0.0',
        pollMs: 60 * 60_000,
        onSynced: (at) => lease.synced(id, new Date(at.getTime() + skew)),
      });
      running.set(id, sync);
      sync.live.start();
      return sync;
    };
    const guard = new LeaseGuard({
      lease,
      accounts: () => manager.accounts().map((a) => a.id),
      wipe: async (id) => {
        running.get(id)?.live.stop();
        running.delete(id);
        await manager.reset(id);
      },
    });
    const names = async (id: string) =>
      (await (await manager.db(id)).query<{ full_name: string }>('SELECT full_name FROM contacts')).map((r) => r.full_name);

    expect(await guard.check()).toEqual([]);
    const a = await startSync(people.a.id);
    await startSync(people.b.id);
    await until(async () => (await names(people.a.id)).includes('Kept On Server'));
    await until(async () => (await names(people.b.id)).includes('Kept On Server'));

    // Account A goes offline and leaves an unsynced edit; B keeps syncing.
    a.live.stop();
    // A run already in flight still completes and renews the lease; let it land before moving the clock.
    await until(() => !a.live.state.syncing);
    const aDb = await manager.db(people.a.id);
    await createContact({ db: aDb, userId: people.a.id }, { id: randomUUID(), poolId: pool, fullName: 'Never Pushed' });
    skew = 10 * DAY;
    running.get(people.b.id)!.live.resume();
    await until(() => Date.parse(lease.state(people.b.id)!.lastSyncAt) >= Date.now() + 10 * DAY - 60_000);

    skew = LEASE_MS + 60_000;
    expect(await guard.check()).toEqual([people.a.id]);
    expect(lease.state(people.a.id)?.locked).toBe(true);
    expect(lease.state(people.b.id)?.locked).toBe(false);
    expect(await names(people.a.id)).toEqual([]);
    expect(await (await manager.db(people.a.id)).query('SELECT * FROM outbox')).toEqual([]);
    expect(await names(people.b.id)).toEqual(['Kept On Server']);
    expect(manager.accounts().map((x) => x.id)).toEqual([people.a.id, people.b.id]);

    // Reconnecting with the kept session refills from scratch and unlocks.
    await startSync(people.a.id);
    await until(() => lease.state(people.a.id)?.locked === false);
    expect(await names(people.a.id)).toEqual(['Kept On Server']);
    expect(await guard.check()).toEqual([]);
    await manager.close();
  });
});
