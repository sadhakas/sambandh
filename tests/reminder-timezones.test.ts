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

const CREATORS = only('owner', 'orgAdmin', 'poolViewer', 'poolEditor', 'poolAdmin');

const admin = () => adminClient();
function must<T extends { error: { message: string } | null }>(r: T): T {
  if (r.error) throw new Error(r.error.message);
  return r;
}
async function seedContact(orgId: string, poolIds: string[]) {
  const id = randomUUID();
  must(await admin().from('contacts').insert({ id, org_id: orgId, full_name: 'Zoned' }));
  for (const p of poolIds) must(await admin().from('contact_pools').insert({ contact_id: id, pool_id: p, org_id: orgId }));
  return id;
}
const row = async (id: string) => must(await admin().from('reminders').select('*').eq('id', id).single()).data!;

describe('reminder time zones', () => {
  describeMatrix('creates a reminder with a time zone on a contact in pool A1', CREATORS, async (c, fx) => {
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    const r = await c.rpc('create_reminder', {
      p_id: randomUUID(), p_contact_id: contact, p_title: 'tz', p_due_date: '2030-05-01', p_due_time: '09:00', p_timezone: 'Asia/Kolkata',
    });
    return r.error === null;
  });

  it('09:00 Asia/Kolkata is due at 03:30 UTC', async () => {
    const fx = await fixtures();
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    const id = randomUUID();
    must(await fx.clients.poolEditor.rpc('create_reminder', {
      p_id: id, p_contact_id: contact, p_title: 'tz', p_due_date: '2030-05-01', p_due_time: '09:00', p_timezone: 'Asia/Kolkata',
    }));
    const r = await row(id);
    expect(r.timezone).toBe('Asia/Kolkata');
    expect(new Date(r.due_at as string).toISOString()).toBe('2030-05-01T03:30:00.000Z');
  });

  it('defaults to UTC and 00:00 when zone and time are omitted', async () => {
    const fx = await fixtures();
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    const id = randomUUID();
    must(await fx.clients.poolEditor.rpc('create_reminder', { p_id: id, p_contact_id: contact, p_title: 'd', p_due_date: '2030-05-01' }));
    const r = await row(id);
    expect(r.timezone).toBe('UTC');
    expect(new Date(r.due_at as string).toISOString()).toBe('2030-05-01T00:00:00.000Z');
  });

  it('handles DST: same wall time differs in UTC across the change', async () => {
    const fx = await fixtures();
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    const mk = async (date: string, tz: string, time = '09:00') => {
      const id = randomUUID();
      must(await fx.clients.poolEditor.rpc('create_reminder', {
        p_id: id, p_contact_id: contact, p_title: 'dst', p_due_date: date, p_due_time: time, p_timezone: tz,
      }));
      return new Date((await row(id)).due_at as string).toISOString();
    };
    expect(await mk('2030-01-15', 'America/New_York')).toBe('2030-01-15T14:00:00.000Z');
    expect(await mk('2030-07-15', 'America/New_York')).toBe('2030-07-15T13:00:00.000Z');
    expect(await mk('2030-01-15', 'Europe/London')).toBe('2030-01-15T09:00:00.000Z');
    expect(await mk('2030-07-15', 'Europe/London')).toBe('2030-07-15T08:00:00.000Z');
  });

  it('rejects invalid zones and leaves no row', async () => {
    const fx = await fixtures();
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    for (const tz of ['Mars/Olympus', '', '   ', "UTC'; drop table x;--"]) {
      const id = randomUUID();
      const r = await fx.clients.poolEditor.rpc('create_reminder', {
        p_id: id, p_contact_id: contact, p_title: 'bad', p_due_date: '2030-05-01', p_timezone: tz,
      });
      expect(r.error?.message, tz).toBe('invalid_timezone');
      expect((await admin().from('reminders').select('id').eq('id', id)).data).toEqual([]);
    }
  });

  it('rejects an invalid zone on direct (service) inserts too, and recomputes due_at on update', async () => {
    const fx = await fixtures();
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    const base = { org_id: fx.orgA, contact_id: contact, title: 'seed', due_date: '2030-05-01', owner_id: fx.users.poolEditor.id };
    expect((await admin().from('reminders').insert({ ...base, id: randomUUID(), timezone: 'Nope/Nope' })).error).not.toBeNull();
    const id = randomUUID();
    must(await admin().from('reminders').insert({ ...base, id, due_time: '09:00', timezone: 'Asia/Kolkata' }));
    must(await admin().from('reminders').update({ timezone: 'UTC' }).eq('id', id));
    expect(new Date((await row(id)).due_at as string).toISOString()).toBe('2030-05-01T09:00:00.000Z');
  });

  it('clients cannot write timezone or due_at directly', async () => {
    const fx = await fixtures();
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    const id = randomUUID();
    must(await fx.clients.poolEditor.rpc('create_reminder', { p_id: id, p_contact_id: contact, p_title: 'x', p_due_date: '2030-05-01' }));
    const r = await fx.clients.poolEditor.from('reminders').update({ timezone: 'Asia/Tokyo', due_at: '2000-01-01T00:00:00Z' }).eq('id', id);
    expect((await row(id)).timezone).toBe('UTC');
    expect(r.error !== null || (r.data ?? null) === null).toBe(true);
  });

  it('create_reminder is idempotent on the client id with a zone', async () => {
    const fx = await fixtures();
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    const args = { p_id: randomUUID(), p_contact_id: contact, p_title: 'idem', p_due_date: '2030-05-01', p_due_time: '09:00', p_timezone: 'Asia/Kolkata' };
    must(await fx.clients.poolEditor.rpc('create_reminder', args));
    must(await fx.clients.poolEditor.rpc('create_reminder', args));
    expect((await admin().from('reminders').select('id').eq('id', args.p_id)).data).toHaveLength(1);
  });

  it('is pushable through sync_push with a timezone', async () => {
    const fx = await fixtures();
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    const id = randomUUID();
    const r = must(await fx.clients.poolEditor.rpc('sync_push', {
      p_org_id: fx.orgA, p_protocol_version: 1,
      p_batch: [{ id: randomUUID(), type: 'create_reminder', args: { p_id: id, p_contact_id: contact, p_title: 's', p_due_date: '2030-05-01', p_due_time: '09:00', p_timezone: 'Asia/Kolkata' } }],
    }));
    expect((r.data as { results: { status: string }[] }).results[0]?.status).toBe('applied');
    expect((await row(id)).due_at).toContain('2030-05-01T03:30:00');
  });

  describe('delivery selection uses due_at', () => {
    const NOW = '2030-05-01T04:00:00Z';
    it('fires at the reminder zone instant, not the UTC wall time or the assignee zone', async () => {
      const fx = await fixtures();
      const contact = await seedContact(fx.orgA, [fx.poolA1]);
      const mk = async (time: string, tz: string) => {
        const id = randomUUID();
        must(await admin().from('reminders').insert({
          id, org_id: fx.orgA, contact_id: contact, title: 'd', due_date: '2030-05-01', due_time: time, timezone: tz,
          owner_id: fx.users.poolEditor.id, assignee_id: fx.users.poolViewer.id, visibility: 'shared',
        }));
        return id;
      };
      const kolkata = await mk('09:00', 'Asia/Kolkata');
      const kolkataLate = await mk('10:00', 'Asia/Kolkata');
      const utcEarly = await mk('03:00', 'UTC');
      const ids: string[] = [kolkata, kolkataLate, utcEarly];
      const r = must(await admin().rpc('select_due_reminder_notifications', { p_now: NOW, p_limit: 10000 }));
      const rows = (r.data as { reminder_id: string; timezone: string; due_at: string }[]).filter((x) => ids.includes(x.reminder_id));
      expect(rows.map((x) => x.reminder_id).sort()).toEqual([kolkata, utcEarly].sort());
      expect(rows.find((x) => x.reminder_id === kolkata)).toMatchObject({ timezone: 'Asia/Kolkata' });
      expect(new Date(rows.find((x) => x.reminder_id === kolkata)!.due_at).toISOString()).toBe('2030-05-01T03:30:00.000Z');
    });
  });
});
