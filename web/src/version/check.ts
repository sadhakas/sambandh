import type { SupabaseClient } from '@supabase/supabase-js';
import { SyncError, syncError } from '@/sync/errors';
import { SYNC_PROTOCOL } from '@/sync/protocol';
import type { UpdatePart, VersionCheck, VersionVerdict } from './gate';

const PARTS: readonly UpdatePart[] = ['web', 'native', 'protocol'];

export function parseVersionVerdict(data: unknown): VersionVerdict {
  const d = data as Record<string, unknown> | null;
  const required = d?.update_required;
  if (
    typeof d?.ok !== 'boolean' ||
    !Array.isArray(required) ||
    !required.every((p): p is UpdatePart => PARTS.includes(p as UpdatePart)) ||
    typeof d.min_web_version !== 'string' ||
    typeof d.min_protocol_version !== 'number' ||
    typeof d.max_protocol_version !== 'number'
  ) {
    throw new SyncError('server');
  }
  return {
    ok: d.ok,
    required,
    minWebVersion: d.min_web_version,
    minProtocol: d.min_protocol_version,
    maxProtocol: d.max_protocol_version,
  };
}

export interface VersionCheckOptions {
  appVersion: string;
  /** Only the Android app has one; the PWA sends none (§9.1). */
  nativeVersion?: string;
}

/**
 * `check_version` is pre-auth: any client works, signed in or not. The versions go as arguments
 * and as the same headers the sync calls send (§9.1), so one request shows what this build is.
 */
export function supabaseVersionCheck(client: SupabaseClient, opts: VersionCheckOptions): VersionCheck {
  return async () => {
    let res;
    try {
      let req = client
        .rpc('check_version', {
          p_client_version: opts.appVersion,
          p_native_version: opts.nativeVersion ?? null,
          p_protocol_version: SYNC_PROTOCOL,
        })
        .setHeader('x-client-version', opts.appVersion);
      if (opts.nativeVersion) req = req.setHeader('x-native-version', opts.nativeVersion);
      res = await req;
    } catch {
      throw new SyncError('offline');
    }
    if (res.error) throw syncError(res.error);
    return parseVersionVerdict(res.data);
  };
}
