create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

alter table public.storage_purge_queue
  add column tries integer not null default 0,
  add column last_error text,
  add column request_id bigint,
  add column requested_at timestamptz,
  add column next_attempt_at timestamptz not null default now();
