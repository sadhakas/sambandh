alter table public.reminders
  add column timezone text not null default 'UTC',
  add column due_at timestamptz;

create function public.reminder_due_at(p_due_date date, p_due_time time, p_timezone text)
returns timestamptz
language sql
stable
set search_path = ''
as $$
  select ((p_due_date + coalesce(p_due_time, time '00:00')) at time zone p_timezone);
$$;

create function public.reminders_set_due_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.timezone is null or not exists (select 1 from pg_catalog.pg_timezone_names z where z.name = new.timezone) then
    raise exception 'invalid_timezone' using errcode = '22023';
  end if;
  new.due_at := public.reminder_due_at(new.due_date, new.due_time, new.timezone);
  return new;
end;
$$;

create trigger reminders_set_due_at
  before insert or update of due_date, due_time, timezone, due_at on public.reminders
  for each row execute function public.reminders_set_due_at();

update public.reminders set timezone = timezone;

alter table public.reminders alter column due_at set not null;
create index reminders_due_at_idx on public.reminders (due_at) where not done;

revoke execute on function public.reminder_due_at(date, time, text) from public, anon, authenticated;
revoke execute on function public.reminders_set_due_at() from public, anon, authenticated;
