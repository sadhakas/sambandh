// Edge Function: sends due reminder notifications. Called every minute by pg_cron through
// public.invoke_reminder_push() with the service role key; refuses every other caller.
import { createClient } from 'npm:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';
import { processDue, type Deps, type DueRow } from './logic.ts';

const env = (k: string) => Deno.env.get(k) ?? '';

function sameSecret(a: string, b: string): boolean {
  if (!a || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  const serviceKey = env('SUPABASE_SERVICE_ROLE_KEY');
  if (!sameSecret(req.headers.get('Authorization') ?? '', `Bearer ${serviceKey}`)) {
    return json({ error: 'forbidden' }, 403);
  }
  const publicKey = env('VAPID_PUBLIC_KEY');
  const privateKey = env('VAPID_PRIVATE_KEY');
  if (!publicKey || !privateKey) return json({ error: 'push_not_configured' }, 503);
  webpush.setVapidDetails(env('VAPID_SUBJECT') || 'mailto:admin@example.com', publicKey, privateKey);

  const db = createClient(env('SUPABASE_URL'), serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const deps: Deps = {
    now: () => new Date(),
    async due(now, limit) {
      const { data, error } = await db.rpc('select_due_reminder_notifications', { p_now: now.toISOString(), p_limit: limit });
      if (error) throw new Error(error.message);
      return (data ?? []) as DueRow[];
    },
    async mark(reminderId, kind) {
      const { error } = await db.rpc('mark_reminder_notified', { p_reminder_id: reminderId, p_kind: kind });
      if (error) throw new Error(error.message);
    },
    async dropSubscription(id) {
      await db.from('push_subscriptions').delete().eq('id', id);
    },
    async sendWeb(device, message) {
      try {
        await webpush.sendNotification(
          { endpoint: device.endpoint, keys: { p256dh: device.keys!.p256dh!, auth: device.keys!.auth! } },
          JSON.stringify(message),
          { TTL: 24 * 60 * 60, urgency: 'high' },
        );
        return { ok: true };
      } catch (e) {
        const status = (e as { statusCode?: number }).statusCode;
        return { ok: false, gone: status === 404 || status === 410, status };
      }
    },
  };
  try {
    return json(await processDue(deps));
  } catch (e) {
    return json({ error: (e as Error).message }, 500);
  }
});
