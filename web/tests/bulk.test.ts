import type { SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { adminClient, clientFor, createUser, type TestUser } from '../../tests/helpers/clients';
import { AdminError, supabaseAdmin, type AdminApi } from '@/admin';
import { bulkCounts, guessMapping, type BulkChange, loadImportSetup, parseCsv, planBulk, planImport, prepareImport } from '@/bulk';
import type { LocalDb } from '@/db/local';
import { memoryDriver } from '@/db/local/memory';
import { migrateLocalSchema } from '@/db/schema';
import { PullEngine, supabaseTransport } from '@/sync';

function must<T extends { error: { message: string } | null }>(r: T): T {
  if (r.error) throw new Error(r.error.message);
  return r;
}

type Who = 'owner' | 'editor' | 'viewer';

interface World {
  org: string;
  /** The editor edits Students and Parents and only views Staff; the viewer views Students. */
  students: string;
  parents: string;
  staff: string;
  lead: string;
  won: string;
  course: string;
  bsc: string;
  users: Record<Who, TestUser>;
  clients: Record<Who, SupabaseClient>;
  api: Record<Who, AdminApi>;
}

async function world(): Promise<World> {
  const service = adminClient();
  const [owner, editor, viewer] = await Promise.all([createUser('bulk-owner'), createUser('bulk-editor'), createUser('bulk-viewer')]);
  const org = (must(await service.from('orgs').insert({ name: `Bulk ${randomUUID().slice(0, 8)}`, default_country: 'IN' }).select('id').single())
    .data as { id: string }).id;
  must(
    await service.from('org_members').insert([
      { org_id: org, user_id: owner.id, role: 'owner' },
      { org_id: org, user_id: editor.id, role: 'member' },
      { org_id: org, user_id: viewer.id, role: 'member' },
    ]),
  );
  const users = { owner, editor, viewer };
  const entries = await Promise.all(Object.entries(users).map(async ([k, u]) => [k, await clientFor(u)] as const));
  const clients = Object.fromEntries(entries) as World['clients'];
  const api = Object.fromEntries(entries.map(([k, c]) => [k, supabaseAdmin(c)])) as World['api'];
  const [students, parents, staff, lead, won, course, bsc] = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  for (const [id, name] of [
    [students, 'Students'],
    [parents, 'Parents'],
    [staff, 'Staff'],
  ] as const) {
    await api.owner.createPool({ id, orgId: org, name, description: '', color: '#00aa00' });
  }
  await api.owner.setPoolMember(students, editor.id, 'editor');
  await api.owner.setPoolMember(parents, editor.id, 'editor');
  await api.owner.setPoolMember(staff, editor.id, 'viewer');
  await api.owner.setPoolMember(students, viewer.id, 'viewer');
  await api.owner.createLevel(lead, org, 'Lead');
  await api.owner.createLevel(won, org, 'Won');
  await api.owner.createField({ id: course, orgId: org, name: 'Course', type: 'select', options: [{ id: bsc, label: 'B.Sc' }] });
  return { org, students, parents, staff, lead, won, course, bsc, users, clients, api };
}

async function device(client: SupabaseClient) {
  const db = await memoryDriver().open(`bulk-${randomUUID()}`);
  await migrateLocalSchema(db);
  const pull = new PullEngine({ db, transport: supabaseTransport(client, { clientVersion: '0.0.0' }) });
  await pull.sync();
  return { db, pull };
}

const byName = async (db: LocalDb, name: string) =>
  db.query<{ id: string; level_id: string | null; archived: number }>('SELECT id, level_id, archived FROM contacts WHERE full_name = ?', [name]);
const events = async (db: LocalDb, contactId: string) =>
  db.query<{ event_type: string; bulk_operation_id: string | null }>(
    "SELECT event_type, bulk_operation_id FROM timeline_entries WHERE contact_id = ? AND kind = 'event' ORDER BY created_at",
    [contactId],
  );

describe('CSV import and bulk changes against the backend', () => {
  let w: World;
  let existing: string;
  beforeAll(async () => {
    w = await world();
    existing = randomUUID();
    must(
      await w.clients.owner.rpc('create_contact', {
        p_id: existing, p_pool_id: w.students, p_full_name: 'Asha Existing',
        p_phones: [{ id: randomUUID(), value: '+91 98450 70001', label: '' }],
      }),
    );
  });

  it('imports a mapped file into a pool: level, custom field and tags stored, duplicates skipped and added on request, retry-safe (§5.3, §5.5)', async () => {
    const editor = await device(w.clients.editor);
    const setup = await loadImportSetup(editor.db, w.org);
    expect(setup.pools.map((p) => p.name).sort()).toEqual(['Parents', 'Students']);
    const table = parseCsv(
      [
        'Name;Mobile;Email;Stage;Course;Tags',
        'Ravi Import;98450 70002;ravi.import@example.test;lead;b.sc;csv, 2026',
        'Asha Again;098450 70001;;;;',
        'Bad Row;;;Gold;;',
        'Mira Import;;mira.import@example.test;;;',
      ].join('\n'),
    );
    const mapping = guessMapping(table.headers, setup.schema.fields);
    const preview = prepareImport(table, mapping, setup.schema, setup.index);
    expect(preview).toMatchObject({ ready: 3, withProblems: 1, matches: 1 });
    const plan = planImport(preview.rows, w.parents, true);

    const report = await w.api.editor.importContacts(plan);
    expect(report).toMatchObject({ created: 2, skipped: 1, invalid: 0, addedToPool: 1 });
    expect(report.rows.find((r) => r.status === 'skipped')).toEqual({
      row: 3, name: 'Asha Again', status: 'skipped', reason: 'duplicate', matchedContactId: existing, addedToPool: true,
    });
    // The same plan again (a lost answer): the stored reports come back and nothing is created twice.
    expect(await w.api.editor.importContacts(plan)).toEqual(report);

    await editor.pull.sync();
    const [ravi] = await byName(editor.db, 'Ravi Import');
    expect(await byName(editor.db, 'Ravi Import')).toHaveLength(1);
    expect(ravi!.level_id).toBe(w.lead);
    const value = await editor.db.query<{ value: string }>('SELECT value FROM contact_field_values WHERE contact_id = ?', [ravi!.id]);
    expect(value.map((v) => JSON.parse(v.value) as unknown)).toEqual([w.bsc]);
    const tags = await editor.db.query<{ tag: string }>('SELECT tag FROM contact_tags WHERE contact_id = ? ORDER BY tag', [ravi!.id]);
    expect(tags.map((t) => t.tag)).toEqual(['2026', 'csv']);
    expect(await events(editor.db, ravi!.id)).toEqual([{ event_type: 'imported', bulk_operation_id: plan.batches[0]!.id }]);
    const pools = await editor.db.query<{ pool_id: string }>('SELECT pool_id FROM contact_pools WHERE contact_id = ? ORDER BY pool_id', [existing]);
    expect(pools.map((p) => p.pool_id).sort()).toEqual([w.students, w.parents].sort());
    expect((await byName(editor.db, 'Asha Existing'))[0]!.level_id).toBeNull();
  });

  it('a pool viewer is refused by the database', async () => {
    const viewer = await device(w.clients.viewer);
    const setup = await loadImportSetup(viewer.db, w.org);
    expect(setup.pools).toEqual([]);
    const plan = planImport(prepareImport({ headers: ['Name'], rows: [['Sneaky']] }, ['full_name'], setup.schema, setup.index).rows, w.students, false);
    await expect(w.api.viewer.importContacts(plan)).rejects.toEqual(new AdminError('forbidden'));
  });

  it('bulk level, tag and field changes apply only where the editor may, keep held values unless replacing, one entry per contact (§5.4, §6.1)', async () => {
    const ids = { a: randomUUID(), b: randomUUID(), staff: randomUUID(), archived: randomUUID() };
    must(await w.clients.owner.rpc('create_contact', { p_id: ids.a, p_pool_id: w.students, p_full_name: 'Bulk A' }));
    must(await w.clients.owner.rpc('create_contact', { p_id: ids.b, p_pool_id: w.students, p_full_name: 'Bulk B' }));
    must(await w.clients.owner.rpc('create_contact', { p_id: ids.staff, p_pool_id: w.staff, p_full_name: 'Bulk Staff' }));
    must(await w.clients.owner.rpc('create_contact', { p_id: ids.archived, p_pool_id: w.students, p_full_name: 'Bulk Archived' }));
    must(await w.clients.owner.rpc('set_contact_level', { p_contact_id: ids.b, p_level_id: w.won }));
    must(await w.clients.owner.rpc('set_contact_archived', { p_contact_id: ids.archived, p_archived: true }));
    const editor = await device(w.clients.editor);
    const selection = Object.values(ids);

    const toLead: BulkChange = { kind: 'level', levelId: w.lead };
    expect(await bulkCounts(editor.db, selection, toLead)).toEqual({ selected: 4, notEditable: 2, unchanged: 0, fill: 1, replace: 1 });
    expect(await w.api.editor.bulkChange(toLead, planBulk(selection, false))).toEqual({ applied: 1, skipped: 3, kept: 1 });
    const replace = planBulk(selection, true);
    expect(await w.api.editor.bulkChange(toLead, replace)).toEqual({ applied: 1, skipped: 3, kept: 0 });
    // A retried operation id applies nothing again and answers as before.
    expect(await w.api.editor.bulkChange(toLead, replace)).toEqual({ applied: 1, skipped: 3, kept: 0 });

    const tags: BulkChange = { kind: 'tags', tags: ['volunteer'], replace: false };
    expect(await w.api.editor.bulkChange(tags, planBulk(selection, false))).toEqual({ applied: 2, skipped: 2, kept: 0 });
    const course: BulkChange = { kind: 'field', fieldId: w.course, value: w.bsc };
    expect(await w.api.editor.bulkChange(course, planBulk(selection, false))).toEqual({ applied: 2, skipped: 2, kept: 0 });

    await editor.pull.sync();
    expect(await bulkCounts(editor.db, selection, toLead)).toMatchObject({ unchanged: 2, fill: 0, replace: 0 });
    expect(await bulkCounts(editor.db, selection, course)).toMatchObject({ unchanged: 2 });
    expect((await byName(editor.db, 'Bulk Staff'))[0]!.level_id).toBeNull();
    const b = await events(editor.db, ids.b);
    expect(b.map((e) => e.event_type)).toEqual(['level_changed', 'level_changed', 'tags_changed', 'field_edited']);
    expect(b.slice(1).every((e) => e.bulk_operation_id !== null)).toBe(true);
    expect(new Set(b.slice(1).map((e) => e.bulk_operation_id)).size).toBe(3);
  });

  it('refuses a value that does not fit the field before skipping anyone', async () => {
    await expect(
      w.api.editor.bulkChange({ kind: 'field', fieldId: w.course, value: randomUUID() }, planBulk([randomUUID()], true)),
    ).rejects.toEqual(new AdminError('invalid_value'));
  });
});
