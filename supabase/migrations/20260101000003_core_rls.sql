alter table public.orgs enable row level security;
alter table public.org_members enable row level security;
alter table public.pools enable row level security;
alter table public.pool_members enable row level security;
alter table public.global_admins enable row level security;

revoke all on public.orgs, public.org_members, public.pools, public.pool_members, public.global_admins from anon;
revoke insert, update, delete, truncate on
  public.orgs, public.org_members, public.pools, public.pool_members, public.global_admins
  from authenticated;

create policy orgs_select on public.orgs
  for select to authenticated
  using (public.org_role(id) is not null);

create policy org_members_select on public.org_members
  for select to authenticated
  using (public.org_role(org_id) is not null);

create policy pools_select on public.pools
  for select to authenticated
  using (public.org_role(org_id) is not null);

create policy pool_members_select on public.pool_members
  for select to authenticated
  using (public.pool_role(pool_id) is not null);

create policy global_admins_select on public.global_admins
  for select to authenticated
  using (user_id = auth.uid());
