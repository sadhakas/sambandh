create table public.former_members (
  org_id uuid not null references public.orgs (id) on delete cascade,
  user_id uuid not null,
  email text not null,
  removed_at timestamptz not null default now(),
  primary key (org_id, user_id)
);

alter table public.former_members enable row level security;

create policy former_members_select on public.former_members
for select to authenticated
using (public.org_role(org_id) is not null);

revoke all on public.former_members from anon, authenticated;
grant select on public.former_members to authenticated;

create function public.reassign_reminders_on_removal(p_org_id uuid, p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- replaced when reminders exist (T15): owned reminders go to an org admin, assigned ones return to the creator
  null;
end;
$$;

create function public.on_org_member_removed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.orgs o where o.id = old.org_id) then
    return old;
  end if;
  insert into public.former_members (org_id, user_id, email)
  select old.org_id, old.user_id, u.email
  from auth.users u where u.id = old.user_id
  on conflict (org_id, user_id) do update set removed_at = now(), email = excluded.email;
  delete from public.pool_members pm
  using public.pools p
  where pm.pool_id = p.id and p.org_id = old.org_id and pm.user_id = old.user_id;
  perform public.reassign_reminders_on_removal(old.org_id, old.user_id);
  return old;
end;
$$;

create trigger org_members_on_removed
after delete on public.org_members
for each row execute function public.on_org_member_removed();

revoke execute on function public.reassign_reminders_on_removal(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.on_org_member_removed() from public, anon, authenticated;
