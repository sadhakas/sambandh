import { describe, expect, it, vi } from 'vitest';
import type { Account } from '@/auth';
import { initialEmail, returnPath } from '@/screens/auth';
import {
  InviteError,
  inviteError,
  inviteLink,
  invitePath,
  inviteToken,
  parseInvite,
  supabaseInvites,
  type InviteApi,
  type InviteDetails,
  type InviteLookup,
} from '@/invites';
import { publicOrigin } from '@/lib/origin';
import { InviteController, closedText, type InvitePort } from '@/screens/invite';
import type { SupabaseClient } from '@supabase/supabase-js';

const ASHA: Account = { id: 'u-asha', email: 'asha@example.test' };
const BALA: Account = { id: 'u-bala', email: 'bala@example.test' };
const TOKEN = 'tok-123';

const DETAILS: InviteDetails = {
  invitedEmail: ASHA.email,
  orgId: 'org-1',
  orgName: 'Seva Trust',
  role: 'admin',
  inviterEmail: 'owner@example.test',
  createsOrg: false,
  expiresAt: '2026-10-20T00:00:00Z',
};

const RAW = {
  state: 'pending',
  invited_email: ASHA.email,
  org_id: 'org-1',
  org_name: 'Seva Trust',
  role: 'admin',
  inviter_email: 'owner@example.test',
  creates_org: false,
  expires_at: '2026-10-20T00:00:00Z',
};

type FakeApi = { [K in keyof InviteApi]: ReturnType<typeof vi.fn<InviteApi[K]>> };

function fakeApi(lookup: InviteLookup = { state: 'pending', ...DETAILS }): FakeApi {
  return {
    lookup: vi.fn<InviteApi['lookup']>(async () => lookup),
    accept: vi.fn<InviteApi['accept']>(async () => DETAILS.orgId),
    decline: vi.fn<InviteApi['decline']>(async () => undefined),
  };
}

function setup(apis: Record<string, FakeApi>, opts: { accounts?: Account[]; active?: string | null; token?: string | null } = {}) {
  let accounts = opts.accounts ?? [ASHA];
  let active: string | null = opts.active === undefined ? (accounts[0]?.id ?? null) : opts.active;
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((l) => l());
  const port: InvitePort & { joined: ReturnType<typeof vi.fn<InvitePort['joined']>> } = {
    accounts: () => accounts,
    active: () => accounts.find((a) => a.id === active) ?? null,
    subscribe: (l) => (listeners.add(l), () => listeners.delete(l)),
    api: (id) => {
      const api = apis[id];
      if (!api) throw new Error(`no api for ${id}`);
      return api;
    },
    switchTo: (id) => {
      active = id;
      notify();
    },
    joined: vi.fn<InvitePort['joined']>(),
  };
  const controller = new InviteController(port, opts.token === undefined ? TOKEN : opts.token);
  return {
    controller,
    port,
    signIn(account: Account) {
      accounts = [...accounts.filter((a) => a.id !== account.id), account];
      active = account.id;
      notify();
    },
  };
}

const settled = () => new Promise((r) => setTimeout(r, 0));

