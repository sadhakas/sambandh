import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeAll, describe, expect, it } from 'vitest';
import { adminClient } from './helpers/clients';
import { requireEnv } from './helpers/env';
import { FIXTURE_NAMES, fixtures, type FixtureName, type Fixtures } from './helpers/fixtures';

/**
 * Every `public` table. `client: 'rls'` = clients hold SELECT and RLS policies decide rows;
 * `client: 'none'` = RLS on, no policy and no grants for anon/authenticated (service/definer code only).
 * Adding a table without listing it here fails the sweep.
 */
const TABLES: Record<string, { client: 'rls' | 'none'; signedInRead?: true }> = {
  app_config: { client: 'none' },
  bulk_operations: { client: 'none' },
  contact_emails: { client: 'rls' },
  contact_field_values: { client: 'rls' },
  contact_phones: { client: 'rls' },
  contact_pools: { client: 'rls' },
  contact_tags: { client: 'rls' },
  contacts: { client: 'rls' },
  country_calling_codes: { client: 'rls', signedInRead: true },
  field_definitions: { client: 'rls' },
  field_group_members: { client: 'rls' },
  field_groups: { client: 'rls' },
  field_options: { client: 'rls' },
  former_members: { client: 'rls' },
  global_admins: { client: 'rls' },
  import_batches: { client: 'rls' },
  invite_sends: { client: 'none' },
  invites: { client: 'none' },
  levels: { client: 'rls' },
  mail_outbox: { client: 'none' },
  match_mark_log: { client: 'none' },
  match_marks: { client: 'rls' },
  org_members: { client: 'rls' },
  org_sync_state: { client: 'none' },
  orgs: { client: 'rls' },
  pool_members: { client: 'rls' },
  pools: { client: 'rls' },
  profiles: { client: 'rls' },
  purge_audit: { client: 'rls' },
  push_subscriptions: { client: 'rls' },
  reminder_notifications: { client: 'none' },
  reminders: { client: 'rls' },
  storage_purge_queue: { client: 'none' },
  sync_changes: { client: 'none' },
  sync_mutations: { client: 'none' },
  timeline_entries: { client: 'rls' },
};

/**
 * Every non-trigger `public` function executable by anon or authenticated.
 * `anon: true` = deliberately callable without signing in (pre-auth).
 * `helper` = pure permission/lookup function: returns false/null for a caller without access, never raises.
 * `rpc` = state-changing or data-returning RPC: must raise for a caller that passes null for every argument.
 */
