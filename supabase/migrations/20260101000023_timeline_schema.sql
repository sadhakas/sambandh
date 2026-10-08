create type public.timeline_kind as enum ('note', 'call', 'event');
create type public.call_outcome as enum ('reached', 'no_answer', 'call_back');

create table public.timeline_entries (
  id uuid primary key,
  org_id uuid not null,
  contact_id uuid not null,
  kind public.timeline_kind not null,
  event_type text,
  data jsonb not null default '{}'::jsonb,
  body text not null default '',
  call_outcome public.call_outcome,
  author_id uuid,
  created_at timestamptz not null default now(),
  occurred_at timestamptz not null default now(),
  occurred_at_changed boolean not null default false,
  edited_at timestamptz,
  deleted_at timestamptz,
  deleted_by uuid,
  bulk_operation_id uuid,
  foreign key (contact_id, org_id) references public.contacts (id, org_id) on delete cascade,
  constraint timeline_note_shape check (
    kind <> 'note' or (author_id is not null and event_type is null and call_outcome is null and length(btrim(body)) > 0)
  ),
  constraint timeline_call_shape check (
    kind <> 'call' or (author_id is not null and event_type is null and call_outcome is not null)
  ),
  constraint timeline_event_shape check (
    kind <> 'event' or (event_type is not null and call_outcome is null)
  )
);

create index timeline_entries_contact_idx on public.timeline_entries (contact_id, occurred_at desc);
create index timeline_entries_bulk_idx on public.timeline_entries (bulk_operation_id) where bulk_operation_id is not null;

create function public.timeline_guard_immutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.id is distinct from old.id
     or new.org_id is distinct from old.org_id
     or new.contact_id is distinct from old.contact_id
     or new.kind is distinct from old.kind
     or new.author_id is distinct from old.author_id
     or new.created_at is distinct from old.created_at
     or new.bulk_operation_id is distinct from old.bulk_operation_id then
    raise exception 'timeline_immutable' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger timeline_guard_immutable
  before update on public.timeline_entries
  for each row execute function public.timeline_guard_immutable();

alter table public.timeline_entries enable row level security;

revoke all on public.timeline_entries from anon;
revoke insert, update, delete, truncate on public.timeline_entries from authenticated;

create policy timeline_entries_select on public.timeline_entries
  for select to authenticated using (deleted_at is null and public.can_read_contact(contact_id));
