-- sync_pull and sync_push already call this before anything else. Versions arrive as request headers
-- (x-client-version, x-native-version) so the sync signatures stay stable; the protocol stays an argument.
create or replace function public.sync_protocol_supported(p_version integer)
returns boolean
language plpgsql
stable
set search_path = ''
as $$
declare
  c public.app_config;
  v_headers jsonb := coalesce(nullif(current_setting('request.headers', true), ''), '{}')::jsonb;
  v_web text := v_headers ->> 'x-client-version';
  v_native text := v_headers ->> 'x-native-version';
begin
  select * into c from public.app_config;
  if v_web is not null and not public.version_at_least(v_web, c.min_web_version) then
    raise exception 'client_too_old' using errcode = '22023', detail = 'web';
  end if;
  if v_native is not null and not public.version_at_least(v_native, c.min_native_version) then
    raise exception 'client_too_old' using errcode = '22023', detail = 'native';
  end if;
  return coalesce(p_version between c.min_protocol_version and c.max_protocol_version, false);
end;
$$;
