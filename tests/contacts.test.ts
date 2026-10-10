import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { adminClient } from './helpers/clients';
import { requireEnv } from './helpers/env';
import { describeMatrix, fixtures, type FixtureName } from './helpers/fixtures';

const OA_EDITORS: Record<FixtureName, boolean> = {
  globalAdmin: false, owner: true, orgAdmin: true, member: false, poolViewer: false, poolEditor: true,
  poolAdmin: true, otherOrg: false, invited: false, removed: false, anon: false,
};
const READERS: Record<FixtureName, boolean> = {
  globalAdmin: false, owner: true, orgAdmin: true, member: false, poolViewer: true, poolEditor: true,
  poolAdmin: true, otherOrg: false, invited: false, removed: false, anon: false,
};

const admin = () => adminClient();
function must<T extends { error: { message: string } | null }>(r: T): T {
  if (r.error) throw new Error(r.error.message);
  return r;
}
async function seedContact(orgId: string, poolIds: string[], extra: Record<string, unknown> = {}) {
  const id = randomUUID();
  must(await admin().from('contacts').insert({ id, org_id: orgId, full_name: 'Seed Person', ...extra }));
  for (const p of poolIds) must(await admin().from('contact_pools').insert({ contact_id: id, pool_id: p, org_id: orgId }));
  return id;
}
async function seedLevel(orgId: string) {
  const id = randomUUID();
  must(await admin().from('levels').insert({ id, org_id: orgId, name: 'L', position: 0 }));
  return id;
}
async function seedField(orgId: string, type: string, options: { id: string; label: string }[] = []) {
  const id = randomUUID();
  must(await admin().from('field_definitions').insert({ id, org_id: orgId, name: `f-${type}`, type }));
  for (const [i, o] of options.entries()) {
    must(await admin().from('field_options').insert({ ...o, field_id: id, org_id: orgId, position: i }));
  }
  return id;
}
const row = async (id: string) => (await admin().from('contacts').select('*').eq('id', id).maybeSingle()).data;
const poolsOf = async (id: string) =>
  ((await admin().from('contact_pools').select('pool_id').eq('contact_id', id)).data ?? []).map((r) => r.pool_id as string);

