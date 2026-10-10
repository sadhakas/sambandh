import type { SupabaseClient } from '@supabase/supabase-js';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { adminClient } from './helpers/clients';
import { requireEnv } from './helpers/env';
import { describeMatrix, fixtures, type FixtureName } from './helpers/fixtures';

const NOBODY = {
  globalAdmin: false, owner: false, orgAdmin: false, member: false, poolViewer: false, poolEditor: false,
  poolAdmin: false, otherOrg: false, invited: false, removed: false, anon: false,
} as Record<FixtureName, boolean>;
const ORG_A_MEMBERS: Record<FixtureName, boolean> = {
  ...NOBODY, owner: true, orgAdmin: true, member: true, poolViewer: true, poolEditor: true, poolAdmin: true,
};
const A1_READERS: Record<FixtureName, boolean> = { ...ORG_A_MEMBERS, member: false };
const A2_READERS: Record<FixtureName, boolean> = { ...NOBODY, owner: true, orgAdmin: true };
const PUSHERS: Record<FixtureName, boolean> = { ...NOBODY, owner: true, orgAdmin: true, poolEditor: true, poolAdmin: true };

interface Change {
  seq: number;
  entity: string;
  key: string[];
  op: 'upsert' | 'delete';
  data: Record<string, unknown> | null;
}
interface Pull {
  protocol_version: number;
  changes: Change[];
  next_cursor: number;
  head: number;
  has_more: boolean;
}
interface PushResult {
  id: string;
  status: 'applied' | 'rejected';
  reason?: string;
  replayed?: boolean;
}

const admin = () => adminClient();
function must<T extends { error: { message: string } | null }>(r: T): T {
  if (r.error) throw new Error(r.error.message);
  return r;
}
async function seedContact(orgId: string, poolIds: string[], name = 'Sync') {
  const id = randomUUID();
  must(await admin().from('contacts').insert({ id, org_id: orgId, full_name: name }));
  for (const p of poolIds) must(await admin().from('contact_pools').insert({ contact_id: id, pool_id: p, org_id: orgId }));
  return id;
}
async function pull(c: SupabaseClient, org: string, cursor = 0, limit = 1000, version = 1) {
  return c.rpc('sync_pull', { p_org_id: org, p_cursor: cursor, p_limit: limit, p_protocol_version: version });
}
async function pullAll(c: SupabaseClient, org: string, cursor = 0, limit = 1000): Promise<Pull> {
  const merged: Pull = { protocol_version: 1, changes: [], next_cursor: cursor, head: 0, has_more: true };
  while (merged.has_more) {
    const r = await pull(c, org, merged.next_cursor, limit);
    if (r.error) throw new Error(r.error.message);
    const p = r.data as Pull;
    merged.changes.push(...p.changes);
    merged.next_cursor = p.next_cursor;
    merged.head = p.head;
    merged.has_more = p.has_more;
  }
  return merged;
}
const head = async (c: SupabaseClient, org: string) => (await pullAll(c, org)).head;
const since = async (c: SupabaseClient, org: string, cursor: number) => (await pullAll(c, org, cursor)).changes;
const forContact = (changes: Change[], contactId: string) =>
  changes.filter((ch) => ch.key.includes(contactId) || ch.data?.contact_id === contactId || ch.data?.id === contactId);
async function push(c: SupabaseClient, org: string, mutations: Record<string, unknown>[], version = 1) {
  return c.rpc('sync_push', { p_org_id: org, p_protocol_version: version, p_batch: mutations });
}
async function pushOk(c: SupabaseClient, org: string, mutations: Record<string, unknown>[]): Promise<PushResult[]> {
  const r = await push(c, org, mutations);
  if (r.error) throw new Error(r.error.message);
  return (r.data as { results: PushResult[] }).results;
}
const mut = (type: string, args: Record<string, unknown>, id = randomUUID()) => ({ id, type, args });

