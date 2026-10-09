create type public.match_mark_kind as enum ('not_same_person', 'ignore_value');

create table public.match_marks (
  id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  kind public.match_mark_kind not null,
  contact_a uuid references public.contacts (id) on delete cascade,
  contact_b uuid references public.contacts (id) on delete cascade,
  value text,
  created_at timestamptz not null default now(),
  check (
    (kind = 'not_same_person' and contact_a is not null and contact_b is not null and contact_a < contact_b and value is null)
    or (kind = 'ignore_value' and contact_a is null and contact_b is null and btrim(coalesce(value, '')) <> '')
  )
);

create unique index match_marks_pair_idx on public.match_marks (user_id, contact_a, contact_b) where kind = 'not_same_person';
create unique index match_marks_value_idx on public.match_marks (user_id, value) where kind = 'ignore_value';
create index match_marks_contact_a_idx on public.match_marks (contact_a) where contact_a is not null;
create index match_marks_contact_b_idx on public.match_marks (contact_b) where contact_b is not null;

alter table public.match_marks enable row level security;
revoke all on public.match_marks from anon;
revoke insert, update, delete, truncate on public.match_marks from authenticated;
create policy match_marks_select on public.match_marks
  for select to authenticated using (user_id = auth.uid());

-- Pointer log for the per-user stream: ids only, no contact references.
create table public.match_mark_log (
  seq bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  mark_id uuid not null
);
create index match_mark_log_user_idx on public.match_mark_log (user_id, seq);
alter table public.match_mark_log enable row level security;
revoke all on public.match_mark_log from anon, authenticated;

-- The per-user lock is held to commit, so seq order equals commit order for one user.
create function public.match_mark_log_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.match_marks := case when tg_op = 'DELETE' then old else new end;
begin
  perform pg_advisory_xact_lock(hashtextextended('match_marks:' || v_row.user_id::text, 0));
  insert into public.match_mark_log (user_id, mark_id) values (v_row.user_id, v_row.id);
  return null;
end;
$$;
create trigger match_mark_log_change after insert or delete on public.match_marks
  for each row execute function public.match_mark_log_change();

revoke execute on function public.match_mark_log_change() from public, anon, authenticated;
