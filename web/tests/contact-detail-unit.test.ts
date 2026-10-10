import { beforeEach, describe, expect, it } from 'vitest';
import type { LocalDb } from '@/db/local';
import { memoryDriver } from '@/db/local/memory';
import { localTable, migrateLocalSchema, upsertStatement, type ServerRow } from '@/db/schema';
import { fieldDateText, initialsOf, loadContactDetail, telHref } from '@/contacts';
import { addContactPhone, createContact } from '@/mutations';

const ME = '00000000-0000-4000-8000-0000000000e1';
const ORG = '00000000-0000-4000-8000-000000000001';
const P_EDIT = '00000000-0000-4000-8000-0000000000a1';
const P_VIEW = '00000000-0000-4000-8000-0000000000a2';
const P_NONE = '00000000-0000-4000-8000-0000000000a3';
const P_OLD = '00000000-0000-4000-8000-0000000000a4';
const C = '00000000-0000-4000-8000-0000000000c1';
const T = '2026-10-01T09:00:00+00:00';

const driver = memoryDriver();
let db: LocalDb;
let seq = 0;

async function put(table: string, row: ServerRow) {
  const s = upsertStatement(localTable(table)!, row);
  await db.run(s.sql, s.params);
}

async function role(pool: string, r: string, implicit = false) {
  await db.run('INSERT OR REPLACE INTO my_pool_roles (pool_id, org_id, role, implicit) VALUES (?, ?, ?, ?)', [
    pool,
    ORG,
    r,
    implicit ? 1 : 0,
  ]);
}

async function seed() {
  await put('orgs', { id: ORG, name: 'Seva Trust', created_at: T, default_country: 'IN' });
  for (const [id, name, archived] of [
    [P_EDIT, 'Students', false],
    [P_VIEW, 'Parents', false],
    [P_NONE, 'Alumni', false],
    [P_OLD, 'Old batch', true],
  ] as const) {
    await put('pools', { id, org_id: ORG, name, description: '', color: '#0a0', archived, created_at: T });
  }
  await role(P_EDIT, 'editor');
  await role(P_VIEW, 'viewer');
  await role(P_OLD, 'admin', true);
  await put('levels', { id: 'l-lead', org_id: ORG, name: 'Lead', position: 1, created_at: T });
  const fields: [string, string, string, boolean][] = [
    ['f-city', 'City', 'text', false],
    ['f-age', 'Age', 'number', false],
    ['f-joined', 'Joined', 'date', false],
    ['f-course', 'Course', 'select', false],
    ['f-skills', 'Skills', 'multi_select', false],
    ['f-scholar', 'Scholarship', 'boolean', false],
    ['f-alumni', 'Alumni', 'boolean', false],
    ['f-site', 'Website', 'url', false],
    ['f-alt', 'Alt phone', 'phone', false],
    ['f-work', 'Work email', 'email', false],
    ['f-note', 'Empty note', 'text', false],
    ['f-tags', 'No skills', 'multi_select', false],
    ['f-old', 'Old', 'text', true],
  ];
  for (const [i, [id, name, type, archived]] of fields.entries()) {
    await put('field_definitions', { id, org_id: ORG, name, type, archived, position: i, created_at: T });
  }
  for (const [id, field, label, position, archived] of [
    ['o-bsc', 'f-course', 'BSc', 0, false],
    ['o-sql', 'f-skills', 'SQL', 2, false],
    ['o-js', 'f-skills', 'JavaScript', 1, false],
    ['o-cobol', 'f-skills', 'COBOL', 3, true],
  ] as const) {
    await put('field_options', { id, field_id: field, org_id: ORG, label, archived, position });
  }
}

