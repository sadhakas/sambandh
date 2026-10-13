-- Triggers the send-reminder-push Edge Function every minute. The base URL and service key come
-- from Vault (the same secrets the storage purge job uses). Without them the job does nothing, so
-- a project that has not set up push is not spammed with errors.
create function public.invoke_reminder_push()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_base text;
  v_key text;
begin
  select s.decrypted_secret into v_base from vault.decrypted_secrets s where s.name = 'storage_base_url';
  select s.decrypted_secret into v_key from vault.decrypted_secrets s where s.name = 'storage_service_key';
  if v_base is null or v_key is null then
    return;
  end if;
  perform net.http_post(
    url := rtrim(v_base, '/') || '/functions/v1/send-reminder-push',
    headers := jsonb_build_object('Authorization', 'Bearer ' || v_key, 'Content-Type', 'application/json'),
    body := '{}'::jsonb,
    timeout_milliseconds := 20000
  );
end;
$$;

revoke execute on function public.invoke_reminder_push() from public, anon, authenticated, service_role;

select cron.schedule('send-reminder-push', '* * * * *', 'select public.invoke_reminder_push()');