describe('invite links and server answers', () => {
  it('carries the token in the fragment and reads it back', () => {
    expect(inviteLink('https://app.example.test/', 'a b+c')).toBe('https://app.example.test/invite#token=a+b%2Bc');
    expect(inviteToken(new URL(inviteLink('https://x.test', 'a b+c')).hash)).toBe('a b+c');
    expect(inviteToken('#token=')).toBeNull();
    expect(inviteToken('')).toBeNull();
    expect(returnPath({ from: invitePath('t1') })).toBe('/invite#token=t1');
    expect(initialEmail({ email: 'bala@example.test' })).toBe('bala@example.test');
    expect(initialEmail(null)).toBe('');
  });

  it('builds links from the website address in the Android app and from the page in the PWA', () => {
    const web = { native: false, configured: null, current: 'https://app.example.test' };
    expect(publicOrigin(web)).toBe('https://app.example.test');
    expect(publicOrigin({ ...web, configured: 'https://other.example.test' })).toBe('https://app.example.test');
    const app = { native: true, configured: 'https://app.example.test/', current: 'https://localhost' };
    expect(publicOrigin(app)).toBe('https://app.example.test');
    expect(inviteLink(publicOrigin(app)!, 't1')).toBe('https://app.example.test/invite#token=t1');
    expect(publicOrigin({ ...app, configured: null })).toBeNull();
    expect(publicOrigin({ ...app, configured: 'not a url' })).toBeNull();
    expect(publicOrigin({ ...app, configured: 'javascript:alert(1)' })).toBeNull();
  });

  it('parses every state get_invite reports and refuses malformed answers', () => {
    expect(parseInvite(RAW)).toEqual({ state: 'pending', ...DETAILS });
    expect(parseInvite({ ...RAW, state: 'expired', role: 'owner', creates_org: true })).toMatchObject({
      state: 'expired',
      role: 'owner',
      createsOrg: true,
    });
    expect(parseInvite({ state: 'wrong_email', invited_email: 'bala@example.test' })).toEqual({
      state: 'wrong_email',
      invitedEmail: 'bala@example.test',
    });
    expect(parseInvite({ state: 'not_found' })).toEqual({ state: 'not_found' });
    for (const bad of [null, {}, { state: 'weird' }, { ...RAW, role: 'god' }, { ...RAW, org_id: null }, { state: 'wrong_email' }]) {
      expect(() => parseInvite(bad)).toThrow(InviteError);
    }
  });

  it('maps accept and decline refusals, server faults and lost connections', () => {
    expect(inviteError({ message: 'invite_expired', code: '22023' }).code).toBe('expired');
    expect(inviteError({ message: 'invite_used', code: '22023' }).code).toBe('used');
    expect(inviteError({ message: 'invite_wrong_email', code: '22023' }).code).toBe('wrong_email');
    expect(inviteError({ message: 'invite_not_found', code: 'P0002' }).code).toBe('not_found');
    expect(inviteError({ message: 'invite_already_member', code: '23505' }).code).toBe('already_member');
    expect(inviteError({ message: 'boom', code: 'XX000' }).code).toBe('server');
    expect(inviteError({ message: 'TypeError: Failed to fetch', code: '' }).code).toBe('offline');
  });

  it('calls the invite RPCs with the token and nothing else', async () => {
    const rpc = vi.fn(async (fn: string) => ({ data: fn === 'get_invite' ? RAW : fn === 'accept_invite' ? 'org-1' : null, error: null }));
    const api = supabaseInvites({ rpc } as unknown as SupabaseClient);
    expect(await api.lookup(TOKEN)).toEqual({ state: 'pending', ...DETAILS });
    expect(await api.accept(TOKEN)).toBe('org-1');
    await api.decline(TOKEN);
    expect(rpc.mock.calls).toEqual([
      ['get_invite', { p_token: TOKEN }],
      ['accept_invite', { p_token: TOKEN }],
      ['decline_invite', { p_token: TOKEN }],
    ]);
    const offline = supabaseInvites({ rpc: vi.fn(async () => Promise.reject(new TypeError('fetch'))) } as unknown as SupabaseClient);
    await expect(offline.lookup(TOKEN)).rejects.toMatchObject({ code: 'offline' });
    const refused = supabaseInvites({
      rpc: vi.fn(async () => ({ data: null, error: { message: 'invite_expired', code: '22023' } })),
    } as unknown as SupabaseClient);
    await expect(refused.accept(TOKEN)).rejects.toMatchObject({ code: 'expired' });
  });
});

