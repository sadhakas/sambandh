import { AdminError, type InviteStatus } from '@/admin';

export interface PlatformAdmin {
  userId: string;
  email: string;
  role: 'owner' | 'admin';
}

export interface CreatorInvite {
  id: string;
  email: string;
  /** A lapsed pending invite already reads as expired. */
  status: InviteStatus;
  createdAt: string;
  expiresAt: string;
}

/** What the console sees of an org: its name, owners and admins, and creator invites (§1.3). */
export interface PlatformOrg {
  id: string;
  name: string;
  createdAt: string;
  admins: PlatformAdmin[];
  creatorInvites: CreatorInvite[];
}

const STATUSES: readonly InviteStatus[] = ['pending', 'accepted', 'declined', 'expired', 'revoked'];
const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? (v as Record<string, unknown>[]) : []);

export function parsePlatformOrgs(data: unknown): PlatformOrg[] {
  if (!Array.isArray(data)) throw new AdminError('server');
  return data.map((value) => {
    const r = (value ?? {}) as Record<string, unknown>;
    if (typeof r.id !== 'string' || typeof r.name !== 'string') throw new AdminError('server');
    return {
      id: r.id,
      name: r.name,
      createdAt: text(r.created_at),
      admins: list(r.admins).flatMap((a) =>
        typeof a.user_id === 'string' && (a.role === 'owner' || a.role === 'admin')
          ? [{ userId: a.user_id, email: text(a.email), role: a.role }]
          : [],
      ),
      creatorInvites: list(r.creator_invites).flatMap((i) => {
        const status = STATUSES.find((s) => s === i.status);
        return typeof i.id === 'string' && status
          ? [{ id: i.id, email: text(i.email), status, createdAt: text(i.created_at), expiresAt: text(i.expires_at) }]
          : [];
      }),
    };
  });
}

/** What a creator invite offers (UX only; the server checks again). */
export function creatorInviteActions(invite: CreatorInvite): { resend: boolean; revoke: boolean } {
  return { resend: invite.status === 'pending' || invite.status === 'expired', revoke: invite.status === 'pending' };
}

/** Only org admins become owners (§1.3); an owner already is one. */
export function canPromote(admin: PlatformAdmin): boolean {
  return admin.role === 'admin';
}
