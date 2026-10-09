import type { SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { adminClient } from './helpers/clients';
import { describeMatrix, fixtures, type FixtureName } from './helpers/fixtures';

const EDITORS: Record<FixtureName, boolean> = {
  globalAdmin: false, owner: true, orgAdmin: true, member: false, poolViewer: false, poolEditor: true,
  poolAdmin: true, otherOrg: false, invited: false, removed: false, anon: false,
};

const admin = () => adminClient();
function must<T extends { error: { message: string } | null }>(r: T): T {
  if (r.error) throw new Error(r.error.message);
  return r;
}
async function seedContact(orgId: string, poolIds: string[], opts: { level?: string; archived?: boolean } = {}) {
  const id = randomUUID();
  must(await admin().from('contacts').insert({ id, org_id: orgId, full_name: 'Bulk', level_id: opts.level ?? null }));
  for (const p of poolIds) must(await admin().from('contact_pools').insert({ contact_id: id, pool_id: p, org_id: orgId }));
  if (opts.archived) must(await admin().from('contacts').update({ archived: true, archived_at: new Date().toISOString() }).eq('id', id));
  must(await admin().from('timeline_entries').delete().eq('contact_id', id).eq('kind', 'event'));
  return id;
}
async function seedLevel(orgId: string, name = 'L') {
  const id = randomUUID();
  must(await admin().from('levels').insert({ id, org_id: orgId, name, position: 0 }));
  return id;
}
async function seedField(orgId: string, type: string) {
  const id = randomUUID();
  must(await admin().from('field_definitions').insert({ id, org_id: orgId, name: `f-${type}-${id.slice(0, 4)}`, type }));
  return id;
}
const tagsOf = async (id: string) =>
  ((must(await admin().from('contact_tags').select('tag').eq('contact_id', id)).data ?? []).map((r) => r.tag as string)).sort();
const levelOf = async (id: string) =>
  must(await admin().from('contacts').select('level_id').eq('id', id).single()).data!.level_id as string | null;
const valueOf = async (id: string, field: string) =>
  must(await admin().from('contact_field_values').select('value').eq('contact_id', id).eq('field_id', field)).data?.[0]?.value;
const events = async (id: string) =>
  must(await admin().from('timeline_entries').select('*').eq('contact_id', id).eq('kind', 'event')).data ?? [];
const run = async (c: SupabaseClient, fn: string, args: Record<string, unknown>) => {
  const r = await c.rpc(fn, args);
  return r;
};

describe('bulk_set_level', () => {
  describeMatrix('applies to a contact in pool A1', EDITORS, async (c, fx) => {
    const level = await seedLevel(fx.orgA);
    const id = await seedContact(fx.orgA, [fx.poolA1]);
    const r = await c.rpc('bulk_set_level', {
      p_operation_id: randomUUID(), p_contact_ids: [id], p_level_id: level, p_overwrite: false,
    });
    if (r.error) return false;
    const applied = (r.data as { applied: number }).applied === 1;
    expect(await levelOf(id)).toBe(applied ? level : null);
    return applied;
  });

  it('applies only to contacts the caller may edit and counts the rest as skipped', async () => {
    const fx = await fixtures();
    const level = await seedLevel(fx.orgA);
    const ok1 = await seedContact(fx.orgA, [fx.poolA1]);
    const ok2 = await seedContact(fx.orgA, [fx.poolA1, fx.poolA2]);
    const noEdit = await seedContact(fx.orgA, [fx.poolA2]);
    const archived = await seedContact(fx.orgA, [fx.poolA1], { archived: true });
    const foreign = await seedContact(fx.orgB, [fx.poolB1]);
    const missing = randomUUID();
    const r = await run(fx.clients.poolEditor, 'bulk_set_level', {
      p_operation_id: randomUUID(), p_contact_ids: [ok1, ok2, noEdit, archived, foreign, missing, ok1],
      p_level_id: level, p_overwrite: false,
    });
    expect(r.error).toBeNull();
    expect(r.data).toMatchObject({ applied: 2, skipped: 4 });
    expect(await levelOf(ok1)).toBe(level);
    expect(await levelOf(ok2)).toBe(level);
    for (const id of [noEdit, archived, foreign]) expect(await levelOf(id)).toBeNull();
  });

  it('refuses a level from another org', async () => {
    const fx = await fixtures();
    const foreignLevel = await seedLevel(fx.orgB);
    const id = await seedContact(fx.orgA, [fx.poolA1]);
    const r = await run(fx.clients.poolEditor, 'bulk_set_level', {
      p_operation_id: randomUUID(), p_contact_ids: [id], p_level_id: foreignLevel, p_overwrite: false,
    });
    expect(r.error).not.toBeNull();
    expect(await levelOf(id)).toBeNull();
  });

  it('needs the overwrite flag to replace an existing level', async () => {
    const fx = await fixtures();
    const old = await seedLevel(fx.orgA, 'old');
    const next = await seedLevel(fx.orgA, 'next');
    const empty = await seedContact(fx.orgA, [fx.poolA1]);
    const set = await seedContact(fx.orgA, [fx.poolA1], { level: old });
    const same = await seedContact(fx.orgA, [fx.poolA1], { level: next });
    const args = { p_contact_ids: [empty, set, same], p_level_id: next };
    const a = await run(fx.clients.poolEditor, 'bulk_set_level', { ...args, p_operation_id: randomUUID(), p_overwrite: false });
    expect(a.data).toMatchObject({ applied: 1, skipped: 2, skipped_existing: 1 });
    expect(await levelOf(set)).toBe(old);
    const b = await run(fx.clients.poolEditor, 'bulk_set_level', { ...args, p_operation_id: randomUUID(), p_overwrite: true });
    expect(b.data).toMatchObject({ applied: 1, skipped: 2 });
    expect(await levelOf(set)).toBe(next);
  });

  it('clears levels only with overwrite', async () => {
    const fx = await fixtures();
    const lvl = await seedLevel(fx.orgA);
    const id = await seedContact(fx.orgA, [fx.poolA1], { level: lvl });
    const a = await run(fx.clients.poolEditor, 'bulk_set_level', {
      p_operation_id: randomUUID(), p_contact_ids: [id], p_level_id: null, p_overwrite: false,
    });
    expect(a.data).toMatchObject({ applied: 0, skipped: 1 });
    expect(await levelOf(id)).toBe(lvl);
    const b = await run(fx.clients.poolEditor, 'bulk_set_level', {
      p_operation_id: randomUUID(), p_contact_ids: [id], p_level_id: null, p_overwrite: true,
    });
    expect(b.data).toMatchObject({ applied: 1 });
    expect(await levelOf(id)).toBeNull();
  });

  it('writes one collapsed timeline entry per contact carrying the bulk operation id', async () => {
    const fx = await fixtures();
    const level = await seedLevel(fx.orgA);
    const ids = [await seedContact(fx.orgA, [fx.poolA1]), await seedContact(fx.orgA, [fx.poolA1])];
    const op = randomUUID();
    const r = await run(fx.clients.poolEditor, 'bulk_set_level', {
      p_operation_id: op, p_contact_ids: ids, p_level_id: level, p_overwrite: false,
    });
    expect(r.error).toBeNull();
    for (const id of ids) {
      const ev = await events(id);
      expect(ev).toHaveLength(1);
      expect(ev[0].event_type).toBe('level_changed');
      expect(ev[0].bulk_operation_id).toBe(op);
      expect(ev[0].author_id).toBe(fx.users.poolEditor.id);
    }
  });

  it('is idempotent for the same operation id and refuses another caller', async () => {
    const fx = await fixtures();
    const level = await seedLevel(fx.orgA);
    const id = await seedContact(fx.orgA, [fx.poolA1]);
    const args = { p_operation_id: randomUUID(), p_contact_ids: [id], p_level_id: level, p_overwrite: false };
    const a = await run(fx.clients.poolEditor, 'bulk_set_level', args);
    const b = await run(fx.clients.poolEditor, 'bulk_set_level', args);
    expect(b.error).toBeNull();
    expect(b.data).toEqual(a.data);
    expect(await events(id)).toHaveLength(1);
    const c = await run(fx.clients.poolAdmin, 'bulk_set_level', args);
    expect(c.error).not.toBeNull();
  });

  it('rejects oversized batches', async () => {
    const fx = await fixtures();
    const ids = Array.from({ length: 501 }, () => randomUUID());
    const r = await run(fx.clients.poolEditor, 'bulk_set_level', {
      p_operation_id: randomUUID(), p_contact_ids: ids, p_level_id: null, p_overwrite: true,
    });
    expect(r.error?.message).toContain('batch_too_large');
  });
});

describe('bulk_set_tags', () => {
  describeMatrix('adds tags to a contact in pool A1', EDITORS, async (c, fx) => {
    const id = await seedContact(fx.orgA, [fx.poolA1]);
    const r = await c.rpc('bulk_set_tags', {
      p_operation_id: randomUUID(), p_contact_ids: [id], p_tags: ['vip'], p_overwrite: false,
    });
    if (r.error) return false;
    const applied = (r.data as { applied: number }).applied === 1;
    expect(await tagsOf(id)).toEqual(applied ? ['vip'] : []);
    return applied;
  });

  it('adds without removing existing tags unless overwrite is set', async () => {
    const fx = await fixtures();
    const id = await seedContact(fx.orgA, [fx.poolA1]);
    must(await admin().from('contact_tags').insert({ contact_id: id, org_id: fx.orgA, tag: 'old' }));
    const a = await run(fx.clients.poolEditor, 'bulk_set_tags', {
      p_operation_id: randomUUID(), p_contact_ids: [id], p_tags: ['new', ' new '], p_overwrite: false,
    });
    expect(a.data).toMatchObject({ applied: 1 });
    expect(await tagsOf(id)).toEqual(['new', 'old']);
    const b = await run(fx.clients.poolEditor, 'bulk_set_tags', {
      p_operation_id: randomUUID(), p_contact_ids: [id], p_tags: ['only'], p_overwrite: true,
    });
    expect(b.data).toMatchObject({ applied: 1 });
    expect(await tagsOf(id)).toEqual(['only']);
  });

  it('skips contacts that already have all the tags and writes no event for them', async () => {
    const fx = await fixtures();
    const has = await seedContact(fx.orgA, [fx.poolA1]);
    const lacks = await seedContact(fx.orgA, [fx.poolA1]);
    must(await admin().from('contact_tags').insert({ contact_id: has, org_id: fx.orgA, tag: 'x' }));
    const op = randomUUID();
    const r = await run(fx.clients.poolEditor, 'bulk_set_tags', {
      p_operation_id: op, p_contact_ids: [has, lacks], p_tags: ['x'], p_overwrite: false,
    });
    expect(r.data).toMatchObject({ applied: 1, skipped: 1 });
    expect(await events(has)).toHaveLength(0);
    const ev = await events(lacks);
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ event_type: 'tags_changed', bulk_operation_id: op, author_id: fx.users.poolEditor.id });
  });

  it('applies only to editable contacts in a mixed batch', async () => {
    const fx = await fixtures();
    const mine = await seedContact(fx.orgA, [fx.poolA1]);
    const theirs = await seedContact(fx.orgA, [fx.poolA2]);
    const foreign = await seedContact(fx.orgB, [fx.poolB1]);
    const r = await run(fx.clients.poolEditor, 'bulk_set_tags', {
      p_operation_id: randomUUID(), p_contact_ids: [mine, theirs, foreign], p_tags: ['t'], p_overwrite: false,
    });
    expect(r.data).toMatchObject({ applied: 1, skipped: 2 });
    expect(await tagsOf(theirs)).toEqual([]);
    expect(await tagsOf(foreign)).toEqual([]);
  });
});

