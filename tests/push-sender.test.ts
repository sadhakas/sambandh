import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  messageFor, processDue, type Deps, type Device, type DueRow, type PushMessage, type SendResult,
} from '../supabase/functions/send-reminder-push/logic.ts';
import {
  accessTokenClaims, fcmPayload, fcmResult, fcmSendUrl, serviceAccount,
} from '../supabase/functions/send-reminder-push/fcm.ts';
import { isServerCaller, serverKeys } from '../supabase/functions/send-reminder-push/auth.ts';
import { adminClient } from './helpers/clients';
import { requireEnv } from './helpers/env';
import { fixtures } from './helpers/fixtures';
import { selectDueNotifications } from './helpers/reminders';

const NOW = new Date('2030-06-01T12:00:00Z');
const webDevice = (o: Partial<Device> = {}): Device => ({
  id: randomUUID(), platform: 'web', device_id: randomUUID(), endpoint: `https://push.example/${randomUUID()}`,
  keys: { p256dh: 'k', auth: 'a' }, ...o,
});
const fcmDevice = (o: Partial<Device> = {}): Device =>
  webDevice({ platform: 'fcm', endpoint: `fcm-token-${randomUUID()}`, keys: null, ...o });
const row = (o: Partial<DueRow> = {}): DueRow => ({
  kind: 'due', reminder_id: randomUUID(), contact_id: randomUUID(), recipient_id: randomUUID(),
  title: 'Call Asha', due_at: '2030-06-01T11:00:00Z', done_by: null, devices: [webDevice()], ...o,
});

interface Fake extends Deps {
  sent: { device: Device; message: PushMessage }[];
  fcm: { device: Device; message: PushMessage }[];
  marked: { id: string; kind: string }[];
  dropped: string[];
}
function fake(
  rows: DueRow[],
  send: (d: Device) => SendResult = () => ({ ok: true }),
  opts: { fcm?: boolean } = {},
): Fake {
  const f: Fake = {
    sent: [], fcm: [], marked: [], dropped: [],
    now: () => NOW,
    due: async () => rows,
    mark: async (id, kind) => void f.marked.push({ id, kind }),
    dropSubscription: async (id) => void f.dropped.push(id),
    sendWeb: async (device, message) => {
      f.sent.push({ device, message });
      return send(device);
    },
  };
  // The Android sender exists only when the function has a service account (docs/PUSH.md).
  if (opts.fcm !== false) {
    f.sendFcm = async (device, message) => {
      f.fcm.push({ device, message });
      return send(device);
    };
  }
  return f;
}

describe('who may run the sender', () => {
  const LEGACY = 'eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.c2ln';
  const SECRET = 'sb_secret_abc123';
  const headers = (h: Record<string, string>) => new Headers(h);

  it('reads the new secret keys, the default one first, then the legacy key', () => {
    expect(serverKeys(JSON.stringify({ ops: 'sb_secret_ops', default: SECRET }), LEGACY)).toEqual([SECRET, 'sb_secret_ops', LEGACY]);
    expect(serverKeys('', LEGACY)).toEqual([LEGACY]);
    expect(serverKeys(JSON.stringify({ default: SECRET }), '')).toEqual([SECRET]);
    expect(serverKeys('not json', LEGACY)).toEqual([LEGACY]);
    expect(serverKeys(JSON.stringify([SECRET]), '')).toEqual([]);
    expect(serverKeys(JSON.stringify({ default: '', other: 7 }), '')).toEqual([]);
  });

  it('takes a secret key in apikey and a legacy key as a Bearer token or in apikey', () => {
    const keys = serverKeys(JSON.stringify({ default: SECRET }), LEGACY);
    expect(isServerCaller(headers({ apikey: SECRET }), keys)).toBe(true);
    expect(isServerCaller(headers({ Authorization: `Bearer ${LEGACY}` }), keys)).toBe(true);
    expect(isServerCaller(headers({ apikey: LEGACY, Authorization: `Bearer ${LEGACY}` }), keys)).toBe(true);
    // pg_cron before migration 65 sent only the legacy Bearer token; with only the secret key known it is refused.
    expect(isServerCaller(headers({ Authorization: `Bearer ${LEGACY}` }), [SECRET])).toBe(false);
  });

  it('refuses anything else, including a user token next to a wrong apikey', () => {
    const keys = serverKeys(JSON.stringify({ default: SECRET }), LEGACY);
    expect(isServerCaller(headers({}), keys)).toBe(false);
    expect(isServerCaller(headers({ apikey: 'sb_publishable_xyz', Authorization: 'Bearer eyJ.user.jwt' }), keys)).toBe(false);
    expect(isServerCaller(headers({ apikey: `${SECRET}x` }), keys)).toBe(false);
    expect(isServerCaller(headers({ Authorization: SECRET }), keys)).toBe(false);
    expect(isServerCaller(headers({ apikey: '' }), [''])).toBe(false);
    expect(isServerCaller(headers({ apikey: SECRET }), [])).toBe(false);
  });
});