describe('reads', () => {
  for (const table of ['contacts', 'contact_pools', 'contact_phones', 'contact_emails', 'contact_tags', 'contact_field_values']) {
    describeMatrix(`read ${table} of a pool A1 contact`, READERS, async (client, fx) => {
      const id = await seedContact(fx.orgA, [fx.poolA1]);
      must(await admin().from('contact_phones').insert({ contact_id: id, org_id: fx.orgA, value: '+15550001' }));
      must(await admin().from('contact_emails').insert({ contact_id: id, org_id: fx.orgA, value: 'a@x.test' }));
      must(await admin().from('contact_tags').insert({ contact_id: id, org_id: fx.orgA, tag: 'vip' }));
      const f = await seedField(fx.orgA, 'text');
      must(await admin().from('contact_field_values').insert({ contact_id: id, field_id: f, org_id: fx.orgA, value: 'hi' }));
      const col = table === 'contacts' ? 'id' : 'contact_id';
      const { data } = await client.from(table).select(col).eq(col, id);
      return (data ?? []).length > 0;
    });
  }

  describeMatrix('read a contact held only by pool A2 (no explicit members)', {
    ...READERS, poolViewer: false, poolEditor: false, poolAdmin: false,
  }, async (client, fx) => {
    const id = await seedContact(fx.orgA, [fx.poolA2]);
    const { data } = await client.from('contacts').select('id').eq('id', id);
    return (data ?? []).length > 0;
  });

  it('is readable through any one of several pools', async () => {
    const fx = await fixtures();
    const id = await seedContact(fx.orgA, [fx.poolA1, fx.poolA2]);
    const { data } = await fx.clients.poolViewer.from('contacts').select('id').eq('id', id);
    expect(data).toHaveLength(1);
  });

  it('never exposes org A contacts to org B or lists them in bulk', async () => {
    const fx = await fixtures();
    await seedContact(fx.orgA, [fx.poolA1]);
    const { data } = await fx.clients.otherOrg.from('contacts').select('id');
    expect(data).toEqual([]);
    const own = await fx.clients.poolViewer.from('contacts').select('org_id');
    expect((own.data ?? []).every((r) => r.org_id === fx.orgA)).toBe(true);
  });

  it('checks contact access only for rows of the reader\'s own orgs', async () => {
    const fx = await fixtures();
    await seedContact(fx.orgA, [fx.poolA1]);
    const tables = ['contacts', 'contact_pools', 'contact_phones', 'contact_emails', 'contact_tags', 'contact_field_values', 'timeline_entries'];
    // One snapshot for the reads and the counts; function calls are counted for this transaction only.
    const out = execFileSync(
      'psql',
      [
        requireEnv('DATABASE_URL'), '-At', '-v', 'ON_ERROR_STOP=1',
        '-v', `claims=${JSON.stringify({ sub: fx.users.otherOrg.id, role: 'authenticated' })}`, '-v', `org=${fx.orgB}`, '-f', '-',
      ],
      {
        encoding: 'utf8',
        input: `begin isolation level repeatable read;
          set local track_functions = 'all';
          select set_config('request.jwt.claims', :'claims', true) \\g /dev/null
          set local role authenticated;
          ${tables.map((t) => `select count(*) from public.${t} \\g /dev/null`).join('\n')}
          reset role;
          select concat_ws(',', coalesce(pg_stat_get_xact_function_calls('public.can_read_contact(uuid)'::regprocedure::oid), 0),
            ${tables.map((t) => `(select count(*) from public.${t} where org_id = :'org')`).join(' + ')},
            (select count(*) from public.contacts where org_id <> :'org'));
          rollback;`,
      },
    ).trim().split('\n').filter((l) => /^\d+,\d+,\d+$/.test(l));
    const [calls, own, others] = (out[0] ?? '').split(',').map(Number);
    expect(others).toBeGreaterThan(0);
    expect(calls).toBeLessThanOrEqual(own!);
  });

  it('denies direct writes to every contact table', async () => {
    const fx = await fixtures();
    const id = await seedContact(fx.orgA, [fx.poolA1]);
    for (const who of ['owner', 'poolEditor', 'poolAdmin'] as const) {
      const c = fx.clients[who];
      expect((await c.from('contacts').insert({ org_id: fx.orgA, full_name: 'x' })).error).not.toBeNull();
      await c.from('contacts').update({ full_name: 'hacked' }).eq('id', id);
      await c.from('contacts').delete().eq('id', id);
      expect((await c.from('contact_pools').insert({ contact_id: id, pool_id: fx.poolA2, org_id: fx.orgA })).error).not.toBeNull();
      expect((await c.from('contact_tags').insert({ contact_id: id, org_id: fx.orgA, tag: 'x' })).error).not.toBeNull();
      expect((await c.from('contact_phones').insert({ contact_id: id, org_id: fx.orgA, value: '1' })).error).not.toBeNull();
      expect((await c.from('contact_emails').insert({ contact_id: id, org_id: fx.orgA, value: 'a@b.c' })).error).not.toBeNull();
    }
    expect((await row(id))?.full_name).toBe('Seed Person');
    expect(await poolsOf(id)).toEqual([fx.poolA1]);
  });
});

