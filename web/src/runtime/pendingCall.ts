import { prefixedKv, type KvStore } from '@/auth/kv';
import { accountKvPrefix } from '@/auth/registry';

/** A call started from the app and not logged yet (§6.3). */
export interface PendingCall {
  contactId: string;
  phone: string;
  /** When Call was tapped, on this device's clock; the call is logged at this time. */
  startedAt: string;
  /** The timeline entry written when the call was started; outcome and note are added to it. */
  entryId: string;
  channel: 'phone' | 'whatsapp';
}

const KEY = 'pendingCall';

/**
 * Kept in the account's kv (synchronous storage, written before the dialer opens), so it survives
 * the app being killed during the call; purged with the account.
 */
export function readPendingCall(store: KvStore, accountId: string): PendingCall | null {
  const raw = prefixedKv(store, accountKvPrefix(accountId)).getItem(KEY);
  try {
    const v: unknown = raw ? JSON.parse(raw) : null;
    if (!v || typeof v !== 'object') return null;
    const { contactId, phone, startedAt, entryId, channel } = v as Record<string, unknown>;
    // A call stored by an older build has no entry: it is dropped rather than logged twice.
    return typeof contactId === 'string' && typeof phone === 'string' && typeof startedAt === 'string' && typeof entryId === 'string'
      ? { contactId, phone, startedAt, entryId, channel: channel === 'whatsapp' ? 'whatsapp' : 'phone' }
      : null;
  } catch {
    return null;
  }
}

export function writePendingCall(store: KvStore, accountId: string, call: PendingCall | null): void {
  const kv = prefixedKv(store, accountKvPrefix(accountId));
  if (call) kv.setItem(KEY, JSON.stringify(call));
  else kv.removeItem(KEY);
}