describe('message contract (docs/CLIENT-ARCH.md)', () => {
  it('opens the contact and uses the reminder id as the tag', () => {
    const r = row();
    expect(messageFor(r)).toEqual({ title: 'Call Asha', body: 'Reminder due', url: `/contacts/${r.contact_id}`, tag: r.reminder_id });
  });
  it('gives the done notification its own tag so it does not replace the due one', () => {
    const r = row({ kind: 'done', done_by: randomUUID() });
    expect(messageFor(r)).toMatchObject({ body: 'Marked done', tag: `${r.reminder_id}-done` });
  });
});

describe('processDue (unit)', () => {
  it('sends to every web device and marks the reminder once', async () => {
    const r = row({ devices: [webDevice(), webDevice()] });
    const f = fake([r]);
    const s = await processDue(f);
    expect(f.sent).toHaveLength(2);
    expect(f.marked).toEqual([{ id: r.reminder_id, kind: 'due' }]);
    expect(s).toMatchObject({ selected: 1, sent: 2, marked: 1 });
  });

  it('marks a reminder whose recipient has no devices (nothing to retry; the app still lists it)', async () => {
    const r = row({ devices: [] });
    const f = fake([r]);
    await processDue(f);
    expect(f.marked).toHaveLength(1);
  });

  it('removes a device whose endpoint is gone and still marks the reminder', async () => {
    const dead = webDevice();
    const r = row({ devices: [dead] });
    const f = fake([r], () => ({ ok: false, gone: true, status: 410 }));
    const s = await processDue(f);
    expect(f.dropped).toEqual([dead.id]);
    expect(f.marked).toHaveLength(1);
    expect(s.gone).toBe(1);
  });

  it('leaves a reminder for the next run after a transient failure', async () => {
    const f = fake([row()], () => ({ ok: false, gone: false, status: 503 }));
    const s = await processDue(f);
    expect(f.marked).toHaveLength(0);
    expect(f.dropped).toHaveLength(0);
    expect(s.retry).toBe(1);
  });

  it('marks it when one device got the message even if another failed', async () => {
    const bad = webDevice();
    const f = fake([row({ devices: [webDevice(), bad] })], (d) => (d.id === bad.id ? { ok: false, gone: false } : { ok: true }));
    await processDue(f);
    expect(f.marked).toHaveLength(1);
  });

  it('gives up on transient failures a day after the due time', async () => {
    const f = fake([row({ due_at: '2030-05-30T12:00:00Z' })], () => ({ ok: false, gone: false, status: 500 }));
    await processDue(f);
    expect(f.marked).toHaveLength(1);
  });

  it('sends to the app over FCM and to the browser over Web Push, each by its own sender', async () => {
    const web = webDevice();
    const app = fcmDevice();
    const f = fake([row({ devices: [web, app] })]);
    const s = await processDue(f);
    expect(f.sent.map((x) => x.device.id)).toEqual([web.id]);
    expect(f.fcm.map((x) => x.device.id)).toEqual([app.id]);
    expect(f.fcm[0]!.message).toEqual(f.sent[0]!.message);
    expect(s).toMatchObject({ sent: 2, skipped: 0, marked: 1 });
  });

  it('removes an FCM token FCM calls dead, like a gone Web Push endpoint', async () => {
    const app = fcmDevice();
    const f = fake([row({ devices: [app] })], () => ({ ok: false, gone: true, status: 404 }));
    await processDue(f);
    expect(f.dropped).toEqual([app.id]);
    expect(f.marked).toHaveLength(1);
  });

  it('leaves an FCM device alone when the server has no service account, and never retries it', async () => {
    const f = fake([row({ devices: [fcmDevice()] })], () => ({ ok: true }), { fcm: false });
    const s = await processDue(f);
    expect(f.fcm).toHaveLength(0);
    expect(s).toMatchObject({ skipped: 1, retry: 0, marked: 1 });
  });

  it('skips web rows without keys, without retrying', async () => {
    const f = fake([row({ devices: [webDevice({ keys: null })] })]);
    const s = await processDue(f);
    expect(f.sent).toHaveLength(0);
    expect(s.skipped).toBe(1);
    expect(f.marked).toHaveLength(1);
  });

  it('marks done notifications as done, not due', async () => {
    const r = row({ kind: 'done', done_by: randomUUID() });
    const f = fake([r]);
    await processDue(f);
    expect(f.marked).toEqual([{ id: r.reminder_id, kind: 'done' }]);
  });
});

