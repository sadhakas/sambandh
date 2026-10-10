import { beforeEach, describe, expect, it } from 'vitest';
import { levelColumns, loadLevelContacts } from '@/contacts';
import type { LocalDb } from '@/db/local';
import { memoryDriver } from '@/db/local/memory';
import { localTable, migrateLocalSchema, upsertStatement, type ServerRow } from '@/db/schema';
import { MutationError, setContactLevel, type MutationContext } from '@/mutations';

const ME = '00000000-0000-4000-8000-0000000000e1';
const OWNER = '00000000-0000-4000-8000-0000000000e3';
const ORG = '00000000-0000-4000-8000-000000000001';
const OTHER_ORG = '00000000-0000-4000-8000-000000000002';
const P1 = '00000000-0000-4000-8000-0000000000a1';
const P2 = '00000000-0000-4000-8000-0000000000a2';
const NEW = '00000000-0000-4000-8000-0000000000b1';
const ACTIVE = '00000000-0000-4000-8000-0000000000b2';
const LEADER = '00000000-0000-4000-8000-0000000000b3';
const FOREIGN = '00000000-0000-4000-8000-0000000000b9';
const ASHA = '00000000-0000-4000-8000-0000000000c1';
const BALA = '00000000-0000-4000-8000-0000000000c2';
const CHITRA = '00000000-0000-4000-8000-0000000000c3';
const DEV = '00000000-0000-4000-8000-0000000000c4';
const ELLA = '00000000-0000-4000-8000-0000000000c5';
const FARAH = '00000000-0000-4000-8000-0000000000c6';
const T = '2026-10-01T09:00:00+00:00';

const driver = memoryDriver();
let db: LocalDb;

async function put(table: string, row: ServerRow) {
  const s = upsertStatement(localTable(table)!, row);
  await db.run(s.sql, s.params);
}

async function role(pool: string, r: string) {
  await db.run('INSERT OR REPLACE INTO my_pool_roles (pool_id, org_id, role, implicit) VALUES (?, ?, ?, 0)', [pool, ORG, r]);
}

async function contact(id: string, name: string, pool: string, level: string | null, o: { archived?: boolean; org?: string } = {}) {
  const org = o.org ?? ORG;
  await put('contacts', {
    id, org_id: org, full_name: name, address: '', photo_path: null, level_id: level, source: 'manual',
    source_ref: null, archived: o.archived ?? false, archived_at: null, created_by: OWNER, created_at: T, updated_at: T,
  });
  await put('contact_pools', { contact_id: id, pool_id: pool, org_id: org, added_by: OWNER, added_at: T });
}

const ctx = (): MutationContext => ({ db, userId: ME, now: () => new Date(T), timeZone: () => 'Asia/Kolkata' });
const names = (cs: { fullName: string }[]) => cs.map((c) => c.fullName);

beforeEach(async () => {
  await driver.destroy('levels-unit');
  db = await driver.open('levels-unit');
  await migrateLocalSchema(db);
  await put('orgs', { id: ORG, name: 'Seva', created_at: T, default_country: 'IN' });
  for (const [id, name] of [
    [P1, 'Students'],
    [P2, 'Parents'],
  ]) {
    await put('pools', { id, org_id: ORG, name, description: '', color: '#0a0', archived: false, created_at: T });
  }
  // Stored out of name order: position decides.
  await put('levels', { id: LEADER, org_id: ORG, name: 'Leader', position: 2, created_at: T });
  await put('levels', { id: NEW, org_id: ORG, name: 'New', position: 0, created_at: T });
  await put('levels', { id: ACTIVE, org_id: ORG, name: 'Active', position: 1, created_at: T });
  await put('levels', { id: FOREIGN, org_id: OTHER_ORG, name: 'Elsewhere', position: 0, created_at: T });
  await role(P1, 'editor');
  await role(P2, 'viewer');
  await contact(ASHA, 'asha Rao', P1, ACTIVE);
  await contact(BALA, 'Bala Iyer', P2, NEW);
  await contact(CHITRA, 'Chitra', P1, null);
  await contact(DEV, 'Dev', P1, ACTIVE);
  await contact(ELLA, 'Ella', P1, LEADER, { archived: true });
  await contact(FARAH, 'Farah', P1, FOREIGN, { org: OTHER_ORG });
});

