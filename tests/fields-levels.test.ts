import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { adminClient } from './helpers/clients';
import { describeMatrix, fixtures, type FixtureName } from './helpers/fixtures';

const OA_ONLY: Record<FixtureName, boolean> = {
  globalAdmin: false, owner: true, orgAdmin: true, member: false, poolViewer: false, poolEditor: false,
  poolAdmin: false, otherOrg: false, invited: false, removed: false, anon: false,
};
const ALL_ORG_A_MEMBERS: Record<FixtureName, boolean> = {
  globalAdmin: false, owner: true, orgAdmin: true, member: true, poolViewer: true, poolEditor: true,
  poolAdmin: true, otherOrg: false, invited: false, removed: false, anon: false,
};

const admin = () => adminClient();
async function seedField(orgId: string, type = 'select', options: { id: string; label: string }[] = []) {
  const id = randomUUID();
  const ins = await admin().from('field_definitions').insert({ id, org_id: orgId, name: 'seed', type });
  if (ins.error) throw new Error(ins.error.message);
  for (const [i, o] of options.entries()) {
    const r = await admin().from('field_options').insert({ ...o, field_id: id, org_id: orgId, position: i });
    if (r.error) throw new Error(r.error.message);
  }
  return id;
}
async function seedGroup(orgId: string) {
  const id = randomUUID();
  const r = await admin().from('field_groups').insert({ id, org_id: orgId, name: 'seed' });
  if (r.error) throw new Error(r.error.message);
  return id;
}
async function seedLevel(orgId: string, name = 'seed', position = 0) {
  const id = randomUUID();
  const r = await admin().from('levels').insert({ id, org_id: orgId, name, position });
  if (r.error) throw new Error(r.error.message);
  return id;
}
const exists = async (table: string, id: string) =>
  ((await admin().from(table).select('id').eq('id', id).maybeSingle()).data ?? null) !== null;

describe('reads', () => {
  for (const table of ['field_definitions', 'field_options', 'field_groups', 'field_group_members', 'levels']) {
    describeMatrix(`read ${table} of org A`, ALL_ORG_A_MEMBERS, async (client, fx) => {
      if (table === 'field_definitions') await seedField(fx.orgA);
      if (table === 'field_options') await seedField(fx.orgA, 'select', [{ id: randomUUID(), label: 'x' }]);
      if (table === 'field_groups') await seedGroup(fx.orgA);
      if (table === 'levels') await seedLevel(fx.orgA);
      if (table === 'field_group_members') {
        const g = await seedGroup(fx.orgA);
        const f = await seedField(fx.orgA, 'text');
        await admin().from('field_group_members').insert({ group_id: g, field_id: f, org_id: fx.orgA });
      }
      const { data } = await client.from(table).select('org_id').eq('org_id', fx.orgA);
      return (data ?? []).length > 0;
    });
  }

  it('denies direct writes to every table for authenticated users', async () => {
    const fx = await fixtures();
    const c = fx.clients.owner;
    const org_id = fx.orgA;
    expect((await c.from('field_definitions').insert({ org_id, name: 'x', type: 'text' })).error).not.toBeNull();
    expect((await c.from('field_groups').insert({ org_id, name: 'x' })).error).not.toBeNull();
    expect((await c.from('levels').insert({ org_id, name: 'x' })).error).not.toBeNull();
    const l = await seedLevel(org_id);
    await c.from('levels').update({ name: 'hacked' }).eq('id', l);
    await c.from('levels').delete().eq('id', l);
    expect((await admin().from('levels').select('name').eq('id', l).single()).data?.name).toBe('seed');
  });
});

