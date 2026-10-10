import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { LocalDb, Statement } from '@/db/local';
import { memoryDriver } from '@/db/local/memory';
import { localTable, migrateLocalSchema, upsertStatement, type ServerRow } from '@/db/schema';
import { EMPTY_FILTER, levelColumns, listContacts, loadLevelContacts, NO_LEVEL, type ContactFilter } from '@/contacts';

/**
 * Budget (§3.6, ~10,000 contacts per org), in-memory SQLite-WASM under Vitest: the whole
 * contact list of a 10,000-contact org, with level, first phone and last contacted per row,
 * answers in under LIST_BUDGET_MS (worst of 3) for every filter below. The screen renders
 * only the visible rows (virtualised), so this query is the cost of opening the list. The level
 * board and list (§6.6) read the same contacts grouped by level within the same budget.
 */
const CONTACTS = 10_000;
const PAGE = 500;
const LIST_BUDGET_MS = 400;

const ORG = 'b0000000-0000-4000-8000-000000000001';
const POOLS = ['b0000000-0000-4000-8000-0000000000a1', 'b0000000-0000-4000-8000-0000000000a2'];
const LEVELS = ['lv1', 'lv2', 'lv3'];
const T = '2026-10-09T10:00:00+00:00';
const FIRST = ['Ravi', 'Asha', 'Mohan', 'Priya', 'José', 'Fatima', 'Arjun', 'Lakshmi', 'Suresh', 'Anita'];
const TAGS = ['donor', 'volunteer', 'vip', 'alumni', 'vendor'];

function rows(i: number): [string, ServerRow][] {
  const id = `c${i}`;
  const out: [string, ServerRow][] = [
    [
      'contacts',
      {
        id, org_id: ORG, full_name: `${FIRST[i % FIRST.length]} ${i}`, address: `${i} Main Road`, level_id: i % 4 === 0 ? null : LEVELS[i % 3],
        source: 'manual', archived: i % 50 === 0, created_at: T, updated_at: T,
      },
    ],
    ['contact_pools', { contact_id: id, pool_id: POOLS[i % 2], org_id: ORG, added_at: T }],
    ['contact_phones', { id: `p${i}`, contact_id: id, org_id: ORG, value: `98${String(i).padStart(8, '0')}`, label: '', position: 0, normalised: null }],
    ['contact_field_values', { contact_id: id, field_id: 'f-city', org_id: ORG, value: `City ${i % 40}`, updated_at: T }],
  ];
  if (i % 2 === 0) out.push(['contact_tags', { contact_id: id, org_id: ORG, tag: TAGS[i % TAGS.length]! }]);
  if (i % 3 === 0) out.push(['contact_field_values', { contact_id: id, field_id: 'f-flag', org_id: ORG, value: true, updated_at: T }]);
  for (let k = 0; k < i % 4; k++) {
    out.push([
      'timeline_entries',
      {
        id: `t${i}-${k}`, org_id: ORG, contact_id: id, kind: ['note', 'call', 'event'][k % 3]!, event_type: k % 3 === 2 ? 'level_changed' : null,
        data: {}, body: 'x', call_outcome: k % 3 === 1 ? 'reached' : null, author_id: null, created_at: T,
        occurred_at: `2026-0${1 + (k % 9)}-1${k}T10:00:00+00:00`, occurred_at_changed: false,
      },
    ]);
  }
  return out;
}

const statement = ([name, row]: [string, ServerRow]): Statement => upsertStatement(localTable(name)!, row);

const driver = memoryDriver();
let db: LocalDb;

