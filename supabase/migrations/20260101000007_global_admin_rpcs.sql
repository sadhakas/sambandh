create function public.create_org(p_id uuid, p_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_global_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_id is null or p_name is null or length(btrim(p_name)) = 0 then
    raise exception 'invalid arguments' using errcode = '22023';
  end if;
  insert into public.orgs (id, name) values (p_id, btrim(p_name))
  on conflict (id) do nothing;
  if not exists (select 1 from public.orgs o where o.id = p_id and o.name = btrim(p_name)) then
    raise exception 'id already in use' using errcode = '23505';
  end if;
  return p_id;
end;
$$;

create function public.invite_org_creator(p_id uuid, p_org_id uuid, p_email text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(btrim(p_email));
begin
  if not public.is_global_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_id is null or v_email is null or v_email !~ '^[^@\s]+@[^@\s]+$' then
    raise exception 'invalid arguments' using errcode = '22023';
  end if;
  if not exists (select 1 from public.orgs o where o.id = p_org_id) then
    raise exception 'org not found' using errcode = '23503';
  end if;
  if exists (
    select 1 from public.invites i
    where i.id = p_id and i.org_id = p_org_id and i.email = v_email and i.role = 'owner'
  ) then
    return p_id;
  end if;
  if exists (
    select 1 from public.invites i
    where i.org_id = p_org_id and i.email = v_email and i.status = 'pending' and i.expires_at > now()
  ) then
    raise exception 'pending invite exists' using errcode = '23505';
  end if;
  if exists (
    select 1 from public.org_members m
    join auth.users u on u.id = m.user_id
    where m.org_id = p_org_id and lower(u.email) = v_email
  ) then
    raise exception 'already a member' using errcode = '23505';
  end if;
  insert into public.invites (id, org_id, email, role) values (p_id, p_org_id, v_email, 'owner');
  return p_id;
end;
$$;

create function public.promote_to_owner(p_org_id uuid, p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role public.org_role;
begin
  if not public.is_global_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select m.role into v_role from public.org_members m
  where m.org_id = p_org_id and m.user_id = p_user_id;
  if v_role is null then
    raise exception 'not a member' using errcode = '23503';
  end if;
  if v_role = 'owner' then
    return;
  end if;
  if v_role <> 'admin' then
    raise exception 'only org admins can be promoted' using errcode = '22023';
  end if;
  update public.org_members set role = 'owner' where org_id = p_org_id and user_id = p_user_id;
end;
$$;

revoke execute on function public.create_org(uuid, text) from public, anon;
revoke execute on function public.invite_org_creator(uuid, uuid, text) from public, anon;
revoke execute on function public.promote_to_owner(uuid, uuid) from public, anon;
grant execute on function public.create_org(uuid, text) to authenticated;
grant execute on function public.invite_org_creator(uuid, uuid, text) to authenticated;
grant execute on function public.promote_to_owner(uuid, uuid) to authenticated;
