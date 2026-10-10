import { beforeEach, describe, expect, it } from 'vitest';
import type { LocalDb } from '@/db/local';
import { memoryDriver } from '@/db/local/memory';
import { localTable, migrateLocalSchema, upsertStatement, type ServerRow } from '@/db/schema';
import {
  findMatches,
  MatchMarks,
  normaliseEmail,
  normalisePhone,
  searchAllOrgs,
  unifiedContact,
  type MarkTransport,
} from '@/matching';
import { addContactPhone, createContact, MutationError } from '@/mutations';
import { SyncError } from '@/sync';

const ME = '00000000-0000-4000-8000-0000000000e1';
const O_IN = '00000000-0000-4000-8000-000000000001';
const O_GB = '00000000-0000-4000-8000-000000000002';
const O_NONE = '00000000-0000-4000-8000-000000000003';
const P1 = '00000000-0000-4000-8000-0000000000a1';
const P2 = '00000000-0000-4000-8000-0000000000a2';
const P_GB = '00000000-0000-4000-8000-0000000000a3';
const P_NONE = '00000000-0000-4000-8000-0000000000a4';
const T = '2026-10-01T09:00:00+00:00';

const driver = memoryDriver();
let db: LocalDb;
let seq = 0;
let rowSeq = 0;

async function put(table: string, row: ServerRow, target: LocalDb = db) {
  const s = upsertStatement(localTable(table)!, row);
  await target.run(s.sql, s.params);
}

const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;

async function seedOrgs(target: LocalDb = db) {
  await put('orgs', { id: O_IN, name: 'India Org', created_at: T, default_country: 'IN' }, target);
  await put('orgs', { id: O_GB, name: 'UK Org', created_at: T, default_country: 'GB' }, target);
  await put('orgs', { id: O_NONE, name: 'No Country', created_at: T, default_country: null }, target);
  const pools: [string, string, string][] = [
    [P1, O_IN, 'Students'],
    [P2, O_IN, 'Parents'],
    [P_GB, O_GB, 'London'],
    [P_NONE, O_NONE, 'Misc'],
  ];
  for (const [pid, org, name] of pools) {
    await put('pools', { id: pid, org_id: org, name, description: '', color: '', archived: false, created_at: T }, target);
    await target.run('INSERT INTO my_pool_roles (pool_id, org_id, role, implicit) VALUES (?, ?, ?, 0)', [
      pid,
      org,
      'editor',
    ]);
  }
}

const orgOf = (pool: string) => ({ [P1]: O_IN, [P2]: O_IN, [P_GB]: O_GB, [P_NONE]: O_NONE })[pool]!;

interface Seed {
  pools: string[];
  name?: string;
  address?: string;
  archived?: boolean;
  /** [raw value, server-normalised value]; the server value is null for an unsynced row. */
  phones?: [string, string | null][];
  emails?: string[];
}

/** A synced contact as the pull engine would store it. */
async function contact(n: number, s: Seed, target: LocalDb = db): Promise<string> {
  const cid = id(n);
  const org = orgOf(s.pools[0]!);
  await put(
    'contacts',
    {
      id: cid, org_id: org, full_name: s.name ?? `Contact ${n}`, address: s.address ?? '', photo_path: null,
      level_id: null, source: 'manual', source_ref: null, archived: s.archived ?? false, archived_at: null,
      created_by: ME, created_at: T, updated_at: T,
    },
    target,
  );
  for (const p of s.pools) {
    await put('contact_pools', { contact_id: cid, pool_id: p, org_id: org, added_by: ME, added_at: T }, target);
  }
  for (const [i, [value, normalised]] of (s.phones ?? []).entries()) {
    await put(
      'contact_phones',
      { id: id(0x100000 + ++rowSeq), contact_id: cid, org_id: org, value, label: '', position: i, normalised },
      target,
    );
  }
  for (const [i, value] of (s.emails ?? []).entries()) {
    await put(
      'contact_emails',
      { id: id(0x200000 + ++rowSeq), contact_id: cid, org_id: org, value, label: '', position: i, normalised: normaliseEmail(value) },
      target,
    );
  }
  return cid;
}

