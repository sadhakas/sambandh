import type { SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { adminClient } from './helpers/clients';
import { describeMatrix, fixtures, type FixtureName } from './helpers/fixtures';

const READERS: Record<FixtureName, boolean> = {
  globalAdmin: false, owner: true, orgAdmin: true, member: false, poolViewer: true, poolEditor: true,
  poolAdmin: true, otherOrg: false, invited: false, removed: false, anon: false,
};
const DELETERS: Record<FixtureName, boolean> = {
  globalAdmin: false, owner: true, orgAdmin: true, member: false, poolViewer: false, poolEditor: false,
  poolAdmin: true, otherOrg: false, invited: false, removed: false, anon: false,
};
const NOBODY = Object.fromEntries(Object.keys(READERS).map((k) => [k, false])) as Record<FixtureName, boolean>;

const admin = () => adminClient();
function must<T extends { error: { message: string } | null }>(r: T): T {
  if (r.error) throw new Error(r.error.message);
  return r;
}
async function seedContact(orgId: string, poolIds: string[]) {
  const id = randomUUID();
  must(await admin().from('contacts').insert({ id, org_id: orgId, full_name: 'Timeline' }));
  for (const p of poolIds) must(await admin().from('contact_pools').insert({ contact_id: id, pool_id: p, org_id: orgId }));
  must(await admin().from('timeline_entries').delete().eq('contact_id', id).eq('kind', 'event'));
  return id;
}
async function seedNote(orgId: string, contactId: string, authorId: string, body = 'seeded') {
  const id = randomUUID();
  must(await admin().from('timeline_entries').insert({
    id, org_id: orgId, contact_id: contactId, kind: 'note', body, author_id: authorId,
  }));
  return id;
}
const rpc = async (c: SupabaseClient, fn: string, args: Record<string, unknown>) => (await c.rpc(fn, args)).error === null;
const entries = async (contactId: string, kind?: string) => {
  let q = admin().from('timeline_entries').select('*').eq('contact_id', contactId).order('created_at');
  if (kind) q = q.eq('kind', kind);
  return must(await q).data ?? [];
};
const events = async (contactId: string, type?: string) =>
  (await entries(contactId, 'event')).filter((e) => !type || e.event_type === type);

describe('timeline reads', () => {
  describeMatrix('reads entries on a contact in pool A1', READERS, async (c, fx) => {
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    await seedNote(fx.orgA, contact, fx.users.poolViewer.id);
    const r = await c.from('timeline_entries').select('id').eq('contact_id', contact);
    return (r.data?.length ?? 0) > 0;
  });

  it('hides entries of contacts only in another pool from a pool viewer', async () => {
    const fx = await fixtures();
    const contact = await seedContact(fx.orgA, [fx.poolA2]);
    await seedNote(fx.orgA, contact, fx.users.owner.id);
    const r = await fx.clients.poolViewer.from('timeline_entries').select('id').eq('contact_id', contact);
    expect(r.data).toEqual([]);
    const o = await fx.clients.orgAdmin.from('timeline_entries').select('id').eq('contact_id', contact);
    expect(o.data?.length).toBeGreaterThan(0);
  });

  it('filters by kind and author', async () => {
    const fx = await fixtures();
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    const c = fx.clients.poolEditor;
    must(await c.rpc('add_note', { p_id: randomUUID(), p_contact_id: contact, p_body: 'n1' }));
    must(await c.rpc('log_call', { p_id: randomUUID(), p_contact_id: contact, p_outcome: 'reached' }));
    must(await fx.clients.poolAdmin.rpc('add_note', { p_id: randomUUID(), p_contact_id: contact, p_body: 'n2' }));
    const notes = await c.from('timeline_entries').select('id').eq('contact_id', contact).eq('kind', 'note');
    expect(notes.data).toHaveLength(2);
    const mine = await c.from('timeline_entries').select('id').eq('contact_id', contact).eq('author_id', fx.users.poolEditor.id);
    expect(mine.data).toHaveLength(2);
  });
});

describe('timeline writes', () => {
  describeMatrix('add_note', READERS, async (c, fx) => {
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    return rpc(c, 'add_note', { p_id: randomUUID(), p_contact_id: contact, p_body: 'hello' });
  });

  describeMatrix('log_call', READERS, async (c, fx) => {
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    return rpc(c, 'log_call', { p_id: randomUUID(), p_contact_id: contact, p_outcome: 'no_answer', p_body: 'x' });
  });

  describeMatrix('direct insert is denied', NOBODY, async (c, fx, who) => {
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    const author = who === 'anon' ? fx.users.owner.id : fx.users[who].id;
    const r = await c.from('timeline_entries').insert({
      id: randomUUID(), org_id: fx.orgA, contact_id: contact, kind: 'note', body: 'forged', author_id: author,
    });
    return r.error === null;
  });

  describeMatrix('direct update and delete are denied', NOBODY, async (c, fx, who) => {
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    const author = who === 'anon' ? fx.users.owner.id : fx.users[who].id;
    const id = await seedNote(fx.orgA, contact, author, 'keep');
    const u = await c.from('timeline_entries').update({ body: 'changed' }).eq('id', id).select();
    const d = await c.from('timeline_entries').delete().eq('id', id).select();
    const row = (await entries(contact))[0];
    return u.error === null && (u.data?.length ?? 0) > 0 || d.error === null && (d.data?.length ?? 0) > 0 || row.body !== 'keep';
  });

  it('records the caller as author and the database as creator of time', async () => {
    const fx = await fixtures();
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    const id = randomUUID();
    const before = Date.now();
    must(await fx.clients.poolViewer.rpc('add_note', { p_id: id, p_contact_id: contact, p_body: '  hi ' }));
    const [e] = await entries(contact, 'note');
    expect(e.author_id).toBe(fx.users.poolViewer.id);
    expect(e.kind).toBe('note');
    expect(e.occurred_at_changed).toBe(false);
    expect(Math.abs(new Date(e.created_at).getTime() - before)).toBeLessThan(60_000);
    expect(new Date(e.occurred_at).getTime()).toBe(new Date(e.created_at).getTime());
  });

  it('keeps a client occurred_at for offline entries but rejects far-future times', async () => {
    const fx = await fixtures();
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    const past = new Date(Date.now() - 3 * 3600_000).toISOString();
    const id = randomUUID();
    must(await fx.clients.poolEditor.rpc('add_note', { p_id: id, p_contact_id: contact, p_body: 'late', p_occurred_at: past }));
    const [e] = await entries(contact, 'note');
    expect(new Date(e.occurred_at).toISOString()).toBe(past);
    expect(e.occurred_at_changed).toBe(false);
    const future = new Date(Date.now() + 5 * 86400_000).toISOString();
    const bad = await fx.clients.poolEditor.rpc('add_note', { p_id: randomUUID(), p_contact_id: contact, p_body: 'x', p_occurred_at: future });
    expect(bad.error).not.toBeNull();
  });

  it('rejects empty notes, calls without outcome, and notes on archived contacts', async () => {
    const fx = await fixtures();
    const c = fx.clients.poolEditor;
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    expect(await rpc(c, 'add_note', { p_id: randomUUID(), p_contact_id: contact, p_body: '   ' })).toBe(false);
    expect(await rpc(c, 'log_call', { p_id: randomUUID(), p_contact_id: contact, p_outcome: null })).toBe(false);
    expect(await rpc(c, 'log_call', { p_id: randomUUID(), p_contact_id: contact, p_outcome: 'bogus' })).toBe(false);
    must(await c.rpc('set_contact_archived', { p_contact_id: contact, p_archived: true }));
    const r = await c.rpc('add_note', { p_id: randomUUID(), p_contact_id: contact, p_body: 'x' });
    expect(r.error?.message).toContain('contact_archived');
  });

  it('stores the call outcome', async () => {
    const fx = await fixtures();
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    must(await fx.clients.poolViewer.rpc('log_call', { p_id: randomUUID(), p_contact_id: contact, p_outcome: 'call_back', p_body: 'ring later' }));
    const [e] = await entries(contact, 'call');
    expect(e.call_outcome).toBe('call_back');
    expect(e.body).toBe('ring later');
  });

  it('is idempotent on retry and refuses another user reusing the id', async () => {
    const fx = await fixtures();
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    const id = randomUUID();
    const args = { p_id: id, p_contact_id: contact, p_body: 'once' };
    must(await fx.clients.poolEditor.rpc('add_note', args));
    must(await fx.clients.poolEditor.rpc('add_note', args));
    expect(await entries(contact, 'note')).toHaveLength(1);
    expect(await rpc(fx.clients.poolAdmin, 'add_note', args)).toBe(false);
    expect(await rpc(fx.clients.otherOrg, 'add_note', args)).toBe(false);
  });

  it('cannot attach a note to a contact in another org', async () => {
    const fx = await fixtures();
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    expect(await rpc(fx.clients.otherOrg, 'add_note', { p_id: randomUUID(), p_contact_id: contact, p_body: 'x' })).toBe(false);
  });
});

describe('own-entry edits', () => {
  const OWN: Record<FixtureName, boolean> = { ...READERS };
  describeMatrix('author edits own note', OWN, async (c, fx, who) => {
    if (who === 'anon') return rpc(c, 'edit_timeline_entry', { p_id: randomUUID(), p_body: 'x' });
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    const id = await seedNote(fx.orgA, contact, fx.users[who].id);
    return rpc(c, 'edit_timeline_entry', { p_id: id, p_body: 'edited' });
  });

  describeMatrix("editing someone else's note is denied", NOBODY, async (c, fx) => {
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    const id = await seedNote(fx.orgA, contact, randomUUID());
    return rpc(c, 'edit_timeline_entry', { p_id: id, p_body: 'hijack' });
  });

  it('marks edits, keeps created time and author, and allows editing a call outcome', async () => {
    const fx = await fixtures();
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    const c = fx.clients.poolEditor;
    const nid = randomUUID();
    const cid = randomUUID();
    must(await c.rpc('add_note', { p_id: nid, p_contact_id: contact, p_body: 'v1' }));
    must(await c.rpc('log_call', { p_id: cid, p_contact_id: contact, p_outcome: 'no_answer' }));
    const before = (await entries(contact, 'note'))[0];
    expect(before.edited_at).toBeNull();
    must(await c.rpc('edit_timeline_entry', { p_id: nid, p_body: 'v2' }));
    must(await c.rpc('edit_timeline_entry', { p_id: cid, p_body: 'spoke', p_outcome: 'reached' }));
    const after = (await entries(contact, 'note'))[0];
    expect(after.body).toBe('v2');
    expect(after.edited_at).not.toBeNull();
    expect(after.created_at).toBe(before.created_at);
    expect(after.author_id).toBe(before.author_id);
    const call = (await entries(contact, 'call'))[0];
    expect(call.call_outcome).toBe('reached');
    expect(await rpc(c, 'edit_timeline_entry', { p_id: nid, p_body: '' })).toBe(false);
  });

  it('cannot edit automatic events, even as the actor', async () => {
    const fx = await fixtures();
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    must(await fx.clients.poolEditor.rpc('set_contact_archived', { p_contact_id: contact, p_archived: true }));
    const [ev] = await events(contact, 'archived');
    expect(ev.author_id).toBe(fx.users.poolEditor.id);
    expect(await rpc(fx.clients.poolEditor, 'edit_timeline_entry', { p_id: ev.id, p_body: 'x' })).toBe(false);
    expect(await rpc(fx.clients.poolEditor, 'change_timeline_time', { p_id: ev.id, p_occurred_at: new Date().toISOString() })).toBe(false);
    expect(await rpc(fx.clients.poolAdmin, 'delete_timeline_entry', { p_id: ev.id })).toBe(false);
  });

  it('changes occurred_at via the secondary action and flags it', async () => {
    const fx = await fixtures();
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    const id = randomUUID();
    must(await fx.clients.poolViewer.rpc('add_note', { p_id: id, p_contact_id: contact, p_body: 'x' }));
    const before = (await entries(contact))[0];
    const when = new Date(Date.now() - 86400_000).toISOString();
    expect(await rpc(fx.clients.poolAdmin, 'change_timeline_time', { p_id: id, p_occurred_at: when })).toBe(false);
    must(await fx.clients.poolViewer.rpc('change_timeline_time', { p_id: id, p_occurred_at: when }));
    const after = (await entries(contact))[0];
    expect(new Date(after.occurred_at).toISOString()).toBe(when);
    expect(after.occurred_at_changed).toBe(true);
    expect(after.created_at).toBe(before.created_at);
    expect(after.edited_at).toBeNull();
  });

  it('loses edit rights once the author loses access to the contact', async () => {
    const fx = await fixtures();
    const contact = await seedContact(fx.orgA, [fx.poolA2]);
    const id = await seedNote(fx.orgA, contact, fx.users.poolViewer.id);
    expect(await rpc(fx.clients.poolViewer, 'edit_timeline_entry', { p_id: id, p_body: 'x' })).toBe(false);
  });

  it('keeps created_at, author and kind immutable even for the service role', async () => {
    const fx = await fixtures();
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    const id = await seedNote(fx.orgA, contact, fx.users.owner.id);
    expect((await admin().from('timeline_entries').update({ created_at: new Date(0).toISOString() }).eq('id', id)).error).not.toBeNull();
    expect((await admin().from('timeline_entries').update({ author_id: fx.users.poolAdmin.id }).eq('id', id)).error).not.toBeNull();
    expect((await admin().from('timeline_entries').update({ kind: 'event', event_type: 'x' }).eq('id', id)).error).not.toBeNull();
  });
});

describe('deletion', () => {
  describeMatrix("delete someone else's note", DELETERS, async (c, fx) => {
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    const id = await seedNote(fx.orgA, contact, randomUUID());
    return rpc(c, 'delete_timeline_entry', { p_id: id });
  });

  describeMatrix('delete own note', READERS, async (c, fx, who) => {
    if (who === 'anon') return rpc(c, 'delete_timeline_entry', { p_id: randomUUID() });
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    const id = await seedNote(fx.orgA, contact, fx.users[who].id);
    return rpc(c, 'delete_timeline_entry', { p_id: id });
  });

  it('soft deletes: hidden from readers, retained with who and when', async () => {
    const fx = await fixtures();
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    const id = await seedNote(fx.orgA, contact, fx.users.poolEditor.id);
    must(await fx.clients.poolAdmin.rpc('delete_timeline_entry', { p_id: id }));
    must(await fx.clients.poolAdmin.rpc('delete_timeline_entry', { p_id: id }));
    for (const who of ['owner', 'poolAdmin', 'poolEditor'] as const) {
      const r = await fx.clients[who].from('timeline_entries').select('id').eq('id', id);
      expect(r.data, who).toEqual([]);
    }
    const [row] = await entries(contact);
    expect(row.deleted_at).not.toBeNull();
    expect(row.deleted_by).toBe(fx.users.poolAdmin.id);
    expect(row.body).toBe('seeded');
    expect(await rpc(fx.clients.poolEditor, 'edit_timeline_entry', { p_id: id, p_body: 'zombie' })).toBe(false);
  });

  it('lets only an admin of a pool holding the contact delete', async () => {
    const fx = await fixtures();
    const contact = await seedContact(fx.orgA, [fx.poolA2]);
    const id = await seedNote(fx.orgA, contact, fx.users.owner.id);
    expect(await rpc(fx.clients.poolAdmin, 'delete_timeline_entry', { p_id: id })).toBe(false);
    expect(await rpc(fx.clients.orgAdmin, 'delete_timeline_entry', { p_id: id })).toBe(true);
  });
});

describe('automatic events', () => {
  it('rejects forged event rows through every client path', async () => {
    const fx = await fixtures();
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    const r = await fx.clients.poolAdmin.from('timeline_entries').insert({
      id: randomUUID(), org_id: fx.orgA, contact_id: contact, kind: 'event', event_type: 'archived',
    });
    expect(r.error).not.toBeNull();
    expect(await events(contact)).toEqual([]);
  });

  it('records level changes with names, the actor and a database time', async () => {
    const fx = await fixtures();
    const a = randomUUID();
    const b = randomUUID();
    must(await fx.clients.owner.rpc('create_level', { p_id: a, p_org_id: fx.orgA, p_name: 'Lead' }));
    must(await fx.clients.owner.rpc('create_level', { p_id: b, p_org_id: fx.orgA, p_name: 'Customer' }));
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    must(await fx.clients.poolEditor.rpc('set_contact_level', { p_contact_id: contact, p_level_id: a }));
    must(await fx.clients.poolEditor.rpc('set_contact_level', { p_contact_id: contact, p_level_id: a }));
    must(await fx.clients.poolAdmin.rpc('set_contact_level', { p_contact_id: contact, p_level_id: b }));
    const evs = await events(contact, 'level_changed');
    expect(evs).toHaveLength(2);
    expect(evs[0].data).toMatchObject({ from_id: null, to_id: a, from_name: null, to_name: 'Lead' });
    expect(evs[0].author_id).toBe(fx.users.poolEditor.id);
    expect(evs[1].data).toMatchObject({ from_id: a, to_id: b, from_name: 'Lead', to_name: 'Customer' });
    expect(evs[1].author_id).toBe(fx.users.poolAdmin.id);
  });

  it('records level moves caused by deleting an in-use level', async () => {
    const fx = await fixtures();
    const a = randomUUID();
    must(await fx.clients.owner.rpc('create_level', { p_id: a, p_org_id: fx.orgA, p_name: 'Doomed' }));
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    must(await fx.clients.poolEditor.rpc('set_contact_level', { p_contact_id: contact, p_level_id: a }));
    must(await fx.clients.owner.rpc('delete_level', { p_level_id: a, p_move_to: null, p_clear: true }));
    const evs = await events(contact, 'level_changed');
    expect(evs).toHaveLength(2);
    expect(evs[1].data).toMatchObject({ from_id: a, to_id: null });
    expect(evs[1].author_id).toBe(fx.users.owner.id);
  });

  it('records pool add/remove but not the initial pool of a new contact', async () => {
    const fx = await fixtures();
    const contact = randomUUID();
    must(await fx.clients.poolEditor.rpc('create_contact', { p_id: contact, p_pool_id: fx.poolA1, p_full_name: 'New' }));
    expect(await events(contact)).toEqual([]);
    must(await fx.clients.orgAdmin.rpc('add_contact_to_pool', { p_contact_id: contact, p_pool_id: fx.poolA2 }));
    must(await fx.clients.orgAdmin.rpc('remove_contact_from_pool', { p_contact_id: contact, p_pool_id: fx.poolA2 }));
    const added = await events(contact, 'pool_added');
    const removed = await events(contact, 'pool_removed');
    expect(added).toHaveLength(1);
    expect(added[0].data).toMatchObject({ pool_id: fx.poolA2, pool_name: 'A2' });
    expect(added[0].author_id).toBe(fx.users.orgAdmin.id);
    expect(removed).toHaveLength(1);
  });

  it('records archive and restore, and nothing for a no-op', async () => {
    const fx = await fixtures();
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    const c = fx.clients.poolEditor;
    must(await c.rpc('set_contact_archived', { p_contact_id: contact, p_archived: false }));
    expect(await events(contact)).toEqual([]);
    must(await c.rpc('set_contact_archived', { p_contact_id: contact, p_archived: true }));
    must(await c.rpc('set_contact_archived', { p_contact_id: contact, p_archived: true }));
    must(await c.rpc('set_contact_archived', { p_contact_id: contact, p_archived: false }));
    expect((await events(contact)).map((e) => e.event_type)).toEqual(['archived', 'restored']);
  });

  it('records field edits as old -> new and coalesces rapid edits by the same actor', async () => {
    const fx = await fixtures();
    const field = randomUUID();
    const other = randomUUID();
    must(await fx.clients.owner.rpc('create_field', { p_id: field, p_org_id: fx.orgA, p_name: 'Company', p_type: 'text' }));
    must(await fx.clients.owner.rpc('create_field', { p_id: other, p_org_id: fx.orgA, p_name: 'Role', p_type: 'text' }));
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    const set = (c: SupabaseClient, f: string, v: unknown) =>
      c.rpc('set_contact_field_value', { p_contact_id: contact, p_field_id: f, p_value: v });
    must(await set(fx.clients.poolEditor, field, 'A'));
    must(await set(fx.clients.poolEditor, field, 'AB'));
    must(await set(fx.clients.poolEditor, field, 'ABC'));
    must(await set(fx.clients.poolEditor, other, 'Dev'));
    let evs = await events(contact, 'field_edited');
    expect(evs).toHaveLength(2);
    const company = evs.find((e) => e.data.field_id === field)!;
    expect(company.data).toMatchObject({ field_name: 'Company', old: null, new: 'ABC' });
    must(await set(fx.clients.poolAdmin, field, 'Z'));
    evs = await events(contact, 'field_edited');
    expect(evs).toHaveLength(3);
    must(await set(fx.clients.poolAdmin, other, null));
    evs = await events(contact, 'field_edited');
    expect(evs).toHaveLength(4);
    expect(evs.at(-1)!.data).toMatchObject({ field_name: 'Role', old: 'Dev', new: null });
  });

  it('does not log unchanged values and drops a coalesced edit that reverts to the original', async () => {
    const fx = await fixtures();
    const field = randomUUID();
    must(await fx.clients.owner.rpc('create_field', { p_id: field, p_org_id: fx.orgA, p_name: 'Nick', p_type: 'text' }));
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    const set = (v: unknown) =>
      fx.clients.poolEditor.rpc('set_contact_field_value', { p_contact_id: contact, p_field_id: field, p_value: v });
    must(await set('x'));
    await admin().from('timeline_entries').delete().eq('contact_id', contact);
    must(await set('x'));
    expect(await events(contact)).toEqual([]);
    must(await set('y'));
    must(await set('x'));
    expect(await events(contact)).toEqual([]);
  });

  it('does not coalesce edits outside the window', async () => {
    const fx = await fixtures();
    const field = randomUUID();
    must(await fx.clients.owner.rpc('create_field', { p_id: field, p_org_id: fx.orgA, p_name: 'Win', p_type: 'text' }));
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    const set = (v: unknown) =>
      fx.clients.poolEditor.rpc('set_contact_field_value', { p_contact_id: contact, p_field_id: field, p_value: v });
    must(await set('one'));
    must(await admin().from('timeline_entries').update({ occurred_at: new Date(Date.now() - 3600_000).toISOString() }).eq('contact_id', contact));
    must(await set('two'));
    expect(await events(contact, 'field_edited')).toHaveLength(2);
  });

  it('lets readers see events and hides them from others', async () => {
    const fx = await fixtures();
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    must(await fx.clients.poolEditor.rpc('set_contact_archived', { p_contact_id: contact, p_archived: true }));
    const viewer = await fx.clients.poolViewer.from('timeline_entries').select('id').eq('contact_id', contact).eq('kind', 'event');
    expect(viewer.data).toHaveLength(1);
    for (const who of ['member', 'otherOrg', 'removed', 'globalAdmin', 'anon'] as const) {
      const r = await fx.clients[who].from('timeline_entries').select('id').eq('contact_id', contact);
      expect(r.data ?? [], who).toEqual([]);
    }
  });

  it('writes one collapsed imported event per created contact carrying the batch id', async () => {
    const fx = await fixtures();
    const batch = randomUUID();
    const rows = [0, 1].map((i) => ({ id: randomUUID(), full_name: `Imp ${i}`, emails: [{ id: randomUUID(), value: `imp-${randomUUID()}@example.test`, label: '' }] }));
    const r = await fx.clients.poolEditor.rpc('import_contacts', { p_batch_id: batch, p_pool_id: fx.poolA1, p_rows: rows });
    must(r);
    for (const row of rows) {
      const evs = await entries(row.id);
      expect(evs.map((e) => e.event_type)).toEqual(['imported']);
      expect(evs[0].bulk_operation_id).toBe(batch);
    }
    must(await fx.clients.poolEditor.rpc('import_contacts', { p_batch_id: batch, p_pool_id: fx.poolA1, p_rows: rows }));
    expect(await entries(rows[0]!.id)).toHaveLength(1);
  });

  it('does not leak the bulk id into later single edits', async () => {
    const fx = await fixtures();
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    must(await fx.clients.poolEditor.rpc('set_contact_archived', { p_contact_id: contact, p_archived: true }));
    expect((await events(contact))[0].bulk_operation_id).toBeNull();
  });
});

describe('last contacted', () => {
  it('is null with no entries or only events, then follows the latest note or call', async () => {
    const fx = await fixtures();
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    const last = async (c: SupabaseClient) => (await c.rpc('contact_last_contacted', { p_contact_id: contact })).data as string | null;
    expect(await last(fx.clients.poolViewer)).toBeNull();
    must(await fx.clients.poolEditor.rpc('set_contact_archived', { p_contact_id: contact, p_archived: true }));
    must(await fx.clients.poolEditor.rpc('set_contact_archived', { p_contact_id: contact, p_archived: false }));
    expect(await last(fx.clients.poolViewer)).toBeNull();

    const t1 = new Date(Date.now() - 3 * 86400_000).toISOString();
    const t2 = new Date(Date.now() - 1 * 86400_000).toISOString();
    const n = randomUUID();
    must(await fx.clients.poolViewer.rpc('add_note', { p_id: n, p_contact_id: contact, p_body: 'a', p_occurred_at: t1 }));
    expect(new Date((await last(fx.clients.owner))!).toISOString()).toBe(t1);
    const c = randomUUID();
    must(await fx.clients.poolEditor.rpc('log_call', { p_id: c, p_contact_id: contact, p_outcome: 'reached', p_occurred_at: t2 }));
    expect(new Date((await last(fx.clients.owner))!).toISOString()).toBe(t2);
    must(await fx.clients.poolAdmin.rpc('delete_timeline_entry', { p_id: c }));
    expect(new Date((await last(fx.clients.owner))!).toISOString()).toBe(t1);
    must(await fx.clients.poolViewer.rpc('change_timeline_time', { p_id: n, p_occurred_at: t2 }));
    expect(new Date((await last(fx.clients.owner))!).toISOString()).toBe(t2);
  });

  describeMatrix('is only visible to readers', READERS, async (c, fx) => {
    const contact = await seedContact(fx.orgA, [fx.poolA1]);
    await seedNote(fx.orgA, contact, fx.users.owner.id);
    const r = await c.rpc('contact_last_contacted', { p_contact_id: contact });
    return r.error === null && r.data !== null;
  });
});