describe('sync_pull access', () => {
  describeMatrix('pulls an org change log', ORG_A_MEMBERS, async (c, fx) => {
    const r = await pull(c, fx.orgA);
    return r.error === null;
  });

  describeMatrix('sees a contact held only by pool A1', A1_READERS, async (c, fx) => {
    const cursor = await head(fx.clients.owner, fx.orgA);
    const id = await seedContact(fx.orgA, [fx.poolA1]);
    const r = await pull(c, fx.orgA, cursor);
    if (r.error) return false;
    return forContact((r.data as Pull).changes, id).some((ch) => ch.entity === 'contacts' && ch.op === 'upsert');
  });

  describeMatrix('sees a contact held only by pool A2', A2_READERS, async (c, fx) => {
    const cursor = await head(fx.clients.owner, fx.orgA);
    const id = await seedContact(fx.orgA, [fx.poolA2]);
    const r = await pull(c, fx.orgA, cursor);
    if (r.error) return false;
    return forContact((r.data as Pull).changes, id).some((ch) => ch.entity === 'contacts');
  });

  it('never leaks child rows or tombstones of contacts the caller cannot read', async () => {
    const fx = await fixtures();
    const cursor = await head(fx.clients.owner, fx.orgA);
    const id = await seedContact(fx.orgA, [fx.poolA2]);
    must(await admin().from('contact_tags').insert({ contact_id: id, org_id: fx.orgA, tag: 'secret' }));
    must(await admin().from('contact_tags').delete().eq('contact_id', id));
    const seen = await since(fx.clients.member, fx.orgA, cursor);
    expect(JSON.stringify(seen)).not.toContain(id);
    expect(JSON.stringify(seen)).not.toContain('secret');
  });

  it('delivers org metadata (pools, levels) to plain members', async () => {
    const fx = await fixtures();
    const levelId = randomUUID();
    const cursor = await head(fx.clients.member, fx.orgA);
    must(await admin().from('levels').insert({ id: levelId, org_id: fx.orgA, name: 'Meta', position: 9 }));
    const changes = await since(fx.clients.member, fx.orgA, cursor);
    expect(changes.some((ch) => ch.entity === 'levels' && ch.key[0] === levelId && ch.op === 'upsert')).toBe(true);
    const all = await since(fx.clients.member, fx.orgA, 0);
    expect(all.some((ch) => ch.entity === 'pools' && ch.key[0] === fx.poolA1)).toBe(true);
  });

  it('keeps private reminders away from other readers of the contact', async () => {
    const fx = await fixtures();
    const id = await seedContact(fx.orgA, [fx.poolA1]);
    const cursor = await head(fx.clients.owner, fx.orgA);
    const rid = randomUUID();
    must(await fx.clients.poolEditor.rpc('create_reminder', {
      p_id: rid, p_contact_id: id, p_title: 'private-one', p_due_date: '2030-01-01', p_visibility: 'private',
    }));
    const mine = await since(fx.clients.poolEditor, fx.orgA, cursor);
    const others = await since(fx.clients.poolViewer, fx.orgA, cursor);
    const admins = await since(fx.clients.owner, fx.orgA, cursor);
    expect(mine.some((ch) => ch.entity === 'reminders' && ch.key[0] === rid)).toBe(true);
    expect(JSON.stringify(others)).not.toContain('private-one');
    expect(JSON.stringify(admins)).not.toContain('private-one');
  });

  it('turns a private reminder reassigned away into a key-only delete for the former assignee', async () => {
    const fx = await fixtures();
    const id = await seedContact(fx.orgA, [fx.poolA1]);
    const rid = randomUUID();
    must(await fx.clients.poolEditor.rpc('create_reminder', {
      p_id: rid, p_contact_id: id, p_title: 'private-moved', p_due_date: '2030-01-01', p_visibility: 'private',
      p_assignee_id: fx.users.poolViewer.id,
    }));
    const before = await head(fx.clients.poolViewer, fx.orgA);
    const assigned = await since(fx.clients.poolViewer, fx.orgA, 0);
    expect(assigned.find((ch) => ch.key[0] === rid)?.op).toBe('upsert');

    must(await fx.clients.poolEditor.rpc('assign_reminder', { p_id: rid, p_assignee_id: fx.users.poolAdmin.id }));
    const after = (await since(fx.clients.poolViewer, fx.orgA, before)).filter((ch) => ch.key[0] === rid);
    expect(after).toEqual([expect.objectContaining({ entity: 'reminders', key: [rid], op: 'delete', data: null })]);
    expect(JSON.stringify(await since(fx.clients.owner, fx.orgA, before))).not.toContain('private-moved');
    expect(JSON.stringify(await since(fx.clients.member, fx.orgA, before))).not.toContain(rid);
  });

  it('re-delivers a whole contact to readers who gain it when it joins their pool', async () => {
    const fx = await fixtures();
    const id = await seedContact(fx.orgA, [fx.poolA2]);
    const phone = randomUUID();
    must(await fx.clients.owner.rpc('add_contact_phone', { p_id: phone, p_contact_id: id, p_value: '+919845012345' }));
    const note = randomUUID();
    must(await fx.clients.owner.rpc('add_note', { p_id: note, p_contact_id: id, p_body: 'before the move' }));
    const cursor = await head(fx.clients.poolViewer, fx.orgA);
    expect(forContact(await since(fx.clients.poolViewer, fx.orgA, 0), id)).toEqual([]);

    must(await fx.clients.owner.rpc('add_contact_to_pool', { p_contact_id: id, p_pool_id: fx.poolA1 }));
    const seen = forContact(await since(fx.clients.poolViewer, fx.orgA, cursor), id);
    const upserted = (entity: string, key: string) =>
      seen.some((ch) => ch.entity === entity && ch.key[0] === key && ch.op === 'upsert');
    expect(upserted('contacts', id)).toBe(true);
    expect(upserted('contact_phones', phone)).toBe(true);
    expect(upserted('timeline_entries', note)).toBe(true);
    expect(seen.filter((ch) => ch.entity === 'contact_pools').map((ch) => ch.key[1]).sort()).toEqual(
      [fx.poolA1, fx.poolA2].sort(),
    );
    expect(forContact(await since(fx.clients.member, fx.orgA, cursor), id)).toEqual([]);
  });
});