async function mark(row: { kind: string; contact_a?: string; contact_b?: string; value?: string }) {
  const [a, b] = [row.contact_a ?? null, row.contact_b ?? null].sort((x, y) => (x ?? '').localeCompare(y ?? ''));
  await put('match_marks', {
    id: id(0x300000 + ++rowSeq), kind: row.kind, contact_a: row.kind === 'not_same_person' ? a : null,
    contact_b: row.kind === 'not_same_person' ? b : null, value: row.value ?? null, created_at: T,
  });
}

const matchIds = async (cid: string, opts = {}) => ((await findMatches(db, [cid], opts)).get(cid) ?? []).map((m) => m.id);

beforeEach(async () => {
  db = await driver.open(`matching-unit-${++seq}`);
  await migrateLocalSchema(db);
  await seedOrgs();
});

describe('normalisation (mirrors the server)', () => {
  it('normalises international numbers whatever the country', () => {
    expect(normalisePhone('+91 98450 12345', null)).toBe('+919845012345');
    expect(normalisePhone('0091-98450-12345', null)).toBe('+919845012345');
    expect(normalisePhone(' +44 (7700) 900123 ', 'IN')).toBe('+447700900123');
  });

  it('uses the default country and strips its trunk prefix for national numbers', () => {
    expect(normalisePhone('098450 12345', 'IN')).toBe('+919845012345');
    expect(normalisePhone('98450 12345', 'in')).toBe('+919845012345');
    expect(normalisePhone('07700 900123', 'GB')).toBe('+447700900123');
    expect(normalisePhone('(415) 555-0100', 'US')).toBe('+14155550100');
    expect(normalisePhone('612 345 678', 'ES')).toBe('+34612345678');
  });

  it('returns null for what the server cannot normalise', () => {
    expect(normalisePhone('098450 12345', null)).toBeNull();
    expect(normalisePhone('098450 12345', 'XX')).toBeNull();
    expect(normalisePhone('', 'IN')).toBeNull();
    expect(normalisePhone(null, 'IN')).toBeNull();
    expect(normalisePhone('no digits', 'IN')).toBeNull();
    expect(normalisePhone('+123456', null)).toBeNull();
    expect(normalisePhone('+1234567890123456', null)).toBeNull();
    expect(normalisePhone('+0123456789', null)).toBeNull();
  });

  it('lowercases and trims emails', () => {
    expect(normaliseEmail('  Asha@Example.COM ')).toBe('asha@example.com');
    expect(normaliseEmail('   ')).toBeNull();
    expect(normaliseEmail(null)).toBeNull();
  });
});

