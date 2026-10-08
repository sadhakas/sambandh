import type { SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { adminClient } from './helpers/clients';
import { fixtures, type Fixtures } from './helpers/fixtures';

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
interface PushResult {
  id: string;
  status: 'applied' | 'rejected';
  reason?: string;
}

const admin = () => adminClient();
function must<T extends { error: { message: string } | null }>(r: T): T {
  if (r.error) throw new Error(r.error.message);
  return r;
}
async function seedContact(orgId: string, poolIds: string[]) {
  const id = randomUUID();
  must(await admin().from('contacts').insert({ id, org_id: orgId, full_name: 'Revoke' }));
  for (const p of poolIds) must(await admin().from('contact_pools').insert({ contact_id: id, pool_id: p, org_id: orgId }));
  return id;
}
async function pull(c: SupabaseClient, org: string, cursor = 0) {
  return c.rpc('sync_pull', { p_org_id: org, p_cursor: cursor, p_limit: 1000, p_protocol_version: 1 });
}
async function pullAll(c: SupabaseClient, org: string, cursor = 0): Promise<Change[]> {
  const out: Change[] = [];
  for (let more = true; more; ) {
    const r = await pull(c, org, cursor);
    if (r.error) throw new Error(r.error.message);
    const p = r.data as Pull;
    out.push(...p.changes);
    cursor = p.next_cursor;
    more = p.has_more;
  }
  return out;
}
async function head(c: SupabaseClient, org: string) {
  const r = await pull(c, org, 0);
  return (r.data as Pull).head;
}
const revoked = (changes: Change[]) => changes.filter((c) => c.op === 'access_revoked');
const revokedIds = (changes: Change[]) => revoked(changes).filter((c) => c.entity === 'contact').map((c) => c.key[0]);
async function pushOne(c: SupabaseClient, org: string, type: string, args: Record<string, unknown>): Promise<PushResult> {
  const r = await c.rpc('sync_push', { p_org_id: org, p_protocol_version: 1, p_batch: [{ id: randomUUID(), type, args }] });
  if (r.error) throw new Error(r.error.message);
  return (r.data as { results: PushResult[] }).results[0] as PushResult;
}
async function setRole(fx: Fixtures, pool: string, user: keyof Fixtures['users'], role: 'viewer' | 'editor' | 'admin') {
  must(await fx.clients.owner.rpc('set_pool_member', { p_pool_id: pool, p_user_id: fx.users[user].id, p_role: role }));
}
async function dropRole(fx: Fixtures, pool: string, user: keyof Fixtures['users']) {
  must(await fx.clients.owner.rpc('remove_pool_member', { p_pool_id: pool, p_user_id: fx.users[user].id }));
}

describe('access_revoked on pool removal', () => {
  it('tells only the removed user, per contact, and leaves unrelated contacts alone', async () => {
    const fx = await fixtures();
    const lost = await seedContact(fx.orgA, [fx.poolA1]);
    const other = await seedContact(fx.orgA, [fx.poolA2]);
    const cursor = await head(fx.clients.poolViewer, fx.orgA);
    await dropRole(fx, fx.poolA1, 'poolViewer');
    const seen = await pullAll(fx.clients.poolViewer, fx.orgA, cursor);
    expect(revokedIds(seen)).toEqual([lost]);
    expect(JSON.stringify(seen)).not.toContain(other);
    expect(seen.find((c) => c.op === 'access_revoked')?.data).toBeNull();
    for (const who of ['owner', 'orgAdmin', 'poolEditor', 'poolAdmin', 'member'] as const) {
      expect(revoked(await pullAll(fx.clients[who], fx.orgA, cursor))).toEqual([]);
    }
    await setRole(fx, fx.poolA1, 'poolViewer', 'viewer');
  });

  it('keeps a contact still reachable through another pool', async () => {
    const fx = await fixtures();
    await setRole(fx, fx.poolA2, 'poolViewer', 'viewer');
    const shared = await seedContact(fx.orgA, [fx.poolA1, fx.poolA2]);
    const solo = await seedContact(fx.orgA, [fx.poolA1]);
    const cursor = await head(fx.clients.poolViewer, fx.orgA);
    await dropRole(fx, fx.poolA1, 'poolViewer');
    const ids = revokedIds(await pullAll(fx.clients.poolViewer, fx.orgA, cursor));
    expect(ids).toContain(solo);
    expect(ids).not.toContain(shared);
    await dropRole(fx, fx.poolA2, 'poolViewer');
    await setRole(fx, fx.poolA1, 'poolViewer', 'viewer');
  });

  it('is dropped from the stream if access comes back before the pull', async () => {
    const fx = await fixtures();
    const id = await seedContact(fx.orgA, [fx.poolA1]);
    const cursor = await head(fx.clients.poolViewer, fx.orgA);
    await dropRole(fx, fx.poolA1, 'poolViewer');
    await setRole(fx, fx.poolA1, 'poolViewer', 'viewer');
    expect(revokedIds(await pullAll(fx.clients.poolViewer, fx.orgA, cursor))).not.toContain(id);
  });
});

describe('access_revoked when a contact leaves a pool', () => {
  it('reaches members who only reached it through that pool', async () => {
    const fx = await fixtures();
    const id = await seedContact(fx.orgA, [fx.poolA1, fx.poolA2]);
    const cursor = await head(fx.clients.owner, fx.orgA);
    must(await fx.clients.owner.rpc('remove_contact_from_pool', { p_contact_id: id, p_pool_id: fx.poolA1 }));
    for (const who of ['poolViewer', 'poolEditor', 'poolAdmin'] as const) {
      expect(revokedIds(await pullAll(fx.clients[who], fx.orgA, cursor))).toEqual([id]);
    }
    for (const who of ['owner', 'orgAdmin', 'member'] as const) {
      expect(revoked(await pullAll(fx.clients[who], fx.orgA, cursor))).toEqual([]);
    }
  });
});

describe('access_revoked on org role change', () => {
  it('demoting an org admin revokes the contacts they only saw implicitly', async () => {
    const fx = await fixtures();
    const id = await seedContact(fx.orgA, [fx.poolA2]);
    const cursor = await head(fx.clients.orgAdmin, fx.orgA);
    must(await admin().from('org_members').update({ role: 'member' }).eq('org_id', fx.orgA).eq('user_id', fx.users.orgAdmin.id));
    expect(revokedIds(await pullAll(fx.clients.orgAdmin, fx.orgA, cursor))).toContain(id);
    must(await admin().from('org_members').update({ role: 'admin' }).eq('org_id', fx.orgA).eq('user_id', fx.users.orgAdmin.id));
  });
});

describe('push touching revoked data', () => {
  it('rejects with access_revoked for lost contacts, and not-revealing reasons for never-seen ones', async () => {
    const fx = await fixtures();
    const lost = await seedContact(fx.orgA, [fx.poolA1]);
    const never = await seedContact(fx.orgA, [fx.poolA2]);
    const before = await pushOne(fx.clients.poolViewer, fx.orgA, 'add_note', { p_id: randomUUID(), p_contact_id: lost, p_body: 'x' });
    expect(before.status).toBe('applied');
    await dropRole(fx, fx.poolA1, 'poolViewer');
    const r = await pushOne(fx.clients.poolEditor, fx.orgA, 'add_note', { p_id: randomUUID(), p_contact_id: lost, p_body: 'ok' });
    expect(r.status).toBe('applied');
    const rej = await pushOne(fx.clients.poolViewer, fx.orgA, 'add_note', { p_id: randomUUID(), p_contact_id: lost, p_body: 'late' });
    expect(rej).toMatchObject({ status: 'rejected', reason: 'access_revoked' });
    const rej2 = await pushOne(fx.clients.poolViewer, fx.orgA, 'set_contact_archived', { p_contact_id: lost, p_archived: true });
    expect(rej2.reason).toBe('access_revoked');
    const unseen = await pushOne(fx.clients.poolViewer, fx.orgA, 'add_note', { p_id: randomUUID(), p_contact_id: never, p_body: 'n' });
    expect(unseen.status).toBe('rejected');
    expect(unseen.reason).not.toBe('access_revoked');
    const { data } = await admin().from('timeline_entries').select('body').eq('contact_id', lost).eq('kind', 'note');
    expect(data?.map((n) => n.body).sort()).toEqual(['ok', 'x']);
    await setRole(fx, fx.poolA1, 'poolViewer', 'viewer');
  });

  it('allows the push again once access is regained', async () => {
    const fx = await fixtures();
    const id = await seedContact(fx.orgA, [fx.poolA1]);
    await dropRole(fx, fx.poolA1, 'poolEditor');
    await setRole(fx, fx.poolA1, 'poolEditor', 'editor');
    const r = await pushOne(fx.clients.poolEditor, fx.orgA, 'add_note', { p_id: randomUUID(), p_contact_id: id, p_body: 'back' });
    expect(r.status).toBe('applied');
  });

  it('rejects edits to a revoked timeline entry', async () => {
    const fx = await fixtures();
    const id = await seedContact(fx.orgA, [fx.poolA1]);
    const noteId = randomUUID();
    must(await fx.clients.poolEditor.rpc('add_note', { p_id: noteId, p_contact_id: id, p_body: 'mine' }));
    await dropRole(fx, fx.poolA1, 'poolEditor');
    const r = await pushOne(fx.clients.poolEditor, fx.orgA, 'edit_timeline_entry', { p_id: noteId, p_body: 'edited' });
    expect(r).toMatchObject({ status: 'rejected', reason: 'access_revoked' });
    await setRole(fx, fx.poolA1, 'poolEditor', 'editor');
  });
});

describe('org removal', () => {
  it('pull returns a single org-level access_revoked event to a former member only', async () => {
    const fx = await fixtures();
    const id = await seedContact(fx.orgA, [fx.poolA1]);
    const cursor = await head(fx.clients.poolEditor, fx.orgA);
    must(await fx.clients.owner.rpc('remove_org_member', { p_org_id: fx.orgA, p_user_id: fx.users.poolEditor.id }));
    const r = await pull(fx.clients.poolEditor, fx.orgA, cursor);
    expect(r.error).toBeNull();
    const p = r.data as Pull;
    expect(p.changes).toHaveLength(1);
    expect(p.changes[0]).toMatchObject({ entity: 'org', key: [fx.orgA], op: 'access_revoked', data: null });
    expect(JSON.stringify(p)).not.toContain(id);
    expect(p.has_more).toBe(false);
    for (const who of ['otherOrg', 'invited', 'anon'] as const) {
      expect((await pull(fx.clients[who], fx.orgA, cursor)).error).not.toBeNull();
    }
    const remaining = await pullAll(fx.clients.poolViewer, fx.orgA, cursor);
    expect(remaining.some((c) => c.entity === 'org')).toBe(false);
  });

  it('rejects every pushed mutation from a former member with access_revoked', async () => {
    const fx = await fixtures();
    const id = await seedContact(fx.orgA, [fx.poolA1]);
    const r = await pushOne(fx.clients.poolEditor, fx.orgA, 'add_note', { p_id: randomUUID(), p_contact_id: id, p_body: 'gone' });
    expect(r).toMatchObject({ status: 'rejected', reason: 'access_revoked' });
    const none = await fx.clients.otherOrg.rpc('sync_push', { p_org_id: fx.orgA, p_protocol_version: 1, p_batch: [] });
    expect(none.error).not.toBeNull();
    const { data } = await admin().from('timeline_entries').select('id').eq('contact_id', id).eq('kind', 'note');
    expect(data).toEqual([]);
  });
});