async function seedContact(overrides: Partial<ServerRow> = {}, pools = [P_EDIT, P_VIEW, P_NONE, P_OLD]) {
  await put('contacts', {
    id: C, org_id: ORG, full_name: 'Asha Rao', address: '12 MG Road', photo_path: null, level_id: 'l-lead',
    source: 'manual', source_ref: null, archived: false, archived_at: null, created_by: ME, created_at: T,
    updated_at: T, ...overrides,
  });
  for (const pool of pools) {
    await put('contact_pools', { contact_id: C, pool_id: pool, org_id: ORG, added_by: ME, added_at: T });
  }
  await put('contact_phones', { id: 'ph2', contact_id: C, org_id: ORG, value: '080 2222', label: 'home', position: 1, normalised: null });
  await put('contact_phones', { id: 'ph1', contact_id: C, org_id: ORG, value: '+91 98450 12345', label: 'mobile', position: 0, normalised: '+919845012345' });
  await put('contact_emails', { id: 'em1', contact_id: C, org_id: ORG, value: 'asha@example.org', label: '', position: 0, normalised: 'asha@example.org' });
  for (const tag of ['volunteer', 'donor']) await put('contact_tags', { contact_id: C, org_id: ORG, tag });
  const values: [string, unknown][] = [
    ['f-city', 'Bengaluru'],
    ['f-age', 21],
    ['f-joined', '2026-06-01'],
    ['f-course', 'o-bsc'],
    ['f-skills', ['o-sql', 'o-unknown', 'o-js', 'o-cobol']],
    ['f-scholar', true],
    ['f-alumni', false],
    ['f-site', 'https://asha.example.org'],
    ['f-alt', '+91 80 1234 5678'],
    ['f-work', 'asha@work.example'],
    ['f-note', ''],
    ['f-tags', []],
    ['f-old', 'hidden'],
  ];
  for (const [field, value] of values) {
    await put('contact_field_values', { contact_id: C, field_id: field, org_id: ORG, value: value as ServerRow[string], updated_at: T });
  }
}

beforeEach(async () => {
  db = await driver.open(`detail-${++seq}`);
  await migrateLocalSchema(db);
  await seed();
});

