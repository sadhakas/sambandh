import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { AdminError, supabaseAdmin } from '@/admin';
import {
  bulkCounts,
  BULK_BATCH,
  cleanTags,
  detectDelimiter,
  guessMapping,
  IMPORT_BATCH,
  loadMatchIndex,
  mappingProblem,
  parseCsv,
  parseCsvRecords,
  parseFieldCell,
  planBulk,
  planImport,
  prepareImport,
  setTarget,
  splitList,
  fieldTarget,
  type ImportSchema,
  type ImportTarget,
} from '@/bulk';
import type { FormField } from '@/contacts';
import type { LocalDb } from '@/db/local';
import { memoryDriver } from '@/db/local/memory';
import { localTable, migrateLocalSchema, upsertStatement, type ServerRow } from '@/db/schema';
import { adminErrorText, importReasonText } from '@/runtime';

const ORG = '00000000-0000-4000-8000-000000000001';
const OTHER_ORG = '00000000-0000-4000-8000-000000000002';
const P_EDIT = '00000000-0000-4000-8000-0000000000a1';
const P_VIEW = '00000000-0000-4000-8000-0000000000a2';
const LEAD = '00000000-0000-4000-8000-0000000000b1';
const WON = '00000000-0000-4000-8000-0000000000b2';
const T = '2026-10-01T09:00:00+00:00';

const AGE: FormField = { id: 'f-age', name: 'Age', type: 'number', options: [] };
const JOINED: FormField = { id: 'f-joined', name: 'Joined', type: 'date', options: [] };
const ALUMNI: FormField = { id: 'f-alumni', name: 'Alumni', type: 'boolean', options: [] };
const WORK: FormField = { id: 'f-work', name: 'Work email', type: 'email', options: [] };
const CITY: FormField = { id: 'f-city', name: 'City', type: 'text', options: [] };
const COURSE: FormField = {
  id: 'f-course',
  name: 'Course',
  type: 'select',
  options: [
    { id: 'o-bsc', label: 'B.Sc', archived: false },
    { id: 'o-old', label: 'Diploma', archived: true },
  ],
};
const SKILLS: FormField = {
  id: 'f-skills',
  name: 'Skills',
  type: 'multi_select',
  options: [
    { id: 'o-sql', label: 'SQL', archived: false },
    { id: 'o-js', label: 'JavaScript', archived: false },
    { id: 'o-rw', label: 'Reading, writing', archived: false },
  ],
};
const SCHEMA: ImportSchema = {
  fields: [AGE, JOINED, ALUMNI, WORK, CITY, COURSE, SKILLS],
  levels: [
    { id: LEAD, name: 'Lead' },
    { id: WON, name: 'Won' },
  ],
  country: 'IN',
};

describe('CSV parsing', () => {
  it('reads quoted fields with delimiters, doubled quotes and line breaks, and CRLF or CR line ends', () => {
    const text = '﻿name,note\r\n"Rao, Asha","said ""hi""\nthen left"\r\nBala,plain\rChitra,';
    expect(parseCsvRecords(text)).toEqual([
      ['name', 'note'],
      ['Rao, Asha', 'said "hi"\nthen left'],
      ['Bala', 'plain'],
      ['Chitra', ''],
    ]);
  });

  it('detects semicolon and tab files from the first line, ignoring quoted delimiters', () => {
    expect(detectDelimiter('a;b;c\n1,2;3')).toBe(';');
    expect(detectDelimiter('a\tb\n1\t2')).toBe('\t');
    expect(detectDelimiter('"x;y;z",b\n')).toBe(',');
    expect(parseCsv('Name;Phone\nAsha;98450 12345').rows).toEqual([['Asha', '98450 12345']]);
  });

  it('takes the first non-blank line as the header, drops blank lines, pads short rows and trims', () => {
    expect(parseCsv('\n , \n Name , Phone,Email\nAsha, 1 \n,,\n\nBala,2,b@x.test,extra')).toEqual({
      headers: ['Name', 'Phone', 'Email'],
      rows: [
        ['Asha', '1', ''],
        ['Bala', '2', 'b@x.test'],
      ],
    });
    expect(parseCsv('')).toEqual({ headers: [], rows: [] });
  });
});

