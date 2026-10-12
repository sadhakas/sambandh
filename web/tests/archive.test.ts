import type { SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { adminClient, clientFor, createUser, type TestUser } from '../../tests/helpers/clients';
import { AdminError, supabaseAdmin } from '@/admin';
import { loadArchive, loadArchivedPool, loadArchiveState } from '@/contacts';
import type { LocalDb } from '@/db/local';
import { memoryDriver } from '@/db/local/memory';
import { migrateLocalSchema } from '@/db/schema';
import { addNote, createContact, createReminder, setContactArchived, type MutationContext } from '@/mutations';
import { PullEngine, PushEngine, SyncRunner, supabaseTransport } from '@/sync';

function must<T extends { error: { message: string } | null }>(r: T): T {
  if (r.error) throw new Error(r.error.message);
  return r;
}

type Who = 'owner' | 'admin' | 'editor' | 'viewer';

interface World {
  org: string;
  students: string;
  alumni: string;
  users: Record<Who, TestUser>;
  clients: Record<Who, SupabaseClient>;
}

/** One org: owner, org admin, an editor of Students and Alumni, a viewer of Students and Alumni. */
async function world(): Promise<World> {
  const service = adminClient();
  const [owner, admin, editor, viewer] = await Promise.all([
    createUser('arc-owner'),
    createUser('arc-admin'),
    createUser('arc-editor'),
    createUser('arc-viewer'),
  ]);
  const org = (must(await service.from('orgs').insert({ name: `Archive ${randomUUID().slice(0, 8)}` }).select('id').single()).data as {
    id: string;
  }).id;
  must(
    await service.from('org_members').insert([
      { org_id: org, user_id: owner.id, role: 'owner' },
      { org_id: org, user_id: admin.id, role: 'admin' },
      { org_id: org, user_id: editor.id, role: 'member' },
      { org_id: org, user_id: viewer.id, role: 'member' },
    ]),
  );
  const users = { owner, admin, editor, viewer };
  const entries = await Promise.all(Object.entries(users).map(async ([k, u]) => [k, await clientFor(u)] as const));
  const clients = Object.fromEntries(entries) as World['clients'];
  const [students, alumni] = [randomUUID(), randomUUID()];
  for (const [id, name] of [
    [students, 'Students'],
    [alumni, 'Alumni'],
  ] as const) {
    must(await clients.owner.rpc('create_pool', { p_id: id, p_org_id: org, p_name: name, p_description: '' }));
    must(await clients.owner.rpc('set_pool_member', { p_pool_id: id, p_user_id: editor.id, p_role: 'editor' }));
    must(await clients.owner.rpc('set_pool_member', { p_pool_id: id, p_user_id: viewer.id, p_role: 'viewer' }));
  }
  return { org, students, alumni, users, clients };
}

interface Device {
  db: LocalDb;
  ctx: MutationContext;
  sync: () => Promise<void>;
}

async function device(client: SupabaseClient, user: TestUser): Promise<Device> {
  const db = await memoryDriver().open(`archive-${randomUUID()}`);
  await migrateLocalSchema(db);
  const transport = supabaseTransport(client, { clientVersion: '0.0.0' });
  const runner = new SyncRunner(new PushEngine({ db, transport, backoffMs: () => 0 }), new PullEngine({ db, transport }));
  await runner.run();
  return { db, ctx: { db, userId: user.id, timeZone: () => 'Asia/Kolkata' }, sync: () => runner.run().then(() => undefined) };
}

const CONTACT_TABLES = ['contacts', 'contact_pools', 'contact_phones', 'contact_tags', 'timeline_entries', 'reminders'];

async function rowsOf(db: LocalDb, contactId: string): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const t of CONTACT_TABLES) {
    const col = t === 'contacts' ? 'id' : 'contact_id';
    const [r] = await db.query<{ n: number }>(`SELECT count(*) AS n FROM ${t} WHERE ${col} = ?`, [contactId]);
    out[t] = r!.n;
  }
  return out;
}

