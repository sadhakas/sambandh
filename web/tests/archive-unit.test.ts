import { beforeEach, describe, expect, it } from 'vitest';
import { adminError } from '@/admin';
import { canPurge, loadArchive, loadArchivedPool, loadArchiveState } from '@/contacts';
import type { LocalDb } from '@/db/local';
import { memoryDriver } from '@/db/local/memory';
import { localTable, migrateLocalSchema, upsertStatement, type ServerRow } from '@/db/schema';
import { adminErrorText } from '@/runtime';

const ME = '00000000-0000-4000-8000-0000000000e1';
const ORG = '00000000-0000-4000-8000-000000000001';
const OTHER_ORG = '00000000-0000-4000-8000-000000000002';
const P_EDIT = 'p-edit';
const P_VIEW = 'p-view';
const P_OLD = 'p-old';
const T = '2026-10-01T09:00:00+00:00';

const driver = memoryDriver();
let db: LocalDb;
let seq = 0;

async function put(table: string, row: ServerRow) {
  const s = upsertStatement(localTable(table)!, row);
  await db.run(s.sql, s.params);
}

async function contact(id: string, name: string, pools: string[], archivedAt: string | null | false, org = ORG) {
  await put('contacts', {
    id,
    org_id: org,
    full_name: name,
    address: '',
    source: 'manual',
    archived: archivedAt !== false,
    archived_at: archivedAt || null,
    created_at: T,
    updated_at: T,
  });
  for (const pool of pools) await put('contact_pools', { contact_id: id, pool_id: pool, org_id: org, created_at: T });
}

beforeEach(async () => {
  db = await driver.open(`archive-unit-${++seq}`);
  await migrateLocalSchema(db);
  await put('org_members', { org_id: ORG, user_id: ME, role: 'member', created_at: T, email: 'me@example.test' });
  for (const [id, name, archived] of [
    [P_EDIT, 'Students', false],
    [P_VIEW, 'Parents', false],
    [P_OLD, 'Old batch', true],
  ] as const) {
    await put('pools', { id, org_id: ORG, name, description: '', color: '#0a0', archived, created_at: T });
  }
  await db.run("INSERT INTO my_pool_roles (pool_id, org_id, role, implicit) VALUES (?, ?, 'editor', 0), (?, ?, 'viewer', 0)", [
    P_EDIT,
    ORG,
    P_VIEW,
    ORG,
  ]);
  await contact('c-new', 'Queued Archive', [P_VIEW], null);
  await contact('c-old', 'Asha Rao', [P_EDIT, P_OLD], '2026-09-01T00:00:00+00:00');
  await contact('c-late', 'bina Shah', [P_VIEW], '2026-09-20T00:00:00+00:00');
  await contact('c-live', 'Live Only Old', [P_OLD], false);
  await contact('c-both', 'Live Both', [P_OLD, P_EDIT], false);
  await contact('c-else', 'Other Org', [], '2026-09-01T00:00:00+00:00', OTHER_ORG);
});

describe('archive reads', () => {
  it('lists archived contacts of the org, unsynced first then newest, with restore for editors only', async () => {
    const list = await loadArchive(db, ORG, ME);
    expect(list.contacts.map((c) => [c.id, c.archivedAt !== null, c.canRestore, c.canPurge])).toEqual([
      ['c-new', false, false, false],
      ['c-late', true, false, false],
      ['c-old', true, true, false],
    ]);
    expect(list.contacts[2]!.pools).toEqual([
      { id: P_OLD, name: 'Old batch', archived: true },
      { id: P_EDIT, name: 'Students', archived: false },
    ]);
    expect([list.isOwner, list.managePools]).toEqual([false, false]);
    expect(list.pools).toEqual([{ id: P_OLD, name: 'Old batch', color: '#0a0', contacts: 2 }]);
  });

  it('filters by name ignoring case', async () => {
    expect((await loadArchive(db, ORG, ME, ' BINA ')).contacts.map((c) => c.id)).toEqual(['c-late']);
    expect((await loadArchive(db, ORG, ME, 'zzz')).contacts).toEqual([]);
  });

  it('offers purge to the org owner only once the server holds the archive', async () => {
    await put('org_members', { org_id: ORG, user_id: ME, role: 'owner', created_at: T, email: 'me@example.test' });
    const list = await loadArchive(db, ORG, ME);
    expect(list.contacts.map((c) => [c.id, c.canPurge])).toEqual([
      ['c-new', false],
      ['c-late', true],
      ['c-old', true],
    ]);
    expect([list.isOwner, list.managePools]).toEqual([true, true]);
    expect(canPurge('admin', T)).toBe(false);
    expect(canPurge('owner', null)).toBe(false);
  });

  it('shows an archived pool with its active contacts, marking those reachable only there', async () => {
    const view = await loadArchivedPool(db, P_OLD, ME);
    expect(view?.pool).toMatchObject({ name: 'Old batch', archived: true });
    expect(view?.contacts).toEqual([
      { id: 'c-both', fullName: 'Live Both', onlyArchived: false },
      { id: 'c-live', fullName: 'Live Only Old', onlyArchived: true },
    ]);
    expect(await loadArchivedPool(db, 'missing', ME)).toBeNull();
  });

  it('tells the detail screen which archive actions apply', async () => {
    expect(await loadArchiveState(db, 'c-both', ME)).toEqual({
      orgId: ORG,
      archived: false,
      archivedAt: null,
      canArchive: true,
      canRestore: false,
      canPurge: false,
    });
    expect(await loadArchiveState(db, 'c-live', ME)).toMatchObject({ canArchive: false, canRestore: false });
    expect(await loadArchiveState(db, 'c-old', ME)).toMatchObject({ archived: true, canArchive: false, canRestore: true, canPurge: false });
    await put('org_members', { org_id: ORG, user_id: ME, role: 'owner', created_at: T, email: 'me@example.test' });
    expect(await loadArchiveState(db, 'c-old', ME)).toMatchObject({ canPurge: true });
    expect(await loadArchiveState(db, 'c-new', ME)).toMatchObject({ canPurge: false });
    expect(await loadArchiveState(db, 'missing', ME)).toBeNull();
  });
});

describe('purge errors', () => {
  it('maps the server refusals and says why', () => {
    expect(adminError({ message: 'not_found', code: 'P0002' }).code).toBe('contact_not_found');
    expect(adminError({ message: 'contact_not_archived', code: '22023' }).code).toBe('contact_not_archived');
    expect(adminErrorText('Purging the contact', adminError({ message: 'contact_not_archived', code: '22023' }))).toBe(
      'Purging the contact failed: the contact is no longer archived.',
    );
  });
});
