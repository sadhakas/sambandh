import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { adminClient } from './helpers/clients';
import { describeMatrix, fixtures, type FixtureName } from './helpers/fixtures';

const PURGERS: Record<FixtureName, boolean> = {
  globalAdmin: false, owner: true, orgAdmin: false, member: false, poolViewer: false, poolEditor: false,
  poolAdmin: false, otherOrg: false, invited: false, removed: false, anon: false,
};
const NOBODY = Object.fromEntries(Object.keys(PURGERS).map((k) => [k, false])) as Record<FixtureName, boolean>;
const AUDIT_READERS: Record<FixtureName, boolean> = { ...NOBODY, owner: true };
let PII = 'Zebulon-Quux-PII';
const SCAN_TABLES = [
  'contacts', 'contact_pools', 'contact_phones', 'contact_emails', 'contact_tags', 'contact_field_values',
  'timeline_entries', 'reminders', 'import_batches', 'purge_audit',
];

const admin = () => adminClient();
function must<T extends { error: { message: string } | null }>(r: T): T {
  if (r.error) throw new Error(r.error.message);
  return r;
}
async function seedContact(orgId: string, poolId: string, ownerId: string, archived: boolean) {
  const id = randomUUID();
  must(await admin().from('contacts').insert({ id, org_id: orgId, full_name: PII, address: PII }));
  must(await admin().from('contact_pools').insert({ contact_id: id, pool_id: poolId, org_id: orgId }));
  must(await admin().from('contact_phones').insert({ contact_id: id, org_id: orgId, value: '+14155550100' }));
  must(await admin().from('contact_emails').insert({ contact_id: id, org_id: orgId, value: 'pii@example.com' }));
  must(await admin().from('contact_tags').insert({ contact_id: id, org_id: orgId, tag: PII }));
  must(await admin().from('timeline_entries').insert({
    id: randomUUID(), org_id: orgId, contact_id: id, kind: 'note', body: PII, author_id: ownerId,
  }));
  must(await admin().from('reminders').insert({
    id: randomUUID(), org_id: orgId, contact_id: id, title: PII, due_date: '2030-01-01', owner_id: ownerId, visibility: 'shared',
  }));
  if (archived) must(await admin().from('contacts').update({ archived: true, archived_at: new Date().toISOString() }).eq('id', id));
  return id;
}
const count = async (table: string, contactId: string) =>
  must(await admin().from(table).select('*', { count: 'exact', head: true }).eq('contact_id', contactId)).count;

describe('purge_contact', () => {
  describeMatrix('purges an archived contact', PURGERS, async (c, fx) => {
    const id = await seedContact(fx.orgA, fx.poolA1, fx.users.owner.id, true);
    const r = await c.rpc('purge_contact', { p_contact_id: id });
    return r.error === null;
  });

  it('denies purging a non-archived contact, even for the owner', async () => {
    const fx = await fixtures();
    const id = await seedContact(fx.orgA, fx.poolA1, fx.users.owner.id, false);
    const r = await fx.clients.owner.rpc('purge_contact', { p_contact_id: id });
    expect(r.error?.message).toContain('contact_not_archived');
    expect(await count('timeline_entries', id)).toBeGreaterThan(0);
  });

  it('denies an owner of another org', async () => {
    const fx = await fixtures();
    const id = await seedContact(fx.orgA, fx.poolA1, fx.users.owner.id, true);
    const r = await fx.clients.otherOrg.rpc('purge_contact', { p_contact_id: id });
    expect(r.error).not.toBeNull();
    expect(must(await admin().from('contacts').select('id').eq('id', id)).data).toHaveLength(1);
  });

  it('removes all contact data and leaves only a PII-free audit row', async () => {
    const fx = await fixtures();
    PII = `Zebulon-${randomUUID()}`;
    const id = await seedContact(fx.orgA, fx.poolA1, fx.users.owner.id, true);
    const r = await fx.clients.owner.rpc('purge_contact', { p_contact_id: id });
    expect(r.error).toBeNull();
    for (const t of ['contact_pools', 'contact_phones', 'contact_emails', 'contact_tags', 'contact_field_values', 'timeline_entries', 'reminders']) {
      expect(await count(t, id), t).toBe(0);
    }
    expect(must(await admin().from('contacts').select('id').eq('id', id)).data).toEqual([]);

    const audit = must(await admin().from('purge_audit').select('*').eq('contact_id', id)).data ?? [];
    expect(audit).toHaveLength(1);
    expect(audit[0].org_id).toBe(fx.orgA);
    expect(audit[0].purged_by).toBe(fx.users.owner.id);
    expect(JSON.stringify(audit)).not.toContain(PII);
    expect(Object.keys(audit[0]).sort()).toEqual(['contact_id', 'id', 'org_id', 'purged_at', 'purged_by']);

    for (const t of SCAN_TABLES) {
      const rows = must(await admin().from(t).select('*')).data ?? [];
      expect(JSON.stringify(rows), t).not.toContain(PII);
    }
  });

  it('is idempotent for a repeated purge by the owner and does not duplicate the audit row', async () => {
    const fx = await fixtures();
    const id = await seedContact(fx.orgA, fx.poolA1, fx.users.owner.id, true);
    expect((await fx.clients.owner.rpc('purge_contact', { p_contact_id: id })).error).toBeNull();
    const again = await fx.clients.owner.rpc('purge_contact', { p_contact_id: id });
    expect(again.error?.message ?? '').toContain('not_found');
    expect(must(await admin().from('purge_audit').select('id').eq('contact_id', id)).data).toHaveLength(1);
  });
});

describe('purge_audit reads', () => {
  describeMatrix('reads audit rows of org A', AUDIT_READERS, async (c, fx) => {
    const id = await seedContact(fx.orgA, fx.poolA1, fx.users.owner.id, true);
    must(await admin().from('contacts').delete().eq('id', id));
    must(await admin().from('purge_audit').insert({ org_id: fx.orgA, contact_id: id, purged_by: fx.users.owner.id }));
    const r = await c.from('purge_audit').select('id').eq('contact_id', id);
    return (r.data?.length ?? 0) > 0;
  });

  it('denies all direct writes', async () => {
    const fx = await fixtures();
    const r = await fx.clients.owner.from('purge_audit').insert({
      org_id: fx.orgA, contact_id: randomUUID(), purged_by: fx.users.owner.id,
    });
    expect(r.error).not.toBeNull();
  });
});