describe('create_field', () => {
  describeMatrix('create_field in org A', OA_ONLY, async (client, fx) => {
    const id = randomUUID();
    const { error } = await client.rpc('create_field', { p_id: id, p_org_id: fx.orgA, p_name: 'F', p_type: 'text' });
    expect(await exists('field_definitions', id)).toBe(error === null);
    return error === null;
  });

  it('creates options with the client ids, idempotently, and rejects options on non-select types', async () => {
    const fx = await fixtures();
    const id = randomUUID();
    const o1 = randomUUID();
    const o2 = randomUUID();
    const args = { p_id: id, p_org_id: fx.orgA, p_name: 'Colour', p_type: 'select', p_options: [{ id: o1, label: 'Red' }, { id: o2, label: 'Blue' }] };
    expect((await fx.clients.owner.rpc('create_field', args)).error).toBeNull();
    expect((await fx.clients.owner.rpc('create_field', args)).error).toBeNull();
    const opts = (await admin().from('field_options').select('id, label, position').eq('field_id', id).order('position')).data;
    expect(opts).toEqual([{ id: o1, label: 'Red', position: 0 }, { id: o2, label: 'Blue', position: 1 }]);
    const bad = await fx.clients.owner.rpc('create_field', { p_id: randomUUID(), p_org_id: fx.orgA, p_name: 'T', p_type: 'text', p_options: [{ id: randomUUID(), label: 'x' }] });
    expect(bad.error?.code).toBe('22023');
  });

  it('supports every field type and rejects blank names and foreign ids', async () => {
    const fx = await fixtures();
    for (const t of ['text', 'number', 'date', 'select', 'multi_select', 'boolean', 'phone', 'email', 'url']) {
      expect((await fx.clients.owner.rpc('create_field', { p_id: randomUUID(), p_org_id: fx.orgA, p_name: t, p_type: t })).error).toBeNull();
    }
    expect((await fx.clients.owner.rpc('create_field', { p_id: randomUUID(), p_org_id: fx.orgA, p_name: ' ', p_type: 'text' })).error).not.toBeNull();
    expect((await fx.clients.owner.rpc('create_field', { p_id: randomUUID(), p_org_id: fx.orgA, p_name: 'x', p_type: 'nope' })).error).not.toBeNull();
    const id = await seedField(fx.orgA, 'text');
    const steal = await fx.clients.otherOrg.rpc('create_field', { p_id: id, p_org_id: fx.orgB, p_name: 'x', p_type: 'text' });
    expect(steal.error?.code).toBe('42501');
  });
});

describe('update_field and archive', () => {
  describeMatrix('update_field', OA_ONLY, async (client, fx, who) => {
    const id = await seedField(fx.orgA, 'text');
    const name = `renamed-${who}`;
    const { error } = await client.rpc('update_field', { p_field_id: id, p_name: name });
    expect((await admin().from('field_definitions').select('name').eq('id', id).single()).data?.name === name).toBe(error === null);
    return error === null;
  });

  describeMatrix('set_field_archived', OA_ONLY, async (client, fx) => {
    const id = await seedField(fx.orgA, 'text');
    const { error } = await client.rpc('set_field_archived', { p_field_id: id, p_archived: true });
    expect((await admin().from('field_definitions').select('archived').eq('id', id).single()).data?.archived).toBe(error === null);
    return error === null;
  });

  it('archives and restores, keeping the row; cannot touch another org', async () => {
    const fx = await fixtures();
    const id = await seedField(fx.orgA, 'text');
    expect((await fx.clients.orgAdmin.rpc('set_field_archived', { p_field_id: id, p_archived: true })).error).toBeNull();
    expect((await admin().from('field_definitions').select('archived').eq('id', id).single()).data?.archived).toBe(true);
    expect((await fx.clients.orgAdmin.rpc('set_field_archived', { p_field_id: id, p_archived: false })).error).toBeNull();
    expect((await admin().from('field_definitions').select('archived').eq('id', id).single()).data?.archived).toBe(false);
    expect((await fx.clients.otherOrg.rpc('update_field', { p_field_id: id, p_name: 'x' })).error?.code).toBe('42501');
  });

  it('has no delete path for fields', async () => {
    const fx = await fixtures();
    const id = await seedField(fx.orgA, 'text');
    await fx.clients.owner.from('field_definitions').delete().eq('id', id);
    expect(await exists('field_definitions', id)).toBe(true);
  });
});

describe('upsert_field_option', () => {
  describeMatrix('upsert_field_option', OA_ONLY, async (client, fx) => {
    const field = await seedField(fx.orgA, 'select');
    const id = randomUUID();
    const { error } = await client.rpc('upsert_field_option', { p_id: id, p_field_id: field, p_label: 'Opt' });
    expect(await exists('field_options', id)).toBe(error === null);
    return error === null;
  });

  it('renaming keeps the option id and position; archive keeps the row', async () => {
    const fx = await fixtures();
    const o1 = randomUUID();
    const field = await seedField(fx.orgA, 'multi_select', [{ id: o1, label: 'Old' }]);
    expect((await fx.clients.owner.rpc('upsert_field_option', { p_id: o1, p_field_id: field, p_label: 'New' })).error).toBeNull();
    expect((await fx.clients.owner.rpc('upsert_field_option', { p_id: o1, p_field_id: field, p_label: 'New', p_archived: true })).error).toBeNull();
    const rows = (await admin().from('field_options').select('id, label, archived, position').eq('field_id', field)).data;
    expect(rows).toEqual([{ id: o1, label: 'New', archived: true, position: 0 }]);
  });

  it('rejects options on non-select fields and ids belonging to another field', async () => {
    const fx = await fixtures();
    const text = await seedField(fx.orgA, 'text');
    expect((await fx.clients.owner.rpc('upsert_field_option', { p_id: randomUUID(), p_field_id: text, p_label: 'x' })).error?.code).toBe('22023');
    const o = randomUUID();
    const a = await seedField(fx.orgA, 'select', [{ id: o, label: 'a' }]);
    const b = await seedField(fx.orgA, 'select');
    expect((await fx.clients.owner.rpc('upsert_field_option', { p_id: o, p_field_id: b, p_label: 'x' })).error?.code).toBe('42501');
    expect((await admin().from('field_options').select('field_id').eq('id', o).single()).data?.field_id).toBe(a);
  });
});

