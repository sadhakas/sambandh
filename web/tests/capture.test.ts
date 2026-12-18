import { beforeEach, describe, expect, it } from 'vitest';
import { fakeQuickCapture, QuickCaptures, type CaptureScope, type FakeQuickCapture, type QuickCapture } from '@/capture';
import type { LocalDb } from '@/db/local';
import { memoryDriver } from '@/db/local/memory';
import { localTable, migrateLocalSchema, upsertStatement, type ServerRow } from '@/db/schema';
import type { MutationContext } from '@/mutations';
import type { NoticeInput } from '@/runtime';

const ORG = '00000000-0000-4000-8000-000000000001';
const ORG2 = '00000000-0000-4000-8000-000000000002';
const ME = '00000000-0000-4000-8000-0000000000e1';
const OTHER = '00000000-0000-4000-8000-0000000000e2';
const P_A = '00000000-0000-4000-8000-0000000000a1';
const P_B = '00000000-0000-4000-8000-0000000000a2';
const P_VIEW = '00000000-0000-4000-8000-0000000000a3';
const P_ORG2 = '00000000-0000-4000-8000-0000000000a4';
const T = '2026-10-01T09:00:00+00:00';

let db: LocalDb;
let ctx: MutationContext;
let plugin: FakeQuickCapture;
let captures: QuickCaptures;
let notices: NoticeInput[];
let opened: string[];
let seq = 0;

async function put(table: string, row: ServerRow) {
  const s = upsertStatement(localTable(table)!, row);
  await db.run(s.sql, s.params);
}

const capture = (n: number, over: Partial<QuickCapture> = {}): QuickCapture => ({
  id: `00000000-0000-4000-8000-00000000c00${n}`,
  accountId: ME,
  name: `Person ${n}`,
  phone: `+91 98765 0000${n}`,
  about: 'met at the fair',
  ...over,
});

const drain = (scope: CaptureScope = { orgId: ORG, poolId: P_B }) => captures.drain({ accountId: ME, ctx, scope });
const names = async () => (await db.query<{ full_name: string }>('SELECT full_name FROM contacts ORDER BY full_name')).map((r) => r.full_name);
const queued = async () => (await db.query('SELECT 1 FROM outbox')).length;

beforeEach(async () => {
  db = await memoryDriver().open(`capture-${++seq}`);
  await migrateLocalSchema(db);
  ctx = { db, userId: ME, onQueued: () => undefined };
  for (const [id, org, name, role] of [
    [P_A, ORG, 'Alpha', 'editor'], [P_B, ORG, 'Beta', 'editor'], [P_VIEW, ORG, 'Aardvark', 'viewer'], [P_ORG2, ORG2, 'Other org', 'editor'],
  ] as const) {
    await put('pools', { id, org_id: org, name, description: '', color: '', archived: false, created_at: T });
    await db.run('INSERT INTO my_pool_roles (pool_id, org_id, role, implicit) VALUES (?, ?, ?, 0)', [id, org, role]);
  }
  plugin = fakeQuickCapture();
  notices = [];
  opened = [];
  captures = new QuickCaptures({ plugin, notices: { push: (n) => notices.push(n) }, open: (p) => opened.push(p) });
});

describe('quick capture', () => {
  it('adds a capture as a contact in the shown pool, through the outbox, and only once', async () => {
    plugin.save(capture(1));
    await drain();
    expect(await names()).toEqual(['Person 1']);
    const [row] = await db.query<{ about: string; pool_id: string; value: string }>(
      `SELECT c.about, cp.pool_id, ph.value FROM contacts c JOIN contact_pools cp ON cp.contact_id = c.id
       JOIN contact_phones ph ON ph.contact_id = c.id WHERE c.id = ?`,
      [capture(1).id],
    );
    expect(row).toEqual({ about: 'met at the fair', pool_id: P_B, value: '+91 98765 00001' });
    expect(await queued()).toBe(1);
    expect(plugin.queue).toEqual([]);
    expect(notices.map((n) => n.text)).toEqual(['Person 1 added from quick capture']);

    // The phone's queue never heard it was added (the app was killed): it is not added again.
    plugin.save(capture(1));
    await drain();
    expect(await names()).toEqual(['Person 1']);
    expect(await queued()).toBe(1);
    expect(plugin.queue).toEqual([]);
  });

  it('leaves another account\'s captures alone, and drops them when that account leaves the device (§1.9)', async () => {
    plugin.save(capture(1, { accountId: OTHER }));
    plugin.save(capture(2, { phone: '' }));
    await drain({ orgId: ORG, poolId: null });
    expect(await names()).toEqual(['Person 2']);
    expect(plugin.queue.map((c) => c.accountId)).toEqual([OTHER]);

    captures.setAccounts(ME, [ME]);
    await Promise.resolve();
    expect(plugin.queue).toEqual([]);
    expect(plugin.active).toBe(ME);
  });

  it('keeps a capture waiting rather than putting it in an org that is not on screen', async () => {
    await db.run('DELETE FROM my_pool_roles WHERE org_id = ? AND role <> ?', [ORG, 'viewer']);
    plugin.save(capture(1));
    await drain();
    expect(await names()).toEqual([]);
    expect(plugin.queue).toHaveLength(1);
    expect(notices[0]).toMatchObject({ kind: 'warning' });
  });

  it('does not add a capture whose number is another contact\'s; Review hands it to the entry form', async () => {
    plugin.save(capture(1));
    await drain();
    plugin.save(capture(2, { phone: '+919876500001' }));
    notices = [];
    await drain();
    expect(await names()).toEqual(['Person 1']);
    expect(plugin.queue).toHaveLength(1);

    notices[0]?.action?.run();
    expect(captures.handoff).toMatchObject({ name: 'Person 2', phone: '+919876500001' });
    expect(opened).toEqual(['/contacts/new']);
    expect(plugin.queue).toEqual([]);
  });
});
