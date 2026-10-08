create type public.push_platform as enum ('web', 'fcm');

create table public.push_subscriptions (
  id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  platform public.push_platform not null,
  device_id text not null check (length(btrim(device_id)) > 0),
  endpoint text not null check (length(btrim(endpoint)) > 0),
  keys jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, device_id),
  check (platform <> 'web' or (keys ? 'p256dh' and keys ? 'auth'))
);

create index push_subscriptions_endpoint_idx on public.push_subscriptions (endpoint);

alter table public.push_subscriptions enable row level security;

revoke all on public.push_subscriptions from anon;
revoke insert, update, delete, truncate on public.push_subscriptions from authenticated;

create policy push_subscriptions_select on public.push_subscriptions
  for select to authenticated using (user_id = auth.uid());

create function public.register_push_subscription(
  p_id uuid,
  p_platform public.push_platform,
  p_device_id text,
  p_endpoint text,
  p_keys jsonb default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_id is null or p_platform is null or btrim(coalesce(p_device_id, '')) = '' or btrim(coalesce(p_endpoint, '')) = ''
     or (p_platform = 'web' and not coalesce(p_keys ? 'p256dh' and p_keys ? 'auth', false)) then
    raise exception 'invalid_subscription' using errcode = '22023';
  end if;
  if exists (select 1 from public.push_subscriptions where id = p_id and user_id <> v_uid) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  -- a device handed to another account must stop notifying the previous one
  delete from public.push_subscriptions where endpoint = p_endpoint and user_id <> v_uid;
  insert into public.push_subscriptions (id, user_id, platform, device_id, endpoint, keys)
  values (p_id, v_uid, p_platform, p_device_id, p_endpoint, p_keys)
  on conflict (user_id, device_id) do update
    set platform = excluded.platform, endpoint = excluded.endpoint, keys = excluded.keys, updated_at = now()
  returning id into v_id;
  return v_id;
end;
$$;

create function public.remove_push_subscription(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  delete from public.push_subscriptions where id = p_id and user_id = auth.uid();
end;
$$;

revoke execute on function public.register_push_subscription(uuid, public.push_platform, text, text, jsonb) from public, anon, authenticated;
revoke execute on function public.remove_push_subscription(uuid) from public, anon, authenticated;
grant execute on function public.register_push_subscription(uuid, public.push_platform, text, text, jsonb) to authenticated;
grant execute on function public.remove_push_subscription(uuid) to authenticated;
