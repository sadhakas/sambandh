import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { LocalDb, Statement } from '@/db/local';
import { memoryDriver } from '@/db/local/memory';
import { localTable, migrateLocalSchema, searchContacts, upsertStatement, type ServerRow } from '@/db/schema';

/**
 * Budget (§8.1, ~10,000 contacts per org), in-memory SQLite-WASM under Vitest:
 * - loading 10,000 contacts with phones, emails and tags through the same upserts the pull
 *   engine uses, in pull-sized pages of 500, takes under SEED_BUDGET_MS;
 * - every search query below answers in under QUERY_BUDGET_MS (worst of 5 runs).
 */
const CONTACTS = 10_000;
const PAGE = 500;
const SEED_BUDGET_MS = 20_000;
const QUERY_BUDGET_MS = 50;

const ORG = 'a0000000-0000-4000-8000-000000000001';
const T = '2026-10-09T10:00:00+00:00';
const FIRST = ['Ravi', 'Asha', 'Mohan', 'Priya', 'José', 'Fatima', 'Arjun', 'Lakshmi', 'रवि', 'Suresh', 'Anita', 'Kiran'];
const LAST = ['Kumar', 'Sharma', 'Rao', 'Iyer', 'Fernandes', 'Khan', 'Nair', 'Reddy', 'शर्मा', 'Patel', 'Das', 'Menon'];
const TAGS = ['donor', 'volunteer', 'vip', 'alumni', 'vendor'];

function rows(i: number): [string, ServerRow][] {
  const id = `c${i}`;
  const out: [string, ServerRow][] = [
    [
      'contacts',
      {
        id,
        org_id: ORG,
        full_name: `${FIRST[i % FIRST.length]} ${LAST[(i * 7) % LAST.length]} ${i}`,
        address: `${i} Main Road, Bengaluru`,
        source: 'manual',
        archived: i % 50 === 0,
        created_at: T,
        updated_at: T,
      },
    ],
    [
      'contact_phones',
      { id: `p${i}`, contact_id: id, org_id: ORG, value: `98${String(i).padStart(8, '0')}`, label: 'mobile', position: 0, normalised: `+9198${String(i).padStart(8, '0')}` },
    ],
    ['contact_emails', { id: `e${i}`, contact_id: id, org_id: ORG, value: `person${i}@example.org`, label: '', position: 0, normalised: `person${i}@example.org` }],
  ];
  if (i % 3 === 0) {
    out.push(['contact_phones', { id: `q${i}`, contact_id: id, org_id: ORG, value: `080 ${String(i).padStart(4, '0')} 1111`, label: 'home', position: 1, normalised: null }]);
  }
  if (i % 2 === 0) out.push(['contact_tags', { contact_id: id, org_id: ORG, tag: TAGS[i % TAGS.length] ?? 'x' }]);
  return out;
}

function statement([name, row]: [string, ServerRow]): Statement {
  const t = localTable(name);
  if (!t) throw new Error(name);
  return upsertStatement(t, row);
}

const driver = memoryDriver();
const NAME = 'bench';
let db: LocalDb;
let seedMs = 0;

beforeAll(async () => {
  await driver.destroy(NAME);
  db = await driver.open(NAME);
  await migrateLocalSchema(db);
  const start = performance.now();
  for (let p = 0; p < CONTACTS; p += PAGE) {
    // Children first, as a collapsed pull page may deliver them.
    const page = Array.from({ length: PAGE }, (_, k) => rows(p + k)).flat().reverse().map(statement);
    await db.transaction((tx) => tx.batch(page));
  }
  seedMs = performance.now() - start;
}, 120_000);

afterAll(async () => {
  await driver.destroy(NAME);
});

describe(`local search at ${CONTACTS} contacts`, () => {
  it(`loads ${CONTACTS} contacts in pages of ${PAGE} within ${SEED_BUDGET_MS} ms`, async () => {
    expect(await db.query('SELECT count(*) AS n FROM contacts')).toEqual([{ n: CONTACTS }]);
    expect(await db.query('SELECT count(*) AS n FROM contact_search')).toEqual([{ n: CONTACTS }]);
    console.info(`seed ${CONTACTS} contacts: ${seedMs.toFixed(0)} ms`);
    expect(seedMs).toBeLessThan(SEED_BUDGET_MS);
  });

  const queries: [string, (n: number) => void][] = [
    ['r', (n) => expect(n).toBe(50)],
    ['ravi', (n) => expect(n).toBe(50)],
    ['ravi kumar', (n) => expect(n).toBeGreaterThan(0)],
    ['priya 1239', (n) => expect(n).toBe(1)],
    ['रवि', (n) => expect(n).toBe(50)],
    ['jose', (n) => expect(n).toBe(50)],
    ['person4242@example.org', (n) => expect(n).toBe(1)],
    ['donor', (n) => expect(n).toBe(50)],
    ['9800004242', (n) => expect(n).toBe(1)],
    ['98', (n) => expect(n).toBe(50)],
    ['4242', (n) => expect(n).toBeGreaterThan(0)],
    ['080 4242', (n) => expect(n).toBeGreaterThan(0)],
    ['bengaluru', (n) => expect(n).toBe(50)],
    ['zzzz', (n) => expect(n).toBe(0)],
  ];

  it.each(queries)(`"%s" answers within ${QUERY_BUDGET_MS} ms`, async (text, check) => {
    let worst = 0;
    let n = 0;
    for (let run = 0; run < 5; run++) {
      const start = performance.now();
      n = (await searchContacts(db, { text, orgId: ORG })).length;
      worst = Math.max(worst, performance.now() - start);
    }
    console.info(`search "${text}": ${n} hits, worst ${worst.toFixed(1)} ms`);
    check(n);
    expect(worst).toBeLessThan(QUERY_BUDGET_MS);
  });
});