const FUNCTIONS: Record<string, { kind: 'rpc' | 'helper'; anon?: true }> = {
  accept_invite: { kind: 'rpc' },
  add_contact_email: { kind: 'rpc' },
  add_contact_phone: { kind: 'rpc' },
  add_contact_tag: { kind: 'rpc' },
  add_contact_to_pool: { kind: 'rpc' },
  add_note: { kind: 'rpc' },
  assign_reminder: { kind: 'rpc' },
  bulk_set_field: { kind: 'rpc' },
  bulk_set_level: { kind: 'rpc' },
  bulk_set_tags: { kind: 'rpc' },
  can_edit_contact: { kind: 'helper' },
  can_read_contact: { kind: 'helper' },
  can_read_photo: { kind: 'helper' },
  can_receive_topic: { kind: 'helper' },
  can_write_photo: { kind: 'helper' },
  change_timeline_time: { kind: 'rpc' },
  check_version: { kind: 'rpc', anon: true },
  clear_match_mark: { kind: 'rpc' },
  contact_last_contacted: { kind: 'helper' },
  create_contact: { kind: 'rpc' },
  create_field: { kind: 'rpc' },
  create_field_group: { kind: 'rpc' },
  create_invite: { kind: 'rpc' },
  create_invites: { kind: 'rpc' },
  create_level: { kind: 'rpc' },
  create_org: { kind: 'rpc' },
  create_pool: { kind: 'rpc' },
  create_reminder: { kind: 'rpc' },
  decline_invite: { kind: 'rpc' },
  delete_field_group: { kind: 'rpc' },
  delete_level: { kind: 'rpc' },
  delete_timeline_entry: { kind: 'rpc' },
  edit_timeline_entry: { kind: 'rpc' },
  get_invite: { kind: 'rpc' },
  global_admin_orgs: { kind: 'rpc' },
  import_contacts: { kind: 'rpc' },
  invite_org_creator: { kind: 'rpc' },
  is_global_admin: { kind: 'helper' },
  leave_org: { kind: 'rpc' },
  list_invites: { kind: 'rpc' },
  list_pools: { kind: 'rpc' },
  log_call: { kind: 'rpc' },
  move_contacts: { kind: 'rpc' },
  my_org_ids: { kind: 'helper' },
  org_role: { kind: 'helper' },
  peek_invite: { kind: 'rpc', anon: true },
  photo_path_contact: { kind: 'helper' },
  pool_role: { kind: 'helper' },
  promote_to_owner: { kind: 'rpc' },
  purge_contact: { kind: 'rpc' },
  register_push_subscription: { kind: 'rpc' },
  reminder_visible: { kind: 'helper' },
  remove_contact_email: { kind: 'rpc' },
  remove_contact_from_pool: { kind: 'rpc' },
  remove_contact_phone: { kind: 'rpc' },
  remove_contact_tag: { kind: 'rpc' },
  remove_org_member: { kind: 'rpc' },
  remove_pool_member: { kind: 'rpc' },
  remove_push_subscription: { kind: 'rpc' },
  reorder_levels: { kind: 'rpc' },
  resend_invite: { kind: 'rpc' },
  revoke_invite: { kind: 'rpc' },
  set_app_config: { kind: 'rpc' },
  set_contact_archived: { kind: 'rpc' },
  set_contact_assignee: { kind: 'rpc' },
  set_contact_emails: { kind: 'rpc' },
  set_contact_field_value: { kind: 'rpc' },
  set_contact_level: { kind: 'rpc' },
  set_contact_phones: { kind: 'rpc' },
  set_contact_photo: { kind: 'rpc' },
  set_contact_tags: { kind: 'rpc' },
  set_field_archived: { kind: 'rpc' },
  set_field_group_members: { kind: 'rpc' },
  set_match_mark: { kind: 'rpc' },
  set_my_profile: { kind: 'rpc' },
  set_org_default_country: { kind: 'rpc' },
  set_pool_archived: { kind: 'rpc' },
  set_pool_member: { kind: 'rpc' },
  set_reminder_done: { kind: 'rpc' },
  sync_pull: { kind: 'rpc' },
  sync_pull_marks: { kind: 'rpc' },
  sync_push: { kind: 'rpc' },
  update_contact: { kind: 'rpc' },
  update_field: { kind: 'rpc' },
  update_field_group: { kind: 'rpc' },
  update_level: { kind: 'rpc' },
  update_pool: { kind: 'rpc' },
  upsert_field_option: { kind: 'rpc' },
};

/** Scheduler-only functions: executable by service_role alone, never by anon or authenticated. */
const SERVICE_ONLY_FUNCTIONS = ['mark_reminder_notified', 'select_due_reminder_notifications'];

const BUCKET = 'contact-photos';
const BUCKETS = [BUCKET];
const OUTSIDERS: FixtureName[] = ['anon', 'globalAdmin', 'otherOrg', 'invited', 'removed'];

type Row = [string, string, string, string, string, string, string, string];

function sql(query: string): Row[] {
  const out = execFileSync('psql', [requireEnv('DATABASE_URL'), '-At', '-F', '|', '-c', query], { encoding: 'utf8' });
  return out
    .split('\n')
    .filter((l) => l.length > 0)
    .map((l) => l.split('|') as Row);
}

const sorted = (xs: Iterable<string | undefined>) => [...xs].sort();

describe('catalog: tables', () => {
  const tables = sql(
    `select c.relname, c.relkind, c.relrowsecurity, c.relforcerowsecurity,
            (select count(*) from pg_policy p where p.polrelid = c.oid)
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('r','p','v','m','f')`,
  );

  it('every public relation is a classified table', () => {
    expect(tables.filter((t) => t[1] !== 'r' && t[1] !== 'p').map((t) => t[0])).toEqual([]);
    expect(sorted(tables.map((t) => t[0]))).toEqual(sorted(Object.keys(TABLES)));
  });

  it('every table has RLS enabled', () => {
    expect(tables.filter((t) => t[2] !== 't').map((t) => t[0])).toEqual([]);
  });

  it('tables open to clients have at least one policy', () => {
    const bad = tables.filter((t) => TABLES[t[0]]?.client === 'rls' && Number(t[4]) < 1).map((t) => t[0]);
    expect(bad).toEqual([]);
  });

  it('tables closed to clients have no policy and no anon/authenticated privileges', () => {
    const closed = Object.keys(TABLES).filter((t) => TABLES[t]?.client === 'none');
    expect(tables.filter((t) => closed.includes(t[0]) && Number(t[4]) > 0).map((t) => t[0])).toEqual([]);
    const grants = sql(
      `select table_name, grantee, privilege_type from information_schema.role_table_grants
       where table_schema = 'public' and grantee in ('anon','authenticated','public')`,
    ).filter((g) => closed.includes(g[0]));
    expect(grants).toEqual([]);
  });

  it('anon and authenticated hold no write privilege on any table; anon holds no read privilege either', () => {
    const grants = sql(
      `select table_name, grantee, privilege_type from information_schema.role_table_grants
       where table_schema = 'public' and grantee in ('anon','authenticated','public')
         and privilege_type in ('INSERT','UPDATE','DELETE','TRUNCATE')`,
    );
    expect(grants).toEqual([]);
    const anonReads = sql(
      `select table_name from information_schema.role_table_grants
       where table_schema = 'public' and grantee in ('anon','public') and privilege_type = 'SELECT'`,
    ).map((r) => r[0]);
    expect(anonReads).toEqual([]);
  });
});