describe('findMatches', () => {
  it('matches contacts across pools of one org by phone in any format', async () => {
    const a = await contact(1, { pools: [P1], phones: [['098450 12345', '+919845012345']] });
    const b = await contact(2, { pools: [P2], phones: [['+91 98450-12345', '+919845012345']] });
    const c = await contact(3, { pools: [P2], phones: [['+91 98450 99999', '+919845099999']] });
    expect(await matchIds(a)).toEqual([b]);
    expect(await matchIds(b)).toEqual([a]);
    expect(await matchIds(c)).toEqual([]);
    const [m] = (await findMatches(db, [a])).get(a)!;
    expect(m!.on).toEqual(['+919845012345']);
  });

  it('matches across the account\'s orgs using each org\'s default country', async () => {
    const a = await contact(1, { pools: [P1], phones: [['098450 12345', '+919845012345']] });
    const g = await contact(2, { pools: [P_GB], phones: [['0091 98450 12345', '+919845012345']] });
    const none = await contact(3, { pools: [P_NONE], phones: [['98450 12345', null]] });
    expect(await matchIds(a)).toEqual([g]);
    expect(await matchIds(g)).toEqual([a]);
    expect(await matchIds(none)).toEqual([]);
  });

  it('matches emails case-insensitively', async () => {
    const a = await contact(1, { pools: [P1], emails: ['Asha@Example.com'] });
    const g = await contact(2, { pools: [P_GB], emails: ['asha@example.com '] });
    expect(await matchIds(a)).toEqual([g]);
  });

  it('normalises unsynced local phones and emails like the server will', async () => {
    const synced = await contact(1, { pools: [P_GB], phones: [['+91 98450 12345', '+919845012345']] });
    const ctx = { db, userId: ME };
    const local = await createContact(ctx, { poolId: P1, fullName: 'Typed offline', phones: [{ value: '098450 12345' }] });
    const [row] = await db.query<{ normalised: string | null }>('SELECT normalised FROM contact_phones WHERE contact_id = ?', [
      local,
    ]);
    expect(row!.normalised).toBeNull();
    expect(await matchIds(local)).toEqual([synced]);
    expect(await matchIds(synced)).toEqual([local]);

    const other = await contact(2, { pools: [P2], phones: [['+447700900123', '+447700900123']] });
    await addContactPhone(ctx, other, { value: '+91 (98450) 12345' });
    expect(await matchIds(synced)).toEqual([local, other].sort());
  });

  it('leaves archived contacts out unless asked', async () => {
    const a = await contact(1, { pools: [P1], phones: [['+919845012345', '+919845012345']] });
    const arch = await contact(2, { pools: [P2], archived: true, phones: [['+919845012345', '+919845012345']] });
    expect(await matchIds(a)).toEqual([]);
    expect(await matchIds(a, { includeArchived: true })).toEqual([arch]);
  });

  it('honours "ignore for matching" marks on phones and emails', async () => {
    const a = await contact(1, { pools: [P1], phones: [['+919845012345', '+919845012345']], emails: ['office@school.org'] });
    const b = await contact(2, { pools: [P_GB], phones: [['+919845012345', '+919845012345']] });
    const c = await contact(3, { pools: [P2], emails: ['OFFICE@school.org'] });
    expect(await matchIds(a)).toEqual([b, c]);
    await mark({ kind: 'ignore_value', value: '+919845012345' });
    expect(await matchIds(a)).toEqual([c]);
    await mark({ kind: 'ignore_value', value: 'office@school.org' });
    expect(await matchIds(a)).toEqual([]);
    expect(await matchIds(b)).toEqual([]);
  });

  it('honours "not the same person" marks for that pair only, in either order', async () => {
    const phone: [string, string] = ['+919845012345', '+919845012345'];
    const a = await contact(1, { pools: [P1], phones: [phone] });
    const b = await contact(2, { pools: [P2], phones: [phone] });
    const c = await contact(3, { pools: [P_GB], phones: [phone] });
    await mark({ kind: 'not_same_person', contact_a: b, contact_b: a });
    expect(await matchIds(a)).toEqual([c]);
    expect(await matchIds(b)).toEqual([c]);
    expect(await matchIds(c)).toEqual([a, b]);
  });

  it('answers for several contacts at once and never matches a contact with itself', async () => {
    const a = await contact(1, { pools: [P1], phones: [['+919845012345', '+919845012345'], ['+91 98450 12345', '+919845012345']] });
    const b = await contact(2, { pools: [P2], phones: [['+919845012345', '+919845012345']] });
    const lone = await contact(3, { pools: [P2], phones: [['+447700900123', '+447700900123']] });
    const all = await findMatches(db, [a, b, lone]);
    expect(all.get(a)!.map((m) => m.id)).toEqual([b]);
    expect(all.get(b)!.map((m) => m.id)).toEqual([a]);
    expect(all.get(lone)).toEqual([]);
  });
});