describe('field groups', () => {
  describeMatrix('create_field_group', OA_ONLY, async (client, fx) => {
    const id = randomUUID();
    const { error } = await client.rpc('create_field_group', { p_id: id, p_org_id: fx.orgA, p_name: 'Student' });
    expect(await exists('field_groups', id)).toBe(error === null);
    return error === null;
  });

  describeMatrix('update_field_group', OA_ONLY, async (client, fx, who) => {
    const id = await seedGroup(fx.orgA);
    const { error } = await client.rpc('update_field_group', { p_group_id: id, p_name: `g-${who}` });
    expect((await admin().from('field_groups').select('name').eq('id', id).single()).data?.name === `g-${who}`).toBe(error === null);
    return error === null;
  });

  describeMatrix('set_field_group_members', OA_ONLY, async (client, fx) => {
    const g = await seedGroup(fx.orgA);
    const f = await seedField(fx.orgA, 'text');
    const { error } = await client.rpc('set_field_group_members', { p_group_id: g, p_field_ids: [f] });
    const n = (await admin().from('field_group_members').select('field_id').eq('group_id', g)).data?.length ?? 0;
    expect(n === 1).toBe(error === null);
    return error === null;
  });

  describeMatrix('delete_field_group', OA_ONLY, async (client, fx) => {
    const g = await seedGroup(fx.orgA);
    const { error } = await client.rpc('delete_field_group', { p_group_id: g });
    expect(await exists('field_groups', g)).toBe(error !== null);
    return error === null;
  });

  it('a field can be in several groups; set replaces membership; deleting a group keeps fields', async () => {
    const fx = await fixtures();
    const g1 = await seedGroup(fx.orgA);
    const g2 = await seedGroup(fx.orgA);
    const f1 = await seedField(fx.orgA, 'text');
    const f2 = await seedField(fx.orgA, 'text');
    const c = fx.clients.owner;
    expect((await c.rpc('set_field_group_members', { p_group_id: g1, p_field_ids: [f1, f2] })).error).toBeNull();
    expect((await c.rpc('set_field_group_members', { p_group_id: g2, p_field_ids: [f1] })).error).toBeNull();
    const members = async (g: string) =>
      ((await admin().from('field_group_members').select('field_id').eq('group_id', g)).data ?? []).map((r) => r.field_id as string).sort();
    expect(await members(g1)).toEqual([f1, f2].sort());
    expect(await members(g2)).toEqual([f1]);
    expect((await c.rpc('set_field_group_members', { p_group_id: g1, p_field_ids: [f2] })).error).toBeNull();
    expect(await members(g1)).toEqual([f2]);
    expect((await c.rpc('set_field_group_members', { p_group_id: g1, p_field_ids: [] })).error).toBeNull();
    expect(await members(g1)).toEqual([]);
    expect((await c.rpc('delete_field_group', { p_group_id: g2 })).error).toBeNull();
    expect(await exists('field_definitions', f1)).toBe(true);
  });

  it('rejects fields from another org and cross-org group edits', async () => {
    const fx = await fixtures();
    const g = await seedGroup(fx.orgA);
    const foreign = await seedField(fx.orgB, 'text');
    expect((await fx.clients.owner.rpc('set_field_group_members', { p_group_id: g, p_field_ids: [foreign] })).error?.code).toBe('22023');
    const own = await seedField(fx.orgA, 'text');
    expect((await fx.clients.otherOrg.rpc('set_field_group_members', { p_group_id: g, p_field_ids: [own] })).error?.code).toBe('42501');
    expect((await fx.clients.otherOrg.rpc('delete_field_group', { p_group_id: g })).error?.code).toBe('42501');
    expect(await exists('field_groups', g)).toBe(true);
  });
});

