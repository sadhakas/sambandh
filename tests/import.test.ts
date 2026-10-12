import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { describe, expect, it, onTestFinished } from 'vitest';
import { adminClient } from './helpers/clients';
import { requireEnv } from './helpers/env';
import { describeMatrix, fixtures, type FixtureName } from './helpers/fixtures';

const IMPORTERS: Record<FixtureName, boolean> = {
  globalAdmin: false, owner: true, orgAdmin: true, member: false, poolViewer: false, poolEditor: true,
  poolAdmin: true, otherOrg: false, invited: false, removed: false, anon: false,
};
const COUNTRY_ADMINS: Record<FixtureName, boolean> = {
  globalAdmin: false, owner: true, orgAdmin: true, member: false, poolViewer: false, poolEditor: false,
  poolAdmin: false, otherOrg: false, invited: false, removed: false, anon: false,
};

const admin = () => adminClient();
function must<T extends { error: { message: string } | null }>(r: T): T {
  if (r.error) throw new Error(r.error.message);
  return r;
}
const phone = (value: string) => ({ id: randomUUID(), value, label: '' });
const email = (value: string) => ({ id: randomUUID(), value, label: '' });
const rowOf = (name: string, extra: Record<string, unknown> = {}) => ({ id: randomUUID(), full_name: name, ...extra });
const unique = () => String(Math.floor(Math.random() * 9e7) + 1e7);

async function setCountry(orgId: string, country: string | null) {
  must(await admin().from('orgs').update({ default_country: country }).eq('id', orgId));
}
async function seedContact(orgId: string, poolIds: string[]) {
  const id = randomUUID();
  must(await admin().from('contacts').insert({ id, org_id: orgId, full_name: 'Existing' }));
  for (const p of poolIds) must(await admin().from('contact_pools').insert({ contact_id: id, pool_id: p, org_id: orgId }));
  return id;
}
const poolsOf = async (id: string) =>
  ((await admin().from('contact_pools').select('pool_id').eq('contact_id', id)).data ?? []).map((r) => r.pool_id as string);
const countByName = async (orgId: string, name: string) =>
  (await admin().from('contacts').select('id').eq('org_id', orgId).eq('full_name', name)).data?.length ?? 0;