describe('sync_pull protocol and paging', () => {
  it('rejects unsupported protocol versions', async () => {
    const fx = await fixtures();
    for (const v of [0, 2, 99]) {
      const r = await pull(fx.clients.owner, fx.orgA, 0, 10, v);
      expect(r.error?.message).toContain('unsupported_protocol');
    }
    const nul = await fx.clients.owner.rpc('sync_pull', { p_org_id: fx.orgA, p_cursor: 0, p_limit: 10, p_protocol_version: null });
    expect(nul.error).not.toBeNull();
    const p = await push(fx.clients.owner, fx.orgA, [], 2);
    expect(p.error?.message).toContain('unsupported_protocol');
  });

  it('rejects a cross-org pull with the same error as an unknown org', async () => {
    const fx = await fixtures();
    const other = await pull(fx.clients.otherOrg, fx.orgA);
    const unknown = await pull(fx.clients.otherOrg, randomUUID());
    expect(other.error?.message).toBe(unknown.error?.message);
  });

  it('pages in strictly increasing seq order and covers everything exactly once at the end', async () => {
    const fx = await fixtures();
    const cursor = await head(fx.clients.owner, fx.orgA);
    const ids: string[] = [];
    // One transaction per contact (create_contact), so no pool-add re-log (migration 57) doubles it.
    for (let i = 0; i < 5; i++) {
      const id = randomUUID();
      must(await fx.clients.owner.rpc('create_contact', { p_id: id, p_pool_id: fx.poolA1, p_full_name: `Page ${i}` }));
      ids.push(id);
    }
    let cur = cursor;
    const seen: Change[] = [];
    let pages = 0;
    for (;;) {
      const r = await pull(fx.clients.poolEditor, fx.orgA, cur, 3);
      expect(r.error).toBeNull();
      const p = r.data as Pull;
      expect(p.changes.length).toBeLessThanOrEqual(3);
      expect(p.next_cursor).toBeGreaterThanOrEqual(cur);
      for (const ch of p.changes) {
        expect(ch.seq).toBeGreaterThan(cur);
        expect(ch.seq).toBeLessThanOrEqual(p.next_cursor);
      }
      seen.push(...p.changes);
      pages++;
      cur = p.next_cursor;
      if (!p.has_more) break;
    }
    expect(pages).toBeGreaterThan(1);
    const seqs = seen.map((c) => c.seq);
    expect([...seqs].sort((a, b) => a - b)).toEqual(seqs);
    for (const id of ids) {
      expect(seen.filter((c) => c.entity === 'contacts' && c.key[0] === id)).toHaveLength(1);
    }
    expect(cur).toBe(await head(fx.clients.poolEditor, fx.orgA));
  });

  it('looks every changed row up by its key index, never by scanning the table', async () => {
    const fx = await fixtures();
    const cursor = await head(fx.clients.owner, fx.orgA);
    for (let i = 0; i < 3; i++) {
      const id = randomUUID();
      must(await fx.clients.owner.rpc('create_contact', { p_id: id, p_pool_id: fx.poolA1, p_full_name: `Indexed ${i}` }));
      must(await fx.clients.owner.rpc('add_contact_phone', { p_id: randomUUID(), p_contact_id: id, p_value: `+91980000${i}` }));
      must(await fx.clients.owner.rpc('add_contact_tag', { p_contact_id: id, p_tag: 'indexed' }));
      must(await fx.clients.owner.rpc('add_note', { p_id: randomUUID(), p_contact_id: id, p_body: 'n' }));
    }
    // With sequential scans disabled the planner uses an index whenever the lookup allows one,
    // so any sequential scan left means the lookup cannot use the key index (a full scan per change).
    const tables = ['contacts', 'contact_phones', 'contact_tags', 'contact_pools', 'timeline_entries'];
    const out = execFileSync(
      'psql',
      [
        requireEnv('DATABASE_URL'), '-At', '-v', 'ON_ERROR_STOP=1',
        '-v', `claims=${JSON.stringify({ sub: fx.users.poolEditor.id, role: 'authenticated' })}`,
        '-v', `org=${fx.orgA}`, '-v', `cursor=${cursor}`, '-f', '-',
      ],
      {
        encoding: 'utf8',
        input: `begin;
          select set_config('request.jwt.claims', :'claims', true) \\g /dev/null
          set local role authenticated;
          set local enable_seqscan = off;
          select jsonb_array_length(public.sync_pull(:'org', :'cursor', 1000, 1) -> 'changes');
          select concat_ws(',', ${tables.map((t) => `pg_stat_get_xact_numscans('public.${t}'::regclass::oid)`).join(', ')});
          rollback;`,
      },
    ).trim().split('\n').filter((l) => /^[\d,]+$/.test(l));
    expect(Number(out[0])).toBeGreaterThanOrEqual(3 * 5);
    expect(out[1]).toBe(tables.map(() => '0').join(','));
  });

  it('returns nothing and keeps the cursor when it is at or beyond the head', async () => {
    const fx = await fixtures();
    const h = await head(fx.clients.owner, fx.orgA);
    const r = await pull(fx.clients.owner, fx.orgA, h + 1000);
    expect((r.data as Pull).changes).toEqual([]);
    expect((r.data as Pull).has_more).toBe(false);
  });

  it('keeps change numbering independent per org', async () => {
    const fx = await fixtures();
    const hb = await head(fx.clients.otherOrg, fx.orgB);
    await seedContact(fx.orgA, [fx.poolA1]);
    expect(await head(fx.clients.otherOrg, fx.orgB)).toBe(hb);
  });

  it('delivers current row state, not history, and tombstones for removals', async () => {
    const fx = await fixtures();
    const id = await seedContact(fx.orgA, [fx.poolA1], 'Before');
    const cursor = await head(fx.clients.owner, fx.orgA);
    must(await admin().from('contacts').update({ full_name: 'Mid' }).eq('id', id));
    must(await admin().from('contacts').update({ full_name: 'After' }).eq('id', id));
    must(await admin().from('contact_tags').insert({ contact_id: id, org_id: fx.orgA, tag: 'gone' }));
    must(await admin().from('contact_tags').delete().eq('contact_id', id).eq('tag', 'gone'));
    const changes = forContact(await since(fx.clients.poolViewer, fx.orgA, cursor), id);
    const contactRows = changes.filter((c) => c.entity === 'contacts');
    expect(contactRows).toHaveLength(1);
    expect(contactRows[0]!.data?.full_name).toBe('After');
    const tag = changes.filter((c) => c.entity === 'contact_tags');
    expect(tag).toHaveLength(1);
    expect(tag[0]).toMatchObject({ op: 'delete', key: [id, 'gone'], data: null });
  });

  it('emits a delete for a soft-deleted timeline entry and for a purged contact', async () => {
    const fx = await fixtures();
    const id = await seedContact(fx.orgA, [fx.poolA1]);
    const noteId = randomUUID();
    must(await fx.clients.poolEditor.rpc('add_note', { p_id: noteId, p_contact_id: id, p_body: 'hello', p_occurred_at: null }));
    const cursor = await head(fx.clients.owner, fx.orgA);
    must(await fx.clients.poolEditor.rpc('delete_timeline_entry', { p_id: noteId }));
    const del = await since(fx.clients.poolViewer, fx.orgA, cursor);
    expect(del.find((c) => c.entity === 'timeline_entries' && c.key[0] === noteId)).toMatchObject({ op: 'delete', data: null });

    must(await fx.clients.poolEditor.rpc('set_contact_archived', { p_contact_id: id, p_archived: true }));
    const c2 = await head(fx.clients.owner, fx.orgA);
    must(await fx.clients.owner.rpc('purge_contact', { p_contact_id: id }));
    const purged = await since(fx.clients.poolViewer, fx.orgA, c2);
    expect(purged.find((c) => c.entity === 'contacts' && c.key[0] === id)).toMatchObject({ op: 'delete', data: null });
    const outsider = await since(fx.clients.member, fx.orgA, c2);
    expect(JSON.stringify(outsider)).not.toContain(id);
  });
});

