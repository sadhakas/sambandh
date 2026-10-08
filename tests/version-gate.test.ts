import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { adminClient, anonClient } from './helpers/clients';
import { env } from './helpers/env';
import { describeMatrix, FIXTURE_NAMES, fixtures, type FixtureName } from './helpers/fixtures';

const NOBODY = Object.fromEntries(FIXTURE_NAMES.map((n) => [n, false])) as Record<FixtureName, boolean>;

interface Config {
  min_web_version: string;
  min_native_version: string;
  min_protocol_version: number;
  max_protocol_version: number;
}
interface Check {
  ok: boolean;
  update_required: string[];
  min_web_version: string;
  min_native_version: string;
  min_protocol_version: number;
  max_protocol_version: number;
}

async function readConfig(): Promise<Config> {
  const { data, error } = await adminClient()
    .from('app_config')
    .select('min_web_version, min_native_version, min_protocol_version, max_protocol_version')
    .single();
  if (error) throw new Error(error.message);
  return data as Config;
}
async function setConfig(patch: Partial<Config>): Promise<void> {
  const { error } = await adminClient().from('app_config').update(patch).eq('singleton', true);
  if (error) throw new Error(error.message);
}
async function clientWith(who: Exclude<FixtureName, 'anon'>, headers: Record<string, string>): Promise<SupabaseClient> {
  const fx = await fixtures();
  const c = createClient(env.url(), env.anonKey(), {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers },
  });
  const { error } = await c.auth.signInWithPassword(fx.users[who]);
  if (error) throw new Error(error.message);
  return c;
}

let original: Config | null = null;
afterEach(async () => {
  if (original) await setConfig(original);
  original = null;
});
async function raise(patch: Partial<Config>) {
  original = await readConfig();
  await setConfig(patch);
}

describe('check_version (pre-auth)', () => {
  it('accepts a client at the minimum, with no session', async () => {
    const cfg = await readConfig();
    const { data, error } = await anonClient().rpc('check_version', {
      p_client_version: cfg.min_web_version,
      p_native_version: cfg.min_native_version,
      p_protocol_version: cfg.min_protocol_version,
    });
    expect(error).toBeNull();
    expect((data as Check).ok).toBe(true);
    expect((data as Check).update_required).toEqual([]);
  });

  it('rejects below-minimum web, native and protocol, naming each', async () => {
    await raise({ min_web_version: '2.3.0', min_native_version: '1.10.0', min_protocol_version: 2, max_protocol_version: 2 });
    const c = anonClient();
    const run = async (web: string | null, native: string | null, proto: number | null) =>
      (await c.rpc('check_version', { p_client_version: web, p_native_version: native, p_protocol_version: proto }))
        .data as Check;
    const old = await run('2.2.9', '1.9.9', 1);
    expect(old.ok).toBe(false);
    expect(old.update_required.sort()).toEqual(['native', 'protocol', 'web']);
    expect(old.min_web_version).toBe('2.3.0');
    expect((await run('2.3.0', null, 2)).ok).toBe(true);
    expect((await run('2.10.0', '1.10.0', 2)).ok).toBe(true);
    expect((await run('2.9.0', null, 2)).ok).toBe(true);
    expect((await run('2.2.9', null, 2)).update_required).toEqual(['web']);
    expect((await run('2.3.0', '1.9.0', 2)).update_required).toEqual(['native']);
    expect((await run('2.3.0', null, 3)).update_required).toEqual(['protocol']);
  });

  it('treats a missing web version or protocol as too old, a missing native version as not applicable', async () => {
    const r = (await anonClient().rpc('check_version', { p_client_version: null, p_protocol_version: null })).data as Check;
    expect(r.ok).toBe(false);
    expect(r.update_required.sort()).toEqual(['protocol', 'web']);
  });

  it('rejects malformed version strings as too old rather than erroring', async () => {
    const cfg = await readConfig();
    const r = (await anonClient().rpc('check_version', {
      p_client_version: 'banana',
      p_protocol_version: cfg.min_protocol_version,
    })).data as Check;
    expect(r.ok).toBe(false);
    expect(r.update_required).toContain('web');
  });
});

