import type { SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { adminClient } from './helpers/clients';
import { describeMatrix, fixtures, type FixtureName } from './helpers/fixtures';

const only = (...who: FixtureName[]) =>
  Object.fromEntries(
    (['globalAdmin', 'owner', 'orgAdmin', 'member', 'poolViewer', 'poolEditor', 'poolAdmin', 'otherOrg', 'invited', 'removed', 'anon'] as const).map(
      (k) => [k, who.includes(k)],
    ),
  ) as Record<FixtureName, boolean>;

const SIGNED_IN = only('globalAdmin', 'owner', 'orgAdmin', 'member', 'poolViewer', 'poolEditor', 'poolAdmin', 'otherOrg', 'invited', 'removed');
const NOBODY = only();

const admin = () => adminClient();
function must<T extends { error: { message: string } | null }>(r: T): T {
  if (r.error) throw new Error(r.error.message);
  return r;
}
async function seedContact(orgId: string, poolIds: string[], archived = false) {
  const id = randomUUID();
  must(await admin().from('contacts').insert({ id, org_id: orgId, full_name: 'Delivery' }));
  for (const p of poolIds) must(await admin().from('contact_pools').insert({ contact_id: id, pool_id: p, org_id: orgId }));
  if (archived) must(await admin().from('contacts').update({ archived: true }).eq('id', id));
  return id;
}
async function seedReminder(
  orgId: string, contactId: string, owner: string,
  o: { visibility?: 'private' | 'shared'; assignee?: string | null; due?: string; time?: string | null; done?: boolean } = {},
) {
  const id = randomUUID();
  must(await admin().from('reminders').insert({
    id, org_id: orgId, contact_id: contactId, title: 'deliver', due_date: o.due ?? '2030-01-01', due_time: o.time ?? null,
    owner_id: owner, assignee_id: o.assignee ?? null, visibility: o.visibility ?? 'shared', done: o.done ?? false,
  }));
  return id;
}
const NOW = '2030-06-01T12:00:00Z';
interface Row { kind: string; reminder_id: string; recipient_id: string; devices: { endpoint: string }[]; done_by: string | null }
async function selectFor(ids: string[], now = NOW): Promise<Row[]> {
  const r = must(await admin().rpc('select_due_reminder_notifications', { p_now: now, p_limit: 10000 }));
  return (r.data as Row[]).filter((x) => ids.includes(x.reminder_id));
}
const sub = (c: SupabaseClient, o: Record<string, unknown> = {}) =>
  c.rpc('register_push_subscription', {
    p_id: randomUUID(), p_platform: 'fcm', p_device_id: randomUUID(), p_endpoint: `tok-${randomUUID()}`, ...o,
  });

describe('push_subscriptions', () => {
  describeMatrix('registers a subscription', SIGNED_IN, async (c) => (await sub(c)).error === null);

  describeMatrix('direct table writes are denied', NOBODY, async (c, fx, who) => {
    const uid = who === 'anon' ? fx.users.owner.id : fx.users[who].id;
    const r = await c.from('push_subscriptions').insert({
      id: randomUUID(), user_id: uid, platform: 'fcm', device_id: 'd', endpoint: 'e',
    });
    return r.error === null;
  });

  describeMatrix('reads own subscription only', SIGNED_IN, async (c, fx, who) => {
    const id = randomUUID();
    if (who !== 'anon') {
      const own = await sub(c, { p_id: id });
      if (own.error) return false;
    }
    const other = fx.users.otherOrg.id;
    const r = await c.from('push_subscriptions').select('id,user_id');
    if (r.error) return false;
    const rows = r.data ?? [];
    return rows.some((x) => x.id === id) && rows.every((x) => who === 'otherOrg' || x.user_id !== other);
  });

  it('web subscriptions need p256dh and auth keys', async () => {
    const fx = await fixtures();
    expect((await sub(fx.clients.poolEditor, { p_platform: 'web' })).error).not.toBeNull();
    expect((await sub(fx.clients.poolEditor, { p_platform: 'web', p_keys: { p256dh: 'a' } })).error).not.toBeNull();
    expect((await sub(fx.clients.poolEditor, { p_platform: 'web', p_keys: { p256dh: 'a', auth: 'b' } })).error).toBeNull();
  });

  it('is idempotent per id and per device', async () => {
    const fx = await fixtures();
    const c = fx.clients.poolEditor;
    const id = randomUUID();
    const device = randomUUID();
    must(await sub(c, { p_id: id, p_device_id: device, p_endpoint: 'one' }));
    must(await sub(c, { p_id: id, p_device_id: device, p_endpoint: 'one' }));
    must(await sub(c, { p_id: id, p_device_id: device, p_endpoint: 'two' }));
    const rows = must(await c.from('push_subscriptions').select('endpoint').eq('device_id', device)).data!;
    expect(rows).toEqual([{ endpoint: 'two' }]);
  });

  it('refuses to take over another user\'s subscription id', async () => {
    const fx = await fixtures();
    const id = randomUUID();
    must(await sub(fx.clients.poolEditor, { p_id: id }));
    expect((await sub(fx.clients.poolViewer, { p_id: id })).error).not.toBeNull();
    expect(must(await admin().from('push_subscriptions').select('user_id').eq('id', id).single()).data!.user_id).toBe(fx.users.poolEditor.id);
  });

  it('moves a device to the new account when the same endpoint is registered by someone else', async () => {
    const fx = await fixtures();
    const endpoint = `shared-${randomUUID()}`;
    must(await sub(fx.clients.poolEditor, { p_endpoint: endpoint }));
    must(await sub(fx.clients.poolViewer, { p_endpoint: endpoint }));
    const rows = must(await admin().from('push_subscriptions').select('user_id').eq('endpoint', endpoint)).data!;
    expect(rows).toEqual([{ user_id: fx.users.poolViewer.id }]);
  });

  describeMatrix('removes own subscription', SIGNED_IN, async (c) => {
    const id = randomUUID();
    if ((await sub(c, { p_id: id })).error) return false;
    const r = await c.rpc('remove_push_subscription', { p_id: id });
    if (r.error) return false;
    return (await admin().from('push_subscriptions').select('id').eq('id', id)).data?.length === 0;
  });

  describeMatrix('cannot remove a subscription of another user', NOBODY, async (c, fx, who) => {
    const id = randomUUID();
    must(await sub(fx.clients.owner, { p_id: id }));
    const r = await c.rpc('remove_push_subscription', { p_id: id });
    void who;
    const gone = (await admin().from('push_subscriptions').select('id').eq('id', id)).data?.length === 0;
    return gone && r.error === null && who !== 'owner';
  });

  it('are removed with the user', async () => {
    const fx = await fixtures();
    const { createUser, clientFor } = await import('./helpers/clients');
    const u = await createUser('push');
    const c = await clientFor(u);
    const id = randomUUID();
    must(await sub(c, { p_id: id }));
    must(await admin().auth.admin.deleteUser(u.id));
    expect((await admin().from('push_subscriptions').select('id').eq('id', id)).data).toEqual([]);
    void fx;
  });
});

describe('delivery queue access', () => {
  describeMatrix('select_due_reminder_notifications is not callable', NOBODY, async (c) =>
    (await c.rpc('select_due_reminder_notifications', { p_now: NOW })).error === null);

  describeMatrix('mark_reminder_notified is not callable', NOBODY, async (c, fx) => {
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    const id = await seedReminder(fx.orgA, contact, fx.users.poolEditor.id);
    const r = await c.rpc('mark_reminder_notified', { p_reminder_id: id, p_kind: 'due' });
    const marked = (await admin().from('reminder_notifications').select('id').eq('reminder_id', id)).data?.length;
    return r.error === null || marked !== 0;
  });

  describeMatrix('queue table is not readable or writable', NOBODY, async (c) => {
    const r = await c.from('reminder_notifications').select('id').limit(1);
    const w = await c.from('reminder_notifications').insert({ reminder_id: randomUUID(), kind: 'due' });
    return r.error === null || w.error === null;
  });
});

describe('due selection', () => {
  it('sends to the owner when there is no assignee, to the assignee otherwise', async () => {
    const fx = await fixtures();
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    const a = await seedReminder(fx.orgA, contact, fx.users.poolEditor.id);
    const b = await seedReminder(fx.orgA, contact, fx.users.poolEditor.id, { assignee: fx.users.poolViewer.id });
    const rows = await selectFor([a, b]);
    expect(rows.find((r) => r.reminder_id === a)).toMatchObject({ kind: 'due', recipient_id: fx.users.poolEditor.id });
    expect(rows.find((r) => r.reminder_id === b)).toMatchObject({ kind: 'due', recipient_id: fx.users.poolViewer.id });
  });

  it('includes the recipient\'s devices only', async () => {
    const fx = await fixtures();
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    const endpoint = `dev-${randomUUID()}`;
    must(await sub(fx.clients.poolViewer, { p_endpoint: endpoint }));
    const id = await seedReminder(fx.orgA, contact, fx.users.poolEditor.id, { assignee: fx.users.poolViewer.id });
    const [row] = await selectFor([id]);
    expect(row?.devices.map((d) => d.endpoint)).toContain(endpoint);
    const own = await sub(fx.clients.poolEditor, { p_endpoint: `ed-${randomUUID()}` });
    expect(own.error).toBeNull();
    const [again] = await selectFor([id]);
    expect(again?.devices.every((d) => !d.endpoint.startsWith('ed-'))).toBe(true);
  });

  it('selects private and shared reminders alike for their recipient', async () => {
    const fx = await fixtures();
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    const p = await seedReminder(fx.orgA, contact, fx.users.poolViewer.id, { visibility: 'private' });
    const s = await seedReminder(fx.orgA, contact, fx.users.poolViewer.id, { visibility: 'shared' });
    expect((await selectFor([p, s])).map((r) => r.reminder_id).sort()).toEqual([p, s].sort());
  });

  it('excludes done reminders', async () => {
    const fx = await fixtures();
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    const id = await seedReminder(fx.orgA, contact, fx.users.poolEditor.id, { done: true });
    expect(await selectFor([id])).toEqual([]);
  });

  it('respects due date and time (UTC)', async () => {
    const fx = await fixtures();
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    const dateOnly = await seedReminder(fx.orgA, contact, fx.users.poolEditor.id, { due: '2030-06-01' });
    const later = await seedReminder(fx.orgA, contact, fx.users.poolEditor.id, { due: '2030-06-01', time: '12:30' });
    const exact = await seedReminder(fx.orgA, contact, fx.users.poolEditor.id, { due: '2030-06-01', time: '12:00' });
    const tomorrow = await seedReminder(fx.orgA, contact, fx.users.poolEditor.id, { due: '2030-06-02' });
    const ids = [dateOnly, later, exact, tomorrow];
    expect((await selectFor(ids)).map((r) => r.reminder_id).sort()).toEqual([dateOnly, exact].sort());
    expect((await selectFor(ids, '2030-06-02T00:00:00Z')).map((r) => r.reminder_id).sort()).toEqual(ids.sort());
  });

  it('excludes reminders on archived contacts', async () => {
    const fx = await fixtures();
    const contact = await seedContact(fx.orgA, [fx.poolA1], true);
    const id = await seedReminder(fx.orgA, contact, fx.users.poolEditor.id);
    expect(await selectFor([id])).toEqual([]);
  });

  it('is sent once: marking it notified removes it from selection, idempotently', async () => {
    const fx = await fixtures();
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    const id = await seedReminder(fx.orgA, contact, fx.users.poolEditor.id);
    expect(await selectFor([id])).toHaveLength(1);
    must(await admin().rpc('mark_reminder_notified', { p_reminder_id: id, p_kind: 'due' }));
    must(await admin().rpc('mark_reminder_notified', { p_reminder_id: id, p_kind: 'due' }));
    expect(await selectFor([id])).toEqual([]);
  });

  it('skips a recipient who lost access to the contact', async () => {
    const fx = await fixtures();
    const contact = await seedContact(fx.orgA, [fx.poolA2]);
    const shared = await seedReminder(fx.orgA, contact, fx.users.owner.id, { assignee: fx.users.poolViewer.id });
    expect(await selectFor([shared])).toEqual([]);
  });

  it('skips a private reminder whose owner lost access, even for the assignee', async () => {
    const fx = await fixtures();
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    const id = await seedReminder(fx.orgA, contact, fx.users.poolEditor.id, { visibility: 'private', assignee: fx.users.poolViewer.id });
    expect(await selectFor([id])).toHaveLength(1);
    must(await admin().from('pool_members').delete().eq('pool_id', fx.poolA1).eq('user_id', fx.users.poolEditor.id));
    try {
      expect(await selectFor([id])).toEqual([]);
    } finally {
      must(await admin().from('pool_members').insert({ pool_id: fx.poolA1, user_id: fx.users.poolEditor.id, role: 'editor' }));
    }
  });

  it('never selects reminders for other orgs\' users', async () => {
    const fx = await fixtures();
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    const id = await seedReminder(fx.orgA, contact, fx.users.otherOrg.id);
    expect(await selectFor([id])).toEqual([]);
  });
});

describe('done notification', () => {
  const complete = (c: SupabaseClient, id: string) => c.rpc('set_reminder_done', { p_id: id, p_done: true });

  it('notifies the owner when the assignee marks it done, for private and shared', async () => {
    const fx = await fixtures();
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    for (const visibility of ['private', 'shared'] as const) {
      const id = await seedReminder(fx.orgA, contact, fx.users.poolEditor.id, {
        visibility, assignee: fx.users.poolViewer.id, due: '2031-01-01',
      });
      must(await complete(fx.clients.poolViewer, id));
      const rows = await selectFor([id]);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ kind: 'done', recipient_id: fx.users.poolEditor.id, done_by: fx.users.poolViewer.id });
      must(await admin().rpc('mark_reminder_notified', { p_reminder_id: id, p_kind: 'done' }));
      expect(await selectFor([id])).toEqual([]);
    }
  });

  it('does not notify the owner of their own completion', async () => {
    const fx = await fixtures();
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    const id = await seedReminder(fx.orgA, contact, fx.users.poolEditor.id, { assignee: fx.users.poolViewer.id });
    must(await complete(fx.clients.poolEditor, id));
    expect(await selectFor([id])).toEqual([]);
    expect(must(await admin().from('reminder_notifications').select('id').eq('reminder_id', id)).data).toEqual([]);
  });

  it('does not notify when the owner completes a reminder with no assignee', async () => {
    const fx = await fixtures();
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    const id = await seedReminder(fx.orgA, contact, fx.users.poolEditor.id);
    must(await complete(fx.clients.poolEditor, id));
    expect(await selectFor([id])).toEqual([]);
  });

  it('drops a pending done notification when the reminder is reopened', async () => {
    const fx = await fixtures();
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    const id = await seedReminder(fx.orgA, contact, fx.users.poolEditor.id, { assignee: fx.users.poolViewer.id, due: '2031-01-01' });
    must(await complete(fx.clients.poolViewer, id));
    must(await fx.clients.poolViewer.rpc('set_reminder_done', { p_id: id, p_done: false }));
    expect(await selectFor([id])).toEqual([]);
  });

  it('does not notify an owner who lost access to the contact', async () => {
    const fx = await fixtures();
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    const id = await seedReminder(fx.orgA, contact, fx.users.poolEditor.id, { visibility: 'shared', assignee: fx.users.poolViewer.id, due: '2031-01-01' });
    must(await complete(fx.clients.poolViewer, id));
    must(await admin().from('pool_members').delete().eq('pool_id', fx.poolA1).eq('user_id', fx.users.poolEditor.id));
    try {
      expect(await selectFor([id])).toEqual([]);
    } finally {
      must(await admin().from('pool_members').insert({ pool_id: fx.poolA1, user_id: fx.users.poolEditor.id, role: 'editor' }));
    }
  });
});
