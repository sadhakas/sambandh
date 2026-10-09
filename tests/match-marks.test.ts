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
const READERS = only('owner', 'orgAdmin', 'poolViewer', 'poolEditor', 'poolAdmin');
const NOBODY = only();

interface Change {
  seq: number;
  entity: string;
  key: string[];
  op: string;
  data: Record<string, unknown> | null;
}
interface Pull {
  changes: Change[];
  next_cursor: number;
  head: number;
  has_more: boolean;
}

const admin = () => adminClient();
function must<T extends { error: { message: string } | null }>(r: T): T {
  if (r.error) throw new Error(r.error.message);
  return r;
}
async function seedContact(orgId: string, poolIds: string[]) {
  const id = randomUUID();
  must(await admin().from('contacts').insert({ id, org_id: orgId, full_name: 'Marked' }));
  for (const p of poolIds) must(await admin().from('contact_pools').insert({ contact_id: id, pool_id: p, org_id: orgId }));
  return id;
}
const phone = () => `+9198${Math.floor(10000000 + Math.random() * 89999999)}`;
const pair = (c: SupabaseClient, a: string, b: string, id = randomUUID()) =>
  c.rpc('set_match_mark', { p_id: id, p_kind: 'not_same_person', p_contact_a: a, p_contact_b: b });
const ignore = (c: SupabaseClient, value: string, id = randomUUID()) =>
  c.rpc('set_match_mark', { p_id: id, p_kind: 'ignore_value', p_value: value });
async function pullMarks(c: SupabaseClient, cursor = 0, limit = 1000) {
  return c.rpc('sync_pull_marks', { p_cursor: cursor, p_limit: limit, p_protocol_version: 1 });
}
async function pullAll(c: SupabaseClient, cursor = 0): Promise<Change[]> {
  const out: Change[] = [];
  for (let more = true; more; ) {
    const r = must(await pullMarks(c, cursor));
    const p = r.data as Pull;
    out.push(...p.changes);
    cursor = p.next_cursor;
    more = p.has_more;
  }
  return out;
}
const ids = (changes: Change[], op = 'upsert'): string[] => changes.filter((c) => c.op === op).map((c) => String(c.key[0]));
async function ownRows(c: SupabaseClient) {
  return must(await c.from('match_marks').select('id,user_id,kind,contact_a,contact_b,value')).data ?? [];
}

describe('match_marks: not_same_person', () => {
  describeMatrix('sets a mark between two readable contacts', READERS, async (c, fx) => {
    const a = await seedContact(fx.orgA, [fx.poolA1]);
    const b = await seedContact(fx.orgA, [fx.poolA1]);
    return (await pair(c, a, b)).error === null;
  });

  describeMatrix('sets a mark across two orgs (nobody reads both)', NOBODY, async (c, fx) => {
    const a = await seedContact(fx.orgA, [fx.poolA1]);
    const b = await seedContact(fx.orgB, [fx.poolB1]);
    return (await pair(c, a, b)).error === null;
  });

  it('a user who reads only one of the two contacts is denied with not_found', async () => {
    const fx = await fixtures();
    const a = await seedContact(fx.orgA, [fx.poolA1]);
    const b = await seedContact(fx.orgA, [fx.poolA2]);
    const r = await pair(fx.clients.poolEditor, a, b);
    expect(r.error?.message).toContain('not_found');
    expect((await pair(fx.clients.owner, a, b)).error).toBeNull();
  });

  it('rejects an unknown contact id the same way as an unreadable one', async () => {
    const fx = await fixtures();
    const a = await seedContact(fx.orgA, [fx.poolA1]);
    const r = await pair(fx.clients.owner, a, randomUUID());
    expect(r.error?.message).toContain('not_found');
  });

  it('rejects the same contact twice, nulls and a value', async () => {
    const fx = await fixtures();
    const a = await seedContact(fx.orgA, [fx.poolA1]);
    const b = await seedContact(fx.orgA, [fx.poolA1]);
    expect((await pair(fx.clients.owner, a, a)).error?.message).toContain('invalid_mark');
    const noB = await fx.clients.owner.rpc('set_match_mark', { p_id: randomUUID(), p_kind: 'not_same_person', p_contact_a: a });
    expect(noB.error?.message).toContain('invalid_mark');
    const withValue = await fx.clients.owner.rpc('set_match_mark', {
      p_id: randomUUID(), p_kind: 'not_same_person', p_contact_a: a, p_contact_b: b, p_value: 'x',
    });
    expect(withValue.error?.message).toContain('invalid_mark');
  });

  it('is idempotent on the client id and on the contact pair in either order', async () => {
    const fx = await fixtures();
    const c = fx.clients.owner;
    const a = await seedContact(fx.orgA, [fx.poolA1]);
    const b = await seedContact(fx.orgA, [fx.poolA1]);
    const id = randomUUID();
    expect(must(await pair(c, a, b, id)).data).toBe(id);
    expect(must(await pair(c, a, b, id)).data).toBe(id);
    const swapped = must(await pair(c, b, a, randomUUID()));
    expect(swapped.data).toBe(id);
    const rows = (await ownRows(c)).filter((r) => r.contact_a === a || r.contact_b === a);
    expect(rows).toHaveLength(1);
    const changes = (await pullAll(c)).filter((x) => x.key[0] === id);
    expect(changes).toHaveLength(1);
  });

  it('refuses a client id already used by another user', async () => {
    const fx = await fixtures();
    const a = await seedContact(fx.orgA, [fx.poolA1]);
    const b = await seedContact(fx.orgA, [fx.poolA1]);
    const id = randomUUID();
    must(await pair(fx.clients.owner, a, b, id));
    const r = await pair(fx.clients.orgAdmin, a, b, id);
    expect(r.error?.message).toContain('forbidden');
    expect((await ownRows(fx.clients.orgAdmin)).some((x) => x.id === id)).toBe(false);
  });
});

