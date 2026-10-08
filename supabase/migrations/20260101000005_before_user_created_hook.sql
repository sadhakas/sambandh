create function public.before_user_created_hook(event jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_email text := lower(btrim(event -> 'user' ->> 'email'));
begin
  if v_email is not null and v_email <> '' and (
    exists (select 1 from public.global_admins g where g.email = v_email)
    or exists (
      select 1 from public.invites i
      where i.email = v_email and i.status = 'pending' and i.expires_at > now()
    )
  ) then
    return '{}'::jsonb;
  end if;
  return jsonb_build_object(
    'error',
    jsonb_build_object('http_code', 200, 'message', 'Unable to complete sign-in with this email.')
  );
end;
$$;

revoke all on function public.before_user_created_hook(jsonb) from public, anon, authenticated;
grant execute on function public.before_user_created_hook(jsonb) to supabase_auth_admin;

grant usage on schema public to supabase_auth_admin;
