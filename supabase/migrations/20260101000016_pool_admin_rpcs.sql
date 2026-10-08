create function public.create_pool(
  p_id uuid,
  p_org_id uuid,
  p_name text,
  p_description text default '',
  p_color text default '#64748b'
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing public.pools;
begin
  if auth.uid() is null or not coalesce(public.org_role(p_org_id) in ('owner', 'admin'), false) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into v_existing from public.pools where id = p_id;
  if found then
    if v_existing.org_id <> p_org_id then
      raise exception 'forbidden' using errcode = '42501';
    end if;
    return p_id;
  end if;
  insert into public.pools (id, org_id, name, description, color)
  values (p_id, p_org_id, p_name, coalesce(p_description, ''), coalesce(p_color, '#64748b'));
  return p_id;
end;
$$;

create function public.update_pool(
  p_pool_id uuid,
  p_name text default null,
  p_description text default null,
  p_color text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
begin
  select org_id into v_org from public.pools where id = p_pool_id;
  if v_org is null or not coalesce(public.org_role(v_org) in ('owner', 'admin'), false) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  update public.pools
  set name = coalesce(p_name, name),
      description = coalesce(p_description, description),
      color = coalesce(p_color, color)
  where id = p_pool_id;
end;
$$;

create function public.set_pool_archived(p_pool_id uuid, p_archived boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
begin
  select org_id into v_org from public.pools where id = p_pool_id;
  if v_org is null or not coalesce(public.org_role(v_org) in ('owner', 'admin'), false) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  update public.pools set archived = coalesce(p_archived, false) where id = p_pool_id;
end;
$$;

create function public.set_pool_member(p_pool_id uuid, p_user_id uuid, p_role public.pool_role)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pool public.pools;
begin
  select * into v_pool from public.pools where id = p_pool_id;
  if not found or public.pool_role(p_pool_id) is distinct from 'admin' then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_pool.archived then
    raise exception 'pool_archived' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.org_members m where m.org_id = v_pool.org_id and m.user_id = p_user_id
  ) then
    raise exception 'not_org_member' using errcode = '22023';
  end if;
  insert into public.pool_members (pool_id, user_id, role)
  values (p_pool_id, p_user_id, p_role)
  on conflict (pool_id, user_id) do update set role = excluded.role;
end;
$$;

create function public.remove_pool_member(p_pool_id uuid, p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.pools where id = p_pool_id)
     or public.pool_role(p_pool_id) is distinct from 'admin' then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  delete from public.pool_members where pool_id = p_pool_id and user_id = p_user_id;
end;
$$;

create function public.list_pools(p_org_id uuid)
returns table (
  id uuid,
  name text,
  description text,
  color text,
  archived boolean,
  my_role public.pool_role,
  role_implicit boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select p.id, p.name, p.description, p.color, p.archived,
         public.pool_role(p.id),
         coalesce(public.org_role(p.org_id) in ('owner', 'admin'), false)
  from public.pools p
  where p.org_id = p_org_id and public.org_role(p_org_id) is not null
  order by p.created_at, p.id;
$$;

revoke execute on function
  public.create_pool(uuid, uuid, text, text, text),
  public.update_pool(uuid, text, text, text),
  public.set_pool_archived(uuid, boolean),
  public.set_pool_member(uuid, uuid, public.pool_role),
  public.remove_pool_member(uuid, uuid),
  public.list_pools(uuid)
  from public, anon;
grant execute on function
  public.create_pool(uuid, uuid, text, text, text),
  public.update_pool(uuid, text, text, text),
  public.set_pool_archived(uuid, boolean),
  public.set_pool_member(uuid, uuid, public.pool_role),
  public.remove_pool_member(uuid, uuid),
  public.list_pools(uuid)
  to authenticated;