describe('match_marks: ignore_value', () => {
  describeMatrix('sets an ignore mark', SIGNED_IN, async (c) => (await ignore(c, phone())).error === null);

  it('normalises emails and phones, and rejects unusable values', async () => {
    const fx = await fixtures();
    const c = fx.clients.member;
    const tag = randomUUID().slice(0, 8);
    must(await ignore(c, `  Shared.${tag}@Example.COM `));
    must(await ignore(c, `+91 98765 ${Math.floor(10000 + Math.random() * 89999)}`));
    const rows = await ownRows(c);
    expect(rows.some((r) => r.value === `shared.${tag}@example.com`)).toBe(true);
    expect(rows.every((r) => r.value === null || /^(\+\d{8,15}|[^@]+@[^@]+)$/.test(r.value))).toBe(true);
    for (const bad of ['', '   ', 'abc', '12345', '0987654321']) {
      expect((await ignore(c, bad)).error?.message).toContain('invalid_value');
    }
    const withContact = await c.rpc('set_match_mark', {
      p_id: randomUUID(), p_kind: 'ignore_value', p_value: phone(), p_contact_a: randomUUID(),
    });
    expect(withContact.error?.message).toContain('invalid_mark');
  });

  it('is idempotent on id and on the normalised value', async () => {
    const fx = await fixtures();
    const c = fx.clients.member;
    const email = `dup.${randomUUID().slice(0, 8)}@example.com`;
    const id = randomUUID();
    expect(must(await ignore(c, email, id)).data).toBe(id);
    expect(must(await ignore(c, email, id)).data).toBe(id);
    expect(must(await ignore(c, email.toUpperCase(), randomUUID())).data).toBe(id);
    expect((await ownRows(c)).filter((r) => r.value === email)).toHaveLength(1);
  });

  it('allows the same value for two different users', async () => {
    const fx = await fixtures();
    const v = phone();
    expect((await ignore(fx.clients.owner, v)).error).toBeNull();
    expect((await ignore(fx.clients.otherOrg, v)).error).toBeNull();
  });
});

