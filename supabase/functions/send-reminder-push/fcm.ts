// FCM HTTP v1: the parts that are pure data, so they can be tested outside the Edge runtime.
// The signing and the HTTP calls live in index.ts. Nothing here imports anything.
import type { PushMessage, SendResult } from './logic.ts';

/** The fields this sender needs from a Google service account key file. */
export interface ServiceAccount {
  projectId: string;
  clientEmail: string;
  privateKey: string;
  tokenUri: string;
}

const TOKEN_URI = 'https://oauth2.googleapis.com/token';

/** Reads `FCM_SERVICE_ACCOUNT_JSON`; null when it is absent or not a usable key file, so push stays off. */
export function serviceAccount(json: string | undefined | null): ServiceAccount | null {
  if (!json || !json.trim()) return null;
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(json) as Record<string, unknown>;
  } catch {
    return null;
  }
  const read = (key: string): string => (typeof parsed[key] === 'string' ? (parsed[key] as string) : '');
  const account: ServiceAccount = {
    projectId: read('project_id'),
    clientEmail: read('client_email'),
    // Secrets are often stored with escaped newlines; the PEM needs the real ones.
    privateKey: read('private_key').replace(/\\n/g, '\n'),
    tokenUri: read('token_uri') || TOKEN_URI,
  };
  if (!account.projectId || !account.clientEmail || !account.privateKey.includes('PRIVATE KEY')) return null;
  return account;
}

export const fcmSendUrl = (account: ServiceAccount): string =>
  `https://fcm.googleapis.com/v1/projects/${account.projectId}/messages:send`;

/** The access-token request's claims: a one-hour token for the FCM scope. */
export function accessTokenClaims(account: ServiceAccount, now: Date): Record<string, string | number> {
  const issued = Math.floor(now.getTime() / 1000);
  return {
    iss: account.clientEmail,
    scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: account.tokenUri,
    iat: issued,
    exp: issued + 3600,
  };
}

/**
 * The message FCM delivers. The notification block is what Android shows while the app is not in
 * front; the data block carries the same contract as the Web Push message (docs/CLIENT-ARCH.md),
 * and the tag lets a later notification for the same reminder replace an earlier one.
 */
export function fcmPayload(token: string, message: PushMessage): Record<string, unknown> {
  const data: Record<string, string> = {};
  if (message.url) data.url = message.url;
  if (message.tag) data.tag = message.tag;
  return {
    message: {
      token,
      notification: { title: message.title, body: message.body ?? '' },
      android: { priority: 'HIGH', notification: { tag: message.tag } },
      data,
    },
  };
}

/** What FCM calls a token it will never deliver to; its row is removed like a gone Web Push endpoint. */
const DEAD = ['UNREGISTERED', 'INVALID_ARGUMENT', 'SENDER_ID_MISMATCH', 'NOT_FOUND'];

/** What an FCM answer means for the subscription: delivered, dead token, or worth another try. */
export function fcmResult(status: number, body: string): SendResult {
  if (status >= 200 && status < 300) return { ok: true };
  let codes = '';
  try {
    const error = (JSON.parse(body) as { error?: { status?: string; details?: { errorCode?: string }[] } }).error;
    codes = [error?.status, ...(error?.details ?? []).map((d) => d.errorCode)].filter(Boolean).join(' ');
  } catch {
    codes = body;
  }
  // A 400 is only ever about this request, and with a fixed payload that means the token; other
  // statuses (401 and 403 for the credentials, 429 and 5xx for FCM itself) are worth another run.
  const dead = status === 404 || (status === 400 && DEAD.some((c) => codes.includes(c))) || codes.includes('UNREGISTERED');
  return { ok: false, gone: dead, status };
}