describe('create_contact', () => {
  describeMatrix('create in pool A1', OA_EDITORS, async (client, fx) => {
    const id = randomUUID();
    const { error } = await client.rpc('create_contact', { p_id: id, p_pool_id: fx.poolA1, p_full_name: 'New Person' });
    expect((await row(id)) !== null).toBe(error === null);
    return error === null;
  });

  it('stores everything passed, with author and org set by the database', async () => {
    const fx = await fixtures();
    const level = await seedLevel(fx.orgA);
    const field = await seedField(fx.orgA, 'number');
    const id = randomUUID();
    const phone = randomUUID();
    const { error } = await fx.clients.poolEditor.rpc('create_contact', {
      p_id: id, p_pool_id: fx.poolA1, p_full_name: ' Asha ', p_address: '1 Road', p_level_id: level,
      p_source: 'imported', p_source_ref: 'sheet-1',
      p_phones: [{ id: phone, value: '+15551234', label: 'home' }],
      p_emails: [{ id: randomUUID(), value: 'asha@x.test' }],
      p_tags: ['vip', 'vip', ' ', 'new'],
      p_fields: [{ field_id: field, value: 7 }],
    });
    expect(error).toBeNull();
    expect(await row(id)).toMatchObject({
      org_id: fx.orgA, address: '1 Road', level_id: level, source: 'imported', source_ref: 'sheet-1',
      archived: false, created_by: fx.users.poolEditor.id,
    });
    expect((await admin().from('contact_phones').select('id, value, label').eq('contact_id', id)).data).toEqual([
      { id: phone, value: '+15551234', label: 'home' },
    ]);
    const tags = ((await admin().from('contact_tags').select('tag').eq('contact_id', id)).data ?? []).map((t) => t.tag).sort();
    expect(tags).toEqual(['new', 'vip']);
    expect((await admin().from('contact_field_values').select('value').eq('contact_id', id).single()).data?.value).toBe(7);
    expect(await poolsOf(id)).toEqual([fx.poolA1]);
  });

  it('is idempotent on the client id and creates one row per retry', async () => {
    const fx = await fixtures();
    const id = randomUUID();
    const args = { p_id: id, p_pool_id: fx.poolA1, p_full_name: 'Once', p_phones: [{ id: randomUUID(), value: '1' }] };
    expect((await fx.clients.poolEditor.rpc('create_contact', args)).error).toBeNull();
    expect((await fx.clients.poolEditor.rpc('create_contact', args)).error).toBeNull();
    expect((await admin().from('contacts').select('id').eq('id', id)).data).toHaveLength(1);
    expect((await admin().from('contact_phones').select('id').eq('contact_id', id)).data).toHaveLength(1);
  });

  it('cannot hijack an id owned by another org or a contact the caller cannot edit', async () => {
    const fx = await fixtures();
    const id = await seedContact(fx.orgA, [fx.poolA1]);
    const b = await fx.clients.otherOrg.rpc('create_contact', { p_id: id, p_pool_id: fx.poolB1, p_full_name: 'x' });
    expect(b.error?.code).toBe('42501');
    const v = await fx.clients.poolViewer.rpc('create_contact', { p_id: id, p_pool_id: fx.poolA1, p_full_name: 'x' });
    expect(v.error?.code).toBe('42501');
  });

  it('denies a pool in another org and an archived pool', async () => {
    const fx = await fixtures();
    const cross = await fx.clients.owner.rpc('create_contact', { p_id: randomUUID(), p_pool_id: fx.poolB1, p_full_name: 'x' });
    expect(cross.error?.code).toBe('42501');
    const pool = randomUUID();
    must(await admin().from('pools').insert({ id: pool, org_id: fx.orgA, name: 'old', archived: true }));
    const arch = await fx.clients.owner.rpc('create_contact', { p_id: randomUUID(), p_pool_id: pool, p_full_name: 'x' });
    expect(arch.error?.message).toBe('pool_archived');
  });

  it('rejects a blank name, a level from another org and a bad field value, leaving nothing behind', async () => {
    const fx = await fixtures();
    const c = fx.clients.owner;
    const blank = randomUUID();
    expect((await c.rpc('create_contact', { p_id: blank, p_pool_id: fx.poolA1, p_full_name: ' ' })).error).not.toBeNull();
    const otherLevel = await seedLevel(fx.orgB);
    const lv = randomUUID();
    expect((await c.rpc('create_contact', { p_id: lv, p_pool_id: fx.poolA1, p_full_name: 'x', p_level_id: otherLevel })).error?.message).toBe('invalid_level');
    const field = await seedField(fx.orgA, 'number');
    const bad = randomUUID();
    const r = await c.rpc('create_contact', { p_id: bad, p_pool_id: fx.poolA1, p_full_name: 'x', p_fields: [{ field_id: field, value: 'nan' }] });
    expect(r.error?.message).toBe('invalid_value');
    for (const id of [blank, lv, bad]) expect(await row(id)).toBeNull();
  });
});

