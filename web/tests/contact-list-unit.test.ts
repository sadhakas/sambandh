import { beforeEach, describe, expect, it } from 'vitest';
import type { LocalDb } from '@/db/local';
import { memoryDriver } from '@/db/local/memory';
import { localTable, migrateLocalSchema, upsertStatement, type ServerRow } from '@/db/schema';
import { visibleRange } from '@/components/virtual';
import {
  activeFilterCount,
  EMPTY_FILTER,
  filterFromParams,
  filterToParams,
  lastContactedText,
  listContacts,
  loadFilterChoices,
  NO_LEVEL,
  type ContactFilter,
} from '@/contacts';
import { addNote, createContact } from '@/mutations';

const ME = '00000000-0000-4000-8000-0000000000e1';
const ORG = '00000000-0000-4000-8000-000000000001';
const OTHER_ORG = '00000000-0000-4000-8000-000000000002';
const P1 = '00000000-0000-4000-8000-0000000000a1';
const P2 = '00000000-0000-4000-8000-0000000000a2';
const P_OTHER = '00000000-0000-4000-8000-0000000000a3';
const T = '2026-10-01T09:00:00+00:00';

const L_LEAD = 'level-lead';
const L_DONOR = 'level-donor';
const F_CITY = 'f-city';
const F_AGE = 'f-age';
const F_JOINED = 'f-joined';
const F_COURSE = 'f-course';
const F_SKILLS = 'f-skills';
const F_SCHOLAR = 'f-scholar';
const F_OLD = 'f-old';
const G_STUDENT = 'g-student';
const G_VENDOR = 'g-vendor';

const driver = memoryDriver();
let db: LocalDb;
let seq = 0;

async function put(table: string, row: ServerRow) {
  const s = upsertStatement(localTable(table)!, row);
  await db.run(s.sql, s.params);
}

async function seedOrg() {
  await put('orgs', { id: ORG, name: 'Org', created_at: T, default_country: 'IN' });
  await put('orgs', { id: OTHER_ORG, name: 'Other', created_at: T, default_country: 'IN' });
  for (const [id, org, name] of [
    [P1, ORG, 'Students'],
    [P2, ORG, 'Parents'],
    [P_OTHER, OTHER_ORG, 'Elsewhere'],
  ] as const) {
    await put('pools', { id, org_id: org, name, description: '', color: '', archived: false, created_at: T });
    await db.run('INSERT INTO my_pool_roles (pool_id, org_id, role, implicit) VALUES (?, ?, ?, 0)', [id, org, 'editor']);
  }
  await put('levels', { id: L_LEAD, org_id: ORG, name: 'Lead', position: 1, created_at: T });
  await put('levels', { id: L_DONOR, org_id: ORG, name: 'Donor', position: 2, created_at: T });
  const fields: [string, string, string, boolean][] = [
    [F_CITY, 'City', 'text', false],
    [F_AGE, 'Age', 'number', false],
    [F_JOINED, 'Joined', 'date', false],
    [F_COURSE, 'Course', 'select', false],
    [F_SKILLS, 'Skills', 'multi_select', false],
    [F_SCHOLAR, 'Scholarship', 'boolean', false],
    [F_OLD, 'Old', 'text', true],
  ];
  for (const [i, [id, name, type, archived]] of fields.entries()) {
    await put('field_definitions', { id, org_id: ORG, name, type, archived, position: i, created_at: T });
  }
  for (const [id, field, label, archived] of [
    ['o-bsc', F_COURSE, 'BSc', false],
    ['o-ma', F_COURSE, 'MA', false],
    ['o-gone', F_COURSE, 'Gone', true],
    ['o-js', F_SKILLS, 'JavaScript', false],
    ['o-sql', F_SKILLS, 'SQL', false],
  ] as const) {
    await put('field_options', { id, field_id: field, org_id: ORG, label, archived, position: 0 });
  }
  await put('field_groups', { id: G_STUDENT, org_id: ORG, name: 'Student', created_at: T });
  await put('field_groups', { id: G_VENDOR, org_id: ORG, name: 'Vendor', created_at: T });
  for (const [g, f] of [
    [G_STUDENT, F_COURSE],
    [G_STUDENT, F_SCHOLAR],
    [G_VENDOR, F_SKILLS],
    [G_VENDOR, F_OLD],
  ]) {
    await put('field_group_members', { group_id: g, field_id: f, org_id: ORG });
  }
}

