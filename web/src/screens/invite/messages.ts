import type { InviteRole } from '@/invites';
import type { ClosedReason } from './controller';

export const ROLE_TEXT: Record<InviteRole, string> = { owner: 'owner', admin: 'admin', member: 'member' };

export const CLOSED_TITLE: Record<ClosedReason, string> = {
  expired: 'Invite expired',
  used: 'Invite already used',
  declined: 'Invite declined',
  unverified_email: 'Confirm your email first',
  not_found: 'Invite not found',
  already_member: 'Already a member',
};

export function closedText(reason: ClosedReason, orgName: string | null): string {
  const org = orgName ?? 'the organisation';
  switch (reason) {
    case 'expired':
      return `This invite to ${org} has expired. Ask the person who invited you to send it again.`;
    case 'used':
      return `This invite to ${org} has already been accepted. Each invite link works once.`;
    case 'declined':
      return `This invite to ${org} was declined. Ask the person who invited you for a new invite if you want to join.`;
    case 'unverified_email':
      return 'Your email address is not confirmed yet. Open the confirmation link we emailed you, then open this invite again.';
    case 'not_found':
      return 'This invite link is not valid. It may have been revoked, or a newer invite was sent. Use the newest email.';
    case 'already_member':
      return `You are already a member of ${org}.`;
  }
}

export function inviteErrorText(code: 'offline' | 'server'): string {
  return code === 'offline'
    ? 'Cannot reach the server. Answering an invite needs a connection; check it and try again.'
    : 'Something went wrong. Try again.';
}
