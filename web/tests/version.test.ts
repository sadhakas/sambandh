import type { SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { adminClient, anonClient, clientFor, createUser } from '../../tests/helpers/clients';
import { memoryKv, type KvStore } from '@/auth/kv';
import type { LocalDb } from '@/db/local';
import { memoryDriver } from '@/db/local/memory';
import { migrateLocalSchema } from '@/db/schema';
import { config } from '@/lib/env';
import { updateContact } from '@/mutations';
import { SyncError, accountSync, supabaseTransport, type AccountSync } from '@/sync';
import { supabaseVersionCheck, VersionGate } from '@/version';

/** Below every build this suite raises the minimum to. */
const OLD = '0.0.1';

function must<T extends { error: { message: string } | null }>(r: T): T {
  if (r.error) throw new Error(r.error.message);
  return r;
}

// app_config is closed to clients; the minimum is set like the backend version-gate tests do.
type Minimum = 'min_web_version' | 'min_native_version';

async function readMinimum(column: Minimum): Promise<string> {
  const { data } = must(await adminClient().from('app_config').select(column).single());
  return (data as Record<Minimum, string>)[column];
}
async function setMinimum(column: Minimum, v: string): Promise<void> {
  must(await adminClient().from('app_config').update({ [column]: v }).eq('singleton', true).select());
}

const restore = new Map<Minimum, string>();
const running: AccountSync[] = [];
afterEach(async () => {
  for (const s of running.splice(0)) s.live.stop();
  for (const [column, value] of restore) await setMinimum(column, value);
  restore.clear();
});
async function raiseMinimumTo(v: string, column: Minimum = 'min_web_version'): Promise<void> {
  if (!restore.has(column)) restore.set(column, await readMinimum(column));
  await setMinimum(column, v);
}

async function until(check: () => boolean | Promise<boolean>, timeoutMs = 15_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (!(await check())) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 25));
  }
}

interface World {
  owner: SupabaseClient;
  org: string;
  contact: string;
  editor: { id: string; client: SupabaseClient };
}

async function world(): Promise<World> {
  const admin = adminClient();
  const ownerUser = await createUser('version-owner');
  const editorUser = await createUser('version-editor');
  const org = (must(await admin.from('orgs').insert({ name: 'Version' }).select('id').single()).data as { id: string }).id;
  must(
    await admin.from('org_members').insert([
      { org_id: org, user_id: ownerUser.id, role: 'owner' },
      { org_id: org, user_id: editorUser.id, role: 'member' },
    ]),
  );
  const pool = (must(await admin.from('pools').insert({ org_id: org, name: 'P' }).select('id').single()).data as { id: string })
    .id;
  const owner = await clientFor(ownerUser);
  must(await owner.rpc('set_pool_member', { p_pool_id: pool, p_user_id: editorUser.id, p_role: 'editor' }));
  const contact = randomUUID();
  must(await owner.rpc('create_contact', { p_id: contact, p_pool_id: pool, p_full_name: 'Start', p_address: 'Old street' }));
  return { owner, org, contact, editor: { id: editorUser.id, client: await clientFor(editorUser) } };
}

/** One app start of a given build on an existing device: same local db and kv, new gate and sync stack. */
function launch(client: SupabaseClient, db: LocalDb, kv: KvStore, appVersion: string) {
  const gate = new VersionGate({ appVersion, check: supabaseVersionCheck(client, { appVersion }), store: kv });
  const sync = accountSync(client, db, { clientVersion: appVersion, gate, pollMs: 10 * 60_000 });
  running.push(sync);
  return { gate, sync };
}

const serverAddress = async (w: World) =>
  (must(await w.owner.from('contacts').select('address').eq('id', w.contact).single()).data as { address: string }).address;

describe('check_version from the client (§9.1)', () => {
  it('passes this build and refuses one below the minimum, before sign-in', async () => {
    const anon = anonClient();
    const current = new VersionGate({
      appVersion: config.appVersion(),
      check: supabaseVersionCheck(anon, { appVersion: config.appVersion() }),
      store: memoryKv(),
    });
    expect(await current.check()).toMatchObject({ status: 'ok', required: [] });

    await raiseMinimumTo(config.appVersion());
    expect(await current.check()).toMatchObject({ status: 'ok' });
    const old = new VersionGate({ appVersion: OLD, check: supabaseVersionCheck(anon, { appVersion: OLD }), store: memoryKv() });
    expect(await old.check()).toMatchObject({
      status: 'update_required',
      required: ['web'],
      minWebVersion: config.appVersion(),
    });
  });

  it('maps an unreachable server to offline and keeps the gate as it was', async () => {
    const { createClient } = await import('@supabase/supabase-js');
    const dead = createClient('http://127.0.0.1:9', 'x', { auth: { persistSession: false } });
    const gate = new VersionGate({ appVersion: OLD, check: supabaseVersionCheck(dead, { appVersion: OLD }), store: memoryKv() });
    await expect(gate.check()).resolves.toMatchObject({ status: 'unknown' });
  });
});