describe('column mapping', () => {
  it('guesses from custom field names first, then common headers, each single target once', () => {
    const headers = ['First name', 'Last name', 'Mobile', 'E-mail', 'Work email', 'Home phone', 'Stage', 'City', 'Tags', 'Notes', 'Level'];
    expect(guessMapping(headers, SCHEMA.fields)).toEqual([
      'full_name',
      'full_name',
      'phone',
      'email',
      fieldTarget(WORK.id),
      'phone',
      'level',
      fieldTarget(CITY.id),
      'tags',
      'skip',
      'skip',
    ]);
  });

  it('moves a single target off its old column, lets repeatable ones repeat, and needs a name', () => {
    const m: ImportTarget[] = ['full_name', 'level', 'phone'];
    expect(setTarget(m, 2, 'level')).toEqual(['full_name', 'skip', 'level']);
    expect(setTarget(m, 1, 'phone')).toEqual(['full_name', 'phone', 'phone']);
    expect(mappingProblem(['skip', 'phone'])).toBe('Choose the column that holds the name.');
    expect(mappingProblem(m)).toBeNull();
  });
});

describe('field cells', () => {
  it('reads each field type into its stored form, blank as no value', () => {
    expect(parseFieldCell(AGE, ' 1 200.5 ')).toEqual({ value: 1200.5 });
    expect(parseFieldCell(JOINED, '2026-02-28')).toEqual({ value: '2026-02-28' });
    expect(parseFieldCell(ALUMNI, 'Yes')).toEqual({ value: true });
    expect(parseFieldCell(ALUMNI, '0')).toEqual({ value: false });
    expect(parseFieldCell(WORK, 'a@b.test')).toEqual({ value: 'a@b.test' });
    expect(parseFieldCell(CITY, 'Pune')).toEqual({ value: 'Pune' });
    expect(parseFieldCell(COURSE, 'b.sc')).toEqual({ value: 'o-bsc' });
    expect(parseFieldCell(SKILLS, 'sql; JavaScript, SQL')).toEqual({ value: ['o-sql', 'o-js'] });
    expect(parseFieldCell(SKILLS, 'Reading, writing')).toEqual({ value: ['o-rw'] });
    expect(parseFieldCell(AGE, '  ')).toEqual({ value: null });
  });

  it('names the field and the value it cannot read', () => {
    expect(parseFieldCell(AGE, 'ten')).toEqual({ problem: 'Age: “ten” is not a number' });
    expect(parseFieldCell(JOINED, '2026-02-30')).toEqual({ problem: 'Joined: “2026-02-30” is not a date (use YYYY-MM-DD)' });
    expect(parseFieldCell(JOINED, '28/02/2026')).toHaveProperty('problem');
    expect(parseFieldCell(ALUMNI, 'maybe')).toEqual({ problem: 'Alumni: “maybe” is not yes or no' });
    expect(parseFieldCell(WORK, 'nope')).toEqual({ problem: 'Work email: “nope” is not an email address' });
    // Archived options are not offered: the server refuses them.
    expect(parseFieldCell(COURSE, 'Diploma')).toEqual({ problem: 'Course: “Diploma” is not one of its options' });
    expect(parseFieldCell(SKILLS, 'SQL; Rust')).toEqual({ problem: 'Skills: “Rust” is not one of its options' });
  });

  it('splits lists on semicolons, commas and line breaks', () => {
    expect(splitList(' a; b ,\nc;; ')).toEqual(['a', 'b', 'c']);
  });
});

const driver = memoryDriver();
let db: LocalDb;

async function put(table: string, row: ServerRow) {
  const s = upsertStatement(localTable(table)!, row);
  await db.run(s.sql, s.params);
}

async function contact(id: string, name: string, pool: string, o: { level?: string | null; archived?: boolean; org?: string } = {}) {
  const org = o.org ?? ORG;
  await put('contacts', {
    id, org_id: org, full_name: name, address: '', photo_path: null, level_id: o.level ?? null, source: 'manual',
    source_ref: null, archived: o.archived ?? false, archived_at: null, created_by: null, created_at: T, updated_at: T,
  });
  await put('contact_pools', { contact_id: id, pool_id: pool, org_id: org, added_by: null, added_at: T });
}