describe('app_config access', () => {
  it('is not directly writable or readable by clients', async () => {
    const fx = await fixtures();
    for (const c of [fx.clients.anon, fx.clients.globalAdmin, fx.clients.owner]) {
      const sel = await c.from('app_config').select('*');
      expect(sel.data ?? []).toEqual([]);
      const upd = await c.from('app_config').update({ min_web_version: '99.0.0' }).eq('singleton', true).select();
      expect(upd.data ?? []).toEqual([]);
      const ins = await c.from('app_config').insert({ singleton: false });
      expect(ins.error).not.toBeNull();
    }
    expect((await readConfig()).min_web_version).not.toBe('99.0.0');
  });

  describeMatrix('set_app_config', { ...NOBODY, globalAdmin: true }, async (c) => {
    const cfg = await readConfig();
    const { error } = await c.rpc('set_app_config', {
      p_min_web_version: cfg.min_web_version,
      p_min_native_version: cfg.min_native_version,
      p_min_protocol_version: cfg.min_protocol_version,
      p_max_protocol_version: cfg.max_protocol_version,
    });
    return error === null;
  });

  it('validates input (bad version, min above max, null args keep values)', async () => {
    const fx = await fixtures();
    const ga = fx.clients.globalAdmin;
    const cfg = await readConfig();
    expect((await ga.rpc('set_app_config', { p_min_web_version: 'x.y' })).error).not.toBeNull();
    expect((await ga.rpc('set_app_config', { p_min_protocol_version: cfg.max_protocol_version + 1 })).error).not.toBeNull();
    expect((await ga.rpc('set_app_config', {})).error).toBeNull();
    expect(await readConfig()).toMatchObject(cfg);
    original = cfg;
    expect((await ga.rpc('set_app_config', { p_min_web_version: '1.2.3' })).error).toBeNull();
    expect((await readConfig()).min_web_version).toBe('1.2.3');
  });
});

describe('sync enforcement', () => {
  const pull = (c: SupabaseClient, org: string, protocol = 1) =>
    c.rpc('sync_pull', { p_org_id: org, p_cursor: 0, p_limit: 10, p_protocol_version: protocol });
  const push = (c: SupabaseClient, org: string, protocol = 1) =>
    c.rpc('sync_push', { p_org_id: org, p_protocol_version: protocol, p_batch: [] });

  it('accepts clients at the minimum versions', async () => {
    const fx = await fixtures();
    await raise({ min_web_version: '3.0.0', min_native_version: '2.0.0' });
    const c = await clientWith('owner', { 'x-client-version': '3.0.0', 'x-native-version': '2.0.0' });
    expect((await pull(c, fx.orgA)).error).toBeNull();
    expect((await push(c, fx.orgA)).error).toBeNull();
  });

  it('rejects a web version below the minimum on pull and push', async () => {
    const fx = await fixtures();
    await raise({ min_web_version: '3.0.0' });
    const c = await clientWith('owner', { 'x-client-version': '2.9.9' });
    for (const r of [await pull(c, fx.orgA), await push(c, fx.orgA)]) {
      expect(r.error?.message).toContain('client_too_old');
    }
  });

  it('rejects a native version below the minimum, but only when one is declared', async () => {
    const fx = await fixtures();
    await raise({ min_web_version: '3.0.0', min_native_version: '2.0.0' });
    const old = await clientWith('owner', { 'x-client-version': '3.0.0', 'x-native-version': '1.9.0' });
    expect((await pull(old, fx.orgA)).error?.message).toContain('client_too_old');
    expect((await push(old, fx.orgA)).error?.message).toContain('client_too_old');
    const web = await clientWith('owner', { 'x-client-version': '3.0.0' });
    expect((await pull(web, fx.orgA)).error).toBeNull();
  });

  it('rejects a protocol outside the supported range', async () => {
    const fx = await fixtures();
    await raise({ min_protocol_version: 2, max_protocol_version: 2 });
    const c = fx.clients.owner;
    expect((await pull(c, fx.orgA, 1)).error?.message).toContain('unsupported_protocol');
    expect((await push(c, fx.orgA, 1)).error?.message).toContain('unsupported_protocol');
    expect((await pull(c, fx.orgA, 3)).error?.message).toContain('unsupported_protocol');
  });

  it('still requires membership when the version is fine (gate does not replace authz)', async () => {
    const fx = await fixtures();
    expect((await pull(fx.clients.otherOrg, fx.orgA)).error?.message).toContain('forbidden');
    expect((await pull(fx.clients.anon, fx.orgA)).error).not.toBeNull();
  });

  it('never discards queued data: a rejected push stores nothing, and the same batch applies after the update', async () => {
    const fx = await fixtures();
    const id = randomUUID();
    const batch = [{ id: randomUUID(), type: 'create_contact', args: { p_id: id, p_pool_id: fx.poolA1, p_full_name: 'Queued' } }];
    await raise({ min_web_version: '3.0.0' });
    const old = await clientWith('poolEditor', { 'x-client-version': '2.0.0' });
    expect((await old.rpc('sync_push', { p_org_id: fx.orgA, p_protocol_version: 1, p_batch: batch })).error?.message)
      .toContain('client_too_old');
    expect((await adminClient().from('contacts').select('id').eq('id', id)).data).toEqual([]);
    const fresh = await clientWith('poolEditor', { 'x-client-version': '3.0.0' });
    const r = await fresh.rpc('sync_push', { p_org_id: fx.orgA, p_protocol_version: 1, p_batch: batch });
    expect(r.error).toBeNull();
    expect((r.data as { results: { status: string }[] }).results[0]?.status).toBe('applied');
  });
});
