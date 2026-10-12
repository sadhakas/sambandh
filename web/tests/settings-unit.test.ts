import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  AdminError,
  adminError,
  countryChoices,
  labelTaken,
  loadField,
  loadFields,
  loadGroups,
  loadLevelList,
  loadOrgProfile,
  moveInOrder,
  parseOptionLabels,
  supabaseAdmin,
} from '@/admin';
import type { LocalDb } from '@/db/local';
import { memoryDriver } from '@/db/local/memory';
import { migrateLocalSchema } from '@/db/schema';
import { adminErrorText } from '@/runtime';

const ME = 'a0000000-0000-4000-8000-000000000001';
const MEMBER = 'a0000000-0000-4000-8000-000000000004';
const ORG = '01000000-0000-4000-8000-000000000001';
const ORG2 = '02000000-0000-4000-8000-000000000002';
const F_CLASS = 'f1000000-0000-4000-8000-000000000001';
const F_SUBJECTS = 'f2000000-0000-4000-8000-000000000002';
const F_OLD = 'f3000000-0000-4000-8000-000000000003';
const F_OTHER = 'f4000000-0000-4000-8000-000000000004';
const O1 = 'o1000000-0000-4000-8000-000000000001';
const O2 = 'o2000000-0000-4000-8000-000000000002';
const G1 = 'g1000000-0000-4000-8000-000000000001';
const G2 = 'g2000000-0000-4000-8000-000000000002';
const L1 = 'l1000000-0000-4000-8000-000000000001';
const L2 = 'l2000000-0000-4000-8000-000000000002';
const L3 = 'l3000000-0000-4000-8000-000000000003';

let n = 0;
async function freshDb(): Promise<LocalDb> {
  const db = await memoryDriver().open(`settings-unit-${n++}`);
  await migrateLocalSchema(db);
  return db;
}

/** ORG: ME is admin, MEMBER a member; fields Class (select), Subjects (multi), Old (archived); groups; levels with contacts. */
async function seed(db: LocalDb): Promise<void> {
  await db.batch([
    { sql: "INSERT INTO orgs (id, name, created_at) VALUES (?, 'Seva', 'x'), (?, 'Other', 'x')", params: [ORG, ORG2] },
    {
      sql: `INSERT INTO org_members (org_id, user_id, role, created_at, email) VALUES
        (?, ?, 'admin', 'x', 'me@example.test'), (?, ?, 'member', 'x', 'm@example.test')`,
      params: [ORG, ME, ORG, MEMBER],
    },
    {
      sql: `INSERT INTO field_definitions (id, org_id, name, type, archived, position, created_at) VALUES
        (?, ?, 'Subjects', 'multi_select', 0, 1, 'x'), (?, ?, 'Class', 'select', 0, 0, 'x'),
        (?, ?, 'Old', 'text', 1, 2, 'x'), (?, ?, 'Elsewhere', 'text', 0, 0, 'x')`,
      params: [F_SUBJECTS, ORG, F_CLASS, ORG, F_OLD, ORG, F_OTHER, ORG2],
    },
    {
      sql: `INSERT INTO field_options (id, field_id, org_id, label, archived, position) VALUES
        (?, ?, ?, 'Ten', 1, 1), (?, ?, ?, 'Nine', 0, 0)`,
      params: [O2, F_CLASS, ORG, O1, F_CLASS, ORG],
    },
    { sql: "INSERT INTO field_groups (id, org_id, name, created_at) VALUES (?, ?, 'Student', 'x'), (?, ?, 'Alumni', 'x')", params: [G1, ORG, G2, ORG] },
    {
      sql: 'INSERT INTO field_group_members (group_id, field_id, org_id) VALUES (?, ?, ?), (?, ?, ?), (?, ?, ?)',
      params: [G1, F_SUBJECTS, ORG, G1, F_CLASS, ORG, G2, F_OLD, ORG],
    },
    {
      sql: "INSERT INTO levels (id, org_id, name, position, created_at) VALUES (?, ?, 'Lead', 0, 'x'), (?, ?, 'Won', 2, 'x'), (?, ?, 'Met', 1, 'x')",
      params: [L1, ORG, L2, ORG, L3, ORG],
    },
    {
      sql: `INSERT INTO contacts (id, org_id, full_name, address, source, level_id, archived) VALUES
        ('c1', ?, 'Asha', '', 'manual', ?, 0), ('c2', ?, 'Bala', '', 'manual', ?, 1), ('c3', ?, 'Chitra', '', 'manual', ?, 0)`,
      params: [ORG, L1, ORG, L1, ORG, L3],
    },
  ]);
}

function fakeClient(answers: Record<string, { error: { message: string; code: string } }> = {}) {
  const rpc = vi.fn(async (fn: string) => ({ data: null, error: answers[fn]?.error ?? null }));
  return { client: { rpc } as unknown as SupabaseClient, rpc };
}