describe('catalog: functions', () => {
  const fns = sql(
    `select p.proname, pg_get_function_identity_arguments(p.oid), p.prosecdef, coalesce(array_to_string(p.proconfig, ','), ''),
            has_function_privilege('anon', p.oid, 'execute'), has_function_privilege('authenticated', p.oid, 'execute'),
            p.prorettype = 'trigger'::regtype, coalesce(array_to_string(p.proargnames, ','), '')
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.prokind = 'f'`,
  );
  const callable = fns.filter((f) => f[6] !== 't' && (f[4] === 't' || f[5] === 't'));

  it('every callable function is listed with an expected audience, and every listed function exists', () => {
    expect(sorted(callable.map((f) => f[0]))).toEqual(sorted(Object.keys(FUNCTIONS)));
  });

  it('function names are unique (no overloads that could dodge the registry)', () => {
    const names = callable.map((f) => f[0]);
    expect(names.length).toBe(new Set(names).size);
  });

  it('only listed pre-auth functions are executable by anon; all callable functions are executable by authenticated', () => {
    const anon = callable.filter((f) => f[4] === 't').map((f) => f[0]);
    expect(sorted(anon)).toEqual(sorted(Object.keys(FUNCTIONS).filter((n) => FUNCTIONS[n]?.anon)));
    expect(callable.filter((f) => f[5] !== 't').map((f) => f[0])).toEqual([]);
  });

  it('every callable function is security definer with an empty search_path', () => {
    const bad = callable.filter((f) => f[2] !== 't' || !/search_path=("")?$|search_path=""|search_path=$/.test(f[3])).map((f) => f[0]);
    expect(bad).toEqual([]);
  });

  it('scheduler-only functions are executable by service_role alone', () => {
    for (const name of SERVICE_ONLY_FUNCTIONS) {
      const r = sql(
        `select has_function_privilege('anon', p.oid, 'execute'), has_function_privilege('authenticated', p.oid, 'execute'),
                has_function_privilege('service_role', p.oid, 'execute')
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = '${name}'`,
      );
      expect(r, name).toEqual([['f', 'f', 't']]);
    }
  });
});

describe('catalog: storage and realtime', () => {
  it('buckets are exactly the known set and all private', () => {
    const rows = sql(`select id, public from storage.buckets order by id`);
    expect(rows.map((r) => r[0])).toEqual(BUCKETS);
    expect(rows.filter((r) => r[1] !== 'f')).toEqual([]);
  });

  it('storage.objects policies apply to authenticated only and RLS is on', () => {
    expect(sql(`select relrowsecurity from pg_class where oid = 'storage.objects'::regclass`)).toEqual([['t']]);
    const pol = sql(
      `select polname, polroles::regrole[]::text from pg_policy where polrelid = 'storage.objects'::regclass`,
    );
    expect(pol.length).toBeGreaterThan(0);
    expect(pol.filter((p) => p[1] !== '{authenticated}')).toEqual([]);
  });

  it('realtime.messages has a single receive-only policy for authenticated', () => {
    expect(sql(`select relrowsecurity from pg_class where oid = 'realtime.messages'::regclass`)).toEqual([['t']]);
    const pol = sql(
      `select polname, polcmd, polroles::regrole[]::text from pg_policy where polrelid = 'realtime.messages'::regclass`,
    );
    expect(pol).toEqual([['realtime_receive', 'r', '{authenticated}']]);
  });
});