describe('sync_push access', () => {
  describeMatrix('creates a contact in pool A1', PUSHERS, async (c, fx) => {
    const id = randomUUID();
    const r = await push(c, fx.orgA, [mut('create_contact', { p_id: id, p_pool_id: fx.poolA1, p_full_name: 'Pushed' })]);
    if (r.error) return false;
    const res = (r.data as { results: PushResult[] }).results[0]!;
    const exists = (await admin().from('contacts').select('id').eq('id', id)).data?.length === 1;
    expect(exists).toBe(res.status === 'applied');
    return res.status === 'applied';
  });

  it('reports a per-mutation rejection for a viewer without failing the batch', async () => {
    const fx = await fixtures();
    const id = await seedContact(fx.orgA, [fx.poolA1]);
    const res = await pushOk(fx.clients.poolViewer, fx.orgA, [
      mut('update_contact', { p_contact_id: id, p_full_name: 'Nope' }),
      mut('add_note', { p_id: randomUUID(), p_contact_id: id, p_body: 'Viewers may add notes' }),
    ]);
    expect(res.map((r) => r.status)).toEqual(['rejected', 'applied']);
    expect(res[0]!.reason).toBe('forbidden');
  });

  it('cannot reach a contact in another org through the caller\'s own org', async () => {
    const fx = await fixtures();
    const id = await seedContact(fx.orgB, [fx.poolB1]);
    const res = await pushOk(fx.clients.owner, fx.orgA, [mut('update_contact', { p_contact_id: id, p_full_name: 'X' })]);
    expect(res[0]!.status).toBe('rejected');
    expect((await admin().from('contacts').select('full_name').eq('id', id).single()).data?.full_name).toBe('Sync');
  });

  it('rejects unknown mutation types, unknown or privileged arguments, and non-array batches', async () => {
    const fx = await fixtures();
    const id = await seedContact(fx.orgA, [fx.poolA1]);
    const res = await pushOk(fx.clients.poolEditor, fx.orgA, [
      mut('drop_table', {}),
      mut('update_contact', { p_contact_id: id, p_bogus: 1 }),
      mut('purge_contact', { p_contact_id: id }),
      mut('update_contact', { p_contact_id: id, p_full_name: 'Fine' }),
    ]);
    expect(res.map((r) => r.status)).toEqual(['rejected', 'rejected', 'rejected', 'applied']);
    expect(res[0]!.reason).toBe('unknown_mutation');
    const bad = await fx.clients.poolEditor.rpc('sync_push', { p_org_id: fx.orgA, p_protocol_version: 1, p_batch: { a: 1 } });
    expect(bad.error).not.toBeNull();
  });

  it('caps batch size', async () => {
    const fx = await fixtures();
    const many = Array.from({ length: 501 }, () => mut('add_contact_tag', { p_contact_id: randomUUID(), p_tag: 't' }));
    const r = await push(fx.clients.poolEditor, fx.orgA, many);
    expect(r.error?.message).toContain('batch_too_large');
  });
});