describe('unifiedContact', () => {
  it('lists the opened contact first, then matches from its pool, its org, then other orgs', async () => {
    const phone: [string, string] = ['+919845012345', '+919845012345'];
    const opened = await contact(1, { pools: [P1], name: 'Asha Rao', phones: [phone] });
    const otherOrg = await contact(2, { pools: [P_GB], name: 'Asha (UK)', phones: [phone] });
    const sameOrg = await contact(3, { pools: [P2], name: 'Asha R', phones: [phone] });
    const samePool = await contact(4, { pools: [P1, P2], name: 'A. Rao', phones: [phone] });
    const u = (await unifiedContact(db, opened, { poolId: P1 }))!;
    expect(u.contact.id).toBe(opened);
    expect(u.matches.map((m) => m.contact.id)).toEqual([samePool, sameOrg, otherOrg]);
    expect(u.matches[0]!.contact.pools.map((p) => p.name)).toEqual(['Parents', 'Students']);
    expect(u.matches[2]!.contact).toMatchObject({ orgId: O_GB, orgName: 'UK Org', pools: [{ id: P_GB, name: 'London' }] });
    expect(u.matches[2]!.on).toEqual(['+919845012345']);
  });

  it('shows the opened contact\'s values first and differing values underneath, labelled', async () => {
    const opened = await contact(1, {
      pools: [P1], name: 'Asha Rao', address: 'MG Road',
      phones: [['098450 12345', '+919845012345']], emails: ['asha@example.com'],
    });
    const other = await contact(2, {
      pools: [P_GB], name: 'Asha Rao', address: 'Baker Street',
      phones: [['+91 98450 12345', '+919845012345'], ['07700 900123', '+447700900123']],
      emails: ['ASHA@example.com', 'asha.rao@work.example'],
    });
    const u = (await unifiedContact(db, opened))!;
    expect(u.phones.map((v) => [v.value, v.from?.id ?? null])).toEqual([
      ['098450 12345', null],
      ['07700 900123', other],
    ]);
    expect(u.emails.map((v) => [v.value, v.from?.id ?? null])).toEqual([
      ['asha@example.com', null],
      ['asha.rao@work.example', other],
    ]);
    expect(u.names.map((v) => [v.value, v.from?.id ?? null])).toEqual([['Asha Rao', null]]);
    expect(u.addresses.map((v) => [v.value, v.from?.orgName ?? null])).toEqual([
      ['MG Road', null],
      ['Baker Street', 'UK Org'],
    ]);
    const before = await db.query('SELECT * FROM contact_phones ORDER BY id');
    expect(await db.query('SELECT * FROM contact_phones ORDER BY id')).toEqual(before);
  });

  it('returns null for a contact this account does not hold', async () => {
    expect(await unifiedContact(db, id(999))).toBeNull();
  });
});

describe('searchAllOrgs', () => {
  it('groups matched contacts from every org of the account into one entry', async () => {
    const phone: [string, string] = ['+919845012345', '+919845012345'];
    const a = await contact(1, { pools: [P1], name: 'Asha Rao', phones: [phone] });
    const g = await contact(2, { pools: [P_GB], name: 'Asha K Rao', phones: [phone] });
    const x = await contact(3, { pools: [P2], name: 'A. Rao', phones: [phone] });
    const other = await contact(4, { pools: [P_NONE], name: 'Asha Menon' });
    const groups = await searchAllOrgs(db, { text: 'asha' });
    expect(groups.map((gr) => [gr.contact.id, gr.matches.map((m) => m.id)])).toEqual([
      [other, []],
      [a, [x, g]],
    ]);
    expect(groups[1]!.contact).toMatchObject({ orgName: 'India Org', fullName: 'Asha Rao' });
  });

  it('keeps each contact in a single entry and respects marks', async () => {
    const phone: [string, string] = ['+919845012345', '+919845012345'];
    const a = await contact(1, { pools: [P1], name: 'Asha A', phones: [phone] });
    const b = await contact(2, { pools: [P_GB], name: 'Asha B', phones: [phone] });
    await mark({ kind: 'not_same_person', contact_a: a, contact_b: b });
    const groups = await searchAllOrgs(db, { text: 'asha' });
    expect(groups.map((gr) => [gr.contact.id, gr.matches.map((m) => m.id)])).toEqual([
      [a, []],
      [b, []],
    ]);
  });
});

describe('per-account isolation', () => {
  it('never matches or finds contacts held by another account on the same device', async () => {
    const other = await driver.open(`matching-unit-other-${seq}`);
    await migrateLocalSchema(other);
    await seedOrgs(other);
    const phone: [string, string] = ['+919845012345', '+919845012345'];
    const mine = await contact(1, { pools: [P1], name: 'Asha Mine', phones: [phone] });
    const theirs = await contact(2, { pools: [P2], name: 'Asha Theirs', phones: [phone] }, other);
    expect(await matchIds(mine)).toEqual([]);
    expect((await unifiedContact(db, mine))!.matches).toEqual([]);
    expect(await unifiedContact(db, theirs)).toBeNull();
    expect((await searchAllOrgs(db, { text: 'asha' })).map((g) => g.contact.id)).toEqual([mine]);
    expect((await searchAllOrgs(other, { text: 'asha' })).map((g) => g.contact.id)).toEqual([theirs]);
    await other.close();
  });
});