describe('update_contact and set_* edits', () => {
  describeMatrix('update_contact', OA_EDITORS, async (client, fx, who) => {
    const id = await seedContact(fx.orgA, [fx.poolA1]);
    const { error } = await client.rpc('update_contact', { p_contact_id: id, p_full_name: `n-${who}`, p_address: 'addr' });
    expect((await row(id))?.full_name === `n-${who}`).toBe(error === null);
    return error === null;
  });

  describeMatrix('set_contact_level', OA_EDITORS, async (client, fx) => {
    const id = await seedContact(fx.orgA, [fx.poolA1]);
    const level = await seedLevel(fx.orgA);
    const { error } = await client.rpc('set_contact_level', { p_contact_id: id, p_level_id: level });
    expect((await row(id))?.level_id === level).toBe(error === null);
    return error === null;
  });

  describeMatrix('set_contact_phones', OA_EDITORS, async (client, fx) => {
    const id = await seedContact(fx.orgA, [fx.poolA1]);
    const { error } = await client.rpc('set_contact_phones', { p_contact_id: id, p_phones: [{ id: randomUUID(), value: '+1555' }] });
    const n = ((await admin().from('contact_phones').select('id').eq('contact_id', id)).data ?? []).length;
    expect(n === 1).toBe(error === null);
    return error === null;
  });

  describeMatrix('set_contact_emails', OA_EDITORS, async (client, fx) => {
    const id = await seedContact(fx.orgA, [fx.poolA1]);
    const { error } = await client.rpc('set_contact_emails', { p_contact_id: id, p_emails: [{ id: randomUUID(), value: 'a@b.test' }] });
    const n = ((await admin().from('contact_emails').select('id').eq('contact_id', id)).data ?? []).length;
    expect(n === 1).toBe(error === null);
    return error === null;
  });

  describeMatrix('set_contact_tags', OA_EDITORS, async (client, fx) => {
    const id = await seedContact(fx.orgA, [fx.poolA1]);
    const { error } = await client.rpc('set_contact_tags', { p_contact_id: id, p_tags: ['a', 'b'] });
    const n = ((await admin().from('contact_tags').select('tag').eq('contact_id', id)).data ?? []).length;
    expect(n === 2).toBe(error === null);
    return error === null;
  });

  describeMatrix('set_contact_field_value', OA_EDITORS, async (client, fx) => {
    const id = await seedContact(fx.orgA, [fx.poolA1]);
    const f = await seedField(fx.orgA, 'text');
    const { error } = await client.rpc('set_contact_field_value', { p_contact_id: id, p_field_id: f, p_value: 'v' });
    const n = ((await admin().from('contact_field_values').select('value').eq('contact_id', id)).data ?? []).length;
    expect(n === 1).toBe(error === null);
    return error === null;
  });

  it('replaces phones as a set and keeps ids stable', async () => {
    const fx = await fixtures();
    const id = await seedContact(fx.orgA, [fx.poolA1]);
    const [a, b] = [randomUUID(), randomUUID()];
    const c = fx.clients.poolEditor;
    expect((await c.rpc('set_contact_phones', { p_contact_id: id, p_phones: [{ id: a, value: '1' }, { id: b, value: '2' }] })).error).toBeNull();
    expect((await c.rpc('set_contact_phones', { p_contact_id: id, p_phones: [{ id: b, value: '22' }] })).error).toBeNull();
    const rows = (await admin().from('contact_phones').select('id, value').eq('contact_id', id)).data;
    expect(rows).toEqual([{ id: b, value: '22' }]);
    const other = await seedContact(fx.orgA, [fx.poolA1]);
    const steal = await c.rpc('set_contact_phones', { p_contact_id: other, p_phones: [{ id: b, value: '9' }] });
    expect(steal.error?.code).toBe('42501');
  });

  it('keeps one row per contact per field, and null clears it', async () => {
    const fx = await fixtures();
    const id = await seedContact(fx.orgA, [fx.poolA1]);
    const f = await seedField(fx.orgA, 'text');
    const c = fx.clients.poolEditor;
    await c.rpc('set_contact_field_value', { p_contact_id: id, p_field_id: f, p_value: 'a' });
    await c.rpc('set_contact_field_value', { p_contact_id: id, p_field_id: f, p_value: 'b' });
    expect((await admin().from('contact_field_values').select('value').eq('contact_id', id)).data).toEqual([{ value: 'b' }]);
    expect((await c.rpc('set_contact_field_value', { p_contact_id: id, p_field_id: f, p_value: null })).error).toBeNull();
    expect((await admin().from('contact_field_values').select('value').eq('contact_id', id)).data).toEqual([]);
  });

  it('validates values per field type and org', async () => {
    const fx = await fixtures();
    const id = await seedContact(fx.orgA, [fx.poolA1]);
    const c = fx.clients.owner;
    const opt = randomUUID();
    const sel = await seedField(fx.orgA, 'select', [{ id: opt, label: 'One' }]);
    const multi = await seedField(fx.orgA, 'multi_select', [{ id: opt, label: 'One' }].map((o) => ({ ...o, id: randomUUID() })));
    const bool = await seedField(fx.orgA, 'boolean');
    const date = await seedField(fx.orgA, 'date');
    const foreign = await seedField(fx.orgB, 'text');
    const set = (field: string, value: unknown) => c.rpc('set_contact_field_value', { p_contact_id: id, p_field_id: field, p_value: value });
    expect((await set(sel, opt)).error).toBeNull();
    expect((await set(sel, randomUUID())).error?.message).toBe('invalid_value');
    expect((await set(multi, [opt])).error?.message).toBe('invalid_value');
    expect((await set(bool, true)).error).toBeNull();
    expect((await set(bool, 'yes')).error?.message).toBe('invalid_value');
    expect((await set(date, '2026-02-03')).error).toBeNull();
    expect((await set(date, 'tomorrow')).error?.message).toBe('invalid_value');
    expect((await set(foreign, 'x')).error?.message).toBe('invalid_field');
  });

  it('rejects writes to an archived field but keeps its values', async () => {
    const fx = await fixtures();
    const id = await seedContact(fx.orgA, [fx.poolA1]);
    const f = await seedField(fx.orgA, 'text');
    await fx.clients.owner.rpc('set_contact_field_value', { p_contact_id: id, p_field_id: f, p_value: 'keep' });
    expect((await fx.clients.owner.rpc('set_field_archived', { p_field_id: f, p_archived: true })).error).toBeNull();
    const r = await fx.clients.owner.rpc('set_contact_field_value', { p_contact_id: id, p_field_id: f, p_value: 'new' });
    expect(r.error?.message).toBe('field_archived');
    expect((await fx.clients.owner.from('contact_field_values').select('value').eq('contact_id', id)).data).toEqual([{ value: 'keep' }]);
  });

  it('option rename keeps the stored value (stable option ids)', async () => {
    const fx = await fixtures();
    const opt = randomUUID();
    const f = await seedField(fx.orgA, 'select', [{ id: opt, label: 'Before' }]);
    const id = await seedContact(fx.orgA, [fx.poolA1]);
    expect((await fx.clients.poolEditor.rpc('set_contact_field_value', { p_contact_id: id, p_field_id: f, p_value: opt })).error).toBeNull();
    expect((await fx.clients.owner.rpc('upsert_field_option', { p_id: opt, p_field_id: f, p_label: 'After' })).error).toBeNull();
    const stored = (await fx.clients.poolViewer.from('contact_field_values').select('value').eq('contact_id', id).single()).data?.value;
    expect(stored).toBe(opt);
    const label = (await fx.clients.poolViewer.from('field_options').select('label').eq('id', stored as string).single()).data?.label;
    expect(label).toBe('After');
  });

  it('denies edits through a pool where the caller is only a viewer and for other orgs', async () => {
    const fx = await fixtures();
    const id = await seedContact(fx.orgA, [fx.poolA1]);
    expect((await fx.clients.otherOrg.rpc('update_contact', { p_contact_id: id, p_full_name: 'x' })).error?.code).toBe('42501');
    expect((await fx.clients.globalAdmin.rpc('update_contact', { p_contact_id: id, p_full_name: 'x' })).error?.code).toBe('42501');
    expect((await fx.clients.anon.rpc('update_contact', { p_contact_id: id, p_full_name: 'x' })).error).not.toBeNull();
    expect((await row(id))?.full_name).toBe('Seed Person');
  });
});

