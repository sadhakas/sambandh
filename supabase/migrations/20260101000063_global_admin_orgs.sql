-- Global admin console (§1.10): the orgs the platform holds, so the global admin can invite an
-- org creator and promote an org admin to owner. Only org names, their owners' and admins'
-- emails and the owner-role (creator) invites: no plain members, pools or contacts (§1.3).
create function public.global_admin_orgs(p_search text, p_limit integer)
returns table (
  id uuid,
  name text,
  created_at timestamptz,
  admins jsonb,
  creator_invites jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_pattern text := '%' || replace(replace(replace(coalesce(btrim(p_search), ''), '\', '\\'), '%', '\%'), '_', '\_') || '%';
begin
  if not public.is_global_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 200 then
    raise exception 'invalid arguments' using errcode = '22023';
  end if;
  return query
  select o.id, o.name, o.created_at,
    coalesce((
      select jsonb_agg(jsonb_build_object('user_id', m.user_id, 'email', m.email, 'role', m.role)
        order by m.role, m.email, m.user_id)
      from public.org_members m
      where m.org_id = o.id and m.role in ('owner', 'admin')
    ), '[]'::jsonb),
    coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', i.id,
          'email', i.email,
          'status', case when i.status = 'pending' and i.expires_at <= now() then 'expired'::public.invite_status else i.status end,
          'created_at', i.created_at,
          'expires_at', i.expires_at)
        order by i.created_at desc, i.id)
      from public.invites i
      where i.org_id = o.id and i.role = 'owner'
    ), '[]'::jsonb)
  from public.orgs o
  where o.name ilike v_pattern
  order by o.created_at desc, o.id
  limit p_limit;
end;
$$;

revoke execute on function public.global_admin_orgs(text, integer) from public, anon;
grant execute on function public.global_admin_orgs(text, integer) to authenticated;