beforeEach(async () => {
  await driver.destroy('bulk-unit');
  db = await driver.open('bulk-unit');
  await migrateLocalSchema(db);
  await put('orgs', { id: ORG, name: 'Seva', created_at: T, default_country: 'IN' });
  await put('orgs', { id: OTHER_ORG, name: 'Other', created_at: T, default_country: 'IN' });
  for (const [id, name] of [
    [P_EDIT, 'Students'],
    [P_VIEW, 'Parents'],
  ]) {
    await put('pools', { id, org_id: ORG, name, description: '', color: '#0a0', archived: false, created_at: T });
  }
  await db.run("INSERT INTO my_pool_roles (pool_id, org_id, role, implicit) VALUES (?, ?, 'editor', 0), (?, ?, 'viewer', 0)", [
    P_EDIT, ORG, P_VIEW, ORG,
  ]);
  await contact('asha', 'Asha', P_EDIT, { level: LEAD });
  await contact('bala', 'Bala', P_EDIT);
  await contact('chitra', 'Chitra', P_VIEW, { level: LEAD });
  await contact('dev', 'Dev', P_EDIT, { archived: true });
  await contact('ella', 'Ella', P_EDIT, { level: WON });
  await contact('farah', 'Farah', P_EDIT, { org: OTHER_ORG });
  // Synced phones carry the server's normalised value; one queued locally has none yet.
  await put('contact_phones', { id: 'ph1', contact_id: 'asha', org_id: ORG, value: '+91 98450 12345', label: '', position: 0, normalised: '+919845012345' });
  await put('contact_phones', { id: 'ph2', contact_id: 'bala', org_id: ORG, value: '080 2222 3333', label: '', position: 0, normalised: null });
  await put('contact_emails', { id: 'em1', contact_id: 'dev', org_id: ORG, value: 'Dev@Example.test', label: '', position: 0, normalised: 'dev@example.test' });
  await put('contact_emails', { id: 'em2', contact_id: 'farah', org_id: OTHER_ORG, value: 'farah@example.test', label: '', position: 0, normalised: 'farah@example.test' });
  await put('contact_tags', { contact_id: 'asha', org_id: ORG, tag: 'donor' });
  await put('contact_tags', { contact_id: 'ella', org_id: ORG, tag: 'donor' });
  await put('contact_tags', { contact_id: 'ella', org_id: ORG, tag: 'alumni' });
  await put('contact_field_values', { contact_id: 'asha', field_id: SKILLS.id, org_id: ORG, value: ['o-sql'], updated_at: T });
  await put('contact_field_values', { contact_id: 'ella', field_id: SKILLS.id, org_id: ORG, value: ['o-js'], updated_at: T });
});

