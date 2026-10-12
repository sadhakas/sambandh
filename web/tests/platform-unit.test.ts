import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { AdminError } from '@/admin';
import { canPromote, creatorInviteActions, ORG_PAGE, parsePlatformOrgs, supabasePlatform, type CreatorInvite } from '@/platform';
import { adminErrorText } from '@/runtime';

const ORG = '01000000-0000-4000-8000-000000000001';
const USER = 'a0000000-0000-4000-8000-000000000001';
const INVITE = 'c0000000-0000-4000-8000-000000000001';

type Answer = { data: unknown; error: { message: string; code: string } | null };

function fakeClient(answers: Record<string, Answer | (() => never)>) {
  const rpc = vi.fn(async (fn: string) => {
    const a = answers[fn];
    if (typeof a === 'function') return a();
    return a ?? { data: null, error: null };
  });
  return { rpc, api: supabasePlatform({ rpc } as unknown as SupabaseClient) };
}

const row = {
  id: ORG,
  name: 'Seva',
  created_at: '2026-10-01T10:00:00Z',
  admins: [
    { user_id: USER, email: 'o@example.test', role: 'owner' },
    { user_id: 'b0000000-0000-4000-8000-000000000002', email: 'a@example.test', role: 'admin' },
    { user_id: 'bad', email: 'm@example.test', role: 'member' },
  ],
  creator_invites: [
    { id: INVITE, email: 'c@example.test', status: 'expired', created_at: 'x', expires_at: 'y' },
    { id: 'z', email: 'q@example.test', status: 'weird' },
  ],
};

describe('parsePlatformOrgs', () => {
  it('reads orgs with owners and admins and creator invites, dropping what it does not know', () => {
    expect(parsePlatformOrgs([row])).toEqual([
      {
        id: ORG,
        name: 'Seva',
        createdAt: '2026-10-01T10:00:00Z',
        admins: [
          { userId: USER, email: 'o@example.test', role: 'owner' },
          { userId: 'b0000000-0000-4000-8000-000000000002', email: 'a@example.test', role: 'admin' },
        ],
        creatorInvites: [{ id: INVITE, email: 'c@example.test', status: 'expired', createdAt: 'x', expiresAt: 'y' }],
      },
    ]);
    expect(parsePlatformOrgs([{ id: ORG, name: 'Bare' }])[0]).toMatchObject({ admins: [], creatorInvites: [] });
  });

  it('refuses an answer that is not a list of orgs', () => {
    expect(() => parsePlatformOrgs(null)).toThrow(new AdminError('server'));
    expect(() => parsePlatformOrgs([{ id: 1 }])).toThrow(new AdminError('server'));
  });
});

describe('console rules (UX only)', () => {
  const invite = (status: CreatorInvite['status']): CreatorInvite => ({ id: INVITE, email: 'c@x.test', status, createdAt: '', expiresAt: '' });

  it('resends pending and expired creator invites and revokes only pending ones', () => {
    expect(creatorInviteActions(invite('pending'))).toEqual({ resend: true, revoke: true });
    expect(creatorInviteActions(invite('expired'))).toEqual({ resend: true, revoke: false });
    for (const s of ['accepted', 'declined', 'revoked'] as const) expect(creatorInviteActions(invite(s))).toEqual({ resend: false, revoke: false });
  });

  it('offers promotion to org admins only', () => {
    expect(canPromote({ userId: USER, email: '', role: 'admin' })).toBe(true);
    expect(canPromote({ userId: USER, email: '', role: 'owner' })).toBe(false);
  });
});

describe('supabasePlatform', () => {
  it('sends each call with its arguments', async () => {
    const { rpc, api } = fakeClient({
      is_global_admin: { data: true, error: null },
      global_admin_orgs: { data: [row], error: null },
      resend_invite: { data: 'tok-1', error: null },
    });
    expect(await api.isGlobalAdmin()).toBe(true);
    expect(await api.listOrgs('  Se ')).toHaveLength(1);
    expect(rpc).toHaveBeenLastCalledWith('global_admin_orgs', { p_search: 'Se', p_limit: ORG_PAGE });
    await api.createOrg(ORG, '  Seva ');
    expect(rpc).toHaveBeenLastCalledWith('create_org', { p_id: ORG, p_name: 'Seva' });
    expect(await api.inviteCreator(INVITE, ORG, ' c@example.test ')).toBe('tok-1');
    expect(rpc.mock.calls.slice(-2)).toEqual([
      ['invite_org_creator', { p_id: INVITE, p_org_id: ORG, p_email: 'c@example.test' }],
      ['resend_invite', { p_invite_id: INVITE }],
    ]);
    expect(await api.resendInvite(INVITE)).toBe('tok-1');
    await api.revokeInvite(INVITE);
    expect(rpc).toHaveBeenLastCalledWith('revoke_invite', { p_invite_id: INVITE });
    await api.promoteOwner(ORG, USER);
    expect(rpc).toHaveBeenLastCalledWith('promote_to_owner', { p_org_id: ORG, p_user_id: USER });
  });

  it('reads anything but true as not the global admin, and refuses a blank org name before calling', async () => {
    const { rpc, api } = fakeClient({ is_global_admin: { data: null, error: null } });
    expect(await api.isGlobalAdmin()).toBe(false);
    await expect(api.createOrg(ORG, '  ')).rejects.toEqual(new AdminError('invalid_name'));
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it('turns server refusals and failed requests into codes and texts', async () => {
    const refused = (message: string, code = 'P0001'): Answer => ({ data: null, error: { message, code } });
    const cases: [string, Answer | (() => never), string][] = [
      ['promote_to_owner', refused('only org admins can be promoted', '22023'), 'not_promotable'],
      ['promote_to_owner', refused('not a member', '23503'), 'not_found'],
      ['invite_org_creator', refused('org not found', '23503'), 'org_not_found'],
      ['invite_org_creator', refused('pending invite exists', '23505'), 'pending_invite'],
      ['invite_org_creator', refused('already a member', '23505'), 'already_member'],
      ['invite_org_creator', refused('invalid arguments', '22023'), 'invalid_input'],
      ['create_org', refused('id already in use', '23505'), 'id_in_use'],
      ['create_org', refused('forbidden', '42501'), 'forbidden'],
      ['create_org', () => { throw new TypeError('fetch failed'); }, 'offline'],
    ];
    for (const [fn, answer, code] of cases) {
      const { api } = fakeClient({ [fn]: answer });
      const call =
        fn === 'promote_to_owner' ? api.promoteOwner(ORG, USER) : fn === 'create_org' ? api.createOrg(ORG, 'Seva') : api.inviteCreator(INVITE, ORG, 'c@x.test');
      await expect(call, `${fn} ${code}`).rejects.toEqual(new AdminError(code as never));
    }
    expect(adminErrorText('Making the owner', new AdminError('not_promotable'))).toBe('Making the owner failed: only org admins can be made owners.');
    expect(adminErrorText('Inviting the creator', new AdminError('org_not_found'))).toBe(
      'Inviting the creator failed: the organisation no longer exists.',
    );
  });

  it('needs a link token back from an invite', async () => {
    const { api } = fakeClient({ resend_invite: { data: null, error: null } });
    await expect(api.resendInvite(INVITE)).rejects.toEqual(new AdminError('server'));
  });
});
