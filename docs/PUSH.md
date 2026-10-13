# Reminder push delivery (SPEC 6.5)

Flow: `pg_cron` (every minute) runs `public.invoke_reminder_push()`, which POSTs to the Edge Function
`send-reminder-push` with the service role key. The function calls `select_due_reminder_notifications`,
sends each message to the recipient's web devices (Web Push, VAPID), removes endpoints that answer
404/410, and calls `mark_reminder_notified`. Logic: `supabase/functions/send-reminder-push/logic.ts`
(tested in `tests/push-sender.test.ts`); Deno wrapper: `index.ts`. Message body and tags follow the contract
in `docs/CLIENT-ARCH.md`.

Delivery rules: a reminder is marked notified once it reached a device, or has nothing left to try
(no devices, gone endpoints, FCM, which the Android phase adds), or is a day past due. Only transient
web failures are retried next minute.

## One-time setup

1. Keys (once): `node scripts/gen-vapid.mjs`. Put the output and a `VAPID_SUBJECT=mailto:you@example.com`
   line in `supabase/functions/.env` (gitignored; see `env.example`). The public key is also the client's
   `VAPID_PUBLIC_KEY` build variable.
2. Vault secrets for the cron job (shared with the storage purge job; set once per database):
   `select vault.create_secret('<base url>', 'storage_base_url');` and
   `select vault.create_secret('<service role key>', 'storage_service_key');`
   Local: base url `http://kong:8000`. Hosted: `https://<project-ref>.supabase.co`.
3. Local: run `supabase functions serve --env-file supabase/functions/.env` (needs Docker; first start is slow).
   Hosted: `supabase secrets set --env-file supabase/functions/.env` then `supabase functions deploy send-reminder-push`.
   The function itself refuses every caller except the service role key.

## Known limits

- Two overlapping runs (a run longer than a minute, or a manual call during a cron tick) can send the
  same notification twice. Every message carries the reminder id as its tag, so the device replaces the
  first notification with the second rather than showing two.
- Verified on a real Edge runtime with an encrypted send to a test endpoint and a cron-triggered run.
  Delivery to a real browser's push service was not exercised.

## Not covered here

FCM (Android) delivery, and any in-app delivery of a notification the browser blocks. Reminders always
show in the app's Reminders screen whether or not push worked.
