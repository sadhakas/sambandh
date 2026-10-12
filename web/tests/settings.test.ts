import type { SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { adminClient, clientFor, createUser, type TestUser } from '../../tests/helpers/clients';
import { AdminError, loadFields, loadGroups, loadLevelList, loadOrgProfile, moveInOrder, supabaseAdmin, type AdminApi } from '@/admin';
import { memoryDriver } from '@/db/local/memory';
import { migrateLocalSchema } from '@/db/schema';
import { PullEngine, supabaseTransport } from '@/sync';

function must<T extends { error: { message: string } | null }>(r: T): T {
  if (r.error) throw new Error(r.error.message);
  return r;
}

type Who = 'owner' | 'admin' | 'member';

interface World {
  org: string;
  pool: string;
  users: Record<Who, TestUser>;
  clients: Record<Who, SupabaseClient>;
  api: Record<Who, AdminApi>;
}

/** One org with an owner, an org admin and a plain member who is editor of the only pool. */
async function world(): Promise<World> {
  const service = adminClient();
  const [owner, admin, member] = await Promise.all([createUser('set-owner'), createUser('set-admin'), createUser('set-member')]);
  const org = (must(await service.from('orgs').insert({ name: `Settings ${randomUUID().slice(0, 8)}` }).select('id').single()).data as {
    id: string;
  }).id;
  must(
    await service.from('org_members').insert([
      { org_id: org, user_id: owner.id, role: 'owner' },
      { org_id: org, user_id: admin.id, role: 'admin' },
      { org_id: org, user_id: member.id, role: 'member' },
    ]),
  );
  const users = { owner, admin, member };
  const entries = await Promise.all(Object.entries(users).map(async ([k, u]) => [k, await clientFor(u)] as const));
  const clients = Object.fromEntries(entries) as World['clients'];
  const api = Object.fromEntries(entries.map(([k, c]) => [k, supabaseAdmin(c)])) as World['api'];
  const pool = randomUUID();
  await api.owner.createPool({ id: pool, orgId: org, name: 'Students', description: '', color: '#ff0000' });
  await api.owner.setPoolMember(pool, member.id, 'editor');
  return { org, pool, users, clients, api };
}

async function device(client: SupabaseClient) {
  const db = await memoryDriver().open(`settings-${randomUUID()}`);
  await migrateLocalSchema(db);
  const pull = new PullEngine({ db, transport: supabaseTransport(client, { clientVersion: '0.0.0' }) });
  return { db, pull };
}

describe('fields, groups and levels admin against the backend', () => {
  let w: World;
  beforeAll(async () => {
    w = await world();
  });

  it('an org admin creates a select field; renaming and archiving an option keeps its id and the stored value (§4.1)', async () => {
    const field = randomUUID();
    const [nine, ten] = [randomUUID(), randomUUID()];
    await w.api.admin.createField({
      id: field,
      orgId: w.org,
      name: 'Class',
      type: 'select',
      options: [
        { id: nine, label: 'Nine' },
        { id: ten, label: 'Ten' },
      ],
    });
    const contact = randomUUID();
    must(await w.clients.member.rpc('create_contact', { p_id: contact, p_pool_id: w.pool, p_full_name: 'Asha' }));
    must(await w.clients.member.rpc('set_contact_field_value', { p_contact_id: contact, p_field_id: field, p_value: nine }));

    await w.api.admin.saveOption({ id: nine, fieldId: field, label: 'IX', archived: false });
    await w.api.admin.saveOption({ id: ten, fieldId: field, label: 'Ten', archived: true });
    const eleven = randomUUID();
    await w.api.admin.saveOption({ id: eleven, fieldId: field, label: 'Eleven', archived: false });
    await w.api.admin.renameField(field, 'Grade');

    const memberDevice = await device(w.clients.member);
    await memberDevice.pull.sync();
    const list = await loadFields(memberDevice.db, w.org, w.users.member.id);
    expect(list.manage).toBe(false);
    const grade = list.fields.find((f) => f.id === field)!;
    expect(grade.name).toBe('Grade');
    expect(grade.options).toEqual([
      { id: nine, label: 'IX', archived: false },
      { id: ten, label: 'Ten', archived: true },
      { id: eleven, label: 'Eleven', archived: false },
    ]);
    const [value] = await memberDevice.db.query<{ value: string }>('SELECT value FROM contact_field_values WHERE contact_id = ? AND field_id = ?', [
      contact,
      field,
    ]);
    expect(JSON.parse(value!.value)).toBe(nine);

    await w.api.owner.setFieldArchived(field, true);
    await memberDevice.pull.sync();
    expect((await loadFields(memberDevice.db, w.org, w.users.member.id)).fields.find((f) => f.id === field)!.archived).toBe(true);
    expect((await memberDevice.db.query('SELECT 1 FROM contact_field_values WHERE contact_id = ?', [contact])).length).toBe(1);
    await w.api.owner.setFieldArchived(field, false);
  });

  it('the database refuses field, group and level changes by a plain member, options on a text field and a foreign field', async () => {
    const forbidden = new AdminError('forbidden');
    await expect(w.api.member.createField({ id: randomUUID(), orgId: w.org, name: 'X', type: 'text', options: [] })).rejects.toEqual(forbidden);
    await expect(w.api.member.createGroup(randomUUID(), w.org, 'X')).rejects.toEqual(forbidden);
    await expect(w.api.member.createLevel(randomUUID(), w.org, 'X')).rejects.toEqual(forbidden);
    const text = randomUUID();
    await w.api.admin.createField({ id: text, orgId: w.org, name: 'Notes', type: 'text', options: [] });
    await expect(w.api.member.renameField(text, 'Mine')).rejects.toEqual(forbidden);
    await expect(w.api.admin.saveOption({ id: randomUUID(), fieldId: text, label: 'A', archived: false })).rejects.toEqual(
      new AdminError('invalid_options'),
    );
    const group = randomUUID();
    await w.api.admin.createGroup(group, w.org, 'Student');
    await expect(w.api.admin.setGroupFields(group, [randomUUID()])).rejects.toEqual(new AdminError('unknown_field'));
  });

  it('groups: create, set fields (replacing the set), rename and delete, each seen after a pull (§4.2)', async () => {
    const [a, b] = [randomUUID(), randomUUID()];
    await w.api.admin.createField({ id: a, orgId: w.org, name: 'School', type: 'text', options: [] });
    await w.api.admin.createField({ id: b, orgId: w.org, name: 'Graduated', type: 'boolean', options: [] });
    const group = randomUUID();
    await w.api.owner.createGroup(group, w.org, 'Pupil');
    await w.api.owner.setGroupFields(group, [a, b]);
    const ownerDevice = await device(w.clients.owner);
    await ownerDevice.pull.sync();
    const find = async () => (await loadGroups(ownerDevice.db, w.org, w.users.owner.id)).groups.find((g) => g.id === group);
    expect(await find()).toEqual({ id: group, name: 'Pupil', fieldIds: [a, b] });

    await w.api.owner.setGroupFields(group, [b]);
    await w.api.owner.renameGroup(group, 'Alumni');
    await ownerDevice.pull.sync();
    expect(await find()).toEqual({ id: group, name: 'Alumni', fieldIds: [b] });

    await w.api.owner.deleteGroup(group);
    await ownerDevice.pull.sync();
    expect(await find()).toBeUndefined();
    expect((await loadFields(ownerDevice.db, w.org, w.users.owner.id)).fields.map((f) => f.id)).toEqual(expect.arrayContaining([a, b]));
  });

  it('levels: create, reorder, and delete an in-use level only by moving its contacts or clearing it (§6.6)', async () => {
    const [lead, met, won] = [randomUUID(), randomUUID(), randomUUID()];
    await w.api.admin.createLevel(lead, w.org, 'Lead');
    await w.api.admin.createLevel(met, w.org, 'Met');
    await w.api.admin.createLevel(won, w.org, 'Won');
    const [c1, c2] = [randomUUID(), randomUUID()];
    for (const c of [c1, c2]) {
      must(await w.clients.member.rpc('create_contact', { p_id: c, p_pool_id: w.pool, p_full_name: 'Bala' }));
      must(await w.clients.member.rpc('set_contact_level', { p_contact_id: c, p_level_id: lead }));
    }
    const adminDevice = await device(w.clients.admin);
    await adminDevice.pull.sync();
    const levels = async () => (await loadLevelList(adminDevice.db, w.org, w.users.admin.id)).levels;
    const before = await levels();
    expect(before.map((l) => [l.name, l.contacts])).toEqual([
      ['Lead', 2],
      ['Met', 0],
      ['Won', 0],
    ]);

    const order = moveInOrder(
      before.map((l) => l.id),
      won,
      -1,
    );
    await w.api.admin.reorderLevels(w.org, order);
    await expect(w.api.admin.reorderLevels(w.org, order.slice(1))).rejects.toEqual(new AdminError('invalid_order'));
    await adminDevice.pull.sync();
    expect((await levels()).map((l) => l.name)).toEqual(['Lead', 'Won', 'Met']);

    await expect(w.api.admin.deleteLevel(lead, { moveTo: null, clear: false })).rejects.toEqual(new AdminError('level_in_use'));
    await expect(w.api.admin.deleteLevel(lead, { moveTo: lead, clear: false })).rejects.toEqual(new AdminError('invalid_target_level'));
    await w.api.admin.deleteLevel(lead, { moveTo: met, clear: false });
    await adminDevice.pull.sync();
    expect((await levels()).map((l) => [l.name, l.contacts])).toEqual([
      ['Won', 0],
      ['Met', 2],
    ]);

    await w.api.admin.deleteLevel(met, { moveTo: null, clear: true });
    await w.api.admin.deleteLevel(won, { moveTo: null, clear: false });
    await adminDevice.pull.sync();
    expect(await levels()).toEqual([]);
    const rows = await adminDevice.db.query<{ level_id: string | null }>('SELECT level_id FROM contacts WHERE id IN (?, ?)', [c1, c2]);
    expect(rows).toEqual([{ level_id: null }, { level_id: null }]);
  });

  it('creating a field, group or level again with the same id changes nothing', async () => {
    const [field, group, level] = [randomUUID(), randomUUID(), randomUUID()];
    for (let i = 0; i < 2; i++) {
      await w.api.owner.createField({ id: field, orgId: w.org, name: 'Twice', type: 'text', options: [] });
      await w.api.owner.createGroup(group, w.org, 'Twice');
      await w.api.owner.createLevel(level, w.org, 'Twice');
    }
    const ownerDevice = await device(w.clients.owner);
    await ownerDevice.pull.sync();
    expect((await loadFields(ownerDevice.db, w.org, w.users.owner.id)).fields.filter((f) => f.id === field)).toHaveLength(1);
    expect((await loadGroups(ownerDevice.db, w.org, w.users.owner.id)).groups.filter((g) => g.id === group)).toHaveLength(1);
    expect((await loadLevelList(ownerDevice.db, w.org, w.users.owner.id)).levels.filter((l) => l.id === level)).toHaveLength(1);
  });
});

describe('org default country from Settings against the backend (§3.8)', () => {
  it('an org admin sets and clears it, each device sees it after a pull; a member is refused by the database', async () => {
    const w = await world();
    const memberDevice = await device(w.clients.member);
    await memberDevice.pull.sync();
    expect((await loadOrgProfile(memberDevice.db, w.org, w.users.member.id))?.country).toBeNull();

    await w.api.admin.setDefaultCountry(w.org, 'in');
    await memberDevice.pull.sync();
    expect(await loadOrgProfile(memberDevice.db, w.org, w.users.member.id)).toMatchObject({ country: 'IN', role: 'member', manage: false });

    await expect(w.api.member.setDefaultCountry(w.org, 'GB')).rejects.toEqual(new AdminError('forbidden'));
    await expect(w.api.owner.setDefaultCountry(w.org, 'ZZ')).rejects.toEqual(new AdminError('invalid_country'));
    await w.api.owner.setDefaultCountry(w.org, null);
    await memberDevice.pull.sync();
    expect((await loadOrgProfile(memberDevice.db, w.org, w.users.member.id))?.country).toBeNull();
  });
});
