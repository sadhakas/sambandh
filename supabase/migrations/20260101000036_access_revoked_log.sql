create index sync_changes_revoked_idx on public.sync_changes (org_id, contact_id) where entity = 'access_revoked';

create function public.sync_log_access_revoked(p_org_id uuid, p_user_id uuid, p_contact_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.sync_changes (org_id, entity, entity_key, contact_id)
  values (p_org_id, 'access_revoked', to_jsonb(array[p_user_id::text, p_contact_id::text]), p_contact_id);
$$;

-- A user lost a pool role: every contact of that pool they can no longer reach is revoked for them.
-- Org removal is reported as one org-level event instead (the pool rows go with the membership).
create function public.sync_pool_member_removed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
  v_contact uuid;
begin
  select org_id into v_org from public.pools where id = old.pool_id;
  if v_org is null or not exists (select 1 from public.org_members where org_id = v_org and user_id = old.user_id) then
    return old;
  end if;
  for v_contact in select contact_id from public.contact_pools where pool_id = old.pool_id loop
    if not public.user_can_read_contact(old.user_id, v_contact) then
      perform public.sync_log_access_revoked(v_org, old.user_id, v_contact);
    end if;
  end loop;
  return old;
end;
$$;
create trigger sync_pool_member_removed after delete on public.pool_members
  for each row execute function public.sync_pool_member_removed();

-- A contact left a pool: pool members who reached it only through that pool lose it.
create function public.sync_contact_pool_removed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid;
begin
  if not exists (select 1 from public.contacts where id = old.contact_id) then
    return old;
  end if;
  for v_user in
    select pm.user_id from public.pool_members pm
    join public.org_members m on m.org_id = old.org_id and m.user_id = pm.user_id
    where pm.pool_id = old.pool_id
  loop
    if not public.user_can_read_contact(v_user, old.contact_id) then
      perform public.sync_log_access_revoked(old.org_id, v_user, old.contact_id);
    end if;
  end loop;
  return old;
end;
$$;
create trigger sync_contact_pool_removed after delete on public.contact_pools
  for each row execute function public.sync_contact_pool_removed();

-- Demotion to plain member removes the implicit access to every pool.
create function public.sync_org_role_lowered()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_contact uuid;
begin
  for v_contact in select id from public.contacts where org_id = new.org_id loop
    if not public.user_can_read_contact(new.user_id, v_contact) then
      perform public.sync_log_access_revoked(new.org_id, new.user_id, v_contact);
    end if;
  end loop;
  return new;
end;
$$;
create trigger sync_org_role_lowered after update of role on public.org_members
  for each row when (old.role in ('owner', 'admin') and new.role = 'member')
  execute function public.sync_org_role_lowered();

revoke execute on function
  public.sync_log_access_revoked(uuid, uuid, uuid), public.sync_pool_member_removed(),
  public.sync_contact_pool_removed(), public.sync_org_role_lowered()
  from public, anon, authenticated;