describe('match_marks: read, write and clear', () => {
  describeMatrix('reads exactly its own marks', SIGNED_IN, async (c, fx, who) => {
    if (who === 'anon') return false;
    const mine = randomUUID();
    must(await ignore(c, phone(), mine));
    const theirs = randomUUID();
    must(await ignore(fx.clients[who === 'owner' ? 'orgAdmin' : 'owner'], phone(), theirs));
    const rows = await ownRows(c);
    return rows.some((r) => r.id === mine) && !rows.some((r) => r.id === theirs) && rows.every((r) => r.user_id === fx.users[who].id);
  });

  it('anon sees nothing and cannot call the RPCs', async () => {
    const fx = await fixtures();
    const r = await fx.clients.anon.from('match_marks').select('id');
    expect(r.error !== null || (r.data ?? []).length === 0).toBe(true);
    expect((await ignore(fx.clients.anon, phone())).error).not.toBeNull();
    expect((await fx.clients.anon.rpc('clear_match_mark', { p_id: randomUUID() })).error).not.toBeNull();
    expect((await pullMarks(fx.clients.anon)).error).not.toBeNull();
  });

  describeMatrix('direct table writes are denied', NOBODY, async (c, fx, who) => {
    const uid = who === 'anon' ? fx.users.owner.id : fx.users[who].id;
    const ins = await c.from('match_marks').insert({ id: randomUUID(), user_id: uid, kind: 'ignore_value', value: phone() });
    const own = randomUUID();
    if (who !== 'anon') must(await ignore(c, phone(), own));
    const upd = await c.from('match_marks').update({ value: phone() }).eq('id', own).select();
    const del = await c.from('match_marks').delete().eq('id', own).select();
    const still = who === 'anon' ? true : (await ownRows(c)).some((r) => r.id === own);
    return ins.error === null || (upd.data ?? []).length > 0 || (del.data ?? []).length > 0 || !still;
  });

  describeMatrix('clears its own mark', SIGNED_IN, async (c, _fx, who) => {
    if (who === 'anon') return false;
    const id = randomUUID();
    must(await ignore(c, phone(), id));
    must(await c.rpc('clear_match_mark', { p_id: id }));
    return !(await ownRows(c)).some((r) => r.id === id);
  });

  describeMatrix('clearing another user mark does nothing', NOBODY, async (c, fx, who) => {
    const victim = who === 'owner' ? 'orgAdmin' : 'owner';
    const id = randomUUID();
    must(await ignore(fx.clients[victim], phone(), id));
    const r = await c.rpc('clear_match_mark', { p_id: id });
    const stillThere = (await ownRows(fx.clients[victim])).some((x) => x.id === id);
    return r.error === null && !stillThere;
  });

  it('clearing an unknown id is a silent no-op', async () => {
    const fx = await fixtures();
    expect((await fx.clients.owner.rpc('clear_match_mark', { p_id: randomUUID() })).error).toBeNull();
  });

  it('global admin has no extra visibility', async () => {
    const fx = await fixtures();
    const id = randomUUID();
    must(await ignore(fx.clients.owner, phone(), id));
    expect((await ownRows(fx.clients.globalAdmin)).some((r) => r.id === id)).toBe(false);
    expect(ids(await pullAll(fx.clients.globalAdmin))).not.toContain(id);
  });
});

describe('match_marks: sync pull', () => {
  it('delivers own marks, never another user marks', async () => {
    const fx = await fixtures();
    const a = await seedContact(fx.orgA, [fx.poolA1]);
    const b = await seedContact(fx.orgA, [fx.poolA1]);
    const mine = randomUUID();
    const theirs = randomUUID();
    must(await pair(fx.clients.poolViewer, a, b, mine));
    must(await pair(fx.clients.poolEditor, a, b, theirs));
    const got = await pullAll(fx.clients.poolViewer);
    expect(ids(got)).toContain(mine);
    expect(ids(got)).not.toContain(theirs);
    const change = got.find((c) => c.key[0] === mine)!;
    expect(change.entity).toBe('match_mark');
    expect(change.data).toMatchObject({ id: mine, kind: 'not_same_person' });
    expect(new Set([change.data!.contact_a, change.data!.contact_b])).toEqual(new Set([a, b]));
    expect(ids(await pullAll(fx.clients.otherOrg))).not.toContain(mine);
  });

  it('is incremental and reports clears as deletes', async () => {
    const fx = await fixtures();
    const c = fx.clients.member;
    const first = randomUUID();
    must(await ignore(c, phone(), first));
    const p1 = must(await pullMarks(c)).data as Pull;
    expect(ids(p1.changes)).toContain(first);
    const second = randomUUID();
    must(await ignore(c, phone(), second));
    must(await c.rpc('clear_match_mark', { p_id: first }));
    const p2 = must(await pullMarks(c, p1.next_cursor)).data as Pull;
    expect(ids(p2.changes)).toContain(second);
    expect(ids(p2.changes, 'delete')).toContain(first);
    expect(ids(p2.changes)).not.toContain(first);
    const p3 = must(await pullMarks(c, p2.next_cursor)).data as Pull;
    expect(p3.changes).toEqual([]);
    expect(p3.has_more).toBe(false);
  });

  it('pages with has_more', async () => {
    const fx = await fixtures();
    const c = fx.clients.invited;
    const made = [randomUUID(), randomUUID(), randomUUID()];
    for (const id of made) must(await ignore(c, phone(), id));
    const seen: string[] = [];
    let cursor = 0;
    for (let more = true; more; ) {
      const p = must(await pullMarks(c, cursor, 1)).data as Pull;
      expect(p.changes.length).toBeLessThanOrEqual(1);
      seen.push(...ids(p.changes));
      cursor = p.next_cursor;
      more = p.has_more;
    }
    for (const id of made) expect(seen).toContain(id);
  });

  it('withholds a mark whose contacts the caller cannot read', async () => {
    const fx = await fixtures();
    const a = await seedContact(fx.orgA, [fx.poolA1]);
    const b = await seedContact(fx.orgA, [fx.poolA1]);
    const id = randomUUID();
    must(await admin().from('match_marks').insert({
      id, user_id: fx.users.member.id, kind: 'not_same_person', contact_a: a < b ? a : b, contact_b: a < b ? b : a,
    }));
    expect(ids(await pullAll(fx.clients.member))).not.toContain(id);
  });

  it('rejects an unsupported protocol version', async () => {
    const fx = await fixtures();
    const r = await fx.clients.member.rpc('sync_pull_marks', { p_cursor: 0, p_limit: 10, p_protocol_version: 999 });
    expect(r.error?.message).toContain('unsupported_protocol');
  });
});

