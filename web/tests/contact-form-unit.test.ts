import { beforeEach, describe, expect, it } from 'vitest';
import {
  addTags,
  draftToEdit,
  draftToNewContact,
  emptyDraft,
  isEmptyEdit,
  loadContactDraft,
  loadFormSchema,
  newChannel,
  visibleFields,
  type ContactDraft,
  type FormSchema,
} from '@/contacts';
import type { LocalDb } from '@/db/local';
import { memoryDriver } from '@/db/local/memory';
import { localTable, migrateLocalSchema, upsertStatement, type ServerRow } from '@/db/schema';
import { createContact, editContact, type MutationContext } from '@/mutations';

const ORG = '00000000-0000-4000-8000-000000000001';
const ORG2 = '00000000-0000-4000-8000-000000000002';
const ME = '00000000-0000-4000-8000-0000000000e1';
const P_EDIT = '00000000-0000-4000-8000-0000000000a1';
const P_VIEW = '00000000-0000-4000-8000-0000000000a2';
const P_ARCH = '00000000-0000-4000-8000-0000000000a3';
const P_ADMIN = '00000000-0000-4000-8000-0000000000a4';
const P_OTHER = '00000000-0000-4000-8000-0000000000a5';
const C = '00000000-0000-4000-8000-0000000000c1';
const LEVEL = '00000000-0000-4000-8000-0000000000b1';
const F = {
  city: 'f-city',
  course: 'f-course',
  skills: 'f-skills',
  scholar: 'f-scholar',
  fee: 'f-fee',
  shop: 'f-shop',
  loose: 'f-loose',
  gone: 'f-gone',
  other: 'f-other',
};
const G_STUDENT = 'g-student';
const G_VENDOR = 'g-vendor';
const T = '2026-10-01T09:00:00+00:00';

let db: LocalDb;
let ctx: MutationContext;
let seq = 0;

async function put(table: string, row: ServerRow) {
  const s = upsertStatement(localTable(table)!, row);
  await db.run(s.sql, s.params);
}

beforeEach(async () => {
  db = await memoryDriver().open(`contact-form-unit-${++seq}`);
  await migrateLocalSchema(db);
  ctx = { db, userId: ME };
  for (const [id, org, archived, role] of [
    [P_EDIT, ORG, false, 'editor'],
    [P_VIEW, ORG, false, 'viewer'],
    [P_ARCH, ORG, true, 'editor'],
    [P_ADMIN, ORG, false, 'admin'],
    [P_OTHER, ORG2, false, 'editor'],
  ] as const) {
    await put('pools', { id, org_id: org, name: `pool ${id.slice(-2)}`, description: '', color: '', archived, created_at: T });
    await db.run('INSERT INTO my_pool_roles (pool_id, org_id, role, implicit) VALUES (?, ?, ?, 0)', [id, org, role]);
  }
  await put('levels', { id: LEVEL, org_id: ORG, name: 'Lead', position: 0, created_at: T });
  const fields: [string, string, string, number, boolean, string?][] = [
    [F.city, 'City', 'text', 0, false],
    [F.course, 'Course', 'select', 1, false],
    [F.skills, 'Skills', 'multi_select', 2, false],
    [F.scholar, 'Scholarship', 'boolean', 3, false],
    [F.fee, 'Fee', 'number', 4, false],
    [F.shop, 'Shop name', 'text', 5, false],
    [F.loose, 'Loose notes', 'text', 6, false],
    [F.gone, 'Old city', 'text', 7, true],
    [F.other, 'City', 'text', 0, false, ORG2],
  ];
  for (const [id, name, type, position, archived, org] of fields) {
    await put('field_definitions', { id, org_id: org ?? ORG, name, type, archived, position, created_at: T });
  }
  for (const [id, field, label, archived, position] of [
    ['o-bsc', F.course, 'BSc', false, 0],
    ['o-ba', F.course, 'BA', true, 1],
    ['o-js', F.skills, 'JavaScript', false, 0],
    ['o-sql', F.skills, 'SQL', false, 1],
    ['o-cobol', F.skills, 'COBOL', true, 2],
  ] as const) {
    await put('field_options', { id, field_id: field, org_id: ORG, label, archived, position });
  }
  await put('field_groups', { id: G_VENDOR, org_id: ORG, name: 'Vendor', created_at: T });
  await put('field_groups', { id: G_STUDENT, org_id: ORG, name: 'Student', created_at: T });
  for (const [group, field] of [
    [G_STUDENT, F.city],
    [G_STUDENT, F.course],
    [G_STUDENT, F.skills],
    [G_STUDENT, F.scholar],
    [G_STUDENT, F.gone],
    [G_VENDOR, F.city],
    [G_VENDOR, F.shop],
    [G_VENDOR, F.fee],
  ]) {
    await put('field_group_members', { group_id: group, field_id: field, org_id: ORG });
  }
});

