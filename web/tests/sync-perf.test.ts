import type { SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adminClient, clientFor, createUser } from '../../tests/helpers/clients';
import type { LocalDb } from '@/db/local';
import { memoryDriver } from '@/db/local/memory';
import { migrateLocalSchema, searchContacts } from '@/db/schema';
import { findMatches } from '@/matching';
import { PullEngine, supabaseTransport, type PullEvent } from '@/sync';

/**
 * Budget (§8.1, ~10,000 contacts per org) for a member's first sync on a new device, against the
 * real local backend with the production page size (500), in-memory SQLite-WASM under Vitest:
 * - the whole initial sync (10,000 imported contacts with phones, emails, tags, pool links and
 *   their `imported` timeline events, ~55,000 changes) finishes within SYNC_BUDGET_MS;
 * - afterwards every search answers within QUERY_BUDGET_MS (worst of 5) and finding the matches
 *   of 100 contacts at once within MATCH_BUDGET_MS.
 */
const CONTACTS = 10_000;
const IMPORT_ROWS = 1_000;
const SYNC_BUDGET_MS = 90_000;
const QUERY_BUDGET_MS = 50;
const MATCH_BUDGET_MS = 200;

const FIRST = ['Ravi', 'Asha', 'Mohan', 'Priya', 'José', 'Fatima', 'Arjun', 'Lakshmi', 'रवि', 'Suresh', 'Anita', 'Kiran'];
const LAST = ['Kumar', 'Sharma', 'Rao', 'Iyer', 'Fernandes', 'Khan', 'Nair', 'Reddy', 'शर्मा', 'Patel', 'Das', 'Menon'];
const TAGS = ['donor', 'volunteer', 'vip', 'alumni', 'vendor'];

function must<T extends { error: { message: string } | null }>(r: T): T {
  if (r.error) throw new Error(r.error.message);
  return r;
}

const phoneOf = (i: number) => `98${String(i).padStart(8, '0')}`;

/** Seeds an org whose owner imports CONTACTS contacts through `import_contacts`; returns a viewer's client. */
async function seed(): Promise<{ org: string; viewer: SupabaseClient }> {
  const admin = adminClient();
  const ownerUser = await createUser('perf-owner');
  const viewerUser = await createUser('perf-viewer');
  const org = (
    must(await admin.from('orgs').insert({ name: 'Perf', default_country: 'IN' }).select('id').single()).data as {
      id: string;
    }
  ).id;
  must(
    await admin.from('org_members').insert([
      { org_id: org, user_id: ownerUser.id, role: 'owner' },
      { org_id: org, user_id: viewerUser.id, role: 'member' },
    ]),
  );
  const pool = (must(await admin.from('pools').insert({ org_id: org, name: 'All' }).select('id').single()).data as { id: string })
    .id;
  const owner = await clientFor(ownerUser);
  must(await owner.rpc('set_pool_member', { p_pool_id: pool, p_user_id: viewerUser.id, p_role: 'viewer' }));
  for (let start = 0; start < CONTACTS; start += IMPORT_ROWS) {
    const rows = Array.from({ length: IMPORT_ROWS }, (_, k) => {
      const i = start + k;
      return {
        id: randomUUID(),
        full_name: `${FIRST[i % FIRST.length]} ${LAST[(i * 7) % LAST.length]} ${i}`,
        address: `${i} Main Road, Bengaluru`,
        phones: [{ id: randomUUID(), value: phoneOf(i), label: 'mobile' }],
        emails: [{ id: randomUUID(), value: `person${i}@example.org`, label: '' }],
        tags: i % 2 === 0 ? [TAGS[i % TAGS.length]] : [],
      };
    });
    const result = must(
      await owner.rpc('import_contacts', { p_batch_id: randomUUID(), p_pool_id: pool, p_rows: rows, p_add_existing: false }),
    ).data as { created: number };
    expect(result.created).toBe(IMPORT_ROWS);
  }
  return { org, viewer: await clientFor(viewerUser) };
}

