import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { userVersion, type LocalDb } from '@/db/local';
import { memoryDriver } from '@/db/local/memory';
import {
  deleteStatement,
  LOCAL_MIGRATIONS,
  LOCAL_ONLY_TABLES,
  LOCAL_TABLES,
  localTable,
  matchQuery,
  migrateLocalSchema,
  phoneQuery,
  searchContacts,
  upsertStatement,
  type LocalTable,
  type ServerRow,
} from '@/db/schema';

const driver = memoryDriver();
const NAME = 'schema-test';
let db: LocalDb;

const ORG_A = 'a0000000-0000-4000-8000-000000000001';
const ORG_B = 'b0000000-0000-4000-8000-000000000001';
const T = '2026-10-09T10:00:00+00:00';

function table(name: string): LocalTable {
  const t = localTable(name);
  if (!t) throw new Error(`no table ${name}`);
  return t;
}

async function put(name: string, row: ServerRow): Promise<void> {
  const s = upsertStatement(table(name), row);
  await db.run(s.sql, s.params);
}

function contact(id: string, full_name: string, extra: ServerRow = {}): ServerRow {
  return {
    id,
    org_id: ORG_A,
    full_name,
    address: '',
    photo_path: null,
    level_id: null,
    source: 'manual',
    source_ref: null,
    archived: false,
    archived_at: null,
    created_by: null,
    created_at: T,
    updated_at: T,
    ...extra,
  };
}

const phone = (id: string, contact_id: string, value: string, normalised: string | null, org_id = ORG_A) => ({
  id,
  contact_id,
  org_id,
  value,
  label: 'mobile',
  position: 0,
  normalised,
});

const ids = async (text: string, orgId: string | null = ORG_A, includeArchived = false) =>
  (await searchContacts(db, { text, orgId, includeArchived })).map((h) => h.id);

beforeEach(async () => {
  await driver.destroy(NAME);
  db = await driver.open(NAME);
  await migrateLocalSchema(db);
});

afterEach(async () => {
  await driver.destroy(NAME);
});

describe('local schema migrations', () => {
  it('migrates a fresh db to the latest version and is idempotent', async () => {
    expect(await userVersion(db)).toBe(LOCAL_MIGRATIONS.length);
    expect(await migrateLocalSchema(db)).toBe(LOCAL_MIGRATIONS.length);
  });

  it('creates exactly the declared tables', async () => {
    const rows = await db.query<{ name: string }>(
      `SELECT name FROM sqlite_master WHERE type = 'table'
       AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '%\\_data' ESCAPE '\\' AND name NOT LIKE '%\\_idx' ESCAPE '\\'
       AND name NOT LIKE '%\\_content' ESCAPE '\\' AND name NOT LIKE '%\\_docsize' ESCAPE '\\'
       AND name NOT LIKE '%\\_config' ESCAPE '\\' ORDER BY name`,
    );
    const expected = [...LOCAL_TABLES.map((t) => t.table), ...LOCAL_ONLY_TABLES, 'contact_search', 'phone_digits'];
    expect(rows.map((r) => r.name)).toEqual([...expected].sort());
  });

  it.each(LOCAL_TABLES.map((t) => [t.table, t] as const))('%s mirrors the server columns and key', async (_n, t) => {
    const info = await db.query<{ name: string; pk: number }>(`PRAGMA table_info(${t.table})`);
    expect(info.map((c) => c.name).filter((c) => c !== 'rid')).toEqual([...t.columns]);
    const pk = info.filter((c) => c.pk > 0).map((c) => c.name);
    if (pk.length === 1 && pk[0] === 'rid') {
      const unique = await db.query<{ name: string }>(
        `SELECT ii.name FROM pragma_index_list('${t.table}') il, pragma_index_info(il.name) ii WHERE il."unique" = 1 AND il.origin = 'u'`,
      );
      expect(unique.map((c) => c.name)).toEqual([...t.key]);
    } else {
      expect(pk).toEqual([...t.key]);
    }
  });

  it('every per-org synced table carries org_id (needed to wipe one org)', () => {
    for (const t of LOCAL_TABLES.filter((x) => x.source === 'sync')) expect(t.columns).toContain('org_id');
  });
});