interface Seed {
  name: string;
  pools?: string[];
  org?: string;
  level?: string;
  archived?: boolean;
  phones?: string[];
  tags?: string[];
  fields?: Record<string, unknown>;
  /** [kind, occurred_at, deleted] */
  timeline?: [string, string, boolean?][];
}

async function contact(s: Seed): Promise<string> {
  const id = `00000000-0000-4000-8000-${(++seq).toString(16).padStart(12, '0')}`;
  const org = s.org ?? ORG;
  await put('contacts', {
    id, org_id: org, full_name: s.name, address: '', photo_path: null, level_id: s.level ?? null, source: 'manual',
    source_ref: null, archived: s.archived ?? false, archived_at: null, created_by: ME, created_at: T, updated_at: T,
  });
  for (const pool of s.pools ?? [org === ORG ? P1 : P_OTHER]) {
    await put('contact_pools', { contact_id: id, pool_id: pool, org_id: org, added_by: ME, added_at: T });
  }
  for (const [i, value] of (s.phones ?? []).entries()) {
    await put('contact_phones', { id: `${id}-p${i}`, contact_id: id, org_id: org, value, label: '', position: i, normalised: null });
  }
  for (const tag of s.tags ?? []) await put('contact_tags', { contact_id: id, org_id: org, tag });
  for (const [field, value] of Object.entries(s.fields ?? {})) {
    await put('contact_field_values', { contact_id: id, field_id: field, org_id: org, value: value as ServerRow[string], updated_at: T });
  }
  for (const [i, [kind, at, deleted]] of (s.timeline ?? []).entries()) {
    await put('timeline_entries', {
      id: `${id}-t${i}`, org_id: org, contact_id: id, kind, event_type: kind === 'event' ? 'level_changed' : null, data: {},
      body: kind === 'note' ? 'hello' : '', call_outcome: kind === 'call' ? 'reached' : null, author_id: ME, created_at: at,
      occurred_at: at, occurred_at_changed: false, edited_at: null, deleted_at: deleted ? at : null, deleted_by: null,
      bulk_operation_id: null,
    });
  }
  return id;
}

const names = async (filter: Partial<ContactFilter> = {}, poolId: string | null = null) =>
  (await listContacts(db, { orgId: ORG, poolId }, { ...EMPTY_FILTER, ...filter })).map((r) => r.full_name);

beforeEach(async () => {
  db = await driver.open(`list-${++seq}`);
  await migrateLocalSchema(db);
  await seedOrg();
});

