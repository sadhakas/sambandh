create function public.remove_org_member(p_org_id uuid, p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller public.org_role := public.org_role(p_org_id);
  v_target public.org_role;
begin
  if v_caller is null or v_caller = 'member' then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_user_id = auth.uid() then
    raise exception 'use leave_org' using errcode = '22023';
  end if;
  select m.role into v_target from public.org_members m
  where m.org_id = p_org_id and m.user_id = p_user_id;
  if v_target is null then
    raise exception 'member not found' using errcode = 'P0002';
  end if;
  if v_caller = 'admin' and v_target <> 'member' then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  delete from public.org_members where org_id = p_org_id and user_id = p_user_id;
end;
$$;

create function public.leave_org(p_org_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or public.org_role(p_org_id) is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  delete from public.org_members where org_id = p_org_id and user_id = auth.uid();
end;
$$;

revoke execute on function public.remove_org_member(uuid, uuid) from public, anon;
revoke execute on function public.leave_org(uuid) from public, anon;
grant execute on function public.remove_org_member(uuid, uuid) to authenticated;
grant execute on function public.leave_org(uuid) to authenticated;