describe('row mapping', () => {
  it('stores booleans as 0/1 and jsonb as JSON text, round-trips on update with stable rowid', async () => {
    await put('contacts', contact('c1', 'Asha', { archived: true }));
    await put('contact_field_values', {
      contact_id: 'c1',
      field_id: 'f1',
      org_id: ORG_A,
      value: ['opt-1', 'opt-2'],
      updated_at: T,
    });
    const [before] = await db.query<{ rid: number }>('SELECT rid FROM contacts');
    await put('contacts', contact('c1', 'Asha Rao', { archived: false }));
    expect(await db.query('SELECT rid, full_name, archived FROM contacts')).toEqual([
      { rid: before?.rid ?? -1, full_name: 'Asha Rao', archived: 0 },
    ]);
    expect(await db.query("SELECT json_extract(value, '$[1]') AS v FROM contact_field_values")).toEqual([{ v: 'opt-2' }]);
  });

  it('stores a JSON null value as JSON, not SQL NULL', async () => {
    await put('contact_field_values', { contact_id: 'c1', field_id: 'f1', org_id: ORG_A, value: null, updated_at: T });
    expect(await db.query('SELECT value FROM contact_field_values')).toEqual([{ value: 'null' }]);
  });

  it('rejects a missing required column, an invalid boolean and invalid JSON', async () => {
    const { org_id: _omit, ...noOrg } = contact('c1', 'Asha');
    void _omit;
    await expect(put('contacts', noOrg)).rejects.toThrow(/NOT NULL/);
    await expect(db.run("UPDATE contacts SET archived = 2 WHERE id = 'c1'")).resolves.toEqual({ changes: 0 });
    await put('contacts', contact('c1', 'Asha'));
    await expect(db.run("UPDATE contacts SET archived = 2 WHERE id = 'c1'")).rejects.toThrow(/CHECK/);
    await expect(
      db.run("INSERT INTO timeline_entries (id, org_id, contact_id, kind, data, body, created_at, occurred_at) VALUES ('t', 'o', 'c1', 'note', '{bad', '', 'x', 'x')"),
    ).rejects.toThrow(/CHECK/);
  });

  it('deleteStatement checks the key arity and deletes by composite key', async () => {
    await put('contact_tags', { contact_id: 'c1', org_id: ORG_A, tag: 'vip' });
    await put('contact_tags', { contact_id: 'c1', org_id: ORG_A, tag: 'donor' });
    expect(() => deleteStatement(table('contact_tags'), ['c1'])).toThrow(/2 parts/);
    const s = deleteStatement(table('contact_tags'), ['c1', 'vip']);
    await db.run(s.sql, s.params);
    expect(await db.query('SELECT tag FROM contact_tags')).toEqual([{ tag: 'donor' }]);
  });
});