beforeAll(async () => {
  db = await driver.open('list-bench');
  await migrateLocalSchema(db);
  const config: [string, ServerRow][] = [
    ['orgs', { id: ORG, name: 'Bench', created_at: T, default_country: 'IN' }],
    ...POOLS.map((id, n): [string, ServerRow] => ['pools', { id, org_id: ORG, name: `P${n}`, description: '', color: '', archived: false, created_at: T }]),
    ...LEVELS.map((id, n): [string, ServerRow] => ['levels', { id, org_id: ORG, name: id, position: n, created_at: T }]),
    ['field_definitions', { id: 'f-city', org_id: ORG, name: 'City', type: 'text', archived: false, position: 0, created_at: T }],
    ['field_definitions', { id: 'f-flag', org_id: ORG, name: 'Flag', type: 'boolean', archived: false, position: 1, created_at: T }],
    ['field_groups', { id: 'g1', org_id: ORG, name: 'G', created_at: T }],
    ['field_group_members', { group_id: 'g1', field_id: 'f-flag', org_id: ORG }],
  ];
  await db.batch(config.map(statement));
  for (let start = 0; start < CONTACTS; start += PAGE) {
    const page: Statement[] = [];
    for (let i = start; i < start + PAGE; i++) page.push(...rows(i).map(statement));
    await db.batch(page);
  }
}, 120_000);

afterAll(async () => {
  await db.close();
  await driver.destroy('list-bench');
});

async function worst(filter: Partial<ContactFilter>, poolId: string | null = null): Promise<{ ms: number; n: number }> {
  let ms = 0;
  let n = 0;
  for (let run = 0; run < 3; run++) {
    const t0 = performance.now();
    n = (await listContacts(db, { orgId: ORG, poolId }, { ...EMPTY_FILTER, ...filter })).length;
    ms = Math.max(ms, performance.now() - t0);
  }
  return { ms, n };
}

describe('contact list at 10,000 contacts', () => {
  const cases: [string, Partial<ContactFilter>, string | null, number][] = [
    ['everything', {}, null, 9800],
    ['one pool', {}, POOLS[0]!, 4900],
    ['search by name', { text: 'asha' }, null, 980],
    ['search by phone digits', { text: '9800001' }, null, 10],
    ['level', { level: 'lv2' }, null, 2450],
    ['no level', { level: NO_LEVEL }, null, 2450],
    ['tag', { tag: 'donor' }, null, 800],
    ['flag', { flag: 'f-flag' }, null, 3267],
    ['group', { group: 'g1' }, null, 3267],
    ['field value', { field: { id: 'f-city', value: 'city 7' } }, null, 250],
    ['all at once', { text: 'mohan', level: 'lv1', tag: 'vip', flag: 'f-flag', field: { id: 'f-city', value: 'city' } }, POOLS[0]!, 166],
  ];
  for (const [name, filter, pool, expected] of cases) {
    it(`${name} within ${LIST_BUDGET_MS} ms`, async () => {
      const { ms, n } = await worst(filter, pool);
      console.log(`list ${name}: ${n} rows, worst ${ms.toFixed(1)} ms`);
      expect(n).toBeGreaterThanOrEqual(expected * 0.9);
      expect(ms).toBeLessThan(LIST_BUDGET_MS);
    });
  }
});

describe('level board at 10,000 contacts', () => {
  for (const [name, poolId, text, expected] of [
    ['everything', null, '', 9800],
    ['one pool', POOLS[0]!, '', 4900],
    ['search by name', null, 'asha', 980],
  ] as const) {
    it(`${name} within ${LIST_BUDGET_MS} ms`, async () => {
      let ms = 0;
      let n = 0;
      for (let run = 0; run < 3; run++) {
        const t0 = performance.now();
        const data = await loadLevelContacts(db, { orgId: ORG, poolId }, text);
        n = levelColumns(data, 50).reduce((sum, c) => sum + c.count, 0);
        ms = Math.max(ms, performance.now() - t0);
      }
      console.log(`levels ${name}: ${n} rows, worst ${ms.toFixed(1)} ms`);
      expect(n).toBeGreaterThanOrEqual(expected * 0.9);
      expect(ms).toBeLessThan(LIST_BUDGET_MS);
    });
  }
});
