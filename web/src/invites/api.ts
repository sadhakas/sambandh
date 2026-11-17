import type { SupabaseClient } from '@supabase/supabase-js';

export type InviteRole = 'owner' | 'admin' | 'member';

/** States `get_invite` reports for the calling session (§1.8). */
export type InviteState = 'pending' | 'expired' | 'used' | 'declined' | 'unverified_email' | 'wrong_email' | 'not_found';

export interface InviteDetails {
  invitedEmail: string;
  orgId: string;
  orgName: string;
  role: InviteRole;
  inviterEmail: string | null;
  /** Full name of the inviter, their email until they set one (§1.13). */
  inviterName: string | null;
  /** An org-creator invite: the invitee becomes the org's first owner (§1.2). */
  createsOrg: boolean;
  expiresAt: string;
}

export type InviteLookup =
  | { state: 'not_found' }
  /** The server names only the invited email, never the org or inviter, to another account. */
  | { state: 'wrong_email'; invitedEmail: string }
  | ({ state: Exclude<InviteState, 'not_found' | 'wrong_email'> } & InviteDetails);

/** Why accept or decline was refused; the server checks the state again under a row lock. */
export type InviteRefusal = Exclude<InviteState, 'pending'> | 'already_member';

export type InviteErrorCode = InviteRefusal | 'offline' | 'server';

export class InviteError extends Error {
  constructor(readonly code: InviteErrorCode) {
    super(code);
    this.name = 'InviteError';
  }
}

export function isRefusal(code: InviteErrorCode): code is InviteRefusal {
  return code !== 'offline' && code !== 'server';
}

const REFUSALS: readonly InviteRefusal[] = [
  'expired',
  'used',
  'declined',
  'unverified_email',
  'wrong_email',
  'not_found',
  'already_member',
];
const STATES: readonly InviteState[] = ['pending', 'expired', 'used', 'declined', 'unverified_email', 'wrong_email', 'not_found'];
const ROLES: readonly InviteRole[] = ['owner', 'admin', 'member'];

/** Maps a PostgREST error from accept or decline; server messages are `invite_<reason>`. */
export function inviteError(error: { message?: string; code?: string }): InviteError {
  const reason = (error.message ?? '').replace(/^invite_/, '');
  const refusal = REFUSALS.find((r) => r === reason);
  if (refusal) return new InviteError(refusal);
  return new InviteError(error.code ? 'server' : 'offline');
}

const text = (v: unknown): string | null => (typeof v === 'string' ? v : null);

export function parseInvite(data: unknown): InviteLookup {
  const raw = (data ?? {}) as Record<string, unknown>;
  const state = STATES.find((s) => s === raw.state);
  if (!state) throw new InviteError('server');
  if (state === 'not_found') return { state };
  const invitedEmail = text(raw.invited_email);
  if (!invitedEmail) throw new InviteError('server');
  if (state === 'wrong_email') return { state, invitedEmail };
  const orgId = text(raw.org_id);
  const role = ROLES.find((r) => r === raw.role);
  const expiresAt = text(raw.expires_at);
  if (!orgId || !role || !expiresAt) throw new InviteError('server');
  return {
    state,
    invitedEmail,
    orgId,
    orgName: text(raw.org_name) ?? '',
    role,
    inviterEmail: text(raw.inviter_email),
    inviterName: text(raw.inviter_name) ?? text(raw.inviter_email),
    createsOrg: raw.creates_org === true,
    expiresAt,
  };
}

/** What the invite page shows before anyone is signed in (§1.8); the token is the secret. */
export type InvitePeek =
  | { state: 'not_found' }
  | {
      state: 'pending' | 'expired' | 'used' | 'declined' | 'revoked';
      invitedEmail: string;
      orgName: string;
      inviterName: string | null;
      role: InviteRole;
      createsOrg: boolean;
      /** The invited email already has an account: no name to ask for. */
      hasAccount: boolean;
    };

const PEEK_STATES = ['pending', 'expired', 'used', 'declined', 'revoked'] as const;

/** Reads an invite with no session; never consumes the token. */
export async function peekInvite(client: SupabaseClient, token: string): Promise<InvitePeek> {
  let res: Awaited<ReturnType<typeof client.rpc>>;
  try {
    res = await client.rpc('peek_invite', { p_token: token });
  } catch {
    throw new InviteError('offline');
  }
  if (res.error) throw new InviteError(res.error.code ? 'server' : 'offline');
  const raw = (res.data ?? {}) as Record<string, unknown>;
  const state = PEEK_STATES.find((s) => s === raw.state);
  const invitedEmail = text(raw.invited_email);
  const role = ROLES.find((r) => r === raw.role);
  if (!state || !invitedEmail || !role) return { state: 'not_found' };
  return {
    state,
    invitedEmail,
    orgName: text(raw.org_name) ?? '',
    inviterName: text(raw.inviter_name),
    role,
    createsOrg: raw.creates_org === true,
    hasAccount: raw.has_account === true,
  };
}

/** Invite calls for one account; each runs with that account's session (§1.8). */
export interface InviteApi {
  /** Reads the invite; never consumes the token. */
  lookup(token: string): Promise<InviteLookup>;
  /** Joins the org; returns its id. */
  accept(token: string): Promise<string>;
  decline(token: string): Promise<void>;
}

export function supabaseInvites(client: SupabaseClient): InviteApi {
  async function rpc(fn: 'get_invite' | 'accept_invite' | 'decline_invite', token: string): Promise<unknown> {
    let res: Awaited<ReturnType<typeof client.rpc>>;
    try {
      res = await client.rpc(fn, { p_token: token });
    } catch {
      throw new InviteError('offline');
    }
    if (res.error) throw inviteError(res.error);
    return res.data;
  }
  return {
    async lookup(token) {
      return parseInvite(await rpc('get_invite', token));
    },
    async accept(token) {
      const orgId = await rpc('accept_invite', token);
      if (typeof orgId !== 'string') throw new InviteError('server');
      return orgId;
    },
    async decline(token) {
      await rpc('decline_invite', token);
    },
  };
}