describe('sync_push conflict rules', () => {
  it('applies in arrival order and lets the later-accepted write win per field', async () => {
    const fx = await fixtures();
    const id = await seedContact(fx.orgA, [fx.poolA1], 'Orig');
    await pushOk(fx.clients.poolEditor, fx.orgA, [mut('update_contact', { p_contact_id: id, p_full_name: 'Editor', p_address: 'Editor St' })]);
    await pushOk(fx.clients.poolAdmin, fx.orgA, [mut('update_contact', { p_contact_id: id, p_full_name: 'Admin' })]);
    const row = (await admin().from('contacts').select('full_name, address').eq('id', id).single()).data!;
    expect(row).toEqual({ full_name: 'Admin', address: 'Editor St' });
    const synced = forContact(await since(fx.clients.poolViewer, fx.orgA, 0), id).find((c) => c.entity === 'contacts')!;
    expect(synced.data).toMatchObject({ full_name: 'Admin', address: 'Editor St' });
  });

  it('lets later custom-field writes win and keeps edits to different fields', async () => {
    const fx = await fixtures();
    const f1 = randomUUID();
    const f2 = randomUUID();
    must(await admin().from('field_definitions').insert([
      { id: f1, org_id: fx.orgA, name: `t1-${f1.slice(0, 4)}`, type: 'text' },
      { id: f2, org_id: fx.orgA, name: `t2-${f2.slice(0, 4)}`, type: 'text' },
    ]));
    const id = await seedContact(fx.orgA, [fx.poolA1]);
    await pushOk(fx.clients.poolEditor, fx.orgA, [
      mut('set_contact_field_value', { p_contact_id: id, p_field_id: f1, p_value: 'first' }),
      mut('set_contact_field_value', { p_contact_id: id, p_field_id: f2, p_value: 'only-editor' }),
    ]);
    await pushOk(fx.clients.poolAdmin, fx.orgA, [mut('set_contact_field_value', { p_contact_id: id, p_field_id: f1, p_value: 'second' })]);
    const vals = (await admin().from('contact_field_values').select('field_id, value').eq('contact_id', id)).data!;
    expect(vals.find((v) => v.field_id === f1)?.value).toBe('second');
    expect(vals.find((v) => v.field_id === f2)?.value).toBe('only-editor');
  });

  it('merges offline additions of phones, emails and tags by two users', async () => {
    const fx = await fixtures();
    const id = await seedContact(fx.orgA, [fx.poolA1]);
    const [p1, p2, e1, e2] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    const a = await pushOk(fx.clients.poolEditor, fx.orgA, [
      mut('add_contact_phone', { p_id: p1, p_contact_id: id, p_value: '+14155550111', p_label: 'mobile' }),
      mut('add_contact_email', { p_id: e1, p_contact_id: id, p_value: 'a@example.com' }),
      mut('add_contact_tag', { p_contact_id: id, p_tag: 'from-editor' }),
      mut('add_contact_tag', { p_contact_id: id, p_tag: 'shared' }),
    ]);
    const b = await pushOk(fx.clients.poolAdmin, fx.orgA, [
      mut('add_contact_phone', { p_id: p2, p_contact_id: id, p_value: '+14155550122' }),
      mut('add_contact_email', { p_id: e2, p_contact_id: id, p_value: 'b@example.com' }),
      mut('add_contact_tag', { p_contact_id: id, p_tag: 'from-admin' }),
      mut('add_contact_tag', { p_contact_id: id, p_tag: 'shared' }),
    ]);
    expect([...a, ...b].map((r) => r.status)).toEqual(Array(8).fill('applied'));
    const phones = (await admin().from('contact_phones').select('id').eq('contact_id', id)).data!.map((r) => r.id).sort();
    const emails = (await admin().from('contact_emails').select('id').eq('contact_id', id)).data!.map((r) => r.id).sort();
    const tags = (await admin().from('contact_tags').select('tag').eq('contact_id', id)).data!.map((r) => r.tag).sort();
    expect(phones).toEqual([p1, p2].sort());
    expect(emails).toEqual([e1, e2].sort());
    expect(tags).toEqual(['from-admin', 'from-editor', 'shared']);
  });

  it('removes only the targeted row, and removing twice is harmless', async () => {
    const fx = await fixtures();
    const id = await seedContact(fx.orgA, [fx.poolA1]);
    const [p1, p2] = [randomUUID(), randomUUID()];
    await pushOk(fx.clients.poolEditor, fx.orgA, [
      mut('add_contact_phone', { p_id: p1, p_contact_id: id, p_value: '+14155550133' }),
      mut('add_contact_phone', { p_id: p2, p_contact_id: id, p_value: '+14155550144' }),
      mut('add_contact_tag', { p_contact_id: id, p_tag: 'x' }),
    ]);
    const res = await pushOk(fx.clients.poolAdmin, fx.orgA, [
      mut('remove_contact_phone', { p_id: p1 }),
      mut('remove_contact_phone', { p_id: p1 }),
      mut('remove_contact_tag', { p_contact_id: id, p_tag: 'x' }),
      mut('remove_contact_tag', { p_contact_id: id, p_tag: 'x' }),
    ]);
    expect(res.map((r) => r.status)).toEqual(['applied', 'applied', 'applied', 'applied']);
    const phones = (await admin().from('contact_phones').select('id').eq('contact_id', id)).data!.map((r) => r.id);
    expect(phones).toEqual([p2]);
  });

  it('denies adding or removing set rows to a viewer and across contacts', async () => {
    const fx = await fixtures();
    const mine = await seedContact(fx.orgA, [fx.poolA1]);
    const hidden = await seedContact(fx.orgA, [fx.poolA2]);
    const pid = randomUUID();
    await pushOk(fx.clients.owner, fx.orgA, [mut('add_contact_phone', { p_id: pid, p_contact_id: hidden, p_value: '+14155550155' })]);
    const res = await pushOk(fx.clients.poolEditor, fx.orgA, [
      mut('add_contact_tag', { p_contact_id: hidden, p_tag: 'x' }),
      mut('remove_contact_phone', { p_id: pid }),
      mut('add_contact_phone', { p_id: pid, p_contact_id: mine, p_value: '+14155550166' }),
    ]);
    expect(res.map((r) => r.status)).toEqual(['rejected', 'rejected', 'rejected']);
    const viewer = await pushOk(fx.clients.poolViewer, fx.orgA, [mut('add_contact_tag', { p_contact_id: mine, p_tag: 'x' })]);
    expect(viewer[0]!.status).toBe('rejected');
    expect((await admin().from('contact_phones').select('contact_id').eq('id', pid).single()).data?.contact_id).toBe(hidden);
  });

  it('lets archive beat a concurrent edit regardless of who pushes first', async () => {
    const fx = await fixtures();
    const id = await seedContact(fx.orgA, [fx.poolA1], 'Keep');
    await pushOk(fx.clients.poolAdmin, fx.orgA, [mut('set_contact_archived', { p_contact_id: id, p_archived: true })]);
    const late = await pushOk(fx.clients.poolEditor, fx.orgA, [
      mut('update_contact', { p_contact_id: id, p_full_name: 'Stale edit' }),
      mut('add_contact_tag', { p_contact_id: id, p_tag: 'stale' }),
      mut('set_contact_level', { p_contact_id: id, p_level_id: null }),
    ]);
    expect(late.map((r) => [r.status, r.reason])).toEqual([
      ['rejected', 'contact_archived'], ['rejected', 'contact_archived'], ['rejected', 'contact_archived'],
    ]);
    const row = (await admin().from('contacts').select('full_name, archived').eq('id', id).single()).data!;
    expect(row).toEqual({ full_name: 'Keep', archived: true });

    const other = await seedContact(fx.orgA, [fx.poolA1], 'Before');
    await pushOk(fx.clients.poolEditor, fx.orgA, [mut('update_contact', { p_contact_id: other, p_full_name: 'Edited' })]);
    await pushOk(fx.clients.poolAdmin, fx.orgA, [mut('set_contact_archived', { p_contact_id: other, p_archived: true })]);
    const r2 = (await admin().from('contacts').select('full_name, archived').eq('id', other).single()).data!;
    expect(r2).toEqual({ full_name: 'Edited', archived: true });
  });

  it('keeps notes append-only: two users\' notes both survive and are delivered', async () => {
    const fx = await fixtures();
    const id = await seedContact(fx.orgA, [fx.poolA1]);
    const cursor = await head(fx.clients.owner, fx.orgA);
    const [n1, n2] = [randomUUID(), randomUUID()];
    const a = await pushOk(fx.clients.poolEditor, fx.orgA, [mut('add_note', { p_id: n1, p_contact_id: id, p_body: 'one' })]);
    const b = await pushOk(fx.clients.poolAdmin, fx.orgA, [mut('add_note', { p_id: n2, p_contact_id: id, p_body: 'two' })]);
    expect([a[0]!.status, b[0]!.status]).toEqual(['applied', 'applied']);
    const changes = await since(fx.clients.poolViewer, fx.orgA, cursor);
    const notes = changes.filter((c) => c.entity === 'timeline_entries' && c.data?.kind === 'note');
    expect(notes.map((c) => c.key[0]).sort()).toEqual([n1, n2].sort());
    expect(notes.find((c) => c.key[0] === n1)!.data?.author_id).toBe(fx.users.poolEditor.id);
  });

  it('writes authors and automatic events in the database, ignoring client-supplied values', async () => {
    const fx = await fixtures();
    const id = await seedContact(fx.orgA, [fx.poolA1]);
    const res = await pushOk(fx.clients.poolEditor, fx.orgA, [
      mut('add_note', { p_id: randomUUID(), p_contact_id: id, p_body: 'x', p_author_id: fx.users.owner.id }),
      mut('add_note', { p_id: randomUUID(), p_contact_id: id, p_body: 'x', p_kind: 'event' }),
    ]);
    expect(res.map((r) => r.status)).toEqual(['rejected', 'rejected']);
  });
});