describe('MatchMarks', () => {
  function fake(fail?: Error) {
    const calls: unknown[] = [];
    let pulls = 0;
    const transport: MarkTransport = {
      async set(m) {
        calls.push(['set', m]);
        if (fail) throw fail;
        return m.id;
      },
      async clear(markId) {
        calls.push(['clear', markId]);
        if (fail) throw fail;
      },
    };
    const marks = new MatchMarks({
      db,
      transport,
      pull: async () => {
        pulls++;
      },
    });
    return { marks, calls, pulls: () => pulls };
  }

  it('sends normalised ignore values and pulls the marks stream', async () => {
    const f = fake();
    const markId = await f.marks.ignoreValue('0091 98450 12345');
    expect(f.calls).toEqual([['set', { id: markId, kind: 'ignore_value', value: '+919845012345' }]]);
    await f.marks.ignoreValue(' Office@School.org ');
    expect(f.calls[1]).toEqual(['set', expect.objectContaining({ value: 'office@school.org' })]);
    expect(f.pulls()).toBe(2);
  });

  it('refuses values the server would refuse without calling it', async () => {
    const f = fake();
    await expect(f.marks.ignoreValue('98450 12345')).rejects.toEqual(new MutationError('invalid_value'));
    await expect(f.marks.ignoreValue('  ')).rejects.toEqual(new MutationError('invalid_value'));
    expect(f.calls).toEqual([]);
  });

  it('prechecks "not the same person" against locally held contacts', async () => {
    const a = await contact(1, { pools: [P1] });
    const b = await contact(2, { pools: [P_GB] });
    const f = fake();
    await expect(f.marks.notSamePerson(a, a)).rejects.toEqual(new MutationError('invalid_mark'));
    await expect(f.marks.notSamePerson(a, id(999))).rejects.toEqual(new MutationError('not_found'));
    expect(f.calls).toEqual([]);
    const markId = await f.marks.notSamePerson(b, a);
    expect(f.calls).toEqual([['set', { id: markId, kind: 'not_same_person', contact_a: b, contact_b: a }]]);
    expect(f.pulls()).toBe(1);
  });

  it('reports server refusals as mutation errors and transport failures as sync errors', async () => {
    const a = await contact(1, { pools: [P1] });
    const b = await contact(2, { pools: [P_GB] });
    await expect(fake(new MutationError('not_found')).marks.notSamePerson(a, b)).rejects.toEqual(
      new MutationError('not_found'),
    );
    const offline = fake(new SyncError('offline'));
    await expect(offline.marks.clear(id(5))).rejects.toEqual(new SyncError('offline'));
    expect(offline.pulls()).toBe(0);
  });

  it('keeps a stored mark when the follow-up pull fails (the next sync delivers it)', async () => {
    const marks = new MatchMarks({
      db,
      transport: { set: async (m) => m.id, clear: async () => undefined },
      pull: async () => {
        throw new SyncError('offline');
      },
    });
    await expect(marks.ignoreValue('+919845012345')).resolves.toMatch(/^[0-9a-f-]{36}$/);
    await expect(marks.clear(id(5))).resolves.toBeUndefined();
  });

  it('lists this account\'s marks', async () => {
    const a = await contact(1, { pools: [P1] });
    const b = await contact(2, { pools: [P_GB] });
    await mark({ kind: 'not_same_person', contact_a: a, contact_b: b });
    await mark({ kind: 'ignore_value', value: '+919845012345' });
    const f = fake();
    expect((await f.marks.forContact(a)).map((m) => m.kind)).toEqual(['not_same_person']);
    expect((await f.marks.ignored()).map((m) => m.value)).toEqual(['+919845012345']);
  });
});