describe('bulk_set_field', () => {
  describeMatrix('sets a field on a contact in pool A1', EDITORS, async (c, fx) => {
    const field = await seedField(fx.orgA, 'text');
    const id = await seedContact(fx.orgA, [fx.poolA1]);
    const r = await c.rpc('bulk_set_field', {
      p_operation_id: randomUUID(), p_contact_ids: [id], p_field_id: field, p_value: 'hello', p_overwrite: false,
    });
    if (r.error) return false;
    const applied = (r.data as { applied: number }).applied === 1;
    expect(await valueOf(id, field)).toBe(applied ? 'hello' : undefined);
    return applied;
  });

  it('needs the overwrite flag to replace an existing value', async () => {
    const fx = await fixtures();
    const field = await seedField(fx.orgA, 'text');
    const empty = await seedContact(fx.orgA, [fx.poolA1]);
    const set = await seedContact(fx.orgA, [fx.poolA1]);
    must(await admin().from('contact_field_values').insert({ contact_id: set, field_id: field, org_id: fx.orgA, value: 'keep' }));
    const args = { p_contact_ids: [empty, set], p_field_id: field, p_value: 'new' };
    const a = await run(fx.clients.poolEditor, 'bulk_set_field', { ...args, p_operation_id: randomUUID(), p_overwrite: false });
    expect(a.data).toMatchObject({ applied: 1, skipped: 1, skipped_existing: 1 });
    expect(await valueOf(set, field)).toBe('keep');
    const b = await run(fx.clients.poolEditor, 'bulk_set_field', { ...args, p_operation_id: randomUUID(), p_overwrite: true });
    expect(b.data).toMatchObject({ applied: 1 });
    expect(await valueOf(set, field)).toBe('new');
  });

  it('clears values only with overwrite', async () => {
    const fx = await fixtures();
    const field = await seedField(fx.orgA, 'text');
    const id = await seedContact(fx.orgA, [fx.poolA1]);
    must(await admin().from('contact_field_values').insert({ contact_id: id, field_id: field, org_id: fx.orgA, value: 'v' }));
    const a = await run(fx.clients.poolEditor, 'bulk_set_field', {
      p_operation_id: randomUUID(), p_contact_ids: [id], p_field_id: field, p_value: null, p_overwrite: false,
    });
    expect(a.data).toMatchObject({ applied: 0 });
    expect(await valueOf(id, field)).toBe('v');
    const b = await run(fx.clients.poolEditor, 'bulk_set_field', {
      p_operation_id: randomUUID(), p_contact_ids: [id], p_field_id: field, p_value: null, p_overwrite: true,
    });
    expect(b.data).toMatchObject({ applied: 1 });
    expect(await valueOf(id, field)).toBeUndefined();
  });

  it('collapses to one timeline entry per contact with the bulk id', async () => {
    const fx = await fixtures();
    const field = await seedField(fx.orgA, 'text');
    const id = await seedContact(fx.orgA, [fx.poolA1]);
    const op = randomUUID();
    await run(fx.clients.poolEditor, 'bulk_set_field', {
      p_operation_id: op, p_contact_ids: [id], p_field_id: field, p_value: 'a', p_overwrite: false,
    });
    const ev = await events(id);
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ event_type: 'field_edited', bulk_operation_id: op, author_id: fx.users.poolEditor.id });
  });

  it('rejects invalid values and fields from another org', async () => {
    const fx = await fixtures();
    const num = await seedField(fx.orgA, 'number');
    const foreign = await seedField(fx.orgB, 'text');
    const id = await seedContact(fx.orgA, [fx.poolA1]);
    const bad = await run(fx.clients.poolEditor, 'bulk_set_field', {
      p_operation_id: randomUUID(), p_contact_ids: [id], p_field_id: num, p_value: 'abc', p_overwrite: false,
    });
    expect(bad.error).not.toBeNull();
    const cross = await run(fx.clients.poolEditor, 'bulk_set_field', {
      p_operation_id: randomUUID(), p_contact_ids: [id], p_field_id: foreign, p_value: 'x', p_overwrite: false,
    });
    expect(cross.error).not.toBeNull();
    expect(await valueOf(id, num)).toBeUndefined();
    expect(await valueOf(id, foreign)).toBeUndefined();
  });

  it('rejects an invalid value even when every contact would be skipped', async () => {
    const fx = await fixtures();
    const num = await seedField(fx.orgA, 'number');
    const sel = await seedField(fx.orgA, 'select');
    const archivedContact = await seedContact(fx.orgA, [fx.poolA1], { archived: true });
    const foreignPool = await seedContact(fx.orgA, [fx.poolA2]);
    const call = (field: string, value: unknown, ids: string[]) =>
      run(fx.clients.poolEditor, 'bulk_set_field', {
        p_operation_id: randomUUID(), p_contact_ids: ids, p_field_id: field, p_value: value, p_overwrite: false,
      });
    expect((await call(num, 'abc', [archivedContact])).error).not.toBeNull();
    expect((await call(num, 'abc', [foreignPool])).error).not.toBeNull();
    expect((await call(num, 'abc', [])).error).not.toBeNull();
    expect((await call(sel, randomUUID(), [archivedContact])).error).not.toBeNull();
    const ok = await call(num, 5, [archivedContact, foreignPool]);
    expect(ok.error).toBeNull();
    expect(ok.data).toMatchObject({ applied: 0, skipped: 2 });
  });

  it('rejects values for an archived field even when every contact would be skipped', async () => {
    const fx = await fixtures();
    const field = await seedField(fx.orgA, 'text');
    must(await admin().from('field_definitions').update({ archived: true }).eq('id', field));
    const skipped = await seedContact(fx.orgA, [fx.poolA1], { archived: true });
    const bad = await run(fx.clients.poolEditor, 'bulk_set_field', {
      p_operation_id: randomUUID(), p_contact_ids: [skipped], p_field_id: field, p_value: 'x', p_overwrite: false,
    });
    expect(bad.error).not.toBeNull();
    const clear = await run(fx.clients.poolEditor, 'bulk_set_field', {
      p_operation_id: randomUUID(), p_contact_ids: [skipped], p_field_id: field, p_value: null, p_overwrite: true,
    });
    expect(clear.error).toBeNull();
  });

  it('does not record the operation when validation fails, so a corrected retry applies', async () => {
    const fx = await fixtures();
    const num = await seedField(fx.orgA, 'number');
    const id = await seedContact(fx.orgA, [fx.poolA1]);
    const op = randomUUID();
    const bad = await run(fx.clients.poolEditor, 'bulk_set_field', {
      p_operation_id: op, p_contact_ids: [id], p_field_id: num, p_value: 'abc', p_overwrite: false,
    });
    expect(bad.error).not.toBeNull();
    const good = await run(fx.clients.poolEditor, 'bulk_set_field', {
      p_operation_id: op, p_contact_ids: [id], p_field_id: num, p_value: 7, p_overwrite: false,
    });
    expect(good.data).toMatchObject({ applied: 1 });
    expect(await valueOf(id, num)).toBe(7);
  });

  it('does not stamp later single edits with the bulk operation id', async () => {
    const fx = await fixtures();
    const field = await seedField(fx.orgA, 'text');
    const id = await seedContact(fx.orgA, [fx.poolA1]);
    const op = randomUUID();
    await run(fx.clients.poolEditor, 'bulk_set_field', {
      p_operation_id: op, p_contact_ids: [id], p_field_id: field, p_value: 'a', p_overwrite: false,
    });
    const r = await run(fx.clients.poolEditor, 'set_contact_field_value', { p_contact_id: id, p_field_id: field, p_value: 'b' });
    expect(r.error).toBeNull();
    const ev = await events(id);
    expect(ev.filter((e) => e.bulk_operation_id === op)).toHaveLength(1);
    expect(ev.filter((e) => e.bulk_operation_id === null)).toHaveLength(1);
  });
});