describe('contact cascade and ordering', () => {
  it('accepts children before their contact and indexes them once the contact arrives', async () => {
    await put('contact_phones', phone('p1', 'c1', '+91 98450 12345', '+919845012345'));
    await put('contact_tags', { contact_id: 'c1', org_id: ORG_A, tag: 'volunteer' });
    expect(await ids('volunteer')).toEqual([]);
    await put('contacts', contact('c1', 'Ravi'));
    expect(await ids('volunteer')).toEqual(['c1']);
    expect(await ids('12345')).toEqual(['c1']);
  });

  it('deleting a contact removes all its children and search rows, leaving others', async () => {
    for (const c of ['c1', 'c2']) {
      await put('contacts', contact(c, `Name ${c}`));
      await put('contact_phones', phone(`p-${c}`, c, '98450 12345', null));
      await put('contact_emails', { id: `e-${c}`, contact_id: c, org_id: ORG_A, value: `${c}@x.in`, label: '', position: 0, normalised: `${c}@x.in` });
      await put('contact_tags', { contact_id: c, org_id: ORG_A, tag: 't' });
      await put('contact_pools', { contact_id: c, pool_id: 'pool', org_id: ORG_A, added_by: null, added_at: T });
      await put('contact_field_values', { contact_id: c, field_id: 'f', org_id: ORG_A, value: 1, updated_at: T });
      await put('timeline_entries', {
        id: `t-${c}`, org_id: ORG_A, contact_id: c, kind: 'note', event_type: null, data: {}, body: 'hi',
        call_outcome: null, author_id: 'u', created_at: T, occurred_at: T, occurred_at_changed: false,
        edited_at: null, deleted_at: null, deleted_by: null, bulk_operation_id: null,
      });
      await put('reminders', {
        id: `r-${c}`, org_id: ORG_A, contact_id: c, title: 'call', due_date: '2026-10-10', due_time: null,
        visibility: 'shared', owner_id: 'u', assignee_id: null, done: false, done_at: null, done_by: null,
        created_at: T, timezone: 'Asia/Kolkata', due_at: T,
      });
    }
    const s = deleteStatement(table('contacts'), ['c1']);
    await db.run(s.sql, s.params);
    for (const t of ['contact_phones', 'contact_emails', 'contact_tags', 'contact_pools', 'contact_field_values', 'timeline_entries', 'reminders']) {
      expect(await db.query(`SELECT contact_id FROM ${t}`), t).toEqual([{ contact_id: 'c2' }]);
    }
    expect(await db.query('SELECT count(*) AS n FROM contact_search')).toEqual([{ n: 1 }]);
    expect(await db.query('SELECT count(*) AS n FROM phone_digits')).toEqual([{ n: 1 }]);
    expect(await ids('12345')).toEqual(['c2']);
  });

  it('deleting a field group removes its members', async () => {
    await put('field_groups', { id: 'g1', org_id: ORG_A, name: 'Student', created_at: T });
    await put('field_group_members', { group_id: 'g1', field_id: 'f1', org_id: ORG_A });
    const s = deleteStatement(table('field_groups'), ['g1']);
    await db.run(s.sql, s.params);
    expect(await db.query('SELECT * FROM field_group_members')).toEqual([]);
  });
});

describe('outbox, cursors and kv', () => {
  it('keeps mutations in insertion order and refuses a duplicate mutation id', async () => {
    const add = (id: string) =>
      db.run('INSERT INTO outbox (id, org_id, type, args, created_at) VALUES (?, ?, ?, ?, ?)', [id, ORG_A, 'add_note', '{}', T]);
    await add('m2');
    await add('m1');
    await add('m3');
    expect((await db.query('SELECT id FROM outbox ORDER BY ord')).map((r) => r.id)).toEqual(['m2', 'm1', 'm3']);
    await expect(add('m1')).rejects.toThrow(/UNIQUE/);
    await expect(
      db.run("INSERT INTO outbox (id, org_id, type, args, created_at) VALUES ('m4', 'o', 't', 'nope', 'x')"),
    ).rejects.toThrow(/CHECK/);
  });

  it('sync cursors default to 0 and cannot go negative', async () => {
    await db.run("INSERT INTO sync_cursor (stream) VALUES ('marks')");
    expect(await db.query('SELECT stream, cursor FROM sync_cursor')).toEqual([{ stream: 'marks', cursor: 0 }]);
    await expect(db.run("UPDATE sync_cursor SET cursor = -1 WHERE stream = 'marks'")).rejects.toThrow(/CHECK/);
  });
});

