create function public.link_global_admin()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.email_confirmed_at is not null and new.email is not null then
    update public.global_admins
    set user_id = new.id
    where email = lower(btrim(new.email)) and user_id is null;
  end if;
  return new;
end;
$$;

revoke all on function public.link_global_admin() from public, anon, authenticated;

create trigger link_global_admin
  after insert or update of email, email_confirmed_at on auth.users
  for each row execute function public.link_global_admin();