describe('runtime sweep: tables', () => {
  let fx: Fixtures;
  let contactId: string;
  beforeAll(async () => {
    fx = await fixtures();
    contactId = randomUUID();
    const a = adminClient();
    const c = await a.from('contacts').insert({ id: contactId, org_id: fx.orgA, full_name: 'Sweep Person' });
    if (c.error) throw new Error(c.error.message);
    const p = await a.from('contact_pools').insert({ contact_id: contactId, pool_id: fx.poolA1, org_id: fx.orgA });
    if (p.error) throw new Error(p.error.message);
  });

  const names = Object.keys(TABLES);
  const readerOf = (c: SupabaseClient, table: string) => c.from(table).select('*').limit(200);

  for (const who of FIXTURE_NAMES) {
    describe(who, () => {
      it.each(names)('writes to %s are denied for every client', async (table) => {
        const c = fx.clients[who];
        const ins = await c.from(table).insert({});
        expect(ins.error?.code, `insert ${table}`).toBe('42501');
        const upd = await c.from(table).update({}).not('created_at', 'is', null);
        expect(upd.data ?? [], `update ${table}`).toEqual([]);
        expect(upd.error === null || ['42501', '42703'].includes(upd.error.code), `update ${table}`).toBe(true);
        const del = await c.from(table).delete().not('created_at', 'is', null);
        expect(del.data ?? [], `delete ${table}`).toEqual([]);
        expect(del.error === null || ['42501', '42703'].includes(del.error.code), `delete ${table}`).toBe(true);
      });

      it.each(names.filter((t) => TABLES[t]?.client === 'none'))('%s is unreadable', async (table) => {
        const r = await readerOf(fx.clients[who], table);
        expect(r.error?.code).toBe('42501');
      });

      if (OUTSIDERS.includes(who)) {
        it.each(names.filter((t) => TABLES[t]?.client === 'rls' && !TABLES[t]?.signedInRead))(
          '%s shows nothing of org A',
          async (table) => {
            const r = await readerOf(fx.clients[who], table);
            if (who === 'anon') {
              expect(r.error?.code).toBe('42501');
              return;
            }
            expect(r.error).toBeNull();
            const text = JSON.stringify(r.data);
            expect(text).not.toContain(fx.orgA);
            expect(text).not.toContain(contactId);
          },
        );
      }
    });
  }

  it('the pool-less member reads org A metadata but not the pool A1 contact', async () => {
    const own = await fx.clients.member.from('contacts').select('id').eq('id', contactId);
    expect(own.data).toEqual([]);
    const pools = await fx.clients.member.from('pools').select('id').eq('org_id', fx.orgA);
    expect((pools.data ?? []).length).toBeGreaterThan(0);
  });

  for (const who of ['owner', 'orgAdmin', 'poolViewer', 'poolEditor', 'poolAdmin'] as const) {
    it(`${who} reads the pool A1 contact`, async () => {
      const r = await fx.clients[who].from('contacts').select('id').eq('id', contactId);
      expect(r.data).toEqual([{ id: contactId }]);
    });
  }
});