describe('match_marks: access loss', () => {
  it('removes a mark when the pool role is removed, and the pull reports the delete', async () => {
    const fx = await fixtures();
    const a = await seedContact(fx.orgA, [fx.poolA1]);
    const b = await seedContact(fx.orgA, [fx.poolA1]);
    const c = fx.clients.poolViewer;
    const id = randomUUID();
    must(await pair(c, a, b, id));
    const p1 = must(await pullMarks(c)).data as Pull;
    expect(ids(p1.changes)).toContain(id);
    try {
      must(await fx.clients.owner.rpc('remove_pool_member', { p_pool_id: fx.poolA1, p_user_id: fx.users.poolViewer.id }));
      expect((await ownRows(c)).some((r) => r.id === id)).toBe(false);
      const p2 = must(await pullMarks(c, p1.head)).data as Pull;
      expect(ids(p2.changes, 'delete')).toContain(id);
    } finally {
      must(await fx.clients.owner.rpc('set_pool_member', { p_pool_id: fx.poolA1, p_user_id: fx.users.poolViewer.id, p_role: 'viewer' }));
    }
  });

  it('keeps marks for contacts still reachable and removes the rest when a contact leaves a pool', async () => {
    const fx = await fixtures();
    const a = await seedContact(fx.orgA, [fx.poolA1, fx.poolA2]);
    const b = await seedContact(fx.orgA, [fx.poolA1]);
    const viewerMark = randomUUID();
    const adminMark = randomUUID();
    must(await pair(fx.clients.poolViewer, a, b, viewerMark));
    must(await pair(fx.clients.orgAdmin, a, b, adminMark));
    must(await fx.clients.owner.rpc('remove_contact_from_pool', { p_contact_id: a, p_pool_id: fx.poolA1 }));
    expect((await ownRows(fx.clients.poolViewer)).some((r) => r.id === viewerMark)).toBe(false);
    expect((await ownRows(fx.clients.orgAdmin)).some((r) => r.id === adminMark)).toBe(true);
    expect(ids(await pullAll(fx.clients.orgAdmin))).toContain(adminMark);
    expect(ids(await pullAll(fx.clients.poolViewer), 'upsert')).not.toContain(viewerMark);
  });

  it('removes marks naming org contacts when the member is removed from the org, but keeps ignore marks', async () => {
    const fx = await fixtures();
    const a = await seedContact(fx.orgA, [fx.poolA1]);
    const b = await seedContact(fx.orgA, [fx.poolA1]);
    const c = fx.clients.poolAdmin;
    const pairId = randomUUID();
    const valueId = randomUUID();
    must(await pair(c, a, b, pairId));
    must(await ignore(c, phone(), valueId));
    try {
      must(await fx.clients.owner.rpc('remove_org_member', { p_org_id: fx.orgA, p_user_id: fx.users.poolAdmin.id }));
      const rows = await ownRows(c);
      expect(rows.some((r) => r.id === pairId)).toBe(false);
      expect(rows.some((r) => r.id === valueId)).toBe(true);
    } finally {
      must(await admin().from('org_members').insert({ org_id: fx.orgA, user_id: fx.users.poolAdmin.id, role: 'member' }));
      must(await admin().from('pool_members').upsert({ pool_id: fx.poolA1, user_id: fx.users.poolAdmin.id, role: 'admin' }));
    }
  });

  it('removes marks of every user when a contact is purged', async () => {
    const fx = await fixtures();
    const a = await seedContact(fx.orgA, [fx.poolA1]);
    const b = await seedContact(fx.orgA, [fx.poolA1]);
    const id = randomUUID();
    must(await pair(fx.clients.owner, a, b, id));
    const p1 = must(await pullMarks(fx.clients.owner)).data as Pull;
    must(await admin().from('contacts').update({ archived: true, archived_at: new Date().toISOString() }).eq('id', a));
    must(await fx.clients.owner.rpc('purge_contact', { p_contact_id: a }));
    expect((await ownRows(fx.clients.owner)).some((r) => r.id === id)).toBe(false);
    const p2 = must(await pullMarks(fx.clients.owner, p1.head)).data as Pull;
    expect(ids(p2.changes, 'delete')).toContain(id);
  });
});
