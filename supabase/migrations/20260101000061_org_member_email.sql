-- Members' emails, so clients can name authors and assignees (timeline, reminders).
-- Written only by the database from auth.users; org members already read former members' emails.
alter table public.org_members add column email text not null default '';

update public.org_members m set email = coalesce(u.email, '')
from auth.users u where u.id = m.user_id;

create function public.org_member_set_email()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.email := coalesce((select u.email from auth.users u where u.id = new.user_id), '');
  return new;
end;
$$;

create trigger org_member_email before insert or update on public.org_members
  for each row execute function public.org_member_set_email();

create function public.org_member_email_from_auth()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.org_members set email = coalesce(new.email, '') where user_id = new.id;
  return new;
end;
$$;

create trigger org_member_email_from_auth after update of email on auth.users
  for each row when (new.email is distinct from old.email)
  execute function public.org_member_email_from_auth();

revoke all on function public.org_member_set_email() from public, anon, authenticated;
revoke all on function public.org_member_email_from_auth() from public, anon, authenticated;