describe('FCM HTTP v1 (Android, §6.5)', () => {
  const key = ['-----BEGIN PRIVATE KEY-----', 'MIIBVQIBADANBg', '-----END PRIVATE KEY-----'].join('\n');
  const account = (o: Record<string, unknown> = {}) =>
    JSON.stringify({ type: 'service_account', project_id: 'sambandh-app', client_email: 'push@sambandh.iam.gserviceaccount.com', private_key: key, ...o });

  it('reads the service account out of the secret, newlines and all', () => {
    const read = serviceAccount(account());
    expect(read).toEqual({
      projectId: 'sambandh-app',
      clientEmail: 'push@sambandh.iam.gserviceaccount.com',
      privateKey: key,
      tokenUri: 'https://oauth2.googleapis.com/token',
    });
    expect(serviceAccount(account({ private_key: key.replace(/\n/g, '\\n') }))?.privateKey).toBe(key);
    expect(fcmSendUrl(read!)).toBe('https://fcm.googleapis.com/v1/projects/sambandh-app/messages:send');
  });

  it('stays off rather than half configured', () => {
    expect(serviceAccount(undefined)).toBeNull();
    expect(serviceAccount('')).toBeNull();
    expect(serviceAccount('not json')).toBeNull();
    expect(serviceAccount(account({ project_id: '' }))).toBeNull();
    expect(serviceAccount(account({ private_key: 'nonsense' }))).toBeNull();
  });

  it('asks for a one-hour token for the messaging scope', () => {
    const claims = accessTokenClaims(serviceAccount(account())!, NOW);
    expect(claims).toEqual({
      iss: 'push@sambandh.iam.gserviceaccount.com',
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
      aud: 'https://oauth2.googleapis.com/token',
      iat: NOW.getTime() / 1000,
      exp: NOW.getTime() / 1000 + 3600,
    });
  });

  it('sends the same message contract as Web Push, tagged by reminder', () => {
    const r = row();
    expect(fcmPayload('token-1', messageFor(r))).toEqual({
      message: {
        token: 'token-1',
        notification: { title: 'Call Asha', body: 'Reminder due' },
        android: { priority: 'HIGH', notification: { tag: r.reminder_id } },
        data: { url: `/contacts/${r.contact_id}`, tag: r.reminder_id },
      },
    });
  });

  it('reads an answer: delivered, dead token, or worth another run', () => {
    expect(fcmResult(200, '{"name":"projects/x/messages/1"}')).toEqual({ ok: true });
    expect(fcmResult(404, '{"error":{"status":"NOT_FOUND","details":[{"errorCode":"UNREGISTERED"}]}}')).toEqual({
      ok: false, gone: true, status: 404,
    });
    expect(fcmResult(400, '{"error":{"status":"INVALID_ARGUMENT"}}')).toMatchObject({ gone: true });
    expect(fcmResult(401, '{"error":{"status":"UNAUTHENTICATED"}}')).toMatchObject({ gone: false, status: 401 });
    expect(fcmResult(403, '{"error":{"status":"PERMISSION_DENIED"}}')).toMatchObject({ gone: false });
    expect(fcmResult(429, 'quota')).toMatchObject({ gone: false });
    expect(fcmResult(503, 'unavailable')).toMatchObject({ gone: false });
    expect(fcmResult(500, 'not json at all')).toMatchObject({ gone: false, status: 500 });
  });
});