describe('import preview', () => {
  it('indexes the org phones and emails on the device, archived included, normalising unsynced ones', async () => {
    const index = await loadMatchIndex(db, ORG, 'IN');
    expect(index.get('+919845012345')).toEqual({ contactId: 'asha', name: 'Asha' });
    expect(index.get('+918022223333')).toEqual({ contactId: 'bala', name: 'Bala' });
    expect(index.get('dev@example.test')).toEqual({ contactId: 'dev', name: 'Dev' });
    expect(index.has('farah@example.test')).toBe(false);
  });

  it('reads every row through the mapping with its problems and likely duplicates', async () => {
    const table = parseCsv(
      [
        'First,Last,Phone,Email,Level,Age,Skills,Tags,Address,Ref',
        'Ravi,Kumar,98450 11111; 98450 22222,ravi@x.test,lead,30,SQL;JavaScript,"a, b",MG Road,R-1',
        ',,98450 33333,,,,,,,',
        'Mira,,abc,not-mail,Gold,old,Rust,,,',
        'Asha,Again,+91 98450 12345,,,,,,,',
        'Dev,Two,,DEV@example.test,,,,,,',
        'Ravi,Copy,,RAVI@x.test,,,,,,',
      ].join('\n'),
    );
    const mapping: ImportTarget[] = ['full_name', 'full_name', 'phone', 'email', 'level', fieldTarget(AGE.id), fieldTarget(SKILLS.id), 'tags', 'address', 'source_ref'];
    const p = prepareImport(table, mapping, SCHEMA, await loadMatchIndex(db, ORG, 'IN'));
    expect(p).toMatchObject({ ready: 4, withProblems: 2, matches: 3 });
    const [ravi, blank, mira, asha, dev, copy] = p.rows;
    expect(ravi).toEqual({
      row: 2,
      values: {
        fullName: 'Ravi Kumar',
        address: 'MG Road',
        sourceRef: 'R-1',
        phones: ['98450 11111', '98450 22222'],
        emails: ['ravi@x.test'],
        tags: ['a', 'b'],
        levelId: LEAD,
        fields: [
          { fieldId: AGE.id, value: 30 },
          { fieldId: SKILLS.id, value: ['o-sql', 'o-js'] },
        ],
      },
      problems: [],
      match: null,
    });
    expect(blank!.problems).toEqual(['The name is missing']);
    expect(mira!.problems).toEqual([
      '“abc” is not a phone number',
      '“not-mail” is not an email address',
      'There is no level “Gold”',
      'Age: “old” is not a number',
      'Skills: “Rust” is not one of its options',
    ]);
    expect(asha!.match).toEqual({ kind: 'existing', contactId: 'asha', name: 'Asha' });
    expect(dev!.match).toEqual({ kind: 'existing', contactId: 'dev', name: 'Dev' });
    expect(copy!.match).toEqual({ kind: 'file', row: 2 });
  });

  it('does not take a row with two spellings of one number for a duplicate of itself', () => {
    const table = parseCsv('Name,Phone\nRavi,"98450 80002; +91 98450 80002"\nRavi Copy,098450 80002');
    const p = prepareImport(table, ['full_name', 'phone'], SCHEMA, new Map());
    expect(p.rows.map((r) => r.match)).toEqual([null, { kind: 'file', row: 2 }]);
    expect(p.matches).toBe(1);
  });

  it('plans the ready rows in batches with client ids, in the server row shape', () => {
    const table = { headers: ['Name', 'Phone'], rows: [...Array.from({ length: IMPORT_BATCH + 1 }, (_, i) => [`P${i}`, '98450 00000']), ['', '']] };
    const p = prepareImport(table, ['full_name', 'phone'], SCHEMA, new Map());
    const plan = planImport(p.rows, P_EDIT, true);
    expect(plan.poolId).toBe(P_EDIT);
    expect(plan.addExisting).toBe(true);
    expect(plan.batches.map((b) => b.rows.length)).toEqual([IMPORT_BATCH, 1]);
    expect(plan.batches[1]!.fileRows).toEqual([IMPORT_BATCH + 2]);
    const [first] = plan.batches[0]!.rows;
    expect(first).toEqual({
      id: expect.any(String),
      full_name: 'P0',
      address: '',
      phones: [{ id: expect.any(String), value: '98450 00000', label: '' }],
      emails: [],
      tags: [],
      level_id: null,
      fields: [],
    });
    const ids = plan.batches.flatMap((b) => [b.id, ...b.rows.map((r) => r.id)]);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('bulk counts', () => {
  const ALL = ['asha', 'bala', 'chitra', 'dev', 'ella', 'gone'];

  it('splits the selection into not editable, unchanged, filled and replaced for a level', async () => {
    // chitra: viewer only; dev: archived; gone: not on the device.
    expect(await bulkCounts(db, ALL, { kind: 'level', levelId: LEAD })).toEqual({
      selected: 6, notEditable: 3, unchanged: 1, fill: 1, replace: 1,
    });
    expect(await bulkCounts(db, ALL, { kind: 'level', levelId: null })).toMatchObject({ unchanged: 1, fill: 0, replace: 2 });
  });

  it('counts tags added and tags that replacing would remove', async () => {
    expect(await bulkCounts(db, ALL, { kind: 'tags', tags: ['donor'], replace: false })).toMatchObject({ unchanged: 2, fill: 1, replace: 0 });
    expect(await bulkCounts(db, ALL, { kind: 'tags', tags: ['donor'], replace: true })).toMatchObject({ unchanged: 1, fill: 1, replace: 1 });
  });

  it('compares field values in their stored form', async () => {
    expect(await bulkCounts(db, ALL, { kind: 'field', fieldId: SKILLS.id, value: ['o-sql'] })).toMatchObject({ unchanged: 1, fill: 1, replace: 1 });
    expect(await bulkCounts(db, ALL, { kind: 'field', fieldId: SKILLS.id, value: null })).toMatchObject({ unchanged: 1, fill: 0, replace: 2 });
  });

  it('counts a contact selected twice once and cleans tags like the server', async () => {
    expect((await bulkCounts(db, ['asha', 'asha'], { kind: 'level', levelId: WON })).selected).toBe(1);
    expect(cleanTags([' a ', 'b', 'a', '  '])).toEqual(['a', 'b']);
  });

  it('plans parts of at most BULK_BATCH contacts with their own operation ids', () => {
    const ids = Array.from({ length: BULK_BATCH * 2 + 1 }, (_, i) => `c${i}`);
    const plan = planBulk(ids, true);
    expect(plan.overwrite).toBe(true);
    expect(plan.parts.map((p) => p.contactIds.length)).toEqual([BULK_BATCH, BULK_BATCH, 1]);
    expect(new Set(plan.parts.map((p) => p.id)).size).toBe(3);
  });
});

function fakeClient(answer: (fn: string, args: Record<string, unknown>) => unknown) {
  const rpc = vi.fn(async (fn: string, args: Record<string, unknown>) => {
    const data = answer(fn, args);
    return data instanceof Error ? { data: null, error: { message: data.message, code: '22023' } } : { data, error: null };
  });
  return { client: { rpc } as unknown as SupabaseClient, rpc };
}

describe('import and bulk calls', () => {
  it('sends each batch in order and adds up the reports with file rows and names', async () => {
    const table = { headers: ['Name'], rows: Array.from({ length: IMPORT_BATCH + 2 }, (_, i) => [`P${i}`]) };
    const plan = planImport(prepareImport(table, ['full_name'], SCHEMA, new Map()).rows, P_EDIT, false);
    const { client, rpc } = fakeClient((_fn, args) => {
      const rows = args.p_rows as { id: string }[];
      return {
        created: rows.length - 1, skipped: 1, invalid: 0, added_to_pool: 0,
        rows: rows.map((r, i) => ({
          index: i + 1, id: r.id, status: i === 0 ? 'skipped' : 'created', reason: i === 0 ? 'duplicate' : null,
          matched_contact_id: i === 0 ? 'asha' : null, added_to_pool: false,
        })),
      };
    });
    const report = await supabaseAdmin(client).importContacts(plan);
    expect(rpc.mock.calls.map(([fn, a]) => [fn, a.p_batch_id, a.p_pool_id, a.p_add_existing])).toEqual(
      plan.batches.map((b) => ['import_contacts', b.id, P_EDIT, false]),
    );
    expect(report).toMatchObject({ created: IMPORT_BATCH, skipped: 2, invalid: 0, addedToPool: 0 });
    expect(report.rows.filter((r) => r.status === 'skipped')).toEqual([
      { row: 2, name: 'P0', status: 'skipped', reason: 'duplicate', matchedContactId: 'asha', addedToPool: false },
      { row: IMPORT_BATCH + 2, name: `P${IMPORT_BATCH}`, status: 'skipped', reason: 'duplicate', matchedContactId: 'asha', addedToPool: false },
    ]);
  });

  it('refuses a report it cannot read and maps server refusals', async () => {
    const plan = planImport(prepareImport({ headers: ['Name'], rows: [['A']] }, ['full_name'], SCHEMA, new Map()).rows, P_EDIT, false);
    await expect(supabaseAdmin(fakeClient(() => ({ created: 1 })).client).importContacts(plan)).rejects.toEqual(new AdminError('server'));
    await expect(supabaseAdmin(fakeClient(() => new Error('pool_archived')).client).importContacts(plan)).rejects.toEqual(
      new AdminError('pool_archived'),
    );
    await expect(
      supabaseAdmin(fakeClient(() => new Error('invalid_value')).client).bulkChange({ kind: 'field', fieldId: AGE.id, value: 1 }, planBulk(['a'], false)),
    ).rejects.toEqual(new AdminError('invalid_value'));
  });

  it('calls the bulk function of each change per part and adds up the counts', async () => {
    const { client, rpc } = fakeClient(() => ({ operation_id: 'x', applied: 2, skipped: 1, skipped_existing: 1 }));
    const api = supabaseAdmin(client);
    const two = planBulk(Array.from({ length: BULK_BATCH + 1 }, (_, i) => `c${i}`), true);
    expect(await api.bulkChange({ kind: 'level', levelId: WON }, two)).toEqual({ applied: 4, skipped: 2, kept: 2 });
    await api.bulkChange({ kind: 'tags', tags: ['a'], replace: false }, planBulk(['c1'], true));
    await api.bulkChange({ kind: 'tags', tags: ['a'], replace: true }, planBulk(['c1'], false));
    await api.bulkChange({ kind: 'field', fieldId: AGE.id, value: null }, planBulk(['c1'], true));
    expect(rpc.mock.calls.map(([fn, a]) => [fn, a.p_overwrite, a.p_level_id ?? a.p_tags ?? a.p_value])).toEqual([
      ['bulk_set_level', true, WON],
      ['bulk_set_level', true, WON],
      // Adding tags never overwrites; replacing them always does.
      ['bulk_set_tags', false, ['a']],
      ['bulk_set_tags', true, ['a']],
      ['bulk_set_field', true, null],
    ]);
    expect(rpc.mock.calls[0]![1].p_operation_id).toBe(two.parts[0]!.id);
    expect(rpc.mock.calls[1]![1].p_contact_ids).toEqual(['c' + BULK_BATCH]);
  });

  it('explains import reasons and bulk refusals', () => {
    expect(importReasonText('duplicate')).toBe('matches a contact already in the organisation');
    expect(importReasonText('invalid_value')).toBe('a value does not fit its field');
    expect(importReasonText('invalid_row')).toBe('the server refused the row');
    expect(adminErrorText('Setting the level', new AdminError('batch_too_large'))).toBe('Setting the level failed: too many contacts at once.');
  });
});