describe('field, group and level calls', () => {
  it('calls each function with its arguments, trimming names', async () => {
    const { client, rpc } = fakeClient();
    const api = supabaseAdmin(client);
    await api.createField({ id: F_CLASS, orgId: ORG, name: ' Class ', type: 'select', options: [{ id: O1, label: ' Nine ' }] });
    await api.createField({ id: F_OLD, orgId: ORG, name: 'Old', type: 'text', options: [{ id: O2, label: 'ignored' }] });
    await api.renameField(F_CLASS, 'Grade');
    await api.setFieldArchived(F_CLASS, true);
    await api.saveOption({ id: O1, fieldId: F_CLASS, label: 'IX', archived: false });
    await api.createGroup(G1, ORG, 'Student');
    await api.renameGroup(G1, 'Pupil');
    await api.setGroupFields(G1, [F_CLASS, F_SUBJECTS]);
    await api.deleteGroup(G1);
    await api.createLevel(L1, ORG, 'Lead');
    await api.renameLevel(L1, 'Prospect');
    await api.reorderLevels(ORG, [L2, L1]);
    await api.deleteLevel(L1, { moveTo: L2, clear: true });
    await api.deleteLevel(L2, { moveTo: null, clear: true });
    expect(rpc.mock.calls).toEqual([
      ['create_field', { p_id: F_CLASS, p_org_id: ORG, p_name: 'Class', p_type: 'select', p_options: [{ id: O1, label: 'Nine' }] }],
      ['create_field', { p_id: F_OLD, p_org_id: ORG, p_name: 'Old', p_type: 'text', p_options: [] }],
      ['update_field', { p_field_id: F_CLASS, p_name: 'Grade' }],
      ['set_field_archived', { p_field_id: F_CLASS, p_archived: true }],
      ['upsert_field_option', { p_id: O1, p_field_id: F_CLASS, p_label: 'IX', p_archived: false }],
      ['create_field_group', { p_id: G1, p_org_id: ORG, p_name: 'Student' }],
      ['update_field_group', { p_group_id: G1, p_name: 'Pupil' }],
      ['set_field_group_members', { p_group_id: G1, p_field_ids: [F_CLASS, F_SUBJECTS] }],
      ['delete_field_group', { p_group_id: G1 }],
      ['create_level', { p_id: L1, p_org_id: ORG, p_name: 'Lead' }],
      ['update_level', { p_level_id: L1, p_name: 'Prospect' }],
      ['reorder_levels', { p_org_id: ORG, p_level_ids: [L2, L1] }],
      ['delete_level', { p_level_id: L1, p_move_to: L2, p_clear: false }],
      ['delete_level', { p_level_id: L2, p_move_to: null, p_clear: true }],
    ]);
  });

  it('refuses blank names and option labels before calling the server', async () => {
    const { client, rpc } = fakeClient();
    const api = supabaseAdmin(client);
    const blank = new AdminError('invalid_name');
    await expect(api.createField({ id: F_CLASS, orgId: ORG, name: ' ', type: 'text', options: [] })).rejects.toEqual(blank);
    await expect(api.createField({ id: F_CLASS, orgId: ORG, name: 'Class', type: 'select', options: [{ id: O1, label: '' }] })).rejects.toEqual(blank);
    await expect(api.saveOption({ id: O1, fieldId: F_CLASS, label: '  ', archived: false })).rejects.toEqual(blank);
    await expect(api.renameGroup(G1, '')).rejects.toEqual(blank);
    await expect(api.createLevel(L1, ORG, '\t')).rejects.toEqual(blank);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('maps the field and level refusals and explains them', () => {
    const cases: [string, string, string][] = [
      ['invalid_options', '22023', 'invalid_options'],
      ['unknown_field', '22023', 'unknown_field'],
      ['invalid_order', '22023', 'invalid_order'],
      ['invalid_target_level', '22023', 'invalid_target_level'],
      ['level_in_use', '23503', 'level_in_use'],
      ['new row for relation "levels" violates check constraint "levels_name_check"', '23514', 'invalid_name'],
      ['new row for relation "field_options" violates check constraint "field_options_label_check"', '23514', 'invalid_name'],
      ['new row for relation "field_groups" violates check constraint "field_groups_name_check"', '23514', 'invalid_name'],
      ['new row for relation "field_definitions" violates check constraint "field_definitions_name_check"', '23514', 'invalid_name'],
    ];
    for (const [message, code, expected] of cases) expect(adminError({ message, code }).code).toBe(expected);
    expect(adminErrorText('Deleting the level', new AdminError('level_in_use'))).toBe(
      'Deleting the level failed: contacts still have this level, choose where to move them or clear it.',
    );
    expect(adminErrorText('Moving the level', new AdminError('invalid_order'))).toBe(
      'Moving the level failed: the levels changed meanwhile, try again.',
    );
  });
});

describe('settings loaders', () => {
  it('lists live fields in order then archived ones, with all options in order and group names', async () => {
    const db = await freshDb();
    await seed(db);
    const list = await loadFields(db, ORG, ME);
    expect(list.manage).toBe(true);
    expect(list.fields.map((f) => [f.name, f.type, f.archived, f.groups])).toEqual([
      ['Class', 'select', false, ['Student']],
      ['Subjects', 'multi_select', false, ['Student']],
      ['Old', 'text', true, ['Alumni']],
    ]);
    expect(list.fields[0]!.options).toEqual([
      { id: O1, label: 'Nine', archived: false },
      { id: O2, label: 'Ten', archived: true },
    ]);
    expect((await loadFields(db, ORG, MEMBER)).manage).toBe(false);
  });

  it('loads one field by id, null when it is not on the device', async () => {
    const db = await freshDb();
    await seed(db);
    expect((await loadField(db, F_OLD, ME))?.field.name).toBe('Old');
    expect((await loadField(db, F_OTHER, ME))?.manage).toBe(false);
    expect(await loadField(db, 'missing', ME)).toBeNull();
  });

  it('lists groups by name with their fields in field order and every field to choose from', async () => {
    const db = await freshDb();
    await seed(db);
    const list = await loadGroups(db, ORG, MEMBER);
    expect(list.manage).toBe(false);
    expect(list.groups).toEqual([
      { id: G2, name: 'Alumni', fieldIds: [F_OLD] },
      { id: G1, name: 'Student', fieldIds: [F_CLASS, F_SUBJECTS] },
    ]);
    expect(list.fields.map((f) => [f.name, f.archived])).toEqual([
      ['Class', false],
      ['Subjects', false],
      ['Old', true],
    ]);
  });

  it('lists levels in the org order with the contacts at each, archived ones included', async () => {
    const db = await freshDb();
    await seed(db);
    expect(await loadLevelList(db, ORG, ME)).toEqual({
      manage: true,
      levels: [
        { id: L1, name: 'Lead', contacts: 2 },
        { id: L3, name: 'Met', contacts: 1 },
        { id: L2, name: 'Won', contacts: 0 },
      ],
    });
  });
});

describe('settings helpers', () => {
  it('reads option labels one per line, dropping blanks and repeats in any case', () => {
    expect(parseOptionLabels(' Nine \n\nTen\r\nnine\n  ')).toEqual(['Nine', 'Ten']);
    expect(parseOptionLabels('')).toEqual([]);
  });

  it('finds a label already used by another option', () => {
    const options = [
      { id: O1, label: 'Nine', archived: false },
      { id: O2, label: 'Ten', archived: true },
    ];
    expect(labelTaken(options, ' nine ')).toBe(true);
    expect(labelTaken(options, 'TEN')).toBe(true);
    expect(labelTaken(options, 'Nine', O1)).toBe(false);
    expect(labelTaken(options, 'Eleven')).toBe(false);
  });

  it('moves a level up or down, unchanged at the ends', () => {
    expect(moveInOrder([L1, L2, L3], L2, -1)).toEqual([L2, L1, L3]);
    expect(moveInOrder([L1, L2, L3], L2, 1)).toEqual([L1, L3, L2]);
    expect(moveInOrder([L1, L2, L3], L1, -1)).toEqual([L1, L2, L3]);
    expect(moveInOrder([L1, L2, L3], L3, 1)).toEqual([L1, L2, L3]);
  });
});

describe('org profile in Settings (§3.8 default country)', () => {
  it('reads the org name, default country and the account\'s role; only owners and admins change the country', async () => {
    const db = await freshDb();
    await seed(db);
    await db.run("UPDATE orgs SET default_country = 'IN' WHERE id = ?", [ORG]);
    expect(await loadOrgProfile(db, ORG, ME)).toEqual({ id: ORG, name: 'Seva', country: 'IN', role: 'admin', manage: true });
    expect(await loadOrgProfile(db, ORG, MEMBER)).toEqual({ id: ORG, name: 'Seva', country: 'IN', role: 'member', manage: false });
    expect(await loadOrgProfile(db, ORG2, ME)).toEqual({ id: ORG2, name: 'Other', country: null, role: null, manage: false });
    expect(await loadOrgProfile(db, 'missing', ME)).toBeNull();
  });

  it('offers every country the server normalises, by name, with its calling code', () => {
    const choices = countryChoices('en');
    expect(choices).toHaveLength(45);
    expect(choices).toContainEqual({ iso: 'IN', label: 'India (+91)' });
    expect(choices).toContainEqual({ iso: 'GB', label: 'United Kingdom (+44)' });
    const labels = choices.map((c) => c.label);
    expect(labels).toEqual([...labels].sort((a, b) => a.localeCompare(b, 'en')));
  });

  it('sets and clears the default country through set_org_default_country, upper-cased', async () => {
    const { client, rpc } = fakeClient();
    const api = supabaseAdmin(client);
    await api.setDefaultCountry(ORG, 'in');
    await api.setDefaultCountry(ORG, null);
    expect(rpc.mock.calls).toEqual([
      ['set_org_default_country', { p_org_id: ORG, p_country: 'IN' }],
      ['set_org_default_country', { p_org_id: ORG, p_country: null }],
    ]);
    expect(adminError({ message: 'invalid_country', code: '22023' }).code).toBe('invalid_country');
    expect(adminErrorText('Saving the country', new AdminError('invalid_country'))).toBe(
      'Saving the country failed: this country is not supported for phone numbers.',
    );
  });
});
