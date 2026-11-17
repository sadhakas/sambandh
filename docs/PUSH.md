# Reminder push delivery (SPEC 6.5)

Flow: `pg_cron` (every minute) runs `public.invoke_reminder_push()`, which POSTs to the Edge Function
`send-reminder-push` with the project's server key from Vault. The function calls `select_due_reminder_notifications`,
sends each message to the recipient's devices — Web Push (VAPID) for browsers, FCM HTTP v1 for the
Android app — removes endpoints and tokens that are gone, and calls `mark_reminder_notified`. Logic:
`supabase/functions/send-reminder-push/logic.ts` and `fcm.ts` (tested in `tests/push-sender.test.ts`);
Deno wrapper: `index.ts`. Message body and tags follow the contract in `docs/CLIENT-ARCH.md`.

Delivery rules: a reminder is marked notified once it reached a device, or has nothing left to try
(no devices, gone endpoints, a platform this deployment is not configured for), or is a day past due.
Only transient failures are retried next minute. Each platform is independent: with only VAPID keys
set, app devices are skipped; with only a service account, browsers are skipped; with neither, the
function answers 503 and sends nothing.

## Assignment notices (SPEC v3 §6.5)

Giving a reminder to someone else queues an `assigned` notification for them (trigger
`reminders_queue_assigned_notification`). With no registered device it is mailed at once. Otherwise
the sender pushes "Assigned to you" and calls `mark_reminder_notified(reminder, 'assigned', delivered)`;
`delivered = false` (every device gone or skipped) makes the database mail the assignee instead. An
assignment the sender has not picked up after three minutes is mailed by `drain_mail_outbox`, so
assignments reach people even where push is not configured. Mail setup: `docs/MAIL.md`.

## One-time setup

1. Keys (once): `node scripts/gen-vapid.mjs`. Put the output and a `VAPID_SUBJECT=mailto:you@example.com`
   line in `supabase/functions/.env` (gitignored; see `env.example`). The public key is also the client's
   `VAPID_PUBLIC_KEY` build variable.
2. Vault secrets for the cron job (shared with the storage purge job; set once per database):
   `select vault.create_secret('<base url>', 'storage_base_url');` and
   `select vault.create_secret('<server key>', 'storage_service_key');`
   Local: base url `http://kong:8000`. Hosted: `https://<project-ref>.supabase.co`.
   The server key is either a new secret key (`sb_secret_…`, Settings → API Keys) or the legacy
   `service_role` key; Supabase is retiring the legacy keys, so prefer a secret key. The jobs send a
   secret key in the `apikey` header only (the only header Supabase takes it in) and a legacy key as
   before, in `apikey` and as a Bearer token (`public.server_key_headers`, migration 65). After
   turning the legacy keys off, replace this Vault secret with a secret key.
3. FCM, for the Android app (optional; without it the app's local reminder alarms still fire, §0.2):
   in the Firebase console create a project for app id `app.sambandh`, download `google-services.json`
   into `android/app/` (gitignored, never committed; the build works without it: the app asks the
   `SambandhFirebase` check before touching FCM, whose `register()` would crash it, and Settings
   says server notifications are not set up while the phone's own alarms keep working),
   and under Project settings → Service accounts generate a private key. Put that whole JSON file in
   one line as `FCM_SERVICE_ACCOUNT_JSON` in `supabase/functions/.env` (escaped `\n` inside
   `private_key` is fine, the sender unescapes it). The function then gets a Google access token per
   run (RS256 JWT, `firebase.messaging` scope) and posts to
   `https://fcm.googleapis.com/v1/projects/<project_id>/messages:send`.
4. Local: run `supabase functions serve --env-file supabase/functions/.env` (needs Docker; first start is slow).
   Hosted: `supabase secrets set --env-file supabase/functions/.env` then `supabase functions deploy send-reminder-push`.
   The function itself refuses every caller except the project's server keys (`auth.ts`): the secret
   keys the platform gives it in `SUPABASE_SECRET_KEYS`, or the legacy `SUPABASE_SERVICE_ROLE_KEY`.
   The platform's JWT check is off for it (`[functions.send-reminder-push] verify_jwt = false` in
   `supabase/config.toml`, which `functions deploy` reads), because a secret key is not a JWT.

## Known limits

- On Android a reminder can show twice: the phone schedules its own alarm so reminders fire offline
  (§0.2 "local scheduling in addition to push") and the server also pushes when the device is online.
  The two channels cannot be collapsed into one notification (a local notification has no FCM tag),
  so both may appear for the same reminder. They carry the same title and body.
- Two overlapping runs (a run longer than a minute, or a manual call during a cron tick) can send the
  same notification twice. Every message carries the reminder id as its tag, so the device replaces the
  first notification with the second rather than showing two.
- Verified on a real Edge runtime with an encrypted send to a test endpoint and a cron-triggered run.
  Delivery to a real browser's push service was not exercised.

## Not covered here

Any in-app delivery of a notification the browser blocks, and delivery to a real FCM device: the
sandbox has no phone, so FCM sending is covered by unit tests against the HTTP v1 contract only
(`docs/ANDROID-DEVICE-CHECKS.md` holds the device checks). Reminders always show in the app's
Reminders screen whether or not push worked.
