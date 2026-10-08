create function public.is_global_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.global_admins g where g.user_id = auth.uid()
  );
$$;

create function public.org_role(p_org_id uuid)
returns public.org_role
language sql
stable
security definer
set search_path = ''
as $$
  select m.role from public.org_members m
  where m.org_id = p_org_id and m.user_id = auth.uid();
$$;

create function public.pool_role(p_pool_id uuid)
returns public.pool_role
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when exists (
      select 1
      from public.pools p
      join public.org_members m on m.org_id = p.org_id
      where p.id = p_pool_id and m.user_id = auth.uid() and m.role in ('owner', 'admin')
    ) then 'admin'::public.pool_role
    else (
      select pm.role
      from public.pool_members pm
      join public.pools p on p.id = pm.pool_id
      join public.org_members m on m.org_id = p.org_id and m.user_id = pm.user_id
      where pm.pool_id = p_pool_id and pm.user_id = auth.uid()
    )
  end;
$$;

revoke execute on function public.is_global_admin() from public, anon;
revoke execute on function public.org_role(uuid) from public, anon;
revoke execute on function public.pool_role(uuid) from public, anon;
grant execute on function public.is_global_admin() to authenticated, service_role;
grant execute on function public.org_role(uuid) to authenticated, service_role;
grant execute on function public.pool_role(uuid) to authenticated, service_role;