describe('levels', () => {
  describeMatrix('create_level', OA_ONLY, async (client, fx) => {
    const id = randomUUID();
    const { error } = await client.rpc('create_level', { p_id: id, p_org_id: fx.orgA, p_name: 'Lead' });
    expect(await exists('levels', id)).toBe(error === null);
    return error === null;
  });

  describeMatrix('update_level', OA_ONLY, async (client, fx, who) => {
    const id = await seedLevel(fx.orgA);
    const { error } = await client.rpc('update_level', { p_level_id: id, p_name: `l-${who}` });
    expect((await admin().from('levels').select('name').eq('id', id).single()).data?.name === `l-${who}`).toBe(error === null);
    return error === null;
  });

  describeMatrix('delete_level (unused)', OA_ONLY, async (client, fx) => {
    const id = await seedLevel(fx.orgA);
    const { error } = await client.rpc('delete_level', { p_level_id: id });
    expect(await exists('levels', id)).toBe(error !== null);
    return error === null;
  });

  describeMatrix('reorder_levels', OA_ONLY, async (client, fx) => {
    const org = (await admin().from('orgs').select('id').eq('id', fx.orgA).single()).data!.id as string;
    const ids = ((await admin().from('levels').select('id').eq('org_id', org).order('position')).data ?? []).map((r) => r.id as string);
    const { error } = await client.rpc('reorder_levels', { p_org_id: org, p_level_ids: [...ids].reverse() });
    const after = ((await admin().from('levels').select('id').eq('org_id', org).order('position')).data ?? []).map((r) => r.id as string);
    expect(JSON.stringify(after) === JSON.stringify([...ids].reverse())).toBe(error === null || ids.length < 2);
    return error === null;
  });

  it('create_level is idempotent and appends in order', async () => {
    const fx = await fixtures();
    const a = randomUUID();
    const b = randomUUID();
    const c = fx.clients.owner;
    expect((await c.rpc('create_level', { p_id: a, p_org_id: fx.orgA, p_name: 'A' })).error).toBeNull();
    expect((await c.rpc('create_level', { p_id: a, p_org_id: fx.orgA, p_name: 'A' })).error).toBeNull();
    expect((await c.rpc('create_level', { p_id: b, p_org_id: fx.orgA, p_name: 'B' })).error).toBeNull();
    const rows = (await admin().from('levels').select('id, position').in('id', [a, b]).order('position')).data ?? [];
    expect(rows.map((r) => r.id)).toEqual([a, b]);
    expect(rows[0]!.position).toBeLessThan(rows[1]!.position);
    expect((await fx.clients.otherOrg.rpc('create_level', { p_id: a, p_org_id: fx.orgB, p_name: 'A' })).error?.code).toBe('42501');
  });

  it('reorder requires the exact set of org levels', async () => {
    const fx = await fixtures();
    const c = fx.clients.owner;
    const ids = ((await admin().from('levels').select('id').eq('org_id', fx.orgA)).data ?? []).map((r) => r.id as string);
    expect(ids.length).toBeGreaterThan(1);
    expect((await c.rpc('reorder_levels', { p_org_id: fx.orgA, p_level_ids: ids.slice(1) })).error?.code).toBe('22023');
    expect((await c.rpc('reorder_levels', { p_org_id: fx.orgA, p_level_ids: [...ids.slice(1), ids[1]] })).error?.code).toBe('22023');
    const foreign = await seedLevel(fx.orgB);
    expect((await c.rpc('reorder_levels', { p_org_id: fx.orgA, p_level_ids: [...ids.slice(1), foreign] })).error?.code).toBe('22023');
    const order = [...ids].reverse();
    expect((await c.rpc('reorder_levels', { p_org_id: fx.orgA, p_level_ids: order })).error).toBeNull();
    const after = ((await admin().from('levels').select('id').eq('org_id', fx.orgA).order('position')).data ?? []).map((r) => r.id);
    expect(after).toEqual(order);
  });

  it('delete_level rejects a target in another org or the level itself', async () => {
    const fx = await fixtures();
    const l = await seedLevel(fx.orgA);
    const foreign = await seedLevel(fx.orgB);
    const c = fx.clients.owner;
    expect((await c.rpc('delete_level', { p_level_id: l, p_move_to: foreign })).error?.code).toBe('22023');
    expect((await c.rpc('delete_level', { p_level_id: l, p_move_to: l })).error?.code).toBe('22023');
    expect(await exists('levels', l)).toBe(true);
    expect((await fx.clients.otherOrg.rpc('delete_level', { p_level_id: l })).error?.code).toBe('42501');
  });

  it('exposes the in-use hooks as stubs that T12 replaces; they are not callable by clients', async () => {
    const fx = await fixtures();
    const l = await seedLevel(fx.orgA);
    expect((await fx.clients.owner.rpc('level_contact_count', { p_level_id: l })).error).not.toBeNull();
    expect((await fx.clients.owner.rpc('assert_org_admin', { p_org_id: fx.orgA })).error).not.toBeNull();
  });
});