describe('pool membership of a contact', () => {
  describeMatrix('add_contact_to_pool (A1 contact into A2)', { ...OA_EDITORS, poolEditor: false, poolAdmin: false }, async (client, fx) => {
    const id = await seedContact(fx.orgA, [fx.poolA1]);
    const { error } = await client.rpc('add_contact_to_pool', { p_contact_id: id, p_pool_id: fx.poolA2 });
    expect((await poolsOf(id)).includes(fx.poolA2)).toBe(error === null);
    return error === null;
  });

  it('requires editor on the target pool: editor of A1 cannot add into a pool they only view', async () => {
    const fx = await fixtures();
    const pool = randomUUID();
    must(await admin().from('pools').insert({ id: pool, org_id: fx.orgA, name: 'viewonly' }));
    must(await admin().from('pool_members').insert({ pool_id: pool, user_id: fx.users.poolEditor.id, role: 'viewer' }));
    const id = await seedContact(fx.orgA, [fx.poolA1]);
    const r = await fx.clients.poolEditor.rpc('add_contact_to_pool', { p_contact_id: id, p_pool_id: pool });
    expect(r.error?.code).toBe('42501');
  });

  it('lets an editor add into another pool they edit, and is idempotent', async () => {
    const fx = await fixtures();
    const pool = randomUUID();
    must(await admin().from('pools').insert({ id: pool, org_id: fx.orgA, name: 'second' }));
    must(await admin().from('pool_members').insert({ pool_id: pool, user_id: fx.users.poolEditor.id, role: 'editor' }));
    const id = await seedContact(fx.orgA, [fx.poolA1]);
    for (let i = 0; i < 2; i++) {
      expect((await fx.clients.poolEditor.rpc('add_contact_to_pool', { p_contact_id: id, p_pool_id: pool })).error).toBeNull();
    }
    expect((await poolsOf(id)).sort()).toEqual([fx.poolA1, pool].sort());
  });

  it('refuses another org pool and an archived pool', async () => {
    const fx = await fixtures();
    const id = await seedContact(fx.orgA, [fx.poolA1]);
    expect((await fx.clients.owner.rpc('add_contact_to_pool', { p_contact_id: id, p_pool_id: fx.poolB1 })).error?.code).toBe('42501');
    const pool = randomUUID();
    must(await admin().from('pools').insert({ id: pool, org_id: fx.orgA, name: 'old', archived: true }));
    expect((await fx.clients.owner.rpc('add_contact_to_pool', { p_contact_id: id, p_pool_id: pool })).error?.message).toBe('pool_archived');
  });

  describeMatrix('remove_contact_from_pool (A1 from a two-pool contact)', OA_EDITORS, async (client, fx) => {
    const id = await seedContact(fx.orgA, [fx.poolA1, fx.poolA2]);
    const { error } = await client.rpc('remove_contact_from_pool', { p_contact_id: id, p_pool_id: fx.poolA1 });
    expect((await poolsOf(id)).includes(fx.poolA1)).toBe(error !== null);
    return error === null;
  });

  it('cannot remove the last pool, even for the owner', async () => {
    const fx = await fixtures();
    const id = await seedContact(fx.orgA, [fx.poolA1]);
    const r = await fx.clients.owner.rpc('remove_contact_from_pool', { p_contact_id: id, p_pool_id: fx.poolA1 });
    expect(r.error?.message).toBe('last_pool');
    expect(await poolsOf(id)).toEqual([fx.poolA1]);
  });

  it('concurrent removals from both pools leave exactly one', async () => {
    const fx = await fixtures();
    const id = await seedContact(fx.orgA, [fx.poolA1, fx.poolA2]);
    await Promise.all([
      fx.clients.owner.rpc('remove_contact_from_pool', { p_contact_id: id, p_pool_id: fx.poolA1 }),
      fx.clients.orgAdmin.rpc('remove_contact_from_pool', { p_contact_id: id, p_pool_id: fx.poolA2 }),
    ]);
    expect(await poolsOf(id)).toHaveLength(1);
  });

  it('requires editor on the pool being removed from', async () => {
    const fx = await fixtures();
    const pool = randomUUID();
    must(await admin().from('pools').insert({ id: pool, org_id: fx.orgA, name: 'viewonly' }));
    must(await admin().from('pool_members').insert({ pool_id: pool, user_id: fx.users.poolEditor.id, role: 'viewer' }));
    const id = await seedContact(fx.orgA, [fx.poolA1, pool]);
    const r = await fx.clients.poolEditor.rpc('remove_contact_from_pool', { p_contact_id: id, p_pool_id: pool });
    expect(r.error?.code).toBe('42501');
    expect(await poolsOf(id)).toHaveLength(2);
  });
});

