create type public.reminder_visibility as enum ('private', 'shared');

create table public.reminders (
  id uuid primary key,
  org_id uuid not null,
  contact_id uuid not null,
  title text not null check (length(btrim(title)) > 0),
  due_date date not null,
  due_time time,
  visibility public.reminder_visibility not null default 'private',
  owner_id uuid not null,
  assignee_id uuid,
  done boolean not null default false,
  done_at timestamptz,
  done_by uuid,
  created_at timestamptz not null default now(),
  foreign key (contact_id, org_id) references public.contacts (id, org_id) on delete cascade
);

create index reminders_contact_idx on public.reminders (contact_id);
create index reminders_owner_idx on public.reminders (org_id, owner_id) where not done;
create index reminders_assignee_idx on public.reminders (org_id, assignee_id) where not done and assignee_id is not null;

create function public.reminders_guard_immutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.id is distinct from old.id
     or new.org_id is distinct from old.org_id
     or new.contact_id is distinct from old.contact_id
     or new.visibility is distinct from old.visibility
     or new.created_at is distinct from old.created_at then
    raise exception 'reminder_immutable' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger reminders_guard_immutable
  before update on public.reminders
  for each row execute function public.reminders_guard_immutable();

create function public.user_can_read_contact(p_user_id uuid, p_contact_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.contact_pools cp
    join public.pools p on p.id = cp.pool_id
    join public.org_members m on m.org_id = p.org_id and m.user_id = p_user_id
    where cp.contact_id = p_contact_id
      and (
        m.role in ('owner', 'admin')
        or exists (select 1 from public.pool_members pm where pm.pool_id = cp.pool_id and pm.user_id = p_user_id)
      )
  );
$$;

create function public.reminder_visible(
  p_visibility public.reminder_visibility,
  p_owner_id uuid,
  p_assignee_id uuid,
  p_contact_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null
    and public.can_read_contact(p_contact_id)
    and (
      p_visibility = 'shared'
      or (
        auth.uid() in (p_owner_id, p_assignee_id)
        and public.user_can_read_contact(p_owner_id, p_contact_id)
      )
    );
$$;

revoke execute on function public.user_can_read_contact(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.reminder_visible(public.reminder_visibility, uuid, uuid, uuid) from public, anon;
grant execute on function public.reminder_visible(public.reminder_visibility, uuid, uuid, uuid) to authenticated, service_role;

alter table public.reminders enable row level security;

revoke all on public.reminders from anon;
revoke insert, update, delete, truncate on public.reminders from authenticated;

create policy reminders_select on public.reminders
  for select to authenticated using (public.reminder_visible(visibility, owner_id, assignee_id, contact_id));
