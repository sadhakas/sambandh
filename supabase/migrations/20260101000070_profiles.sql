-- SPEC v3 §1.13: a full name per user, set at sign-up and editable by the user. Other members read
-- it from org_members (and former_members), where the database copies it, as it does the email.
create table public.profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  full_name text not null check (length(btrim(full_name)) between 1 and 120),
  updated_at timestamptz not null default now()
);
alter table public.profiles enable row level security;
create policy profiles_select_own on public.profiles for select to authenticated using (user_id = auth.uid());
revoke all on public.profiles from anon, authenticated;
grant select on public.profiles to authenticated;

alter table public.org_members add column full_name text not null default '';
alter table public.former_members add column full_name text not null default '';

create or replace function public.org_member_set_email()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.email := coalesce((select u.email from auth.users u where u.id = new.user_id), '');
  new.full_name := coalesce((select p.full_name from public.profiles p where p.user_id = new.user_id), '');
  return new;
end;
$$;

create function public.former_member_set_name()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.full_name := coalesce((select p.full_name from public.profiles p where p.user_id = new.user_id), '');
  return new;
end;
$$;

create trigger former_member_name before insert or update on public.former_members
  for each row execute function public.former_member_set_name();

create function public.profile_copy_name()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.org_members set full_name = new.full_name where user_id = new.user_id;
  update public.former_members set full_name = new.full_name where user_id = new.user_id;
  return null;
end;
$$;

create trigger profile_copy_name after insert or update of full_name on public.profiles
  for each row execute function public.profile_copy_name();

create function public.set_my_profile(p_full_name text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text := btrim(regexp_replace(coalesce(p_full_name, ''), '\s+', ' ', 'g'));
begin
  if auth.uid() is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if length(v_name) = 0 or length(v_name) > 120 then
    raise exception 'invalid_name' using errcode = '22023';
  end if;
  insert into public.profiles (user_id, full_name) values (auth.uid(), v_name)
  on conflict (user_id) do update set full_name = excluded.full_name, updated_at = now();
end;
$$;

-- A user's display name for mail and invite pages: full name, else email.
create function public.user_display_name(p_user_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select p.full_name from public.profiles p where p.user_id = p_user_id),
    (select u.email from auth.users u where u.id = p_user_id)
  );
$$;

revoke execute on function
  public.former_member_set_name(), public.profile_copy_name(), public.user_display_name(uuid)
  from public, anon, authenticated;
revoke execute on function public.set_my_profile(text) from public, anon;
grant execute on function public.set_my_profile(text) to authenticated;