describe('archive and restore', () => {
  describeMatrix('archive', OA_EDITORS, async (client, fx) => {
    const id = await seedContact(fx.orgA, [fx.poolA1]);
    const { error } = await client.rpc('set_contact_archived', { p_contact_id: id, p_archived: true });
    const r = await row(id);
    expect(r?.archived === true).toBe(error === null);
    return error === null;
  });

  describeMatrix('restore', OA_EDITORS, async (client, fx) => {
    const id = await seedContact(fx.orgA, [fx.poolA1], { archived: true, archived_at: new Date().toISOString() });
    const { error } = await client.rpc('set_contact_archived', { p_contact_id: id, p_archived: false });
    expect((await row(id))?.archived === false).toBe(error === null);
    return error === null;
  });

  it('archived contacts stay readable, reject edits, and edits work again after restore', async () => {
    const fx = await fixtures();
    const id = await seedContact(fx.orgA, [fx.poolA1]);
    const c = fx.clients.poolEditor;
    expect((await c.rpc('set_contact_archived', { p_contact_id: id, p_archived: true })).error).toBeNull();
    expect((await row(id))?.archived_at).not.toBeNull();
    expect((await fx.clients.poolViewer.from('contacts').select('id, archived').eq('id', id)).data).toEqual([{ id, archived: true }]);
    expect((await c.rpc('update_contact', { p_contact_id: id, p_full_name: 'x' })).error?.message).toBe('contact_archived');
    expect((await c.rpc('set_contact_tags', { p_contact_id: id, p_tags: ['x'] })).error?.message).toBe('contact_archived');
    expect((await c.rpc('remove_contact_from_pool', { p_contact_id: id, p_pool_id: fx.poolA1 })).error?.message).toBe('contact_archived');
    expect((await c.rpc('set_contact_archived', { p_contact_id: id, p_archived: false })).error).toBeNull();
    expect((await row(id))?.archived_at).toBeNull();
    expect((await c.rpc('update_contact', { p_contact_id: id, p_full_name: 'renamed' })).error).toBeNull();
  });
});

