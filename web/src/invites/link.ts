/**
 * Invite links carry the token in the fragment, so it never reaches the web server's logs or
 * a Referer header: `<origin>/invite#token=<token>`.
 */
export const INVITE_PATH = '/invite';

export function inviteLink(origin: string, token: string): string {
  return `${origin.replace(/\/+$/, '')}${invitePath(token)}`;
}

export function invitePath(token: string): string {
  return `${INVITE_PATH}#${new URLSearchParams({ token }).toString()}`;
}

export function inviteToken(hash: string): string | null {
  const token = new URLSearchParams(hash.replace(/^#/, '')).get('token')?.trim();
  return token ? token : null;
}