describe('normalisation', () => {
  it('derives E.164 phones and lowercase emails on insert', async () => {
    const fx = await fixtures();
    await setCountry(fx.orgA, 'US');
    const id = await seedContact(fx.orgA, [fx.poolA1]);
    const ph = randomUUID();
    must(await admin().from('contact_phones').insert({ id: ph, contact_id: id, org_id: fx.orgA, value: '(415) 555-0134' }));
    must(await admin().from('contact_emails').insert({ contact_id: id, org_id: fx.orgA, value: '  Mixed.Case@Example.TEST ' }));
    const p = await admin().from('contact_phones').select('normalised').eq('id', ph).single();
    expect(p.data?.normalised).toBe('+14155550134');
    const e = await admin().from('contact_emails').select('normalised').eq('contact_id', id).single();
    expect(e.data?.normalised).toBe('mixed.case@example.test');
  });

  it('handles international prefixes, trunk zeros and junk', async () => {
    const fx = await fixtures();
    await setCountry(fx.orgA, 'GB');
    const cases: [string, string | null][] = [
      ['+44 20 7946 0958', '+442079460958'],
      ['0044 20 7946 0958', '+442079460958'],
      ['020 7946 0958', '+442079460958'],
      ['+1 (415) 555-0134', '+14155550134'],
      ['abc', null],
      ['123', null],
    ];
    const id = await seedContact(fx.orgA, [fx.poolA1]);
    for (const [input, want] of cases) {
      const ph = randomUUID();
      const r = await admin().from('contact_phones').insert({ id: ph, contact_id: id, org_id: fx.orgA, value: input });
      if (input === 'abc') {
        // value is kept verbatim; only the derived column is null
        expect(r.error).toBeNull();
      }
      const got = await admin().from('contact_phones').select('normalised').eq('id', ph).single();
      expect(got.data?.normalised, input).toBe(want);
    }
  });

  it('leaves national numbers unnormalised when the org has no default country', async () => {
    const fx = await fixtures();
    await setCountry(fx.orgA, null);
    const id = await seedContact(fx.orgA, [fx.poolA1]);
    const a = randomUUID();
    const b = randomUUID();
    must(await admin().from('contact_phones').insert({ id: a, contact_id: id, org_id: fx.orgA, value: '4155550134' }));
    must(await admin().from('contact_phones').insert({ id: b, contact_id: id, org_id: fx.orgA, value: '+14155550134' }));
    expect((await admin().from('contact_phones').select('normalised').eq('id', a).single()).data?.normalised).toBeNull();
    expect((await admin().from('contact_phones').select('normalised').eq('id', b).single()).data?.normalised).toBe('+14155550134');
  });

  it('renormalises stored phones when the org default country changes', async () => {
    const fx = await fixtures();
    await setCountry(fx.orgA, 'US');
    const id = await seedContact(fx.orgA, [fx.poolA1]);
    const ph = randomUUID();
    must(await admin().from('contact_phones').insert({ id: ph, contact_id: id, org_id: fx.orgA, value: '020 7946 0958' }));
    expect((await admin().from('contact_phones').select('normalised').eq('id', ph).single()).data?.normalised).toBe('+102079460958');
    await setCountry(fx.orgA, 'GB');
    expect((await admin().from('contact_phones').select('normalised').eq('id', ph).single()).data?.normalised).toBe('+442079460958');
  });

  it('keeps derived columns in step when phones are edited through the RPC', async () => {
    const fx = await fixtures();
    await setCountry(fx.orgA, 'US');
    const id = randomUUID();
    must(await fx.clients.poolEditor.rpc('create_contact', { p_id: id, p_pool_id: fx.poolA1, p_full_name: 'N', p_phones: [phone('415 555 0199')] }));
    const rows = (await admin().from('contact_phones').select('normalised').eq('contact_id', id)).data;
    expect(rows).toEqual([{ normalised: '+14155550199' }]);
  });

  it('does not let clients write the derived columns', async () => {
    const fx = await fixtures();
    const id = await seedContact(fx.orgA, [fx.poolA1]);
    const ph = randomUUID();
    must(await admin().from('contact_phones').insert({ id: ph, contact_id: id, org_id: fx.orgA, value: '+14155550111', normalised: '+999' }));
    expect((await admin().from('contact_phones').select('normalised').eq('id', ph).single()).data?.normalised).toBe('+14155550111');
    const upd = await fx.clients.poolEditor.from('contact_phones').update({ normalised: '+1' }).eq('id', ph);
    expect(upd.error).not.toBeNull();
  });
});

describe('set_org_default_country', () => {
  describeMatrix('set the default country', COUNTRY_ADMINS, async (client, fx) => {
    const { error } = await client.rpc('set_org_default_country', { p_org_id: fx.orgA, p_country: 'gb' });
    if (error === null) {
      const o = await admin().from('orgs').select('default_country').eq('id', fx.orgA).single();
      expect(o.data?.default_country).toBe('GB');
    }
    return error === null;
  });

  it('rejects unknown countries and cross-org changes, and clears with null', async () => {
    const fx = await fixtures();
    expect((await fx.clients.owner.rpc('set_org_default_country', { p_org_id: fx.orgA, p_country: 'ZZ' })).error?.message).toBe('invalid_country');
    expect((await fx.clients.owner.rpc('set_org_default_country', { p_org_id: fx.orgB, p_country: 'US' })).error).not.toBeNull();
    expect((await fx.clients.owner.rpc('set_org_default_country', { p_org_id: fx.orgA, p_country: null })).error).toBeNull();
    expect((await admin().from('orgs').select('default_country').eq('id', fx.orgA).single()).data?.default_country).toBeNull();
  });

  it('cannot be set by a direct table write', async () => {
    const fx = await fixtures();
    const r = await fx.clients.owner.from('orgs').update({ default_country: 'FR' }).eq('id', fx.orgA).select();
    expect(r.data ?? []).toEqual([]);
  });
});

