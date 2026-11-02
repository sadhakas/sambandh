import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adminClient } from './helpers/clients';
import { requireEnv } from './helpers/env';
import { describeMatrix, fixtures, type FixtureName } from './helpers/fixtures';

const BUCKET = 'contact-photos';
const GOOD_BASE = process.env.STORAGE_URL_FROM_DB ?? 'http://kong:8000';
const DEAD_BASE = 'http://127.0.0.1:1';
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const NOBODY: Record<FixtureName, boolean> = {
  globalAdmin: false, owner: false, orgAdmin: false, member: false, poolViewer: false, poolEditor: false,
  poolAdmin: false, otherOrg: false, invited: false, removed: false, anon: false,
};

function psql(sql: string, vars: Record<string, string> = {}): string {
  const args = [requireEnv('DATABASE_URL'), '-At', '-v', 'ON_ERROR_STOP=1'];
  for (const [k, v] of Object.entries(vars)) args.push('-v', `${k}=${v}`);
  return execFileSync('psql', [...args, '-f', '-'], { input: sql, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
}
function setSecret(name: string, value: string): void {
  psql(
    `select vault.update_secret(id, :'v') from vault.secrets where name = :'n';
     select vault.create_secret(:'v', :'n') where not exists (select 1 from vault.secrets where name = :'n');`,
    { n: name, v: value },
  );
}
function configure(base: string, key: string): void {
  setSecret('storage_base_url', base);
  setSecret('storage_service_key', key);
}
function drain(): { deleted: number; failed: number; sent: number } {
  return JSON.parse(psql(`select public.drain_storage_purge_queue();`)) as { deleted: number; failed: number; sent: number };
}
function queueRow(path: string): { tries: number; error: string } | null {
  const out = psql(`select tries || '|' || coalesce(last_error, '') from public.storage_purge_queue where name = :'p'`, { p: path });
  if (!out) return null;
  const [tries, error] = out.split('|');
  return { tries: Number(tries), error: error ?? '' };
}
async function until(check: () => Promise<boolean> | boolean, ms = 30000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return true;
    await new Promise((r) => setTimeout(r, 1000));
  }
  return false;
}
function must<T extends { error: { message: string } | null }>(r: T): T {
  if (r.error) throw new Error(r.error.message);
  return r;
}

/** Contact with a photo uploaded by the pool editor; archived so the owner can purge it. */
async function photoContact() {
  const fx = await fixtures();
  const a = adminClient();
  const id = randomUUID();
  must(await a.from('contacts').insert({ id, org_id: fx.orgA, full_name: 'Erase Me' }));
  must(await a.from('contact_pools').insert({ contact_id: id, pool_id: fx.poolA1, org_id: fx.orgA }));
  const path = `${fx.orgA}/${id}/${randomUUID()}`;
  must(await fx.clients.poolEditor.storage.from(BUCKET).upload(path, PNG, { contentType: 'image/png' }));
  must(await fx.clients.poolEditor.rpc('set_contact_photo', { p_contact_id: id, p_path: path }));
  must(await a.from('contacts').update({ archived: true, archived_at: new Date().toISOString() }).eq('id', id));
  return { fx, id, path };
}

beforeAll(() => configure(GOOD_BASE, requireEnv('SUPABASE_SERVICE_ROLE_KEY')));
afterAll(() => configure(GOOD_BASE, requireEnv('SUPABASE_SERVICE_ROLE_KEY')));

describe('drain_storage_purge_queue', () => {
  it('removes the blob through the Storage API and clears the queue row', async () => {
    const { fx, id, path } = await photoContact();
    must(await fx.clients.owner.rpc('purge_contact', { p_contact_id: id }));
    expect(queueRow(path) !== null || (await adminClient().storage.from(BUCKET).download(path)).error !== null).toBe(true);
    const gone = await until(async () => {
      drain();
      return queueRow(path) === null && (await adminClient().storage.from(BUCKET).download(path)).error !== null;
    });
    expect(gone).toBe(true);
    expect(psql(`select count(*) from storage.objects where name = :'p'`, { p: path })).toBe('0');
  });

  it('keeps the row queued and counts tries when the endpoint is unreachable', async () => {
    const { fx, id, path } = await photoContact();
    must(await fx.clients.owner.rpc('purge_contact', { p_contact_id: id }));
    configure(DEAD_BASE, requireEnv('SUPABASE_SERVICE_ROLE_KEY'));
    try {
      const failed = await until(() => {
        drain();
        return (queueRow(path)?.tries ?? 0) >= 1;
      });
      expect(failed).toBe(true);
      expect(queueRow(path)?.error).not.toBe('');
      psql(`update public.storage_purge_queue set next_attempt_at = now() where name = :'p'`, { p: path });
      expect(await until(() => {
        drain();
        return (queueRow(path)?.tries ?? 0) >= 2;
      })).toBe(true);
      expect(psql(`select count(*) from storage.objects where name = :'p'`, { p: path })).toBe('1');
    } finally {
      configure(GOOD_BASE, requireEnv('SUPABASE_SERVICE_ROLE_KEY'));
    }
  });

  it('keeps the row queued on an auth failure from Storage', async () => {
    const { fx, id, path } = await photoContact();
    must(await fx.clients.owner.rpc('purge_contact', { p_contact_id: id }));
    configure(GOOD_BASE, 'not-a-valid-key');
    try {
      expect(await until(() => {
        drain();
        return (queueRow(path)?.tries ?? 0) >= 1;
      })).toBe(true);
      expect(queueRow(path)?.error).toMatch(/^http (4\d\d)$/);
      expect(psql(`select count(*) from storage.objects where name = :'p'`, { p: path })).toBe('1');
    } finally {
      configure(GOOD_BASE, requireEnv('SUPABASE_SERVICE_ROLE_KEY'));
    }
  });

  it('removes the blob with a new secret key (sb_secret_…), sent in apikey only', async () => {
    const secret = requireEnv('SUPABASE_SECRET_KEY');
    expect(secret).toMatch(/^sb_secret_/);
    const { fx, id, path } = await photoContact();
    must(await fx.clients.owner.rpc('purge_contact', { p_contact_id: id }));
    configure(GOOD_BASE, secret);
    try {
      expect(await until(async () => {
        drain();
        return queueRow(path) === null && (await adminClient().storage.from(BUCKET).download(path)).error !== null;
      })).toBe(true);
      expect(psql(`select count(*) from storage.objects where name = :'p'`, { p: path })).toBe('0');
    } finally {
      configure(GOOD_BASE, requireEnv('SUPABASE_SERVICE_ROLE_KEY'));
    }
  });

  it('sends a legacy key as a Bearer token and in apikey, a secret key in apikey only', () => {
    const legacy = requireEnv('SUPABASE_SERVICE_ROLE_KEY');
    expect(JSON.parse(psql(`select public.server_key_headers(:'k')`, { k: legacy }))).toEqual({
      apikey: legacy, Authorization: `Bearer ${legacy}`,
    });
    expect(JSON.parse(psql(`select public.server_key_headers('sb_secret_abc')`))).toEqual({ apikey: 'sb_secret_abc' });
    expect(JSON.parse(psql(`select public.server_key_headers('not-a-valid-key')`))).toEqual({ apikey: 'not-a-valid-key' });
    expect(
      psql(`select has_function_privilege('anon', 'public.server_key_headers(text)', 'execute'),
                   has_function_privilege('authenticated', 'public.server_key_headers(text)', 'execute'),
                   has_function_privilege('service_role', 'public.server_key_headers(text)', 'execute')`),
    ).toBe('f|f|f');
  });

  it('removes a queue row whose object is already gone (404)', async () => {
    const path = `${randomUUID()}/${randomUUID()}/${randomUUID()}`;
    psql(`insert into public.storage_purge_queue (bucket_id, name) values ('${BUCKET}', :'p')`, { p: path });
    expect(await until(() => {
      drain();
      return queueRow(path) === null;
    })).toBe(true);
  });

  it('refuses to run without vault configuration', () => {
    const saved = psql(`select decrypted_secret from vault.decrypted_secrets where name = 'storage_base_url'`);
    try {
      psql(`delete from vault.secrets where name = 'storage_base_url'`);
      expect(() => psql(`select public.drain_storage_purge_queue();`)).toThrow(/storage_vault_not_configured/);
    } finally {
      setSecret('storage_base_url', saved);
    }
  });

  it('is scheduled every minute with pg_cron', () => {
    expect(psql(`select schedule || '|' || command from cron.job where jobname = 'drain-storage-purge-queue'`)).toBe(
      '* * * * *|select public.drain_storage_purge_queue()',
    );
  });

  it('is executable by no client role, service_role included', () => {
    expect(
      psql(`select has_function_privilege('anon', 'public.drain_storage_purge_queue(integer)', 'execute'),
                   has_function_privilege('authenticated', 'public.drain_storage_purge_queue(integer)', 'execute'),
                   has_function_privilege('service_role', 'public.drain_storage_purge_queue(integer)', 'execute')`),
    ).toBe('f|f|f');
  });

  describeMatrix('cannot call drain_storage_purge_queue over the API', NOBODY, async (c) => {
    const r = await c.rpc('drain_storage_purge_queue');
    return r.error === null;
  });

  describeMatrix('cannot read the purge queue or vault secrets', NOBODY, async (c) => {
    const q = await c.from('storage_purge_queue').select('name');
    return q.error === null && (q.data?.length ?? 0) > 0;
  });
});

describe('purge leaves the object for the drain job', () => {
  it('denies every reader access to the photo as soon as the contact is purged', async () => {
    const { fx, id, path } = await photoContact();
    must(await fx.clients.owner.rpc('purge_contact', { p_contact_id: id }));
    for (const who of ['owner', 'orgAdmin', 'poolEditor', 'poolAdmin', 'poolViewer'] as const) {
      const r = await fx.clients[who].storage.from(BUCKET).download(path);
      expect(r.error, who).not.toBeNull();
    }
  });
});
