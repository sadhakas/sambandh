import type { SupabaseClient } from '@supabase/supabase-js';
import type { DeviceSubscription, PushPlatform } from './device';

export type PushErrorCode = 'unsupported' | 'not_configured' | 'install_first' | 'denied' | 'offline' | 'forbidden' | 'failed';

export class PushError extends Error {
  constructor(readonly code: PushErrorCode) {
    super(code);
    this.name = 'PushError';
  }
}

export interface PushRegistration extends DeviceSubscription {
  id: string;
  deviceId: string;
  /** `web` for a Web Push endpoint, `fcm` for the Android app's token (migration 44). */
  platform: PushPlatform;
}

/** The account's push rows on the server (migration 44); online only. */
export interface PushApi {
  register(sub: PushRegistration): Promise<void>;
  /** Removing an unknown id is a silent no-op on the server. */
  remove(id: string): Promise<void>;
}

function fail(error: { message: string; code?: string }): PushError {
  if (error.code === '42501' || error.message === 'forbidden') return new PushError('forbidden');
  if (!error.code || /fetch|network/i.test(error.message)) return new PushError('offline');
  return new PushError('failed');
}

export function supabasePush(client: SupabaseClient): PushApi {
  return {
    register: async (sub) => {
      const { error } = await client.rpc('register_push_subscription', {
        p_id: sub.id,
        p_platform: sub.platform,
        p_device_id: sub.deviceId,
        p_endpoint: sub.endpoint,
        p_keys: sub.keys,
      });
      if (error) throw fail(error);
    },
    remove: async (id) => {
      const { error } = await client.rpc('remove_push_subscription', { p_id: id });
      if (error) throw fail(error);
    },
  };
}