describe('import_contacts', () => {
  describeMatrix('import into pool A1', IMPORTERS, async (client, fx) => {
    const r = await client.rpc('import_contacts', {
      p_batch_id: randomUUID(), p_pool_id: fx.poolA1, p_rows: [rowOf(`M-${randomUUID()}`)],
    });
    return r.error === null;
  });

  it('creates imported contacts in the pool with derived columns and source', async () => {
    const fx = await fixtures();
    await setCountry(fx.orgA, 'US');
    const row = rowOf('Imported One', { phones: [phone('415 555 0142')], emails: [email('One@Example.test')], tags: ['csv'] });
    const r = await fx.clients.poolEditor.rpc('import_contacts', { p_batch_id: randomUUID(), p_pool_id: fx.poolA1, p_rows: [row] });
    expect(r.error).toBeNull();
    expect(r.data).toMatchObject({ created: 1, skipped: 0, invalid: 0 });
    const c = await admin().from('contacts').select('*').eq('id', row.id).single();
    expect(c.data).toMatchObject({ org_id: fx.orgA, source: 'imported', created_by: fx.users.poolEditor.id });
    expect(await poolsOf(row.id)).toEqual([fx.poolA1]);
    const p = await admin().from('contact_phones').select('normalised').eq('contact_id', row.id);
    expect(p.data).toEqual([{ normalised: '+14155550142' }]);
  });

  it('is idempotent: a retry with the same batch id creates no duplicates and returns the same report', async () => {
    const fx = await fixtures();
    const name = `Retry-${randomUUID()}`;
    const args = {
      p_batch_id: randomUUID(), p_pool_id: fx.poolA1,
      p_rows: [rowOf(name, { phones: [phone(`+1555${unique()}`)] })],
    };
    const first = await fx.clients.poolEditor.rpc('import_contacts', args);
    const second = await fx.clients.poolEditor.rpc('import_contacts', args);
    const third = await fx.clients.poolEditor.rpc('import_contacts', args);
    expect(first.error).toBeNull();
    expect(second.error).toBeNull();
    expect(third.error).toBeNull();
    expect(second.data).toEqual(first.data);
    expect(first.data).toMatchObject({ created: 1, skipped: 0 });
    expect(await countByName(fx.orgA, name)).toBe(1);
  });

  it('retry with a fresh batch id but the same row ids and phones still creates no duplicate', async () => {
    const fx = await fixtures();
    const name = `Retry2-${randomUUID()}`;
    const rows = [rowOf(name, { phones: [phone(`+1555${unique()}`)] })];
    await fx.clients.poolEditor.rpc('import_contacts', { p_batch_id: randomUUID(), p_pool_id: fx.poolA1, p_rows: rows });
    const again = await fx.clients.poolEditor.rpc('import_contacts', { p_batch_id: randomUUID(), p_pool_id: fx.poolA1, p_rows: rows });
    expect(again.error).toBeNull();
    expect(again.data).toMatchObject({ created: 0, skipped: 1 });
    expect(await countByName(fx.orgA, name)).toBe(1);
  });

  it('refuses a batch id already used by someone else or for another pool, without revealing its report', async () => {
    const fx = await fixtures();
    const batch = randomUUID();
    const name = `Owned-${randomUUID()}`;
    const first = await fx.clients.poolEditor.rpc('import_contacts', { p_batch_id: batch, p_pool_id: fx.poolA1, p_rows: [rowOf(name)] });
    expect(first.error).toBeNull();
    const other = await fx.clients.poolAdmin.rpc('import_contacts', { p_batch_id: batch, p_pool_id: fx.poolA1, p_rows: [rowOf('x')] });
    expect(other.error?.message).toBe('forbidden');
    const cross = await fx.clients.otherOrg.rpc('import_contacts', { p_batch_id: batch, p_pool_id: fx.poolB1, p_rows: [rowOf('x')] });
    expect(cross.error?.message).toBe('forbidden');
    const pool = await fx.clients.poolEditor.rpc('import_contacts', { p_batch_id: batch, p_pool_id: fx.poolA2, p_rows: [rowOf('x')] });
    expect(pool.error).not.toBeNull();
  });

  it('skips rows matching an existing contact by normalised phone, and by email, and never overwrites', async () => {
    const fx = await fixtures();
    await setCountry(fx.orgA, 'US');
    const existing = await seedContact(fx.orgA, [fx.poolA1]);
    const n = unique();
    must(await admin().from('contact_phones').insert({ contact_id: existing, org_id: fx.orgA, value: `+1415${n.slice(0, 7)}` }));
    must(await admin().from('contact_emails').insert({ contact_id: existing, org_id: fx.orgA, value: `dup${n}@example.test` }));
    const byPhone = rowOf('Phone Dup', { phones: [phone(`(415) ${n.slice(0, 3)}-${n.slice(3, 7)}`)], tags: ['new'], address: 'new addr' });
    const byEmail = rowOf('Email Dup', { emails: [email(`DUP${n}@Example.Test`)] });
    const fresh = rowOf('Fresh');
    const r = await fx.clients.poolEditor.rpc('import_contacts', {
      p_batch_id: randomUUID(), p_pool_id: fx.poolA1, p_rows: [byPhone, byEmail, fresh],
    });
    expect(r.error).toBeNull();
    expect(r.data).toMatchObject({ created: 1, skipped: 2 });
    const rows = (r.data as { rows: { id: string; status: string; reason?: string; matched_contact_id?: string }[] }).rows;
    expect(rows.find((x) => x.id === byPhone.id)).toMatchObject({ status: 'skipped', reason: 'duplicate', matched_contact_id: existing });
    expect(rows.find((x) => x.id === byEmail.id)).toMatchObject({ status: 'skipped', matched_contact_id: existing });
    expect(rows.find((x) => x.id === fresh.id)).toMatchObject({ status: 'created' });
    const c = await admin().from('contacts').select('full_name, address').eq('id', existing).single();
    expect(c.data).toEqual({ full_name: 'Existing', address: '' });
    expect((await admin().from('contact_tags').select('tag').eq('contact_id', existing)).data).toEqual([]);
    expect((await admin().from('contacts').select('id').eq('id', byPhone.id)).data).toEqual([]);
  });

  it('skips duplicates inside the same batch', async () => {
    const fx = await fixtures();
    const p = `+1555${unique()}`;
    const r = await fx.clients.poolEditor.rpc('import_contacts', {
      p_batch_id: randomUUID(), p_pool_id: fx.poolA1,
      p_rows: [rowOf('First', { phones: [phone(p)] }), rowOf('Second', { phones: [phone(p)] })],
    });
    expect(r.data).toMatchObject({ created: 1, skipped: 1 });
  });

  it('adds matched existing contacts to the chosen pool only when asked', async () => {
    const fx = await fixtures();
    const existing = await seedContact(fx.orgA, [fx.poolA2]);
    const p = `+1555${unique()}`;
    must(await admin().from('contact_phones').insert({ contact_id: existing, org_id: fx.orgA, value: p }));
    const mk = () => [rowOf('Dup', { phones: [phone(p)] })];
    await fx.clients.owner.rpc('import_contacts', { p_batch_id: randomUUID(), p_pool_id: fx.poolA1, p_rows: mk() });
    expect(await poolsOf(existing)).toEqual([fx.poolA2]);
    const r = await fx.clients.owner.rpc('import_contacts', {
      p_batch_id: randomUUID(), p_pool_id: fx.poolA1, p_rows: mk(), p_add_existing: true,
    });
    expect(r.data).toMatchObject({ created: 0, skipped: 1, added_to_pool: 1 });
    expect((await poolsOf(existing)).sort()).toEqual([fx.poolA1, fx.poolA2].sort());
  });

  it('does not reveal or touch matches the caller cannot read or edit', async () => {
    const fx = await fixtures();
    // existing contact only in pool A2: the explicit pool A1 editor has no role there
    const existing = await seedContact(fx.orgA, [fx.poolA2]);
    const p = `+1555${unique()}`;
    must(await admin().from('contact_phones').insert({ contact_id: existing, org_id: fx.orgA, value: p }));
    const r = await fx.clients.poolEditor.rpc('import_contacts', {
      p_batch_id: randomUUID(), p_pool_id: fx.poolA1, p_rows: [rowOf('Hidden Dup', { phones: [phone(p)] })], p_add_existing: true,
    });
    expect(r.error).toBeNull();
    expect(r.data).toMatchObject({ created: 0, skipped: 1, added_to_pool: 0 });
    const row = (r.data as { rows: Record<string, unknown>[] }).rows[0];
    expect(row?.matched_contact_id ?? null).toBeNull();
    expect(JSON.stringify(r.data)).not.toContain(existing);
    expect(await poolsOf(existing)).toEqual([fx.poolA2]);
  });

  it('never matches across orgs', async () => {
    const fx = await fixtures();
    const other = await seedContact(fx.orgB, [fx.poolB1]);
    const p = `+1555${unique()}`;
    must(await admin().from('contact_phones').insert({ contact_id: other, org_id: fx.orgB, value: p }));
    const r = await fx.clients.poolEditor.rpc('import_contacts', {
      p_batch_id: randomUUID(), p_pool_id: fx.poolA1, p_rows: [rowOf('Cross', { phones: [phone(p)] })],
    });
    expect(r.data).toMatchObject({ created: 1, skipped: 0 });
    expect(JSON.stringify(r.data)).not.toContain(other);
  });

  it('finds duplicates through the org index instead of reading every phone and email', async () => {
    const fx = await fixtures();
    const crowd = Array.from({ length: 1000 }, (_, i) =>
      rowOf(`Crowd ${i}`, { phones: [phone(`+1555${unique()}`)], emails: [email(`crowd-${randomUUID()}@example.test`)] }));
    const seeded = must(await fx.clients.poolEditor.rpc('import_contacts', { p_batch_id: randomUUID(), p_pool_id: fx.poolA1, p_rows: crowd }));
    expect(seeded.data).toMatchObject({ created: 1000 });
    // The crowd would otherwise pile up in the shared test database run after run.
    onTestFinished(async () => {
      for (let i = 0; i < crowd.length; i += 200) {
        must(await admin().from('contacts').delete().in('id', crowd.slice(i, i + 200).map((r) => r.id)));
      }
    });
    const existing = `+1555${unique()}`;
    must(await fx.clients.poolEditor.rpc('import_contacts', {
      p_batch_id: randomUUID(), p_pool_id: fx.poolA1, p_rows: [rowOf('Existing', { phones: [phone(existing)] })],
    }));
    const rows = [
      rowOf('Again', { phones: [phone(existing)] }),
      rowOf('Fresh', { phones: [phone(`+1555${unique()}`)], emails: [email(`fresh-${randomUUID()}@example.test`)] }),
    ];
    // Rows read from the table plus scans started on it and on each of its indexes.
    const read = (t: string) => `(select pg_stat_get_xact_tuples_returned(c.oid) + pg_stat_get_xact_tuples_fetched(c.oid)
      + pg_stat_get_xact_numscans(c.oid) + coalesce(sum(pg_stat_get_xact_numscans(i.indexrelid)), 0)
      from pg_class c left join pg_index i on i.indrelid = c.oid where c.oid = 'public.${t}'::regclass group by c.oid)`;
    const out = execFileSync(
      'psql',
      [
        requireEnv('DATABASE_URL'), '-At', '-v', 'ON_ERROR_STOP=1',
        '-v', `claims=${JSON.stringify({ sub: fx.users.poolEditor.id, role: 'authenticated' })}`,
        '-v', `pool=${fx.poolA1}`, '-v', `rows=${JSON.stringify(rows)}`, '-f', '-',
      ],
      {
        encoding: 'utf8',
        input: `begin;
          select set_config('request.jwt.claims', :'claims', true) \\g /dev/null
          set local role authenticated;
          select concat_ws(',', r ->> 'created', r ->> 'skipped')
            from public.import_contacts(gen_random_uuid(), :'pool', :'rows') r;
          select concat_ws(',', ${read('contact_phones')}, ${read('contact_emails')});
          rollback;`,
      },
    ).trim().split('\n').filter((l) => /^[\d,]+$/.test(l));
    expect(out[0]).toBe('1,1');
    const [phones, emails] = (out[1] ?? '').split(',').map(Number);
    // The org holds over 1000 phones and emails; a scan or a probe per contact would touch them all per row.
    expect(phones).toBeLessThan(100);
    expect(emails).toBeLessThan(100);
  });

  it('reports invalid rows without failing the batch', async () => {
    const fx = await fixtures();
    const r = await fx.clients.poolEditor.rpc('import_contacts', {
      p_batch_id: randomUUID(), p_pool_id: fx.poolA1,
      p_rows: [rowOf(' '), rowOf('Good'), { id: randomUUID(), full_name: 'Bad phones', phones: 'nope' }, { full_name: 'No id' }],
    });
    expect(r.error).toBeNull();
    expect(r.data).toMatchObject({ created: 1, invalid: 3 });
  });

  it('imports a level and custom field values with the one imported event and no field edit events', async () => {
    const fx = await fixtures();
    const level = randomUUID();
    const text = randomUUID();
    const select = randomUUID();
    const option = randomUUID();
    must(await fx.clients.owner.rpc('create_level', { p_id: level, p_org_id: fx.orgA, p_name: `Lead ${unique()}` }));
    must(await fx.clients.owner.rpc('create_field', { p_id: text, p_org_id: fx.orgA, p_name: `Notes ${unique()}`, p_type: 'text' }));
    must(await fx.clients.owner.rpc('create_field', {
      p_id: select, p_org_id: fx.orgA, p_name: `Kind ${unique()}`, p_type: 'select', p_options: [{ id: option, label: 'Vendor' }],
    }));
    const batch = randomUUID();
    const row = rowOf('With fields', {
      level_id: level,
      fields: [{ field_id: text, value: 'met at fair' }, { field_id: select, value: option }],
    });
    const r = must(await fx.clients.poolEditor.rpc('import_contacts', { p_batch_id: batch, p_pool_id: fx.poolA1, p_rows: [row] }));
    expect(r.data).toMatchObject({ created: 1, invalid: 0 });
    const c = await admin().from('contacts').select('level_id').eq('id', row.id).single();
    expect(c.data?.level_id).toBe(level);
    const values = (await admin().from('contact_field_values').select('field_id, value').eq('contact_id', row.id)).data ?? [];
    expect(Object.fromEntries(values.map((v) => [v.field_id as string, v.value]))).toEqual({ [text]: 'met at fair', [select]: option });
    const events = (await admin().from('timeline_entries').select('event_type, bulk_operation_id').eq('contact_id', row.id)).data ?? [];
    expect(events).toEqual([{ event_type: 'imported', bulk_operation_id: batch }]);
  });

  it('reports a row with a refused level or field value as invalid with its reason and creates nothing for it', async () => {
    const fx = await fixtures();
    const number = randomUUID();
    const archived = randomUUID();
    const otherLevel = randomUUID();
    must(await fx.clients.owner.rpc('create_field', { p_id: number, p_org_id: fx.orgA, p_name: `Age ${unique()}`, p_type: 'number' }));
    must(await fx.clients.owner.rpc('create_field', { p_id: archived, p_org_id: fx.orgA, p_name: `Old ${unique()}`, p_type: 'text' }));
    must(await fx.clients.owner.rpc('set_field_archived', { p_field_id: archived, p_archived: true }));
    must(await admin().from('levels').insert({ id: otherLevel, org_id: fx.orgB, name: `B ${unique()}`, position: 999 }));
    onTestFinished(async () => { must(await admin().from('levels').delete().eq('id', otherLevel)); });
    const rows = [
      rowOf('Bad level', { level_id: otherLevel }),
      rowOf('Bad number', { fields: [{ field_id: number, value: 'ten' }] }),
      rowOf('Archived field', { fields: [{ field_id: archived, value: 'x' }] }),
      rowOf('Unknown field', { fields: [{ field_id: randomUUID(), value: 'x' }] }),
      rowOf('Good number', { fields: [{ field_id: number, value: 10 }] }),
    ];
    const r = must(await fx.clients.poolEditor.rpc('import_contacts', { p_batch_id: randomUUID(), p_pool_id: fx.poolA1, p_rows: rows }));
    expect(r.data).toMatchObject({ created: 1, invalid: 4 });
    const report = (r.data as { rows: { status: string; reason: string | null }[] }).rows;
    expect(report.map((x) => x.reason)).toEqual(['invalid_level', 'invalid_value', 'field_archived', 'invalid_field', null]);
    for (const row of rows.slice(0, 4)) expect(await countByName(fx.orgA, row.full_name)).toBe(0);
    const stored = await admin().from('contact_field_values').select('value').eq('contact_id', rows[4]!.id).single();
    expect(stored.data?.value).toBe(10);
  });

  it('rejects archived pools, cross-org pools, oversize and non-array batches', async () => {
    const fx = await fixtures();
    const pool = randomUUID();
    must(await fx.clients.owner.rpc('create_pool', { p_id: pool, p_org_id: fx.orgA, p_name: 'To archive' }));
    must(await fx.clients.owner.rpc('set_pool_archived', { p_pool_id: pool, p_archived: true }));
    expect((await fx.clients.owner.rpc('import_contacts', { p_batch_id: randomUUID(), p_pool_id: pool, p_rows: [rowOf('x')] })).error?.message).toBe('pool_archived');
    expect((await fx.clients.owner.rpc('import_contacts', { p_batch_id: randomUUID(), p_pool_id: fx.poolB1, p_rows: [rowOf('x')] })).error?.message).toBe('forbidden');
    expect((await fx.clients.owner.rpc('import_contacts', { p_batch_id: randomUUID(), p_pool_id: fx.poolA1, p_rows: 'x' })).error?.message).toBe('invalid_rows');
    const big = Array.from({ length: 1001 }, () => rowOf('b'));
    expect((await fx.clients.owner.rpc('import_contacts', { p_batch_id: randomUUID(), p_pool_id: fx.poolA1, p_rows: big })).error?.message).toBe('batch_too_large');
  });
});

describe('import_batches table', () => {
  it('is readable only by the importer, never writable by clients', async () => {
    const fx = await fixtures();
    const batch = randomUUID();
    must(await fx.clients.poolEditor.rpc('import_contacts', { p_batch_id: batch, p_pool_id: fx.poolA1, p_rows: [rowOf('B')] }));
    const mine = await fx.clients.poolEditor.from('import_batches').select('id').eq('id', batch);
    expect(mine.data).toHaveLength(1);
    for (const who of ['owner', 'poolAdmin', 'otherOrg', 'globalAdmin', 'anon'] as const) {
      const r = await fx.clients[who].from('import_batches').select('id').eq('id', batch);
      expect(r.data ?? [], who).toEqual([]);
    }
    const w = await fx.clients.poolEditor.from('import_batches').delete().eq('id', batch);
    expect(w.error).not.toBeNull();
  });
});
