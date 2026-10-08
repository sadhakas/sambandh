create function public.guard_last_owner()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.role <> 'owner' or (tg_op = 'UPDATE' and new.role = 'owner') then
    return coalesce(new, old);
  end if;
  if tg_op = 'DELETE' and not exists (select 1 from public.orgs o where o.id = old.org_id) then
    return old;
  end if;
  if not exists (
    select 1 from public.org_members m
    where m.org_id = old.org_id and m.role = 'owner' and m.user_id <> old.user_id
  ) then
    raise exception 'last owner cannot be removed or demoted' using errcode = '23514';
  end if;
  return coalesce(new, old);
end;
$$;

create trigger org_members_guard_last_owner
before update of role or delete on public.org_members
for each row execute function public.guard_last_owner();

revoke execute on function public.guard_last_owner() from public, anon, authenticated;