const names = (schema: FormSchema, opts: { groups?: string[]; search?: string; values?: ContactDraft['fields'] }) =>
  visibleFields(schema, { groups: opts.groups ?? [], search: opts.search ?? '', values: opts.values ?? {} }).map((f) => f.name);

describe('form schema', () => {
  it('has the org live fields in order with options, groups by name, levels and the pools this account creates in', async () => {
    const schema = await loadFormSchema(db, ORG);
    expect(schema.fields.map((f) => f.name)).toEqual(['City', 'Course', 'Skills', 'Scholarship', 'Fee', 'Shop name', 'Loose notes']);
    expect(schema.fields.find((f) => f.id === F.skills)!.options).toEqual([
      { id: 'o-js', label: 'JavaScript', archived: false },
      { id: 'o-sql', label: 'SQL', archived: false },
      { id: 'o-cobol', label: 'COBOL', archived: true },
    ]);
    // Archived fields are not offered, even through a group.
    expect(schema.groups).toEqual([
      { id: G_STUDENT, name: 'Student', fieldIds: [F.city, F.course, F.skills, F.scholar] },
      { id: G_VENDOR, name: 'Vendor', fieldIds: [F.city, F.shop, F.fee] },
    ]);
    expect(schema.levels).toEqual([{ id: LEVEL, name: 'Lead' }]);
    expect(schema.pools.map((p) => p.id)).toEqual([P_EDIT, P_ADMIN]);
  });
});

describe('visible fields (§4.3)', () => {
  it('shows the union of the chosen groups once each, in field order; none chosen shows none', async () => {
    const schema = await loadFormSchema(db, ORG);
    expect(names(schema, {})).toEqual([]);
    expect(names(schema, { groups: [G_STUDENT] })).toEqual(['City', 'Course', 'Skills', 'Scholarship']);
    expect(names(schema, { groups: [G_VENDOR, G_STUDENT] })).toEqual(['City', 'Course', 'Skills', 'Scholarship', 'Fee', 'Shop name']);
    expect(names(schema, { groups: ['deleted-group'] })).toEqual([]);
  });

  it('search covers every live custom field whatever the chips', async () => {
    const schema = await loadFormSchema(db, ORG);
    expect(names(schema, { groups: [G_STUDENT], search: ' NOTES ' })).toEqual(['Loose notes']);
    expect(names(schema, { search: 'city' })).toEqual(['City']);
    expect(names(schema, { search: 'zzz' })).toEqual([]);
  });

  it('keeps any field holding a value visible; off flags and empty values do not count', async () => {
    const schema = await loadFormSchema(db, ORG);
    expect(names(schema, { values: { [F.loose]: 'x', [F.scholar]: false, [F.skills]: [], [F.city]: ' ', [F.fee]: 0 } })).toEqual([
      'Fee',
      'Loose notes',
    ]);
  });

  it('shows every field when the org has no groups', async () => {
    await db.run('DELETE FROM field_groups');
    const schema = await loadFormSchema(db, ORG);
    expect(names(schema, {})).toHaveLength(7);
  });
});