describe('sync_push idempotency', () => {
  it('replays the stored result when the same batch is retried', async () => {
    const fx = await fixtures();
    const id = randomUUID();
    const noteId = randomUUID();
    const batch = [
      mut('create_contact', { p_id: id, p_pool_id: fx.poolA1, p_full_name: 'Once' }),
      mut('add_note', { p_id: noteId, p_contact_id: id, p_body: 'only once' }),
      mut('add_contact_tag', { p_contact_id: id, p_tag: 'once' }),
    ];
    const first = await pushOk(fx.clients.poolEditor, fx.orgA, batch);
    const cursor = await head(fx.clients.poolEditor, fx.orgA);
    const second = await pushOk(fx.clients.poolEditor, fx.orgA, batch);
    expect(first.map((r) => r.status)).toEqual(['applied', 'applied', 'applied']);
    expect(second.map((r) => r.status)).toEqual(['applied', 'applied', 'applied']);
    expect(second.every((r) => r.replayed === true)).toBe(true);
    expect(await head(fx.clients.poolEditor, fx.orgA)).toBe(cursor);
    expect((await admin().from('timeline_entries').select('id').eq('contact_id', id).eq('kind', 'note')).data).toHaveLength(1);
    expect((await admin().from('contact_tags').select('tag').eq('contact_id', id)).data).toHaveLength(1);
  });

  it('replays rejections too, even after the situation changed', async () => {
    const fx = await fixtures();
    const id = await seedContact(fx.orgA, [fx.poolA1]);
    const m = mut('update_contact', { p_contact_id: id, p_full_name: 'Late' });
    must(await admin().from('contacts').update({ archived: true, archived_at: new Date().toISOString() }).eq('id', id));
    const first = await pushOk(fx.clients.poolEditor, fx.orgA, [m]);
    must(await admin().from('contacts').update({ archived: false, archived_at: null }).eq('id', id));
    const second = await pushOk(fx.clients.poolEditor, fx.orgA, [m]);
    expect(first[0]).toMatchObject({ status: 'rejected', reason: 'contact_archived' });
    expect(second[0]).toMatchObject({ status: 'rejected', reason: 'contact_archived', replayed: true });
  });

  it('applies the rest of a retried batch that only partially arrived', async () => {
    const fx = await fixtures();
    const id = await seedContact(fx.orgA, [fx.poolA1]);
    const a = mut('add_contact_tag', { p_contact_id: id, p_tag: 'a' });
    const b = mut('add_contact_tag', { p_contact_id: id, p_tag: 'b' });
    await pushOk(fx.clients.poolEditor, fx.orgA, [a]);
    const res = await pushOk(fx.clients.poolEditor, fx.orgA, [a, b]);
    expect(res.map((r) => [r.status, r.replayed ?? false])).toEqual([['applied', true], ['applied', false]]);
  });

  it('does not let another user claim or read a mutation id', async () => {
    const fx = await fixtures();
    const id = await seedContact(fx.orgA, [fx.poolA1]);
    const m = mut('add_note', { p_id: randomUUID(), p_contact_id: id, p_body: 'mine' });
    await pushOk(fx.clients.poolEditor, fx.orgA, [m]);
    const stolen = await pushOk(fx.clients.poolAdmin, fx.orgA, [m]);
    expect(stolen[0]).toMatchObject({ status: 'rejected', reason: 'forbidden' });
    expect(stolen[0]!.replayed).toBeUndefined();
  });

  it('does not expose the mutation log or change log tables to clients', async () => {
    const fx = await fixtures();
    for (const t of ['sync_changes', 'sync_mutations', 'org_sync_state']) {
      for (const who of ['owner', 'poolEditor', 'anon'] as const) {
        const r = await fx.clients[who].from(t).select('*').limit(1);
        expect(r.error !== null || (r.data ?? []).length === 0).toBe(true);
      }
    }
  });
});
