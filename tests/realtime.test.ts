import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { adminClient } from './helpers/clients';
import { describeMatrix, fixtures, type FixtureName } from './helpers/fixtures';

const NOBODY: Record<FixtureName, boolean> = {
  globalAdmin: false, owner: false, orgAdmin: false, member: false, poolViewer: false, poolEditor: false,
  poolAdmin: false, otherOrg: false, invited: false, removed: false, anon: false,
};
const ORG_A_MEMBERS: Record<FixtureName, boolean> = { ...NOBODY, owner: true, orgAdmin: true, member: true, poolViewer: true, poolEditor: true, poolAdmin: true };
const POOL_A1: Record<FixtureName, boolean> = { ...ORG_A_MEMBERS, member: false };
const POOL_A2: Record<FixtureName, boolean> = { ...NOBODY, owner: true, orgAdmin: true };
const ORG_B: Record<FixtureName, boolean> = { ...NOBODY, otherOrg: true };

interface Ping {
  seq: number;
  entity: string;
}

function must<T extends { error: { message: string } | null }>(r: T): T {
  if (r.error) throw new Error(r.error.message);
  return r;
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Subscribes to a private topic; resolves with the subscription outcome and every ping received. */
async function listen(client: SupabaseClient, topic: string) {
  const { data } = await client.auth.getSession();
  await client.realtime.setAuth(data.session?.access_token ?? null);
  const pings: Ping[] = [];
  const channel = client.channel(topic, { config: { private: true } });
  channel.on('broadcast', { event: 'change' }, (m) => pings.push(m.payload as Ping));
  const status = await new Promise<string>((resolve) => {
    const timer = setTimeout(() => resolve('TIMED_OUT'), 8000);
    channel.subscribe((s) => {
      if (s === 'SUBSCRIBED' || s === 'CHANNEL_ERROR' || s === 'TIMED_OUT' || s === 'CLOSED') {
        clearTimeout(timer);
        resolve(s);
      }
    });
  });
  return { status, pings, channel, stop: () => client.removeChannel(channel) };
}

async function seedContactIn(orgId: string, poolId: string) {
  const id = randomUUID();
  const a = adminClient();
  must(await a.from('contacts').insert({ id, org_id: orgId, full_name: 'Ping Person' }));
  must(await a.from('contact_pools').insert({ contact_id: id, pool_id: poolId, org_id: orgId }));
  return id;
}

async function received(client: SupabaseClient, topic: string, trigger: () => Promise<void>): Promise<boolean> {
  const l = await listen(client, topic);
  try {
    if (l.status !== 'SUBSCRIBED') return false;
    await sleep(500);
    await trigger();
    await sleep(2500);
    return l.pings.length > 0;
  } finally {
    await l.stop();
  }
}

const touchPool = (poolId: string) => async () => {
  must(await adminClient().from('pools').update({ description: randomUUID() }).eq('id', poolId));
};

describe('realtime authorization', () => {
  describeMatrix('org A topic delivers pool-meta changes', ORG_A_MEMBERS, (c, fx) =>
    received(c, `org:${fx.orgA}`, touchPool(fx.poolA1)),
  );
  describeMatrix('org B topic delivers pool-meta changes', ORG_B, (c, fx) =>
    received(c, `org:${fx.orgB}`, touchPool(fx.poolB1)),
  );
  describeMatrix('pool A1 topic delivers contact changes', POOL_A1, (c, fx) =>
    received(c, `pool:${fx.poolA1}`, async () => void (await seedContactIn(fx.orgA, fx.poolA1))),
  );
  describeMatrix('pool A2 topic (no explicit members) delivers contact changes', POOL_A2, (c, fx) =>
    received(c, `pool:${fx.poolA2}`, async () => void (await seedContactIn(fx.orgA, fx.poolA2))),
  );

  it('does not deliver pool A1 contact changes on the pool A2 topic or the org topic', async () => {
    const fx = await fixtures();
    const onA2 = await listen(fx.clients.owner, `pool:${fx.poolA2}`);
    const onOrg = await listen(fx.clients.owner, `org:${fx.orgA}`);
    try {
      expect(onA2.status).toBe('SUBSCRIBED');
      expect(onOrg.status).toBe('SUBSCRIBED');
      await sleep(500);
      await seedContactIn(fx.orgA, fx.poolA1);
      await sleep(2500);
      expect(onA2.pings).toEqual([]);
      expect(onOrg.pings).toEqual([]);
    } finally {
      await onA2.stop();
      await onOrg.stop();
    }
  });

  it('pings carry only seq and entity (plus the realtime message id)', async () => {
    const fx = await fixtures();
    const l = await listen(fx.clients.poolViewer, `pool:${fx.poolA1}`);
    try {
      await sleep(500);
      await seedContactIn(fx.orgA, fx.poolA1);
      await sleep(2500);
      expect(l.pings.length).toBeGreaterThan(0);
      for (const p of l.pings) expect(Object.keys(p).filter((k) => k !== 'id').sort()).toEqual(['entity', 'seq']);
    } finally {
      await l.stop();
    }
  });

  it('does not ping for private reminders', async () => {
    const fx = await fixtures();
    const contactId = await seedContactIn(fx.orgA, fx.poolA1);
    const l = await listen(fx.clients.poolViewer, `pool:${fx.poolA1}`);
    try {
      await sleep(2500);
      l.pings.length = 0;
      must(
        await adminClient().from('reminders').insert({
          id: randomUUID(), org_id: fx.orgA, contact_id: contactId, owner_id: fx.users.poolEditor.id,
          title: 'secret', due_date: '2030-01-01', visibility: 'private',
        }),
      );
      await sleep(2500);
      expect(l.pings.filter((p) => p.entity === 'reminders')).toEqual([]);
    } finally {
      await l.stop();
    }
  });

  it('refuses malformed and unknown topics', async () => {
    const fx = await fixtures();
    for (const topic of ['org:not-a-uuid', 'room:lobby', `pool:${randomUUID()}`, `org:${randomUUID()}`]) {
      const l = await listen(fx.clients.owner, topic);
      await l.stop();
      expect(l.status, topic).not.toBe('SUBSCRIBED');
    }
  });

  it('does not let a client broadcast to a topic', async () => {
    const fx = await fixtures();
    const rx = await listen(fx.clients.owner, `org:${fx.orgA}`);
    const tx = await listen(fx.clients.member, `org:${fx.orgA}`);
    try {
      expect(rx.status).toBe('SUBSCRIBED');
      expect(tx.status).toBe('SUBSCRIBED');
      await sleep(500);
      await tx.channel.send({ type: 'broadcast', event: 'change', payload: { seq: 1, entity: 'forged' } });
      await sleep(2000);
      expect(rx.pings).toEqual([]);
    } finally {
      await rx.stop();
      await tx.stop();
    }
  });
});
