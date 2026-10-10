import type { SupabaseClient } from '@supabase/supabase-js';
import { MutationError, type MutationErrorCode } from '@/mutations';
import { SyncError } from '@/sync';
import { syncError } from '@/sync/errors';

export const PHOTO_BUCKET = 'contact-photos';

/** Photo storage of one account. Photos are online only: they are not part of `sync_push` (T21). */
export interface PhotoTransport {
  /** Stores the picture under the contact's prefix and returns its path. */
  upload(orgId: string, contactId: string, photo: Blob): Promise<string>;
  /** Points the contact at a stored photo; null removes it from the contact. */
  set(contactId: string, path: string | null): Promise<void>;
  /** Deletes a stored object (an old photo after a replace or removal). */
  remove(path: string): Promise<void>;
}

const REFUSALS: readonly MutationErrorCode[] = ['not_found', 'forbidden', 'contact_archived'];

export function supabasePhotos(client: SupabaseClient): PhotoTransport {
  const bucket = () => client.storage.from(PHOTO_BUCKET);
  return {
    async upload(orgId, contactId, photo) {
      const path = `${orgId}/${contactId}/${crypto.randomUUID()}`;
      let res: Awaited<ReturnType<ReturnType<typeof bucket>['upload']>>;
      try {
        res = await bucket().upload(path, photo, { contentType: photo.type || 'image/jpeg' });
      } catch {
        throw new SyncError('offline');
      }
      if (res.error) {
        const e = res.error as { statusCode?: string; status?: number };
        // The body's statusCode: a policy refusal is "403" (sent as HTTP 400), size and type "413"/"415".
        const status = Number(e.statusCode ?? e.status ?? 0);
        if (status === 403) throw new MutationError('forbidden');
        if (status === 413 || status === 415) throw new MutationError('invalid_value');
        throw new SyncError(res.error.name === 'StorageUnknownError' ? 'offline' : 'server');
      }
      return path;
    },
    async set(contactId, path) {
      let res: Awaited<ReturnType<typeof client.rpc>>;
      try {
        res = await client.rpc('set_contact_photo', { p_contact_id: contactId, p_path: path });
      } catch {
        throw new SyncError('offline');
      }
      if (res.error) {
        const refusal = REFUSALS.find((r) => r === res.error?.message);
        if (refusal) throw new MutationError(refusal);
        if (res.error.message === 'invalid_photo_path') throw new MutationError('invalid_value');
        throw syncError(res.error);
      }
    },
    async remove(path) {
      const { error } = await bucket().remove([path]);
      if (error) throw new SyncError('server');
    },
  };
}