describe('levels in use', () => {
  it('delete_level of an in-use level needs move or clear, and applies it to contacts', async () => {
    const fx = await fixtures();
    const [from, to] = [await seedLevel(fx.orgA), await seedLevel(fx.orgA)];
    const a = await seedContact(fx.orgA, [fx.poolA1], { level_id: from });
    const b = await seedContact(fx.orgA, [fx.poolA1], { level_id: from });
    const c = fx.clients.owner;
    expect((await c.rpc('delete_level', { p_level_id: from })).error?.code).toBe('23503');
    expect((await row(a))?.level_id).toBe(from);
    expect((await c.rpc('delete_level', { p_level_id: from, p_move_to: to })).error).toBeNull();
    expect((await row(a))?.level_id).toBe(to);
    expect((await row(b))?.level_id).toBe(to);
    expect((await c.rpc('delete_level', { p_level_id: to, p_clear: true })).error).toBeNull();
    expect((await row(a))?.level_id).toBeNull();
  });

  it('refuses to delete a level directly while contacts reference it', async () => {
    const fx = await fixtures();
    const level = await seedLevel(fx.orgA);
    await seedContact(fx.orgA, [fx.poolA1], { level_id: level });
    expect((await admin().from('levels').delete().eq('id', level)).error).not.toBeNull();
  });
});

describe('integrity', () => {
  it('rejects a contact_pools row crossing orgs and a level from another org at the table level', async () => {
    const fx = await fixtures();
    const id = await seedContact(fx.orgA, [fx.poolA1]);
    expect((await admin().from('contact_pools').insert({ contact_id: id, pool_id: fx.poolB1, org_id: fx.orgA })).error).not.toBeNull();
    const lvB = await seedLevel(fx.orgB);
    expect((await admin().from('contacts').update({ level_id: lvB }).eq('id', id)).error).not.toBeNull();
  });
});