describe('listContacts', () => {
  beforeEach(async () => {
    await contact({ name: 'asha Rao', phones: ['98450 12345'], level: L_LEAD, tags: ['donor'], fields: { [F_CITY]: 'Bengaluru', [F_COURSE]: 'o-bsc', [F_SCHOLAR]: true, [F_AGE]: 21, [F_JOINED]: '2026-06-01' } });
    await contact({ name: 'Bala Iyer', pools: [P2], level: L_DONOR, tags: ['volunteer', 'donor'], fields: { [F_CITY]: 'Mysuru', [F_SKILLS]: ['o-js', 'o-sql'], [F_SCHOLAR]: false } });
    await contact({ name: 'Chitra Nair', pools: [P1, P2], fields: { [F_SKILLS]: [], [F_CITY]: '', [F_OLD]: 'kept' } });
    await contact({ name: 'Dev Kumar', archived: true, tags: ['donor'] });
    await contact({ name: 'Elsewhere Person', org: OTHER_ORG, tags: ['donor'] });
  });

  it('lists the non-archived contacts of the current org only, by name ignoring case', async () => {
    expect(await names()).toEqual(['asha Rao', 'Bala Iyer', 'Chitra Nair']);
  });

  it('limits to the chosen pool', async () => {
    expect(await names({}, P1)).toEqual(['asha Rao', 'Chitra Nair']);
    expect(await names({}, P2)).toEqual(['Bala Iyer', 'Chitra Nair']);
  });

  it('searches by name prefix, phone digits and tag, combined with the pool', async () => {
    expect(await names({ text: 'bal' })).toEqual(['Bala Iyer']);
    expect(await names({ text: '45012' })).toEqual(['asha Rao']);
    // While searching the order is by rank (Bala has the word twice), not by name.
    expect(await names({ text: 'donor' })).toEqual(['Bala Iyer', 'asha Rao']);
    expect(await names({ text: 'donor' }, P2)).toEqual(['Bala Iyer']);
    expect(await names({ text: 'nobody' })).toEqual([]);
    expect(await names({ text: '  ' })).toEqual(['asha Rao', 'Bala Iyer', 'Chitra Nair']);
    expect(await names({ text: '!!' })).toEqual([]);
  });

  it('filters by level, including no level', async () => {
    expect(await names({ level: L_DONOR })).toEqual(['Bala Iyer']);
    expect(await names({ level: NO_LEVEL })).toEqual(['Chitra Nair']);
  });

  it('filters by tag and by flag (a boolean field that is on)', async () => {
    expect(await names({ tag: 'volunteer' })).toEqual(['Bala Iyer']);
    expect(await names({ tag: 'donor' })).toEqual(['asha Rao', 'Bala Iyer']);
    expect(await names({ flag: F_SCHOLAR })).toEqual(['asha Rao']);
  });

  it('filters by field group: a value in any live field of the group', async () => {
    // Bala's flag is off and Chitra's skills are empty; Chitra's archived field does not count.
    expect(await names({ group: G_STUDENT })).toEqual(['asha Rao']);
    expect(await names({ group: G_VENDOR })).toEqual(['Bala Iyer']);
  });

  it('filters by field value according to the field type', async () => {
    const field = (id: string, value: string) => names({ field: { id, value } });
    expect(await field(F_CITY, 'SURU')).toEqual(['Bala Iyer']);
    expect(await field(F_CITY, '')).toEqual(['asha Rao', 'Bala Iyer']);
    expect(await field(F_COURSE, 'o-bsc')).toEqual(['asha Rao']);
    expect(await field(F_SKILLS, 'o-sql')).toEqual(['Bala Iyer']);
    expect(await field(F_SKILLS, '')).toEqual(['Bala Iyer']);
    expect(await field(F_AGE, '21')).toEqual(['asha Rao']);
    expect(await field(F_AGE, 'abc')).toEqual([]);
    expect(await field(F_JOINED, '2026-06-01')).toEqual(['asha Rao']);
    expect(await field(F_SCHOLAR, 'true')).toEqual(['asha Rao']);
    expect(await field(F_SCHOLAR, 'false')).toEqual(['Bala Iyer', 'Chitra Nair']);
    expect(await field('unknown', 'x')).toEqual([]);
  });

  it('combines every set filter', async () => {
    expect(await names({ text: 'a', tag: 'donor', level: L_LEAD, flag: F_SCHOLAR, group: G_STUDENT, field: { id: F_CITY, value: 'beng' } })).toEqual([
      'asha Rao',
    ]);
    expect(await names({ tag: 'donor', level: NO_LEVEL })).toEqual([]);
  });

  it('shows level name and first phone', async () => {
    const rows = await listContacts(db, { orgId: ORG, poolId: null }, EMPTY_FILTER);
    expect(rows[0]).toMatchObject({ full_name: 'asha Rao', level_name: 'Lead', phone: '98450 12345' });
    expect(rows[2]).toMatchObject({ full_name: 'Chitra Nair', level_name: null, phone: null });
  });
});

