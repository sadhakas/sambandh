import { describe, expect, it } from 'vitest';
import type { LocalDb } from '@/db/local';
import { memoryDriver } from '@/db/local/memory';
import { migrateLocalSchema } from '@/db/schema';
import {
  PullEngine,
  SyncError,
  orgStream,
  parsePullPage,
  readCursor,
  type Change,
  type OrgMembership,
  type PullEvent,
  type PullPage,
  type SyncTransport,
} from '@/sync';
import { syncError } from '@/sync/errors';

const ORG = '00000000-0000-4000-8000-000000000001';
const POOL = '00000000-0000-4000-8000-000000000002';

let seq = 0;
async function localDb(): Promise<LocalDb> {
  const db = await memoryDriver().open(`pull-unit-${++seq}`);
  await migrateLocalSchema(db);
  return db;
}

const contactRow = (id: string, name: string) => ({
  id, org_id: ORG, full_name: name, address: '', photo_path: null, level_id: null, source: 'manual',
  source_ref: null, archived: false, archived_at: null, created_by: null,
  created_at: '2026-01-01T00:00:00+00:00', updated_at: '2026-01-01T00:00:00+00:00',
});
const upsert = (s: number, entity: string, key: string[], data: Record<string, unknown>): Change => ({
  seq: s, entity, key, op: 'upsert', data,
});
const membership = (): OrgMembership => ({
  org: { id: ORG, name: 'Org', created_at: '2026-01-01T00:00:00+00:00', default_country: 'IN' },
  members: [],
  former: [],
  poolMembers: [],
  pools: [{ pool_id: POOL, role: 'viewer', implicit: false }],
});

/** Serves fixed pages per cursor; counts calls. */
function fakeTransport(pages: Record<number, PullPage>, orgs: () => OrgMembership[] = () => [membership()]) {
  const calls = { membership: 0, pull: [] as number[] };
  const transport: SyncTransport = {
    async pull(_org, cursor) {
      calls.pull.push(cursor);
      return pages[cursor] ?? { changes: [], next_cursor: cursor, head: cursor, has_more: false };
    },
    async pullMarks(cursor) {
      return { changes: [], next_cursor: cursor, head: cursor, has_more: false };
    },
    async membership() {
      calls.membership++;
      await new Promise((r) => setTimeout(r, 5));
      return orgs();
    },
  };
  return { transport, calls };
}

