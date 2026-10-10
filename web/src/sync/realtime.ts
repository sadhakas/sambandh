import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';

/** A change hint from the server (T22): the client pulls; pings carry no row data. */
export interface Ping {
  seq: number;
  entity: string;
}

export type ChannelStatus = 'subscribed' | 'error' | 'timed_out' | 'closed';

export interface ChannelHandlers {
  ping(p: Ping): void;
  status(s: ChannelStatus): void;
}

/** Opens private broadcast channels; the returned function closes one. */
export interface RealtimeSource {
  channel(topic: string, handlers: ChannelHandlers): () => void;
}

const STATUS: Record<string, ChannelStatus> = {
  SUBSCRIBED: 'subscribed',
  CHANNEL_ERROR: 'error',
  TIMED_OUT: 'timed_out',
  CLOSED: 'closed',
};

/** Private topics `org:<id>` and `pool:<id>` over the account's own client (§8.2). */
export function supabaseRealtime(client: SupabaseClient): RealtimeSource {
  return {
    channel(topic, handlers) {
      let closed = false;
      let channel: RealtimeChannel | null = null;
      void (async () => {
        // The socket must carry the user's token before joining a private topic.
        const { data } = await client.auth.getSession();
        await client.realtime.setAuth(data.session?.access_token ?? null);
        if (closed) return;
        channel = client.channel(topic, { config: { private: true } });
        channel.on('broadcast', { event: 'change' }, (m) => handlers.ping(m.payload as Ping));
        channel.subscribe((s) => {
          const status = STATUS[s];
          if (!closed && status) handlers.status(status);
        });
      })().catch(() => {
        if (!closed) handlers.status('error');
      });
      return () => {
        closed = true;
        if (channel) void client.removeChannel(channel);
      };
    },
  };
}