describe('last contacted', () => {
  it('is the latest note or call, never an automatic event or a deleted entry', async () => {
    await contact({ name: 'A never', timeline: [['event', '2026-10-05T10:00:00+00:00']] });
    await contact({
      name: 'B mixed',
      timeline: [
        ['note', '2026-09-01T10:00:00+00:00'],
        // Same instant written in other notations: compared as times, not text.
        ['call', '2026-09-03T15:30:00.123456+05:30'],
        ['note', '2026-09-03T09:00:00Z'],
        ['event', '2026-10-05T10:00:00+00:00'],
        ['note', '2026-10-04T10:00:00+00:00', true],
      ],
    });
    const rows = await listContacts(db, { orgId: ORG, poolId: null }, EMPTY_FILTER);
    expect(rows.map((r) => [r.full_name, r.last_contacted])).toEqual([
      ['A never', null],
      ['B mixed', '2026-09-03T15:30:00.123456+05:30'],
    ]);
  });

  it('shows a note queued on this device at once, with the time it was written', async () => {
    const ctx = { db, userId: ME, now: () => new Date('2026-10-02T08:00:00Z') };
    const id = await createContact(ctx, { poolId: P1, fullName: 'Fresh' });
    expect((await listContacts(db, { orgId: ORG, poolId: P1 }, EMPTY_FILTER))[0]?.last_contacted).toBeNull();
    await addNote(ctx, id, { body: 'met at the fair' });
    expect((await listContacts(db, { orgId: ORG, poolId: P1 }, EMPTY_FILTER))[0]).toMatchObject({
      full_name: 'Fresh',
      last_contacted: '2026-10-02T08:00:00.000Z',
    });
  });

  it('reads as Never, Today, Yesterday or a date', () => {
    const now = new Date(2026, 9, 10, 9, 0);
    expect(lastContactedText(null, now)).toBe('Never');
    expect(lastContactedText('garbage', now)).toBe('Never');
    expect(lastContactedText(new Date(2026, 9, 10, 0, 5).toISOString(), now)).toBe('Today');
    expect(lastContactedText(new Date(2026, 9, 9, 23, 55).toISOString(), now)).toBe('Yesterday');
    expect(lastContactedText(new Date(2026, 8, 3, 12).toISOString(), now, 'en-GB')).toBe('3 Sept');
    expect(lastContactedText(new Date(2025, 8, 3, 12).toISOString(), now, 'en-GB')).toBe('3 Sept 2025');
  });
});

describe('filter choices', () => {
  it('offers the org levels in order, tags in use, live fields with live options, flags and groups', async () => {
    await contact({ name: 'A', tags: ['Zeta', 'alpha'] });
    await contact({ name: 'B', tags: ['hidden'], archived: true });
    await contact({ name: 'C', org: OTHER_ORG, tags: ['other'] });
    const c = await loadFilterChoices(db, ORG);
    expect(c.levels).toEqual([
      { id: L_LEAD, name: 'Lead' },
      { id: L_DONOR, name: 'Donor' },
    ]);
    expect(c.tags).toEqual(['alpha', 'Zeta']);
    expect(c.flags).toEqual([{ id: F_SCHOLAR, name: 'Scholarship' }]);
    expect(c.groups.map((g) => g.name)).toEqual(['Student', 'Vendor']);
    expect(c.fields.map((f) => f.name)).toEqual(['City', 'Age', 'Joined', 'Course', 'Skills', 'Scholarship']);
    expect(c.fields.find((f) => f.id === F_COURSE)?.options).toEqual([
      { id: 'o-bsc', label: 'BSc' },
      { id: 'o-ma', label: 'MA' },
    ]);
  });
});

describe('filter parameters', () => {
  it('round-trips through the address and counts set filters', () => {
    const f: ContactFilter = { text: 'asha', level: NO_LEVEL, tag: 'donor', flag: F_SCHOLAR, group: G_STUDENT, field: { id: F_CITY, value: 'x' } };
    expect(filterFromParams(filterToParams(f))).toEqual(f);
    expect(activeFilterCount(f)).toBe(5);
    expect(filterToParams(EMPTY_FILTER).toString()).toBe('');
    expect(filterFromParams(new URLSearchParams(''))).toEqual(EMPTY_FILTER);
    expect(filterFromParams(new URLSearchParams('field=f1'))).toMatchObject({ field: { id: 'f1', value: '' } });
    expect(filterFromParams(new URLSearchParams('value=orphan')).field).toBeNull();
  });
});

describe('visibleRange', () => {
  it('covers the viewport plus overscan and stays within the list', () => {
    expect(visibleRange(0, 60, 0, 800)).toEqual({ start: 0, end: 0 });
    expect(visibleRange(10_000, 60, 0, 600, 5)).toEqual({ start: 0, end: 15 });
    expect(visibleRange(10_000, 60, 6000, 600, 5)).toEqual({ start: 95, end: 115 });
    expect(visibleRange(10_000, 60, 600_000, 600, 5)).toEqual({ start: 9995, end: 10_000 });
    expect(visibleRange(10_000, 60, 10_000_000, 600, 5)).toEqual({ start: 10_000, end: 10_000 });
    expect(visibleRange(10, 60, -300, 600, 5)).toEqual({ start: 0, end: 10 });
  });
});