describe('loadLevelContacts', () => {
  it('lists the org levels in order and active contacts by level then name, no level last', async () => {
    const r = await loadLevelContacts(db, { orgId: ORG, poolId: null });
    expect(r.levels.map((l) => l.name)).toEqual(['New', 'Active', 'Leader']);
    expect(names(r.contacts)).toEqual(['Bala Iyer', 'asha Rao', 'Dev', 'Chitra']);
    expect(r.contacts[0]).toMatchObject({ levelId: NEW, levelName: 'New' });
    expect(r.contacts[3]).toMatchObject({ levelId: null, levelName: null });
  });

  it('follows the pool and the search text', async () => {
    expect(names((await loadLevelContacts(db, { orgId: ORG, poolId: P2 })).contacts)).toEqual(['Bala Iyer']);
    expect(names((await loadLevelContacts(db, { orgId: ORG, poolId: null }, 'dev')).contacts)).toEqual(['Dev']);
    expect((await loadLevelContacts(db, { orgId: ORG, poolId: null }, '"')).contacts).toEqual([]);
  });

  it('offers moves only where the account edits a holding pool (UX only)', async () => {
    const { contacts } = await loadLevelContacts(db, { orgId: ORG, poolId: null });
    expect(Object.fromEntries(contacts.map((c) => [c.fullName, c.canEdit]))).toEqual({
      'Bala Iyer': false, 'asha Rao': true, Dev: true, Chitra: true,
    });
  });

  it('a level not on the device reads as no level', async () => {
    await db.run('DELETE FROM levels WHERE id = ?', [ACTIVE]);
    const r = await loadLevelContacts(db, { orgId: ORG, poolId: null });
    expect(names(r.contacts)).toEqual(['Bala Iyer', 'asha Rao', 'Chitra', 'Dev']);
    expect(levelColumns(r, 10).at(-1)!.count).toBe(3);
  });
});

describe('moving a contact', () => {
  it('shows the move at once, marked as not synced', async () => {
    await setContactLevel(ctx(), CHITRA, LEADER);
    const { contacts } = await loadLevelContacts(db, { orgId: ORG, poolId: null });
    expect(names(contacts)).toEqual(['Bala Iyer', 'asha Rao', 'Dev', 'Chitra']);
    expect(contacts.find((c) => c.id === CHITRA)).toMatchObject({ levelId: LEADER, levelName: 'Leader', queued: true });
    expect(contacts.find((c) => c.id === ASHA)!.queued).toBe(false);
    const [m] = await db.query<{ type: string; args: string }>('SELECT type, args FROM outbox');
    expect(m!.type).toBe('set_contact_level');
    expect(JSON.parse(m!.args)).toEqual({ p_contact_id: CHITRA, p_level_id: LEADER });
  });

  it('clears a level', async () => {
    await setContactLevel(ctx(), ASHA, null);
    const { contacts } = await loadLevelContacts(db, { orgId: ORG, poolId: null });
    expect(contacts.find((c) => c.id === ASHA)).toMatchObject({ levelId: null, queued: true });
  });

  it('is refused locally for a viewer, an archived contact and a level of another org', async () => {
    await expect(setContactLevel(ctx(), BALA, ACTIVE)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(setContactLevel(ctx(), ELLA, ACTIVE)).rejects.toMatchObject({ code: 'contact_archived' });
    await expect(setContactLevel(ctx(), ASHA, FOREIGN)).rejects.toBeInstanceOf(MutationError);
    expect(await db.query('SELECT 1 FROM outbox')).toEqual([]);
  });
});

describe('levelColumns', () => {
  it('one column per level in order, then No level, with counts and at most the limit each', async () => {
    const r = await loadLevelContacts(db, { orgId: ORG, poolId: null });
    const columns = levelColumns(r, 1);
    expect(columns.map((c) => [c.id, c.name, c.count, names(c.contacts)])).toEqual([
      [NEW, 'New', 1, ['Bala Iyer']],
      [ACTIVE, 'Active', 2, ['asha Rao']],
      [LEADER, 'Leader', 0, []],
      [null, 'No level', 1, ['Chitra']],
    ]);
  });

  it('an org without levels has only the No level column', () => {
    expect(levelColumns({ levels: [], contacts: [] }, 10)).toEqual([{ id: null, name: 'No level', count: 0, contacts: [] }]);
  });
});
