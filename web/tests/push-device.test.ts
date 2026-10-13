import type { SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { clientFor, createUser, type TestUser } from '../../tests/helpers/clients';
import { memoryKv } from '@/auth';
import { DevicePush, PushError, supabasePush, type DeviceSubscription, type PushDevice } from '@/push';

interface Row {
  id: string;
  platform: string;
  device_id: string;
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

/** What each account sees of its own push rows (select is own-row only), through the anon key. */
async function ownRows(client: SupabaseClient): Promise<Row[]> {
  const { data, error } = await client.from('push_subscriptions').select('id, platform, device_id, endpoint, keys');
  if (error) throw new Error(error.message);
  return data as Row[];
}

/** One browser: a push subscription that only changes when told to (the push service is not reachable from tests). */
function browser(): PushDevice & { sub: DeviceSubscription | null; rotate(): void } {
  const fresh = (): DeviceSubscription => ({
    endpoint: `https://push.example.test/${randomUUID()}`,
    keys: { p256dh: `p-${randomUUID()}`, auth: `a-${randomUUID()}` },
  });
  const d = {
    platform: 'web' as const,
    sub: null as DeviceSubscription | null,
    permission: () => 'granted' as const,
    requestPermission: async () => 'granted' as const,
    current: async () => d.sub,
    subscribe: async () => (d.sub = fresh()),
    unsubscribe: async () => void (d.sub = null),
    rotate: () => void (d.sub = fresh()),
  };
  return d;
}

describe('Web Push registration against the backend', () => {
  let a: { user: TestUser; client: SupabaseClient };
  let b: { user: TestUser; client: SupabaseClient };

  beforeAll(async () => {
    const ua = await createUser('wp-a');
    const ub = await createUser('wp-b');
    a = { user: ua, client: await clientFor(ua) };
    b = { user: ub, client: await clientFor(ub) };
  });

  const device = () => {
    const d = browser();
    const clients: Record<string, SupabaseClient> = { [a.user.id]: a.client, [b.user.id]: b.client };
    const push = new DevicePush({
      store: memoryKv(),
      device: d,
      api: (id: string) => supabasePush(clients[id]!),
      support: 'available',
    });
    return { d, push };
  };

  it('turning on registers this browser for the account; turning off removes it', async () => {
    const { d, push } = device();
    await push.enable(a.user.id);
    const [row, ...rest] = await ownRows(a.client);
    expect(rest).toEqual([]);
    expect(row).toMatchObject({ platform: 'web', endpoint: d.sub!.endpoint, keys: d.sub!.keys });
    expect(await ownRows(b.client)).toEqual([]);

    await push.enable(a.user.id);
    expect((await ownRows(a.client)).map((r) => r.id)).toEqual([row!.id]);

    await push.disable(a.user.id);
    expect(await ownRows(a.client)).toEqual([]);
    expect(d.sub).toBeNull();
  });

  it('a second account on the same browser takes the endpoint over; the first stops being notified', async () => {
    const { d, push } = device();
    await push.enable(a.user.id);
    await push.enable(b.user.id);
    expect(await ownRows(a.client)).toEqual([]);
    expect((await ownRows(b.client)).map((r) => r.endpoint)).toEqual([d.sub!.endpoint]);
    expect(push.status(a.user.id)).toEqual({ kind: 'other_account', accountId: b.user.id });
    await push.release(b.user.id);
    expect(await ownRows(b.client)).toEqual([]);
  });

  it('a replaced browser subscription is registered again under the same id', async () => {
    const { d, push } = device();
    await push.enable(a.user.id);
    const [before] = await ownRows(a.client);
    d.rotate();
    await push.refresh(a.user.id);
    const after = await ownRows(a.client);
    expect(after.map((r) => [r.id, r.endpoint])).toEqual([[before!.id, d.sub!.endpoint]]);
    await push.disable(a.user.id);
  });

  it("the server refuses an id another account owns, and a foreign remove does nothing", async () => {
    const { push } = device();
    await push.enable(a.user.id);
    const [row] = await ownRows(a.client);
    const sub = { endpoint: `https://push.example.test/${randomUUID()}`, keys: { p256dh: 'p', auth: 'q' } };
    await expect(
      supabasePush(b.client).register({ id: row!.id, deviceId: 'other-device', platform: 'web', ...sub }),
    ).rejects.toEqual(
      new PushError('forbidden'),
    );
    await supabasePush(b.client).remove(row!.id);
    expect((await ownRows(a.client)).map((r) => r.id)).toEqual([row!.id]);
    await push.disable(a.user.id);
  });
});
