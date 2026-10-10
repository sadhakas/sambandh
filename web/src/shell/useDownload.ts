import type { DownloadState } from '@/runtime';
import { useSession } from './context';

/** The first download of this session, for empty states that would otherwise say "nothing here" too early. */
export function useDownload(): DownloadState {
  const { live } = useSession().state;
  return {
    downloading: live.syncing && !live.lastSyncAt,
    offline: live.network === 'offline',
    everSynced: live.lastSyncAt !== null,
  };
}