describe('drafts', () => {
  it('a new contact takes only filled values; empty phone and email rows are dropped', async () => {
    const schema = await loadFormSchema(db, ORG);
    const phone = { ...newChannel(), value: ' +91 98450 12345 ', label: ' mobile ' };
    const draft: ContactDraft = {
      ...emptyDraft(P_EDIT),
      fullName: ' Meera ',
      levelId: LEVEL,
      phones: [phone, newChannel()],
      emails: [{ ...newChannel(), value: '  ' }],
      tags: ['vip'],
      fields: { [F.city]: ' Pune ', [F.skills]: ['o-sql'], [F.scholar]: false, [F.fee]: 0, [F.shop]: '' },
    };
    const input = draftToNewContact(schema, draft, C);
    expect(input).toEqual({
      id: C,
      poolId: P_EDIT,
      fullName: 'Meera',
      address: '',
      levelId: LEVEL,
      phones: [{ id: phone.key, value: '+91 98450 12345', label: 'mobile' }],
      emails: [],
      tags: ['vip'],
      fields: [
        { fieldId: F.city, value: 'Pune' },
        { fieldId: F.skills, value: ['o-sql'] },
        { fieldId: F.fee, value: 0 },
      ],
    });
    await createContact(ctx, input);
    const loaded = await loadContactDraft(db, C);
    expect(loaded).toMatchObject({ id: C, orgId: ORG, archived: false, photoPath: null });
    expect(loaded!.draft).toEqual({
      fullName: 'Meera',
      address: '',
      levelId: LEVEL,
      poolId: null,
      phones: [{ key: phone.key, id: phone.key, value: '+91 98450 12345', label: 'mobile' }],
      emails: [],
      tags: ['vip'],
      fields: { [F.city]: 'Pune', [F.skills]: ['o-sql'], [F.fee]: 0 },
    });
    expect(await loadContactDraft(db, 'missing')).toBeNull();
  });

  it('an edit sends only what changed; an edited phone is removed and added again', async () => {
    const schema = await loadFormSchema(db, ORG);
    await createContact(ctx, {
      id: C,
      poolId: P_EDIT,
      fullName: 'Asha',
      address: 'Old',
      phones: [
        { id: 'p1', value: '111', label: '' },
        { id: 'p2', value: '222', label: 'home' },
      ],
      emails: [{ id: 'e1', value: 'a@b.c', label: '' }],
      tags: ['a', 'b'],
      fields: [
        { fieldId: F.city, value: 'Pune' },
        { fieldId: F.skills, value: ['o-js', 'o-sql'] },
      ],
    });
    // A value stored with an option archived later.
    await db.run(`UPDATE contact_field_values SET value = '["o-js","o-cobol"]' WHERE field_id = ?`, [F.skills]);
    await put('contact_field_values', { contact_id: C, field_id: F.course, org_id: ORG, value: 'o-ba', updated_at: T });
    const before = (await loadContactDraft(db, C))!.draft;
    expect(isEmptyEdit(draftToEdit(schema, before, before))).toBe(true);
    // Untouched archived options stay as stored; reordered or padded values are no change.
    const same = { ...before, fullName: ' Asha ', fields: { ...before.fields, [F.skills]: ['o-cobol', 'o-js'], [F.city]: 'Pune ' } };
    expect(draftToEdit(schema, before, same)).toEqual({});

    const p3 = { ...newChannel(), value: '333', label: '' };
    const after: ContactDraft = {
      ...before,
      fullName: 'Asha Rao',
      levelId: LEVEL,
      phones: [{ ...before.phones[0]!, value: '1111' }, before.phones[1]!, p3, newChannel()],
      emails: [],
      tags: ['b', 'c'],
      fields: { ...before.fields, [F.city]: '', [F.skills]: ['o-js', 'o-cobol', 'o-sql'], [F.fee]: 5 },
    };
    const edit = draftToEdit(schema, before, after);
    const readded = edit.addPhones![0]!.id;
    expect(readded).not.toBe('p1');
    expect(edit).toEqual({
      fullName: 'Asha Rao',
      levelId: LEVEL,
      removePhones: ['p1'],
      addPhones: [
        { id: readded, value: '1111', label: '' },
        { id: p3.key, value: '333', label: '' },
      ],
      removeEmails: ['e1'],
      removeTags: ['a'],
      addTags: ['c'],
      // A changed multi-select can only keep live options (the server refuses archived ones).
      fields: [
        { fieldId: F.city, value: null },
        { fieldId: F.skills, value: ['o-js', 'o-sql'] },
        { fieldId: F.fee, value: 5 },
      ],
    });
    await editContact(ctx, C, edit);
    const saved = (await loadContactDraft(db, C))!.draft;
    expect(saved.phones.map((p) => p.value)).toEqual(['222', '1111', '333']);
    expect(saved.fields).toEqual({ [F.course]: 'o-ba', [F.skills]: ['o-js', 'o-sql'], [F.fee]: 5 });
  });

  it('splits typed tags on commas, trimmed and once each', () => {
    expect(addTags(['a'], ' b, a ,, c ')).toEqual(['a', 'b', 'c']);
    expect(addTags([], '  ')).toEqual([]);
  });
});