describe('pull engine (unit)', () => {
  it('commits a page and its cursor together, or neither', async () => {
    const db = await localDb();
    const { transport } = fakeTransport({
      0: { changes: [upsert(1, 'contacts', ['a'], contactRow('a', 'Ok'))], next_cursor: 1, head: 2, has_more: true },
      1: {
        changes: [
          upsert(2, 'contacts', ['b'], contactRow('b', 'Fine')),
          upsert(3, 'contacts', ['c'], { ...contactRow('c', 'Bad'), full_name: { nested: true } }),
        ],
        next_cursor: 3,
        head: 3,
        has_more: false,
      },
    });
    const engine = new PullEngine({ db, transport });
    await expect(engine.sync()).rejects.toThrow();
    expect(await db.query('SELECT id FROM contacts')).toEqual([{ id: 'a' }]);
    expect(await readCursor(db, orgStream(ORG))).toBe(1);
  });

  it('skips entities this build does not know and still advances', async () => {
    const db = await localDb();
    const { transport } = fakeTransport({
      0: {
        changes: [upsert(1, 'future_thing', ['x'], { id: 'x' }), upsert(2, 'contacts', ['a'], contactRow('a', 'A'))],
        next_cursor: 2,
        head: 2,
        has_more: false,
      },
    });
    await new PullEngine({ db, transport }).sync();
    expect(await db.query('SELECT id FROM contacts')).toEqual([{ id: 'a' }]);
    expect(await readCursor(db, orgStream(ORG))).toBe(2);
  });

  it('applies children that arrive before their contact', async () => {
    const db = await localDb();
    const phone = { id: 'p', contact_id: 'a', org_id: ORG, value: '+91 98450 12345', label: '', position: 0, normalised: '+919845012345' };
    const { transport } = fakeTransport({
      0: { changes: [upsert(1, 'contact_phones', ['p'], phone)], next_cursor: 1, head: 2, has_more: true },
      1: { changes: [upsert(2, 'contacts', ['a'], contactRow('a', 'Late'))], next_cursor: 2, head: 2, has_more: false },
    });
    await new PullEngine({ db, transport, pageSize: 1 }).sync();
    expect(await db.query('SELECT id, contact_id FROM contact_phones')).toEqual([{ id: 'p', contact_id: 'a' }]);
  });

  it('coalesces calls made during a run into one follow-up run', async () => {
    const db = await localDb();
    const { transport, calls } = fakeTransport({});
    const engine = new PullEngine({ db, transport });
    await Promise.all([engine.sync(), engine.sync(), engine.sync(), engine.sync()]);
    expect(calls.membership).toBe(2);
  });

  it('wipes a known org the server no longer lets this account pull', async () => {
    const db = await localDb();
    let orgs = [membership()];
    const { transport } = fakeTransport(
      { 0: { changes: [upsert(1, 'contacts', ['a'], contactRow('a', 'A'))], next_cursor: 1, head: 1, has_more: false } },
      () => orgs,
    );
    const forbidden: SyncTransport = {
      ...transport,
      pull: (org, cursor, limit) =>
        orgs.length ? transport.pull(org, cursor, limit) : Promise.reject(new SyncError('forbidden')),
    };
    const engine = new PullEngine({ db, transport: forbidden });
    const events: PullEvent[] = [];
    engine.subscribe((e) => events.push(e));
    await engine.sync();
    expect(await db.query('SELECT id FROM contacts')).toEqual([{ id: 'a' }]);
    orgs = [];
    expect((await engine.sync()).removed).toEqual([ORG]);
    expect(await db.query('SELECT id FROM contacts')).toEqual([]);
    expect(await db.query('SELECT id FROM orgs')).toEqual([]);
    expect(events).toContainEqual({ type: 'org_removed', org: ORG });
  });

  it('keeps everything when the server cannot be reached', async () => {
    const db = await localDb();
    const { transport } = fakeTransport({
      0: { changes: [upsert(1, 'contacts', ['a'], contactRow('a', 'A'))], next_cursor: 1, head: 1, has_more: false },
    });
    const engine = new PullEngine({ db, transport });
    await engine.sync();
    const offline = new PullEngine({
      db,
      transport: { ...transport, membership: () => Promise.reject(new SyncError('offline')) },
    });
    await expect(offline.sync()).rejects.toEqual(new SyncError('offline'));
    expect(await db.query('SELECT id FROM contacts')).toEqual([{ id: 'a' }]);
  });
});

describe('sync protocol parsing', () => {
  it('accepts well-formed pages and rejects anything else', () => {
    const page = { changes: [{ seq: 1, entity: 'contacts', key: ['a'], op: 'delete', data: null }], next_cursor: 1, head: 1, has_more: false };
    expect(parsePullPage({ ...page, protocol_version: 1 })).toEqual(page);
    expect(() => parsePullPage(null)).toThrow();
    expect(() => parsePullPage({ ...page, has_more: 'no' })).toThrow();
    expect(() => parsePullPage({ ...page, changes: [{ ...page.changes[0], op: 'drop' }] })).toThrow();
    expect(() => parsePullPage({ ...page, changes: [{ ...page.changes[0], key: [1] }] })).toThrow();
  });

  it('maps server reason codes and network failures to sync error codes', () => {
    expect(syncError({ message: 'forbidden', code: '42501' }).code).toBe('forbidden');
    expect(syncError({ message: 'client_too_old', code: 'P0001' }).code).toBe('client_too_old');
    expect(syncError({ message: 'unsupported_protocol', code: '22023' }).code).toBe('unsupported_protocol');
    expect(syncError({ message: 'boom', code: 'XX000' }).code).toBe('server');
    expect(syncError({ message: 'TypeError: fetch failed', code: '' }).code).toBe('offline');
  });
});
