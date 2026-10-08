-- Private broadcast topics: 'org:<org_id>' (any org member) and 'pool:<pool_id>' (any pool role, implicit for org owner/admin).
-- Global admin has no implicit access. Clients can only receive; the database is the only sender.
create function public.can_receive_topic(p_topic text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_topic ~ '^org:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then public.org_role(substr(p_topic, 5)::uuid) is not null
    when p_topic ~ '^pool:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then public.pool_role(substr(p_topic, 6)::uuid) is not null
    else false
  end;
$$;

revoke execute on function public.can_receive_topic(text) from public, anon;
grant execute on function public.can_receive_topic(text) to authenticated, service_role;

create policy realtime_receive on realtime.messages
  for select to authenticated
  using (extension = 'broadcast' and public.can_receive_topic(realtime.topic()));