describe('loadContactDetail', () => {
  it('returns null for a contact this account does not hold', async () => {
    expect(await loadContactDetail(db, C)).toBeNull();
  });

  it('reads the standard fields, org, level and source', async () => {
    await seedContact({ source: 'imported', source_ref: 'fair-2026.csv' });
    const d = (await loadContactDetail(db, C))!;
    expect(d).toMatchObject({
      id: C,
      orgId: ORG,
      orgName: 'Seva Trust',
      fullName: 'Asha Rao',
      address: '12 MG Road',
      photoPath: null,
      archived: false,
      level: { id: 'l-lead', name: 'Lead' },
      source: 'imported',
      sourceRef: 'fair-2026.csv',
    });
    expect(d.phones).toEqual([
      { id: 'ph1', value: '+91 98450 12345', label: 'mobile' },
      { id: 'ph2', value: '080 2222', label: 'home' },
    ]);
    expect(d.emails).toEqual([{ id: 'em1', value: 'asha@example.org', label: '' }]);
  });

  it('shows every non-empty live custom field in field order, with option labels and flags apart', async () => {
    await seedContact();
    const d = (await loadContactDetail(db, C))!;
    expect(d.fields).toEqual([
      { id: 'f-city', name: 'City', type: 'text', values: ['Bengaluru'] },
      { id: 'f-age', name: 'Age', type: 'number', values: ['21'] },
      { id: 'f-joined', name: 'Joined', type: 'date', values: ['2026-06-01'] },
      { id: 'f-course', name: 'Course', type: 'select', values: ['BSc'] },
      // Option order, not stored order; an unknown option id is left out, an archived option still shows.
      { id: 'f-skills', name: 'Skills', type: 'multi_select', values: ['JavaScript', 'SQL', 'COBOL'] },
      { id: 'f-site', name: 'Website', type: 'url', values: ['https://asha.example.org'] },
      { id: 'f-alt', name: 'Alt phone', type: 'phone', values: ['+91 80 1234 5678'] },
      { id: 'f-work', name: 'Work email', type: 'email', values: ['asha@work.example'] },
    ]);
    // §4.4: booleans are flags; only the ones that are on.
    expect(d.flags).toEqual([{ id: 'f-scholar', name: 'Scholarship' }]);
    expect(d.tags).toEqual(['donor', 'volunteer']);
  });

  it('leaves out a select whose stored option is unknown', async () => {
    await seedContact();
    await put('contact_field_values', { contact_id: C, field_id: 'f-course', org_id: ORG, value: 'o-missing', updated_at: T });
    const d = (await loadContactDetail(db, C))!;
    expect(d.fields.map((f) => f.id)).not.toContain('f-course');
  });

  it('lists the pools holding the contact with this account role on each', async () => {
    await seedContact();
    const d = (await loadContactDetail(db, C))!;
    expect(d.pools).toEqual([
      { id: P_NONE, name: 'Alumni', color: '#0a0', archived: false, role: null, implicit: false },
      { id: P_OLD, name: 'Old batch', color: '#0a0', archived: true, role: 'admin', implicit: true },
      { id: P_VIEW, name: 'Parents', color: '#0a0', archived: false, role: 'viewer', implicit: false },
      { id: P_EDIT, name: 'Students', color: '#0a0', archived: false, role: 'editor', implicit: false },
    ]);
  });

  it('offers editing only to an editor or admin of a holding pool and never on an archived contact', async () => {
    await seedContact({}, [P_VIEW, P_NONE]);
    expect((await loadContactDetail(db, C))!.canEdit).toBe(false);
    await put('contact_pools', { contact_id: C, pool_id: P_EDIT, org_id: ORG, added_by: ME, added_at: T });
    expect((await loadContactDetail(db, C))!.canEdit).toBe(true);
    await seedContact({ archived: true, archived_at: T }, []);
    const d = (await loadContactDetail(db, C))!;
    expect(d.archived).toBe(true);
    expect(d.canEdit).toBe(false);
  });

  it('reads last contacted from notes and calls only', async () => {
    await seedContact();
    expect((await loadContactDetail(db, C))!.lastContacted).toBeNull();
    const entry = (id: string, kind: string, at: string, deleted = false) =>
      put('timeline_entries', {
        id, org_id: ORG, contact_id: C, kind, event_type: kind === 'event' ? 'level_changed' : null, data: {},
        body: '', call_outcome: kind === 'call' ? 'reached' : null, author_id: ME, created_at: at, occurred_at: at,
        occurred_at_changed: false, edited_at: null, deleted_at: deleted ? at : null, deleted_by: null, bulk_operation_id: null,
      });
    await entry('t1', 'call', '2026-09-01T10:00:00+00:00');
    await entry('t2', 'event', '2026-09-20T10:00:00+00:00');
    await entry('t3', 'note', '2026-09-25T10:00:00+00:00', true);
    expect((await loadContactDetail(db, C))!.lastContacted).toBe('2026-09-01T10:00:00+00:00');
  });

  it('shows an offline create and an added phone at once, without inventing server fields', async () => {
    const ctx = { db, userId: ME };
    const id = '00000000-0000-4000-8000-0000000000c9';
    await createContact(ctx, { id, poolId: P_EDIT, fullName: 'New Person', tags: ['fresh'] });
    await addContactPhone(ctx, id, { id: '00000000-0000-4000-8000-0000000000d1', value: '99999 00000' });
    const d = (await loadContactDetail(db, id))!;
    expect(d.fullName).toBe('New Person');
    expect(d.phones.map((p) => p.value)).toEqual(['99999 00000']);
    expect(d.tags).toEqual(['fresh']);
    expect(d.pools.map((p) => p.name)).toEqual(['Students']);
    expect(d.canEdit).toBe(true);
  });
});

describe('detail formatting', () => {
  it('builds initials for the photo placeholder', () => {
    expect(initialsOf('Asha Rao')).toBe('AR');
    expect(initialsOf('  asha  ')).toBe('A');
    expect(initialsOf('Asha Devi Rao')).toBe('AR');
    expect(initialsOf('')).toBe('?');
  });

  it('dials the digits and a leading plus only', () => {
    expect(telHref('+91 98450-12345')).toBe('tel:+919845012345');
    expect(telHref('(080) 2222 3333')).toBe('tel:08022223333');
  });

  it('shows a date field as the calendar day it names, in any time zone', () => {
    expect(fieldDateText('2026-06-01', 'en-GB')).toBe('1 June 2026');
    expect(fieldDateText('not a date', 'en-GB')).toBe('not a date');
  });
});