let db: LocalDb;
let org: string;
let syncMs = 0;
const events: PullEvent[] = [];

beforeAll(async () => {
  const seeded = await seed();
  org = seeded.org;
  db = await memoryDriver().open(`perf-${randomUUID()}`);
  await migrateLocalSchema(db);
  const engine = new PullEngine({ db, transport: supabaseTransport(seeded.viewer, { clientVersion: '0.0.0' }) });
  engine.subscribe((e) => events.push(e));
  const start = performance.now();
  await engine.sync();
  syncMs = performance.now() - start;
}, 600_000);

// The org's 10,000 contacts would otherwise pile up in the shared test database run after run.
afterAll(async () => {
  if (org) must(await adminClient().from('orgs').delete().eq('id', org));
}, 120_000);

describe(`initial sync and search at ${CONTACTS} contacts`, () => {
  it(`syncs ${CONTACTS} contacts from the backend within ${SYNC_BUDGET_MS} ms`, async () => {
    const count = async (table: string) =>
      (await db.query<{ n: number }>(`SELECT count(*) AS n FROM ${table}`))[0]?.n;
    expect(await count('contacts')).toBe(CONTACTS);
    expect(await count('contact_phones')).toBe(CONTACTS);
    expect(await count('contact_emails')).toBe(CONTACTS);
    expect(await count('contact_tags')).toBe(CONTACTS / 2);
    expect(await count('contact_pools')).toBe(CONTACTS);
    expect(await count('contact_search')).toBe(CONTACTS);
    expect(await count(`timeline_entries WHERE kind = 'event'`)).toBe(CONTACTS);
    const pages = events.filter((e) => e.type === 'progress').length;
    console.info(`initial sync of ${CONTACTS} contacts: ${syncMs.toFixed(0)} ms, ${pages} progress events`);
    expect(pages).toBeGreaterThan(1);
    expect(syncMs).toBeLessThan(SYNC_BUDGET_MS);
  });

  const queries: [string, (n: number) => void][] = [
    ['ravi', (n) => expect(n).toBe(50)],
    ['priya 1239', (n) => expect(n).toBe(1)],
    ['रवि', (n) => expect(n).toBe(50)],
    ['jose', (n) => expect(n).toBe(50)],
    ['person4242@example.org', (n) => expect(n).toBe(1)],
    ['donor', (n) => expect(n).toBe(50)],
    ['+91 98000 04242', (n) => expect(n).toBe(1)],
    ['4242', (n) => expect(n).toBeGreaterThan(0)],
    ['bengaluru', (n) => expect(n).toBe(50)],
    ['zzzz', (n) => expect(n).toBe(0)],
  ];

  it.each(queries)(`"%s" answers within ${QUERY_BUDGET_MS} ms`, async (text, check) => {
    let worst = 0;
    let n = 0;
    for (let run = 0; run < 5; run++) {
      const start = performance.now();
      n = (await searchContacts(db, { text, orgId: org })).length;
      worst = Math.max(worst, performance.now() - start);
    }
    console.info(`synced search "${text}": ${n} hits, worst ${worst.toFixed(1)} ms`);
    check(n);
    expect(worst).toBeLessThan(QUERY_BUDGET_MS);
  });

  it(`finds the matches of 100 contacts within ${MATCH_BUDGET_MS} ms`, async () => {
    const ids = (await db.query<{ id: string }>('SELECT id FROM contacts ORDER BY rid LIMIT 100')).map((r) => r.id);
    const start = performance.now();
    const matches = await findMatches(db, ids);
    const ms = performance.now() - start;
    console.info(`matches of 100 contacts: ${ms.toFixed(1)} ms`);
    expect([...matches.values()].every((m) => m.length === 0)).toBe(true);
    expect(ms).toBeLessThan(MATCH_BUDGET_MS);
  });
});
