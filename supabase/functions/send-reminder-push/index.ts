// Edge Function: sends due reminder notifications. Called every minute by pg_cron through
// public.invoke_reminder_push() with the project's server key; refuses every other caller.
// The platform JWT check is off (config.toml): a new secret key is not a JWT, so auth.ts checks.
import { createClient } from 'npm:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';
import { isServerCaller, serverKeys } from './auth.ts';
import { accessTokenClaims, fcmPayload, fcmResult, fcmSendUrl, serviceAccount, type ServiceAccount } from './fcm.ts';
import { processDue, type Deps, type DueRow } from './logic.ts';

const env = (k: string) => Deno.env.get(k) ?? '';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const base64Url = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const utf8 = (value: string): Uint8Array => new TextEncoder().encode(value);

/** The service account's PEM private key, as WebCrypto takes it. */
async function signingKey(account: ServiceAccount): Promise<CryptoKey> {
  const body = account.privateKey.replace(/-----[A-Z ]+-----/g, '').replace(/\s+/g, '');
  const der = Uint8Array.from(atob(body), (c) => c.charCodeAt(0));
  return crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
}

/** A Google access token for FCM, kept until shortly before it runs out (the function is warm between runs). */
function googleToken(account: ServiceAccount): () => Promise<string> {
  let held: { value: string; until: number } | null = null;
  return async () => {
    const now = Date.now();
    if (held && held.until > now + 60_000) return held.value;
    const claims = accessTokenClaims(account, new Date(now));
    const unsigned = `${base64Url(utf8(JSON.stringify({ alg: 'RS256', typ: 'JWT' })))}.${base64Url(utf8(JSON.stringify(claims)))}`;
    const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', await signingKey(account), utf8(unsigned));
    const res = await fetch(account.tokenUri, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: `${unsigned}.${base64Url(new Uint8Array(signature))}`,
      }),
    });
    if (!res.ok) throw new Error(`fcm_token_${res.status}`);
    const body = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!body.access_token) throw new Error('fcm_token_missing');
    held = { value: body.access_token, until: now + (body.expires_in ?? 3600) * 1000 };
    return held.value;
  };
}

Deno.serve(async (req) => {
  const keys = serverKeys(env('SUPABASE_SECRET_KEYS'), env('SUPABASE_SERVICE_ROLE_KEY'));
  if (keys.length === 0 || !isServerCaller(req.headers, keys)) {
    return json({ error: 'forbidden' }, 403);
  }
  const publicKey = env('VAPID_PUBLIC_KEY');
  const privateKey = env('VAPID_PRIVATE_KEY');
  const fcm = serviceAccount(env('FCM_SERVICE_ACCOUNT_JSON'));
  if ((!publicKey || !privateKey) && !fcm) return json({ error: 'push_not_configured' }, 503);
  if (publicKey && privateKey) {
    webpush.setVapidDetails(env('VAPID_SUBJECT') || 'mailto:admin@example.com', publicKey, privateKey);
  }
  const accessToken = fcm ? googleToken(fcm) : null;

  // The default secret key when the project has one, else the legacy service_role key.
  const db = createClient(env('SUPABASE_URL'), keys[0]!, { auth: { persistSession: false, autoRefreshToken: false } });
  const deps: Deps = {
    now: () => new Date(),
    async due(now, limit) {
      const { data, error } = await db.rpc('select_due_reminder_notifications', { p_now: now.toISOString(), p_limit: limit });
      if (error) throw new Error(error.message);
      return (data ?? []) as DueRow[];
    },
    async mark(reminderId, kind, delivered) {
      const { error } = await db.rpc('mark_reminder_notified', {
        p_reminder_id: reminderId,
        p_kind: kind,
        p_delivered: delivered,
      });
      if (error) throw new Error(error.message);
    },
    async dropSubscription(id) {
      await db.from('push_subscriptions').delete().eq('id', id);
    },
  };
  if (publicKey && privateKey) {
    deps.sendWeb = async (device, message) => {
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
    };
  }
  if (fcm && accessToken) {
    deps.sendFcm = async (device, message) => {
      try {
        const res = await fetch(fcmSendUrl(fcm), {
          method: 'POST',
          headers: { Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(fcmPayload(device.endpoint, message)),
        });
        return fcmResult(res.status, await res.text());
      } catch (e) {
        // No answer from FCM (or no credentials): worth another run, never a dead token.
        console.error('fcm send failed', (e as Error).message);
        return { ok: false, gone: false, status: 0 };
      }
    };
  }
  try {
    return json(await processDue(deps));
  } catch (e) {
    return json({ error: (e as Error).message }, 500);
  }
});
