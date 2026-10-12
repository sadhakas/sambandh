import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  AdminError,
  adminError,
  canLeaveOrg,
  canRemoveMember,
  inviteActions,
  inviteRoles,
  loadInviteForm,
  loadMembers,
  loadPoolAdmin,
  loadPools,
  parseEmailList,
  parseInvites,
  supabaseAdmin,
} from '@/admin';
import type { LocalDb } from '@/db/local';
import { memoryDriver } from '@/db/local/memory';
import { migrateLocalSchema } from '@/db/schema';

const ME = 'a0000000-0000-4000-8000-000000000001';
const OWNER2 = 'a0000000-0000-4000-8000-000000000002';
const ADMIN = 'a0000000-0000-4000-8000-000000000003';
const MEMBER = 'a0000000-0000-4000-8000-000000000004';
const OTHER = 'a0000000-0000-4000-8000-000000000005';
const ORG = '01000000-0000-4000-8000-000000000001';
const ORG2 = '02000000-0000-4000-8000-000000000002';
const P1 = 'p1000000-0000-4000-8000-000000000001';
const P2 = 'p2000000-0000-4000-8000-000000000002';
const P3 = 'p3000000-0000-4000-8000-000000000003';

let n = 0;
async function freshDb(): Promise<LocalDb> {
  const db = await memoryDriver().open(`admin-unit-${n++}`);
  await migrateLocalSchema(db);
  return db;
}

/** ME is owner of ORG (with OWNER2), ADMIN is admin, MEMBER a member; OTHER belongs to ORG2 only. */
async function seed(db: LocalDb, myRole = 'owner'): Promise<void> {
  await db.batch([
    { sql: "INSERT INTO orgs (id, name, created_at) VALUES (?, 'Seva', 'x'), (?, 'Other', 'x')", params: [ORG, ORG2] },
    {
      sql: `INSERT INTO org_members (org_id, user_id, role, created_at, email) VALUES
        (?, ?, ?, 'x', 'me@example.test'), (?, ?, 'owner', 'x', 'zed@example.test'),
        (?, ?, 'admin', 'x', 'adi@example.test'), (?, ?, 'member', 'x', 'Bina@example.test'),
        (?, ?, 'member', 'x', 'other@example.test')`,
      params: [ORG, ME, myRole, ORG, OWNER2, ORG, ADMIN, ORG, MEMBER, ORG2, OTHER],
    },
    {
      sql: `INSERT INTO pools (id, org_id, name, description, color, archived, created_at) VALUES
        (?, ?, 'Students', 'School', '#ff0000', 0, '1'), (?, ?, 'archived', '', '#00ff00', 1, '2'),
        (?, ?, 'Elsewhere', '', '#0000ff', 0, '3')`,
      params: [P1, ORG, P2, ORG, P3, ORG2],
    },
    {
      sql: `INSERT INTO pool_members (pool_id, user_id, role, created_at) VALUES
        (?, ?, 'editor', 'x'), (?, ?, 'viewer', 'x'), (?, ?, 'admin', 'x')`,
      params: [P1, MEMBER, P2, MEMBER, P1, ADMIN],
    },
    {
      sql: `INSERT INTO my_pool_roles (pool_id, org_id, role, implicit) VALUES (?, ?, 'admin', ?), (?, ?, 'admin', ?)`,
      params: [P1, ORG, myRole === 'member' ? 0 : 1, P2, ORG, myRole === 'member' ? 0 : 1],
    },
  ]);
}

describe('parseEmailList', () => {
  it('splits pasted text on commas, semicolons, spaces and lines, lowercases and drops repeats', () => {
    expect(parseEmailList('Asha@Example.com, bala@example.com;\nchitra@example.com  asha@example.com')).toEqual({
      emails: ['asha@example.com', 'bala@example.com', 'chitra@example.com'],
      invalid: [],
      repeated: 1,
    });
  });

  it('reads "Name <email>" entries as copied from a mail program and reports what is not an email', () => {
    expect(parseEmailList('Asha Rao <asha@example.com>, "Bala" <BALA@example.com>, nobody, @x, a@b')).toEqual({
      emails: ['asha@example.com', 'bala@example.com', 'a@b'],
      invalid: ['nobody', '@x'],
      repeated: 0,
    });
    expect(parseEmailList('  \n ')).toEqual({ emails: [], invalid: [], repeated: 0 });
  });
});