describe('invite controller (§1.8)', () => {
  it('shows inviter, org and role; reading the invite never accepts it', async () => {
    const api = fakeApi();
    const { controller } = setup({ [ASHA.id]: api });
    expect(controller.state.view).toEqual({ kind: 'loading' });
    controller.start();
    await settled();
    expect(controller.state.view).toEqual({ kind: 'open', account: ASHA, invite: DETAILS });
    await controller.load();
    expect(api.lookup).toHaveBeenCalledTimes(2);
    expect(api.lookup).toHaveBeenCalledWith(TOKEN);
    expect(api.accept).not.toHaveBeenCalled();
    expect(api.decline).not.toHaveBeenCalled();
  });

  it('accepts only on explicit Accept, with the account that read it, then opens the joined org', async () => {
    const api = fakeApi();
    const { controller, port } = setup({ [ASHA.id]: api });
    controller.start();
    await settled();
    const pending = controller.accept();
    expect(controller.state.busy).toBe(true);
    await controller.accept();
    await pending;
    expect(api.accept).toHaveBeenCalledTimes(1);
    expect(api.accept).toHaveBeenCalledWith(TOKEN);
    expect(port.joined).toHaveBeenCalledWith(ASHA.id, DETAILS.orgId);
    expect(controller.state).toMatchObject({ view: { kind: 'accepted', account: ASHA, invite: DETAILS }, busy: false });
  });

  it('declines', async () => {
    const api = fakeApi();
    const { controller, port } = setup({ [ASHA.id]: api });
    controller.start();
    await settled();
    await controller.decline();
    expect(api.decline).toHaveBeenCalledWith(TOKEN);
    expect(api.accept).not.toHaveBeenCalled();
    expect(port.joined).not.toHaveBeenCalled();
    expect(controller.state.view).toEqual({ kind: 'declined', invite: DETAILS });
  });

  it.each(['expired', 'used', 'declined', 'unverified_email'] as const)('shows %s without Accept', async (state) => {
    const api = fakeApi({ state, ...DETAILS });
    const { controller } = setup({ [ASHA.id]: api });
    controller.start();
    await settled();
    expect(controller.state.view).toEqual({ kind: 'closed', reason: state, invite: DETAILS });
    await controller.accept();
    expect(api.accept).not.toHaveBeenCalled();
    expect(closedText(state, DETAILS.orgName)).toBeTruthy();
  });

  it('a revoked, superseded or unknown token and a link without one read as not found', async () => {
    const api = fakeApi({ state: 'not_found' });
    const { controller } = setup({ [ASHA.id]: api });
    controller.start();
    await settled();
    expect(controller.state.view).toEqual({ kind: 'closed', reason: 'not_found', invite: null });

    const none = setup({ [ASHA.id]: fakeApi() }, { token: null });
    none.controller.start();
    await settled();
    expect(none.controller.state.view).toEqual({ kind: 'closed', reason: 'not_found', invite: null });
  });

  it('sends a signed-out device to sign in and reads the invite once an account is added', async () => {
    const api = fakeApi();
    const { controller, signIn } = setup({ [ASHA.id]: api }, { accounts: [] });
    controller.start();
    await settled();
    expect(controller.state.view).toEqual({ kind: 'signed_out' });
    signIn(ASHA);
    await settled();
    expect(controller.state.view).toEqual({ kind: 'open', account: ASHA, invite: DETAILS });
  });

  it('wrong email with the matching account on this device: offers to switch, then answers as that account', async () => {
    const asha = fakeApi({ state: 'wrong_email', invitedEmail: 'Bala@Example.test' });
    const bala = fakeApi({ state: 'pending', ...DETAILS, invitedEmail: BALA.email });
    const { controller, port } = setup({ [ASHA.id]: asha, [BALA.id]: bala }, { accounts: [ASHA, BALA], active: ASHA.id });
    controller.start();
    await settled();
    expect(controller.state.view).toEqual({ kind: 'wrong_email', account: ASHA, invitedEmail: 'Bala@Example.test', match: BALA });
    await controller.accept();
    expect(asha.accept).not.toHaveBeenCalled();

    controller.switchTo(BALA.id);
    await settled();
    expect(controller.state.view).toMatchObject({ kind: 'open', account: BALA });
    await controller.accept();
    expect(bala.accept).toHaveBeenCalledTimes(1);
    expect(asha.accept).not.toHaveBeenCalled();
    expect(port.joined).toHaveBeenCalledWith(BALA.id, DETAILS.orgId);
  });

  it('wrong email without the matching account: offers to add it, and reads again once added', async () => {
    const asha = fakeApi({ state: 'wrong_email', invitedEmail: BALA.email });
    const bala = fakeApi({ state: 'pending', ...DETAILS, invitedEmail: BALA.email });
    const { controller, signIn } = setup({ [ASHA.id]: asha, [BALA.id]: bala });
    controller.start();
    await settled();
    expect(controller.state.view).toEqual({ kind: 'wrong_email', account: ASHA, invitedEmail: BALA.email, match: null });
    signIn(BALA);
    await settled();
    expect(controller.state.view).toMatchObject({ kind: 'open', account: BALA });
  });

  it('a switch before Accept is answered by reading the invite again, not by accepting', async () => {
    const asha = fakeApi();
    const bala = fakeApi({ state: 'wrong_email', invitedEmail: ASHA.email });
    let active = ASHA.id;
    const port: InvitePort = {
      accounts: () => [ASHA, BALA],
      active: () => (active === ASHA.id ? ASHA : BALA),
      subscribe: () => () => undefined,
      api: (id) => (id === ASHA.id ? asha : bala),
      switchTo: () => undefined,
      joined: vi.fn(),
    };
    const controller = new InviteController(port, TOKEN);
    controller.start();
    await settled();
    expect(controller.state.view).toMatchObject({ kind: 'open', account: ASHA });
    active = BALA.id;
    await controller.accept();
    expect(asha.accept).not.toHaveBeenCalled();
    expect(bala.accept).not.toHaveBeenCalled();
    expect(controller.state.view).toEqual({ kind: 'wrong_email', account: BALA, invitedEmail: ASHA.email, match: ASHA });
  });

  it('an invite that lapsed or was used meanwhile is refused by the server and shown as such', async () => {
    const api = fakeApi();
    api.accept.mockRejectedValueOnce(new InviteError('expired'));
    const { controller, port } = setup({ [ASHA.id]: api });
    controller.start();
    await settled();
    await controller.accept();
    expect(port.joined).not.toHaveBeenCalled();
    expect(controller.state).toMatchObject({ view: { kind: 'closed', reason: 'expired', invite: DETAILS }, busy: false });

    const member = fakeApi();
    member.accept.mockRejectedValueOnce(new InviteError('already_member'));
    const second = setup({ [ASHA.id]: member });
    second.controller.start();
    await settled();
    await second.controller.accept();
    expect(second.controller.state.view).toMatchObject({ kind: 'closed', reason: 'already_member' });
  });

  it('the server refusing the account reads the invite again', async () => {
    const api = fakeApi();
    api.accept.mockRejectedValueOnce(new InviteError('wrong_email'));
    const { controller } = setup({ [ASHA.id]: api });
    controller.start();
    await settled();
    api.lookup.mockResolvedValueOnce({ state: 'wrong_email', invitedEmail: BALA.email });
    await controller.accept();
    expect(controller.state.view).toEqual({ kind: 'wrong_email', account: ASHA, invitedEmail: BALA.email, match: null });
  });

  it('offline: reading fails with a retry; Accept keeps the invite open with an error', async () => {
    const api = fakeApi();
    api.lookup.mockRejectedValueOnce(new InviteError('offline'));
    const { controller } = setup({ [ASHA.id]: api });
    controller.start();
    await settled();
    expect(controller.state.view).toEqual({ kind: 'failed', code: 'offline' });
    await controller.load();
    expect(controller.state.view.kind).toBe('open');

    api.accept.mockRejectedValueOnce(new InviteError('offline'));
    await controller.accept();
    expect(controller.state.view.kind).toBe('open');
    expect(controller.state.busy).toBe(false);
    expect(controller.state.error).toMatch(/Cannot reach the server/);
    await controller.accept();
    expect(controller.state.view.kind).toBe('accepted');
    expect(controller.state.error).toBeNull();
  });

  it('keeps only the newest read and stops listening when stopped', async () => {
    let resolveFirst: (l: InviteLookup) => void = () => undefined;
    const api = fakeApi();
    api.lookup.mockImplementationOnce(() => new Promise((r) => (resolveFirst = r)));
    const { controller, signIn } = setup({ [ASHA.id]: api, [BALA.id]: fakeApi({ state: 'expired', ...DETAILS }) });
    const stop = controller.start();
    signIn(BALA);
    await settled();
    resolveFirst({ state: 'pending', ...DETAILS });
    await settled();
    expect(controller.state.view).toMatchObject({ kind: 'closed', reason: 'expired' });
    stop();
    signIn(ASHA);
    await settled();
    expect(controller.state.view).toMatchObject({ kind: 'closed', reason: 'expired' });
  });
});