describe('local search', () => {
  beforeEach(async () => {
    await put('contacts', contact('c1', 'Ravi Kumar', { address: 'Jayanagar, Bengaluru' }));
    await put('contacts', contact('c2', 'José Fernandes'));
    await put('contacts', contact('c3', 'रवि शर्मा'));
    await put('contacts', contact('c4', 'Ravi Archived', { archived: true }));
    await put('contacts', contact('b1', 'Ravi Other Org', { org_id: ORG_B }));
    await put('contact_phones', phone('p1', 'c1', '098450 12345', '+919845012345'));
    await put('contact_phones', phone('p2', 'b1', '+91-98450-99999', '+919845099999', ORG_B));
    await put('contact_emails', { id: 'e2', contact_id: 'c2', org_id: ORG_A, value: 'Jose.F@Example.org', label: '', position: 0, normalised: 'jose.f@example.org' });
    await put('contact_tags', { contact_id: 'c2', org_id: ORG_A, tag: 'donor' });
  });

  it('matches name prefixes, address, email, tag, diacritics and Devanagari', async () => {
    expect(await ids('rav')).toEqual(['c1']);
    expect(await ids('ravi kum')).toEqual(['c1']);
    expect(await ids('bengaluru')).toEqual(['c1']);
    expect(await ids('jose')).toEqual(['c2']);
    expect(await ids('example.org')).toEqual(['c2']);
    expect(await ids('donor')).toEqual(['c2']);
    expect(await ids('रवि')).toEqual(['c3']);
    expect(await ids('nobody')).toEqual([]);
    expect(await ids('   ')).toEqual([]);
  });

  it('matches phone digit substrings regardless of formatting', async () => {
    expect(await ids('9845012345')).toEqual(['c1']);
    expect(await ids('98450 12')).toEqual(['c1']);
    expect(await ids('+91 98450 12345')).toEqual(['c1']);
    expect(await ids('450123')).toEqual(['c1']);
  });

  it('filters by org, searches all orgs when org is null, and hides archived unless asked', async () => {
    expect(await ids('ravi', ORG_B)).toEqual(['b1']);
    expect((await ids('ravi', null)).sort()).toEqual(['b1', 'c1']);
    expect((await ids('ravi', ORG_A, true)).sort()).toEqual(['c1', 'c4']);
    expect(await ids('98450', null)).toHaveLength(2);
  });

  it('reindexes when names, phones, emails or tags change', async () => {
    await put('contacts', contact('c1', 'Mohan Das'));
    expect(await ids('ravi')).toEqual([]);
    expect(await ids('mohan')).toEqual(['c1']);
    await put('contact_tags', { contact_id: 'c1', org_id: ORG_A, tag: 'board' });
    expect(await ids('board')).toEqual(['c1']);
    await put('contact_phones', phone('p1', 'c1', '080 2222 3333', null));
    expect(await ids('12345')).toEqual([]);
    expect(await ids('22223333')).toEqual(['c1']);
    const del = deleteStatement(table('contact_emails'), ['e2']);
    await db.run(del.sql, del.params);
    expect(await ids('example')).toEqual([]);
    expect(await ids('jose')).toEqual(['c2']);
  });

  it('treats FTS syntax in user input as plain words', async () => {
    for (const q of ['"', 'ravi OR', 'NEAR(ravi', 'ravi*', '-ravi', 'a:b', "o'brien", '^ravi']) {
      await expect(searchContacts(db, { text: q, orgId: ORG_A })).resolves.toBeDefined();
    }
    expect(matchQuery('ravi "kumar" OR')).toBe('"ravi"* "kumar"* "OR"*');
    expect(phoneQuery('98')).toBeNull();
    expect(phoneQuery('ravi 984')).toBeNull();
    expect(phoneQuery('(080) 2222')).toBe('"0802222"');
  });

  it('respects the limit', async () => {
    for (let i = 0; i < 30; i++) await put('contacts', contact(`x${i}`, `Ravi ${i}`));
    expect(await searchContacts(db, { text: 'ravi', orgId: ORG_A, limit: 10 })).toHaveLength(10);
  });
});