// The scheduler RPCs are service-role only (T23), so the service role is the caller here by design.
describe('processDue against the database', () => {
  const admin = () => adminClient();
  const must = <T extends { error: { message: string } | null }>(r: T): T => {
    if (r.error) throw new Error(r.error.message);
    return r;
  };

  async function scenario() {
    const fx = await fixtures();
    const user = fx.users.poolEditor;
    const contact = randomUUID();
    must(await admin().from('contacts').insert({ id: contact, org_id: fx.orgA, full_name: 'Push target' }));
    must(await admin().from('contact_pools').insert({ contact_id: contact, pool_id: fx.poolA1, org_id: fx.orgA }));
    const reminder = randomUUID();
    must(await admin().from('reminders').insert({
      id: reminder, org_id: fx.orgA, contact_id: contact, title: 'Call Asha', due_date: '2030-06-01',
      owner_id: user.id, visibility: 'shared',
    }));
    const registered = await fx.clients.poolEditor.rpc('register_push_subscription', {
      p_id: randomUUID(), p_platform: 'web', p_device_id: randomUUID(), p_endpoint: `https://push.example/${randomUUID()}`,
      p_keys: { p256dh: 'k', auth: 'a' },
    });
    must(registered);
    const subs = must(await admin().from('push_subscriptions').select('id, endpoint').eq('user_id', user.id)).data as { id: string; endpoint: string }[];
    return { fx, user, contact, reminder, subs };
  }

  function realDeps(onlyReminder: string, send: Deps['sendWeb']): Deps {
    return {
      now: () => NOW,
      // Only this test's reminder: rows other test files left behind are not ours to send or mark.
      due: async (now) => (await selectDueNotifications<DueRow>(now.toISOString())).filter((x) => x.reminder_id === onlyReminder),
      mark: async (id, kind) => void must(await admin().rpc('mark_reminder_notified', { p_reminder_id: id, p_kind: kind })),
      dropSubscription: async (id) => void must(await admin().from('push_subscriptions').delete().eq('id', id)),
      sendWeb: send,
    };
  }

  it('sends the due reminder to the recipient\'s device once, then never again', async () => {
    const { reminder, contact, subs } = await scenario();
    const sent: { endpoint: string; message: PushMessage }[] = [];
    const deps = realDeps(reminder, async (d, m) => (sent.push({ endpoint: d.endpoint, message: m }), { ok: true }));
    const first = await processDue(deps);
    expect(first).toMatchObject({ selected: 1, sent: 1, marked: 1 });
    expect(sent).toHaveLength(1);
    expect(subs.map((s) => s.endpoint)).toContain(sent[0]!.endpoint);
    expect(sent[0]!.message).toEqual({ title: 'Call Asha', body: 'Reminder due', url: `/contacts/${contact}`, tag: reminder });
    expect(await processDue(deps)).toMatchObject({ selected: 0, sent: 0 });
  });

  it('removes a gone endpoint from push_subscriptions', async () => {
    const { reminder, user } = await scenario();
    await processDue(realDeps(reminder, async () => ({ ok: false, gone: true, status: 410 })));
    const left = must(await admin().from('push_subscriptions').select('id').eq('user_id', user.id)).data as unknown[];
    expect(left).toHaveLength(0);
  });

  it('retries after a transient failure and stops once it is delivered', async () => {
    const { reminder } = await scenario();
    expect(await processDue(realDeps(reminder, async () => ({ ok: false, gone: false, status: 503 })))).toMatchObject({ retry: 1, marked: 0 });
    expect(await processDue(realDeps(reminder, async () => ({ ok: true })))).toMatchObject({ sent: 1, marked: 1 });
    expect(await processDue(realDeps(reminder, async () => ({ ok: true })))).toMatchObject({ selected: 0 });
  });
});

describe('scheduling', () => {
  it('runs every minute through pg_cron', () => {
    const out = execFileSync(
      'psql', [requireEnv('DATABASE_URL'), '-At', '-c', "select schedule from cron.job where jobname = 'send-reminder-push'"],
      { encoding: 'utf8' },
    ).trim();
    expect(out).toBe('* * * * *');
  });

  it('sends the Vault key in the headers its kind needs (migration 65)', () => {
    const def = execFileSync(
      'psql', [requireEnv('DATABASE_URL'), '-At', '-c', "select pg_get_functiondef('public.invoke_reminder_push'::regproc)"],
      { encoding: 'utf8' },
    );
    expect(def).toMatch(/headers := public\.server_key_headers\(v_key\)/);
    expect(def).not.toMatch(/'Authorization', 'Bearer '/);
  });

  it('is not callable by any client role', async () => {
    const fx = await fixtures();
    for (const c of [fx.clients.owner, fx.clients.anon, adminClient()]) {
      const r = await c.rpc('invoke_reminder_push');
      expect(r.error).not.toBeNull();
    }
  });
});