describe('below-minimum native app (§9.1)', () => {
  it('refuses a native version below the minimum and names the app as the part to update', async () => {
    const w = await world();
    await raiseMinimumTo('2', 'min_native_version');

    // The server answers check_version for the app itself, not only its web bundle.
    const app = new VersionGate({
      appVersion: config.appVersion(),
      check: supabaseVersionCheck(anonClient(), { appVersion: config.appVersion(), nativeVersion: '1' }),
      store: memoryKv(),
    });
    expect(await app.check()).toMatchObject({ status: 'update_required', required: ['native'] });

    // A sync from that app is refused; the detail says which part, so the gate asks for a new APK.
    const old = supabaseTransport(w.editor.client, { clientVersion: config.appVersion(), nativeVersion: '1' });
    const refused = await old.pull(w.org, 0, 10).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(SyncError);
    expect((refused as SyncError).code).toBe('native_too_old');
    app.report((refused as SyncError).code);
    expect(app.state.required).toEqual(['native']);

    // The same build with a new enough native version syncs, and the PWA is never asked about one.
    const current = supabaseTransport(w.editor.client, { clientVersion: config.appVersion(), nativeVersion: '2' });
    await expect(current.pull(w.org, 0, 10)).resolves.toMatchObject({ has_more: false });
    const pwa = supabaseTransport(w.editor.client, { clientVersion: config.appVersion() });
    await expect(pwa.pull(w.org, 0, 10)).resolves.toMatchObject({ has_more: false });
  });
});

describe('below-minimum client (§9.1, §9.2)', () => {
  it('blocks sync, keeps queued edits, and pushes them after the update', async () => {
    const w = await world();
    const db = await memoryDriver().open(`version-${randomUUID()}`);
    await migrateLocalSchema(db);
    const kv = memoryKv();

    // Old build, still allowed: first sync brings the contact.
    const first = launch(w.editor.client, db, kv, OLD);
    expect(await first.gate.check()).toMatchObject({ status: 'ok' });
    first.sync.live.start();
    await until(() => first.sync.live.state.lastSyncAt !== null);
    expect(await db.query('SELECT address FROM contacts WHERE id = ?', [w.contact])).toEqual([{ address: 'Old street' }]);

    // The minimum is raised while the app runs: the queued edit is refused by the server.
    await raiseMinimumTo(config.appVersion());
    const ctx = { db, userId: w.editor.id, onQueued: () => first.sync.live.request() };
    await updateContact(ctx, w.contact, { address: 'New street' });
    await until(() => first.sync.live.state.updateRequired);
    expect(first.sync.live.state.error).toBe('client_too_old');
    expect(first.gate.state).toMatchObject({ status: 'update_required', required: ['web'] });
    expect(await db.query('SELECT type FROM outbox')).toEqual([{ type: 'update_contact' }]);
    expect(await db.query('SELECT address FROM contacts WHERE id = ?', [w.contact])).toEqual([{ address: 'New street' }]);
    expect(await serverAddress(w)).toBe('Old street');

    // Restarting the same old build stays blocked and syncs nothing, even before its check returns.
    first.sync.live.stop();
    must(await w.owner.rpc('update_contact', { p_contact_id: w.contact, p_full_name: 'Renamed' }));
    const again = launch(w.editor.client, db, kv, OLD);
    expect(again.gate.blocked()).toBe(true);
    again.sync.live.start();
    await again.gate.check();
    await new Promise((r) => setTimeout(r, 500));
    expect(again.sync.live.state).toMatchObject({ updateRequired: true, lastSyncAt: null });
    expect(await db.query('SELECT full_name FROM contacts WHERE id = ?', [w.contact])).toEqual([{ full_name: 'Start' }]);
    expect(await db.query('SELECT type FROM outbox')).toEqual([{ type: 'update_contact' }]);
    again.sync.live.stop();

    // The new build reloads over the same local data: schema migrates, the queued edit goes out.
    await migrateLocalSchema(db);
    const updated = launch(w.editor.client, db, kv, config.appVersion());
    expect(updated.gate.blocked()).toBe(false);
    expect(await updated.gate.check()).toMatchObject({ status: 'ok' });
    updated.sync.live.start();
    await until(async () => (await db.query('SELECT 1 FROM outbox')).length === 0 && updated.sync.live.state.lastSyncAt !== null);
    expect(updated.sync.live.state).toMatchObject({ updateRequired: false, error: null });
    expect(await serverAddress(w)).toBe('New street');
    expect(await db.query('SELECT full_name, address FROM contacts WHERE id = ?', [w.contact])).toEqual([
      { full_name: 'Renamed', address: 'New street' },
    ]);
  });
});