describe('archive, restore and purge against the backend', () => {
  let w: World;
  let dev: Record<Who, Device>;
  beforeAll(async () => {
    w = await world();
    const all = await Promise.all((['owner', 'admin', 'editor', 'viewer'] as const).map((k) => device(w.clients[k], w.users[k])));
    dev = { owner: all[0]!, admin: all[1]!, editor: all[2]!, viewer: all[3]! };
  });

  it('archives and restores through sync, showing each account what it may do', async () => {
    const id = await createContact(dev.editor.ctx, { poolId: w.students, fullName: 'Asha Rao', phones: [{ value: '+91 98450 70001' }] });
    await setContactArchived(dev.editor.ctx, id, true);
    const queued = await loadArchive(dev.editor.db, w.org, w.users.editor.id);
    expect(queued.contacts.map((c) => [c.fullName, c.archivedAt, c.canRestore, c.canPurge])).toEqual([['Asha Rao', null, true, false]]);
    await dev.editor.sync();

    const synced = (await loadArchive(dev.editor.db, w.org, w.users.editor.id)).contacts.find((c) => c.id === id)!;
    expect(synced.archivedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(synced.pools.map((p) => p.name)).toEqual(['Students']);

    await Promise.all([dev.owner.sync(), dev.admin.sync(), dev.viewer.sync()]);
    const asOwner = (await loadArchive(dev.owner.db, w.org, w.users.owner.id)).contacts.find((c) => c.id === id)!;
    expect([asOwner.canRestore, asOwner.canPurge]).toEqual([true, true]);
    const asAdmin = (await loadArchive(dev.admin.db, w.org, w.users.admin.id)).contacts.find((c) => c.id === id)!;
    expect([asAdmin.canRestore, asAdmin.canPurge]).toEqual([true, false]);
    const asViewer = (await loadArchive(dev.viewer.db, w.org, w.users.viewer.id)).contacts.find((c) => c.id === id)!;
    expect([asViewer.canRestore, asViewer.canPurge]).toEqual([false, false]);
    expect(await loadArchiveState(dev.viewer.db, id, w.users.viewer.id)).toMatchObject({ archived: true, canRestore: false, canPurge: false });

    await setContactArchived(dev.owner.ctx, id, false);
    await dev.owner.sync();
    await dev.editor.sync();
    expect((await loadArchive(dev.editor.db, w.org, w.users.editor.id)).contacts.some((c) => c.id === id)).toBe(false);
    expect(await loadArchiveState(dev.editor.db, id, w.users.editor.id)).toMatchObject({ archived: false, archivedAt: null, canArchive: true });
  });

  it('lets only the org owner purge, only when archived, and removes the contact with its timeline and reminders from every device', async () => {
    const id = await createContact(dev.editor.ctx, {
      poolId: w.students,
      fullName: 'Erase Me',
      phones: [{ value: '+91 98450 70002' }],
      tags: ['vip'],
    });
    await addNote(dev.editor.ctx, id, { body: 'Called about fees' });
    await createReminder(dev.editor.ctx, { contactId: id, title: 'Follow up', dueDate: '2026-11-01', visibility: 'shared' });
    await dev.editor.sync();
    await Promise.all([dev.owner.sync(), dev.viewer.sync()]);

    const owner = supabaseAdmin(w.clients.owner);
    await expect(owner.purgeContact(id)).rejects.toEqual(new AdminError('contact_not_archived'));

    await setContactArchived(dev.editor.ctx, id, true);
    await dev.editor.sync();
    await expect(supabaseAdmin(w.clients.admin).purgeContact(id)).rejects.toEqual(new AdminError('contact_not_found'));
    await expect(supabaseAdmin(w.clients.editor).purgeContact(id)).rejects.toEqual(new AdminError('contact_not_found'));

    await dev.viewer.sync();
    expect((await rowsOf(dev.viewer.db, id)).timeline_entries).toBeGreaterThan(0);
    await owner.purgeContact(id);
    await Promise.all([dev.owner.sync(), dev.editor.sync(), dev.viewer.sync()]);
    const none = Object.fromEntries(CONTACT_TABLES.map((t) => [t, 0]));
    for (const d of [dev.owner, dev.editor, dev.viewer]) {
      expect(await rowsOf(d.db, id)).toEqual(none);
      expect(await loadArchiveState(d.db, id, d.ctx.userId)).toBeNull();
    }
    await expect(owner.purgeContact(id)).rejects.toEqual(new AdminError('contact_not_found'));
  });

  it('keeps the contacts of an archived pool reachable through its archive view', async () => {
    const only = await createContact(dev.editor.ctx, { poolId: w.alumni, fullName: 'Only Alumni' });
    const both = await createContact(dev.editor.ctx, { poolId: w.students, fullName: 'Both Pools' });
    await dev.editor.sync();
    must(await w.clients.editor.rpc('add_contact_to_pool', { p_contact_id: both, p_pool_id: w.alumni }));
    await supabaseAdmin(w.clients.owner).setPoolArchived(w.alumni, true);
    await dev.viewer.sync();

    const list = await loadArchive(dev.viewer.db, w.org, w.users.viewer.id);
    expect(list.managePools).toBe(false);
    expect(list.pools.map((p) => [p.name, p.contacts])).toEqual([['Alumni', 2]]);
    const view = await loadArchivedPool(dev.viewer.db, w.alumni, w.users.viewer.id);
    expect(view?.pool.archived).toBe(true);
    expect(view?.contacts.map((c) => [c.id, c.fullName, c.onlyArchived])).toEqual([
      [both, 'Both Pools', false],
      [only, 'Only Alumni', true],
    ]);
    await dev.owner.sync();
    expect((await loadArchive(dev.owner.db, w.org, w.users.owner.id)).managePools).toBe(true);
  });
});