describe('adminError', () => {
  it('maps server messages to codes and transport failures to offline', () => {
    const cases: [string, string | undefined, string][] = [
      ['forbidden', '42501', 'forbidden'],
      ['role not allowed', '42501', 'role_not_allowed'],
      ['invalid email', '22023', 'invalid_email'],
      ['already a member', '23505', 'already_member'],
      ['pending invite exists', '23505', 'pending_invite'],
      ['invalid pool roles', '22023', 'invalid_pool_roles'],
      ['invite cannot be resent', '22023', 'cannot_resend'],
      ['invite cannot be revoked', '22023', 'cannot_revoke'],
      ['rate_limited', '53400', 'rate_limited'],
      ['last owner cannot be removed or demoted', '23514', 'last_owner'],
      ['member not found', 'P0002', 'not_found'],
      ['pool_archived', '22023', 'pool_archived'],
      ['not_org_member', '22023', 'not_org_member'],
      ['new row for relation "pools" violates check constraint "pools_name_check"', '23514', 'invalid_name'],
      ['something else', 'XX000', 'server'],
      ['TypeError: fetch failed', undefined, 'offline'],
    ];
    for (const [message, code, expected] of cases) expect(adminError({ message, code }).code).toBe(expected);
  });
});

function fakeClient(answers: Record<string, { data?: unknown; error?: { message: string; code: string } } | Error>) {
  const rpc = vi.fn(async (fn: string) => {
    const a = answers[fn];
    if (a instanceof Error) throw a;
    return { data: a?.data ?? null, error: a?.error ?? null };
  });
  return { client: { rpc } as unknown as SupabaseClient, rpc };
}

