import type { LocalDb } from '@/db/local';
import { opfsDriver } from '@/db/local/opfs';
import { migrateLocalSchema } from '@/db/schema';
import { PullEngine, type Change, type PullPage, type SyncTransport } from '@/sync';

const ORG = '0f000000-0000-4000-8000-000000000001';
const POOL = '0e000000-0000-4000-8000-000000000001';
const TAGS = ['donor', 'volunteer', 'vip', 'alumni', 'vendor'];

const uuid = () => crypto.randomUUID();

/** The changes the server sends for one imported contact, as in the 10,000-contact perf seed. */
function contactChanges(i: number, seq: () => number): Change[] {
  const [id, phoneId, emailId, eventId] = [uuid(), uuid(), uuid(), uuid()];
  const now = new Date().toISOString();
  const phone = `98${String(i).padStart(8, '0')}`;
  const changes: Omit<Change, 'seq'>[] = [
    {
      entity: 'contacts',
      key: [id],
      op: 'upsert',
      data: {
        id, org_id: ORG, full_name: `Person ${i}`, address: `${i} Main Road, Bengaluru`, photo_path: null, level_id: null,
        source: 'imported', source_ref: null, archived: false, archived_at: null, created_by: null, created_at: now, updated_at: now,
      },
    },
    { entity: 'contact_pools', key: [id, POOL], op: 'upsert', data: { contact_id: id, pool_id: POOL, org_id: ORG, added_by: null, added_at: now } },
    {
      entity: 'contact_phones',
      key: [phoneId],
      op: 'upsert',
      data: { id: phoneId, contact_id: id, org_id: ORG, value: phone, label: 'mobile', position: 0, normalised: `+91${phone}` },
    },
    {
      entity: 'contact_emails',
      key: [emailId],
      op: 'upsert',
      data: { id: emailId, contact_id: id, org_id: ORG, value: `person${i}@example.org`, label: '', position: 0, normalised: `person${i}@example.org` },
    },
    ...(i % 2 === 0 ? [{ entity: 'contact_tags', key: [id, TAGS[i % TAGS.length]!], op: 'upsert' as const, data: { contact_id: id, org_id: ORG, tag: TAGS[i % TAGS.length]! } }] : []),
    {
      entity: 'timeline_entries',
      key: [eventId],
      op: 'upsert',
      data: {
        id: eventId, org_id: ORG, contact_id: id, kind: 'event', event_type: 'imported', data: {}, body: '', call_outcome: null,
        author_id: null, created_at: now, occurred_at: now, occurred_at_changed: false, edited_at: null, deleted_at: null, deleted_by: null,
        bulk_operation_id: null,
      },
    },
  ];
  return changes.map((c) => ({ ...c, seq: seq() }));
}

export interface BenchResult {
  contacts: number;
  changes: number;
  ms: number;
}

/** Serves the changes as `sync_pull` pages from memory, so only the local side is measured. */
function memoryTransport(changes: readonly Change[]): SyncTransport {
  const head = changes.length;
  return {
    async pull(_org, cursor, limit) {
      const page = changes.slice(cursor, cursor + limit);
      return { changes: page, next_cursor: cursor + page.length, head, has_more: cursor + page.length < head } satisfies PullPage;
    },
    async pullMarks(cursor) {
      return { changes: [], next_cursor: cursor, head: cursor, has_more: false };
    },
    async membership() {
      return [];
    },
  };
}

/** A first sync of `contacts` imported contacts into a fresh OPFS db through the pull engine, at the production page size. */
export async function applyBench(contacts: number): Promise<BenchResult> {
  const driver = opfsDriver();
  const name = 'harness-bench';
  await driver.destroy(name).catch(() => undefined);
  const db: LocalDb = await driver.open(name);
  try {
    await migrateLocalSchema(db);
    let n = 0;
    const seq = () => ++n;
    const changes: Change[] = [];
    for (let i = 0; i < contacts; i++) changes.push(...contactChanges(i, seq));
    const start = performance.now();
    await new PullEngine({ db, transport: memoryTransport(changes) }).pullOrg(ORG);
    const ms = Math.round(performance.now() - start);
    const [row] = await db.query<{ n: number }>('SELECT count(*) AS n FROM contacts');
    if (row?.n !== contacts) throw new Error(`expected ${contacts} contacts, found ${row?.n}`);
    return { contacts, changes: changes.length, ms };
  } finally {
    await db.close();
    await driver.destroy(name).catch(() => undefined);
  }
}
