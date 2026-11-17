# Mail the app sends itself (SPEC v3 §1.6, §6.5)

Sign-in codes are sent by Supabase Auth through the project's SMTP settings, as before. Two more
mails are sent by the database itself: the invite link, and a reminder assignment when push cannot
reach the assignee. They go out with `pg_net` to an HTTP mail API; nothing runs in an Edge Function.

Flow: a write function calls `mail_enqueue`, which stores the message in `mail_outbox` and posts it
when the transaction commits. `drain_mail_outbox` (pg_cron, every minute) records the provider's
answer, retries failures up to five times, and mails reminder assignments the push sender did not
pick up. A sent message loses its body; rows are deleted after 30 days.

## One-time setup (per database)

Four Vault secrets. Without `mail_api_url`, `mail_from` or `app_public_url` nothing is queued or sent.

```sql
select vault.create_secret('https://api.brevo.com/v3/smtp/email', 'mail_api_url');
select vault.create_secret('<Brevo API key (xkeysib-…), not the SMTP key>', 'mail_api_key');
select vault.create_secret('<sender address verified in Brevo>', 'mail_from');
select vault.create_secret('<PUBLIC_URL, e.g. https://app.example.org>', 'app_public_url');
```

The API key is made in Brevo under SMTP & API → API Keys. The sender must be a verified sender or
on an authenticated domain, the same one the sign-in mails use.

Local: Mailpit takes the same call on its send API, so the local stack delivers mail the tests read.

```sql
select vault.create_secret('http://supabase_inbucket_sambandh:8025/api/v1/send', 'mail_api_url');
select vault.create_secret('sambandh@example.test', 'mail_from');
select vault.create_secret('http://localhost:5173', 'app_public_url');
```

Any URL containing `brevo.com` gets Brevo's request shape and the `api-key` header; anything else
gets Mailpit's. Another provider needs a branch in `public.mail_send`.

## Checking

```sql
select kind, to_email, created_at, sent_at, tries, last_error from public.mail_outbox order by id desc limit 20;
```

A row with `sent_at` null and `last_error` set names what the provider answered. To change a
secret: `select vault.update_secret(id, '<new value>') from vault.secrets where name = 'mail_api_key';`