describe('supabaseAdmin', () => {
  it('sends invites in batches of at most 200 with client ids and keeps per-email results in order', async () => {
    const { client, rpc } = fakeClient({});
    rpc.mockImplementation(async (_fn: string, args?: unknown) => {
      const items = (args as { p_items: { id: string; email: string }[] }).p_items;
      return {
        data: items.map((i) => ({
          id: i.id,
          email: i.email,
          token: i.email.startsWith('dup') ? null : `t-${i.email}`,
          error: i.email.startsWith('dup') ? 'pending invite exists' : null,
        })),
        error: null,
      };
    });
    const emails = Array.from({ length: 201 }, (_, i) => (i === 3 ? 'dup@example.com' : `u${i}@example.com`));
    const results = await supabaseAdmin(client).invite({ orgId: ORG, emails, role: 'admin', poolRoles: [{ poolId: P1, role: 'editor' }] });
    expect(rpc).toHaveBeenCalledTimes(2);
    const first = rpc.mock.calls[0]! as unknown as [string, Record<string, unknown>];
    expect(first[0]).toBe('create_invites');
    expect(first[1]).toMatchObject({ p_org_id: ORG, p_role: 'admin', p_pool_roles: [{ pool_id: P1, role: 'editor' }] });
    expect((first[1].p_items as unknown[]).length).toBe(200);
    expect(results).toHaveLength(201);
    expect(results[0]).toMatchObject({ email: 'u0@example.com', token: 't-u0@example.com', error: null });
    expect(results[3]).toMatchObject({ email: 'dup@example.com', token: null, error: 'pending_invite' });
    expect(results[200]!.email).toBe('u200@example.com');
    expect(new Set(results.map((r) => r.id)).size).toBe(201);
  });

  it('a refused batch and an unreachable server throw AdminError', async () => {
    const refused = fakeClient({ create_invites: { error: { message: 'role not allowed', code: '42501' } } });
    await expect(supabaseAdmin(refused.client).invite({ orgId: ORG, emails: ['a@b.c'], role: 'admin', poolRoles: [] })).rejects.toEqual(
      new AdminError('role_not_allowed'),
    );
    const down = fakeClient({ list_invites: new TypeError('fetch failed') });
    await expect(supabaseAdmin(down.client).listInvites(ORG)).rejects.toEqual(new AdminError('offline'));
  });

  it('calls each admin function with its arguments', async () => {
    const { client, rpc } = fakeClient({ resend_invite: { data: 'new-token' } });
    const api = supabaseAdmin(client);
    expect(await api.resendInvite('i1')).toBe('new-token');
    await api.revokeInvite('i1');
    await api.removeMember(ORG, MEMBER);
    await api.leaveOrg(ORG);
    await api.createPool({ id: P1, orgId: ORG, name: ' Students ', description: 'School', color: '#ff0000' });
    await api.updatePool(P1, { name: 'Pupils', description: '', color: '#00ff00' });
    await api.setPoolArchived(P1, true);
    await api.setPoolMember(P1, MEMBER, 'viewer');
    await api.removePoolMember(P1, MEMBER);
    expect(rpc.mock.calls).toEqual([
      ['resend_invite', { p_invite_id: 'i1' }],
      ['revoke_invite', { p_invite_id: 'i1' }],
      ['remove_org_member', { p_org_id: ORG, p_user_id: MEMBER }],
      ['leave_org', { p_org_id: ORG }],
      ['create_pool', { p_id: P1, p_org_id: ORG, p_name: 'Students', p_description: 'School', p_color: '#ff0000' }],
      ['update_pool', { p_pool_id: P1, p_name: 'Pupils', p_description: '', p_color: '#00ff00' }],
      ['set_pool_archived', { p_pool_id: P1, p_archived: true }],
      ['set_pool_member', { p_pool_id: P1, p_user_id: MEMBER, p_role: 'viewer' }],
      ['remove_pool_member', { p_pool_id: P1, p_user_id: MEMBER }],
    ]);
  });

  it('refuses a blank pool name before calling the server', async () => {
    const { client, rpc } = fakeClient({});
    await expect(supabaseAdmin(client).createPool({ id: P1, orgId: ORG, name: '  ', description: '', color: '#000000' })).rejects.toEqual(
      new AdminError('invalid_name'),
    );
    await expect(supabaseAdmin(client).updatePool(P1, { name: '' })).rejects.toEqual(new AdminError('invalid_name'));
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe('invites', () => {
  const raw = [
    {
      id: 'i1',
      email: 'new@example.com',
      role: 'member',
      status: 'pending',
      pool_roles: [{ pool_id: P1, role: 'editor' }, { pool_id: 'gone', role: 'viewer' }],
      invited_by: ME,
      created_at: '2026-10-01T10:00:00Z',
      expires_at: '2026-10-08T10:00:00Z',
    },
    { id: 'i2', email: 'old@example.com', role: 'admin', status: 'expired', pool_roles: [], invited_by: ADMIN, created_at: 'x', expires_at: 'y' },
    { id: 'i3', email: 'creator@example.com', role: 'owner', status: 'pending', pool_roles: [], invited_by: null, created_at: 'x', expires_at: 'y' },
    { id: 'i4', email: 'gone@example.com', role: 'member', status: 'revoked', pool_roles: [], invited_by: ME, created_at: 'x', expires_at: 'y' },
  ];

  it('parses list_invites rows and rejects malformed ones', () => {
    const list = parseInvites(raw);
    expect(list[0]).toEqual({
      id: 'i1',
      email: 'new@example.com',
      role: 'member',
      status: 'pending',
      poolRoles: [
        { poolId: P1, role: 'editor' },
        { poolId: 'gone', role: 'viewer' },
      ],
      invitedBy: ME,
      createdAt: '2026-10-01T10:00:00Z',
      expiresAt: '2026-10-08T10:00:00Z',
    });
    expect(list[2]!.invitedBy).toBeNull();
    expect(() => parseInvites([{ id: 'x', status: 'weird' }])).toThrow(AdminError);
    expect(() => parseInvites('nope')).toThrow(AdminError);
  });

  it('offers resend for pending and expired, revoke for pending, never on an org-creator invite', () => {
    const [pending, expired, creator, revoked] = parseInvites(raw);
    expect(inviteActions(pending!)).toEqual({ resend: true, revoke: true });
    expect(inviteActions(expired!)).toEqual({ resend: true, revoke: false });
    expect(inviteActions(creator!)).toEqual({ resend: false, revoke: false });
    expect(inviteActions(revoked!)).toEqual({ resend: false, revoke: false });
  });

  it('offers owners and admins the member and admin roles only (§1.4)', () => {
    expect(inviteRoles('owner')).toEqual(['member', 'admin']);
    expect(inviteRoles('admin')).toEqual(['member', 'admin']);
    expect(inviteRoles('member')).toEqual([]);
    expect(inviteRoles(null)).toEqual([]);
  });

  it('loads the pools an invite can pre-assign and names the inviters', async () => {
    const db = await freshDb();
    await seed(db);
    const form = await loadInviteForm(db, ORG, ME);
    expect(form.pools).toEqual([{ id: P1, name: 'Students' }]);
    expect(form.poolName(P1)).toBe('Students');
    expect(form.poolName('gone')).toBe('Removed pool');
    expect(form.name(ME)).toBe('You');
    expect(form.name(ADMIN)).toBe('adi@example.test');
  });
});

describe('members', () => {
  it('lists the org members by role then email with their pool roles held on this device', async () => {
    const db = await freshDb();
    await seed(db);
    const { myRole, owners, members } = await loadMembers(db, ORG, ME);
    expect(myRole).toBe('owner');
    expect(owners).toBe(2);
    expect(members.map((m) => [m.email, m.role, m.you])).toEqual([
      ['me@example.test', 'owner', true],
      ['zed@example.test', 'owner', false],
      ['adi@example.test', 'admin', false],
      ['Bina@example.test', 'member', false],
    ]);
    expect(members[3]!.pools).toEqual([
      { poolId: P2, name: 'archived', role: 'viewer', archived: true },
      { poolId: P1, name: 'Students', role: 'editor', archived: false },
    ]);
  });

  it('owners remove anyone else, admins only plain members, nobody themselves (§1.4, §1.12)', async () => {
    const db = await freshDb();
    await seed(db);
    const { members, owners } = await loadMembers(db, ORG, ME);
    const [me, owner2, admin, member] = members;
    expect([me, owner2, admin, member].map((m) => canRemoveMember('owner', owners, m!))).toEqual([false, true, true, true]);
    expect([me, owner2, admin, member].map((m) => canRemoveMember('admin', owners, m!))).toEqual([false, false, false, true]);
    expect(canRemoveMember('member', owners, member!)).toBe(false);
    expect(canRemoveMember('owner', 1, { ...owner2!, role: 'owner' })).toBe(false);
  });

  it('the last owner cannot leave; anyone else can', () => {
    expect(canLeaveOrg('owner', 1)).toBe(false);
    expect(canLeaveOrg('owner', 2)).toBe(true);
    expect(canLeaveOrg('admin', 1)).toBe(true);
    expect(canLeaveOrg('member', 1)).toBe(true);
  });
});

describe('pools', () => {
  it('org owners and admins see every pool with member counts, archived last', async () => {
    const db = await freshDb();
    await seed(db, 'admin');
    const { manageAll, pools } = await loadPools(db, ORG, ME);
    expect(manageAll).toBe(true);
    expect(pools.map((p) => [p.name, p.archived, p.members, p.myRole])).toEqual([
      ['Students', false, 2, 'admin'],
      ['archived', true, 1, 'admin'],
    ]);
  });

  it('a pool admin who is a plain org member sees only the pools they administer', async () => {
    const db = await freshDb();
    await seed(db, 'member');
    await db.run('DELETE FROM my_pool_roles WHERE pool_id = ?', [P2]);
    const { manageAll, pools } = await loadPools(db, ORG, ME);
    expect(manageAll).toBe(false);
    expect(pools.map((p) => p.name)).toEqual(['Students']);
  });

  it('loads a pool with its explicit members, implicit admins and the members who can be added', async () => {
    const db = await freshDb();
    await seed(db);
    const pool = await loadPoolAdmin(db, P1, ME);
    expect(pool).not.toBeNull();
    expect(pool!.pool).toMatchObject({ id: P1, name: 'Students', description: 'School', color: '#ff0000', archived: false });
    expect(pool!.editSettings).toBe(true);
    expect(pool!.manageMembers).toBe(true);
    expect(pool!.members).toEqual([
      { userId: ADMIN, email: 'adi@example.test', role: 'admin', orgRole: 'admin' },
      { userId: MEMBER, email: 'Bina@example.test', role: 'editor', orgRole: 'member' },
    ]);
    expect(pool!.implicit.map((m) => m.email)).toEqual(['me@example.test', 'zed@example.test', 'adi@example.test']);
    expect(pool!.candidates).toEqual([]);

    await db.run('DELETE FROM pool_members WHERE pool_id = ? AND user_id = ?', [P1, MEMBER]);
    expect((await loadPoolAdmin(db, P1, ME))!.candidates).toEqual([{ userId: MEMBER, email: 'Bina@example.test' }]);
    expect(await loadPoolAdmin(db, P3, ME)).toBeNull();
  });

  it('a pool admin manages members but not settings; nobody changes members of an archived pool', async () => {
    const db = await freshDb();
    await seed(db, 'member');
    const pool = await loadPoolAdmin(db, P1, ME);
    expect(pool!.editSettings).toBe(false);
    expect(pool!.manageMembers).toBe(true);
    await db.run("UPDATE my_pool_roles SET role = 'editor' WHERE pool_id = ?", [P1]);
    expect((await loadPoolAdmin(db, P1, ME))!.manageMembers).toBe(false);

    const owner = await freshDb();
    await seed(owner);
    const archived = await loadPoolAdmin(owner, P2, ME);
    expect(archived!.editSettings).toBe(true);
    expect(archived!.manageMembers).toBe(false);
  });
});
