create table public.app_config (
  singleton boolean primary key default true check (singleton),
  min_web_version text not null default '0.0.0' check (min_web_version ~ '^\d+(\.\d+){0,2}$'),
  min_native_version text not null default '0.0.0' check (min_native_version ~ '^\d+(\.\d+){0,2}$'),
  min_protocol_version integer not null default 1 check (min_protocol_version >= 1),
  max_protocol_version integer not null default 1,
  updated_at timestamptz not null default now(),
  check (min_protocol_version <= max_protocol_version)
);
alter table public.app_config enable row level security;
revoke all on public.app_config from anon, authenticated;
insert into public.app_config (singleton) values (true);

create function public.version_at_least(p_version text, p_minimum text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case
    when p_version is null or p_version !~ '^\d+(\.\d+){0,2}$' then false
    else string_to_array(p_version, '.')::integer[] || array_fill(0, array[3 - cardinality(string_to_array(p_version, '.'))])
         >= string_to_array(p_minimum, '.')::integer[] || array_fill(0, array[3 - cardinality(string_to_array(p_minimum, '.'))])
  end;
$$;
revoke execute on function public.version_at_least(text, text) from public, anon, authenticated;

create function public.check_version(
  p_client_version text default null,
  p_native_version text default null,
  p_protocol_version integer default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  c public.app_config;
  v_required text[] := '{}';
begin
  select * into c from public.app_config;
  if not public.version_at_least(p_client_version, c.min_web_version) then
    v_required := array_append(v_required, 'web'::text);
  end if;
  if p_native_version is not null and not public.version_at_least(p_native_version, c.min_native_version) then
    v_required := array_append(v_required, 'native'::text);
  end if;
  if p_protocol_version is null or p_protocol_version < c.min_protocol_version or p_protocol_version > c.max_protocol_version then
    v_required := array_append(v_required, 'protocol'::text);
  end if;
  return jsonb_build_object(
    'ok', cardinality(v_required) = 0,
    'update_required', to_jsonb(v_required),
    'min_web_version', c.min_web_version,
    'min_native_version', c.min_native_version,
    'min_protocol_version', c.min_protocol_version,
    'max_protocol_version', c.max_protocol_version
  );
end;
$$;
revoke execute on function public.check_version(text, text, integer) from public;
grant execute on function public.check_version(text, text, integer) to anon, authenticated;

create function public.set_app_config(
  p_min_web_version text default null,
  p_min_native_version text default null,
  p_min_protocol_version integer default null,
  p_max_protocol_version integer default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_global_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  update public.app_config set
    min_web_version = coalesce(p_min_web_version, min_web_version),
    min_native_version = coalesce(p_min_native_version, min_native_version),
    min_protocol_version = coalesce(p_min_protocol_version, min_protocol_version),
    max_protocol_version = coalesce(p_max_protocol_version, max_protocol_version),
    updated_at = now()
  where singleton;
end;
$$;
revoke execute on function public.set_app_config(text, text, integer, integer) from public, anon;
grant execute on function public.set_app_config(text, text, integer, integer) to authenticated;