describe('runtime sweep: functions', () => {
  let fx: Fixtures;
  beforeAll(async () => {
    fx = await fixtures();
  });

  const fnNames = Object.keys(FUNCTIONS);
  const argNames = (name: string): string[] => {
    const row = sql(
      `select coalesce(array_to_string(p.proargnames[1:p.pronargs], ','), '') from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = '${name}'`,
    )[0];
    return (row?.[0] ?? '').split(',').filter((a) => a.length > 0);
  };
  const nullArgs = (name: string) => Object.fromEntries(argNames(name).map((a) => [a, null]));

  it('anon is denied every function except the listed pre-auth ones', async () => {
    for (const name of fnNames.filter((n) => !FUNCTIONS[n]?.anon)) {
      const r = await fx.clients.anon.rpc(name, nullArgs(name));
      expect(['42501', 'PGRST202'], name).toContain(r.error?.code);
    }
    const open = await fx.clients.anon.rpc('check_version', { p_client_version: '0.0.0', p_native_version: null, p_protocol_version: 1 });
    expect(open.error).toBeNull();
  });

  for (const who of FIXTURE_NAMES.filter((n) => n !== 'anon')) {
    it(`${who}: RPCs raise or return nothing when called with no arguments; helpers grant nothing`, async () => {
      for (const name of fnNames.filter((n) => FUNCTIONS[n]?.kind === 'rpc' && !FUNCTIONS[n]?.anon)) {
        const r = await fx.clients[who].rpc(name, nullArgs(name));
        const nothing =
          r.data === null || (Array.isArray(r.data) && r.data.length === 0) || JSON.stringify(r.data) === '{"state":"not_found"}';
        expect(r.error !== null || nothing, `${who} ${name} -> ${JSON.stringify(r.data)}`).toBe(true);
      }
      for (const name of fnNames.filter((n) => FUNCTIONS[n]?.kind === 'helper')) {
        if (name === 'is_global_admin') continue;
        if (name === 'my_org_ids') {
          // Returns only the caller's own memberships, which org_members already shows them.
          const r = await fx.clients[who].rpc(name);
          const own = await fx.clients[who].from('org_members').select('org_id').eq('user_id', fx.users[who].id);
          expect(r.error, `${who} ${name}`).toBeNull();
          expect(((r.data ?? []) as string[]).sort(), `${who} ${name}`).toEqual((own.data ?? []).map((m) => m.org_id as string).sort());
          continue;
        }
        const r = await fx.clients[who].rpc(name, nullArgs(name));
        expect(r.error, `${who} ${name}`).toBeNull();
        expect(r.data === null || r.data === false, `${who} ${name} -> ${JSON.stringify(r.data)}`).toBe(true);
      }
    });
  }

  it('trigger functions cannot be invoked as RPCs', async () => {
    for (const who of ['anon', 'owner'] as const) {
      for (const name of ['reminders_guard_immutable', 'timeline_guard_immutable']) {
        const r = await fx.clients[who].rpc(name);
        expect(r.error, `${who} ${name}`).not.toBeNull();
      }
    }
  });

  it('scheduler-only functions are denied to every fixture', async () => {
    for (const who of FIXTURE_NAMES) {
      const a = await fx.clients[who].rpc('select_due_reminder_notifications', { p_now: new Date().toISOString(), p_limit: 1 });
      expect(a.error?.code, `${who} select`).toBe('42501');
      const b = await fx.clients[who].rpc('mark_reminder_notified', { p_reminder_id: randomUUID(), p_kind: 'due' });
      expect(b.error?.code, `${who} mark`).toBe('42501');
    }
  });

  it('role probes: list_pools(org A)', async () => {
    const expected: Record<FixtureName, boolean> = {
      globalAdmin: false, owner: true, orgAdmin: true, member: true, poolViewer: true, poolEditor: true,
      poolAdmin: true, otherOrg: false, invited: false, removed: false, anon: false,
    };
    for (const who of FIXTURE_NAMES) {
      const r = await fx.clients[who].rpc('list_pools', { p_org_id: fx.orgA });
      const allowed = r.error === null && Array.isArray(r.data) && r.data.length > 0;
      expect(allowed, who).toBe(expected[who]);
    }
  });

  it('role probes: is_global_admin is true only for the global admin', async () => {
    for (const who of FIXTURE_NAMES.filter((n) => n !== 'anon')) {
      const r = await fx.clients[who].rpc('is_global_admin');
      expect(r.data, who).toBe(who === 'globalAdmin');
    }
  });
});

describe('runtime sweep: buckets and channels', () => {
  const READERS: FixtureName[] = ['owner', 'orgAdmin', 'poolViewer', 'poolEditor', 'poolAdmin'];
  let fx: Fixtures;
  let contactId: string;
  beforeAll(async () => {
    fx = await fixtures();
    contactId = randomUUID();
    const a = adminClient();
    const c = await a.from('contacts').insert({ id: contactId, org_id: fx.orgA, full_name: 'Bucket Person' });
    if (c.error) throw new Error(c.error.message);
    const p = await a.from('contact_pools').insert({ contact_id: contactId, pool_id: fx.poolA1, org_id: fx.orgA });
    if (p.error) throw new Error(p.error.message);
    const u = await a.storage.from(BUCKET).upload(`${fx.orgA}/${contactId}/${randomUUID()}`, new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), { contentType: 'image/png' });
    if (u.error) throw new Error(u.error.message);
  });

  for (const who of FIXTURE_NAMES) {
    it(`${who}: bucket listing of a pool A1 contact ${READERS.includes(who) ? 'allowed' : 'denied'}`, async () => {
      const r = await fx.clients[who].storage.from(BUCKET).list(`${fx.orgA}/${contactId}`);
      const seen = r.error === null && (r.data ?? []).length > 0;
      expect(seen).toBe(READERS.includes(who));
    });
  }

  for (const who of FIXTURE_NAMES) {
    it(`${who}: a client cannot create objects in the org B prefix of a foreign contact`, async () => {
      const r = await fx.clients[who].storage
        .from(BUCKET)
        .upload(`${fx.orgB}/${randomUUID()}/${randomUUID()}`, new Uint8Array([1]), { contentType: 'image/png' });
      expect(r.error).not.toBeNull();
    });
  }
});
