create type public.reminder_notification_kind as enum ('due', 'done');

create table public.reminder_notifications (
  id bigint generated always as identity primary key,
  reminder_id uuid not null references public.reminders (id) on delete cascade,
  kind public.reminder_notification_kind not null,
  recipient_id uuid,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  check ((kind = 'done') = (recipient_id is not null))
);

create unique index reminder_notifications_due_once on public.reminder_notifications (reminder_id) where kind = 'due';
create index reminder_notifications_pending_idx on public.reminder_notifications (reminder_id) where sent_at is null;

alter table public.reminder_notifications enable row level security;
revoke all on public.reminder_notifications from anon, authenticated;

create function public.reminder_queue_done_notification()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.done and not old.done and new.done_by is distinct from new.owner_id then
    insert into public.reminder_notifications (reminder_id, kind, recipient_id)
    values (new.id, 'done', new.owner_id);
  end if;
  return null;
end;
$$;

create trigger reminders_queue_done_notification
  after update of done on public.reminders
  for each row execute function public.reminder_queue_done_notification();

create function public.reminder_due_at(p_due_date date, p_due_time time)
returns timestamptz
language sql
immutable
set search_path = ''
as $$
  select ((p_due_date + coalesce(p_due_time, time '00:00')) at time zone 'UTC');
$$;

create function public.select_due_reminder_notifications(p_now timestamptz default now(), p_limit integer default 500)
returns table (
  kind public.reminder_notification_kind,
  reminder_id uuid,
  org_id uuid,
  contact_id uuid,
  recipient_id uuid,
  title text,
  due_date date,
  due_time time,
  done_by uuid,
  devices jsonb
)
language sql
stable
security definer
set search_path = ''
as $$
  with candidates as (
    select 'due'::public.reminder_notification_kind as kind, r.*, coalesce(r.assignee_id, r.owner_id) as recipient
    from public.reminders r
    where not r.done
      and public.reminder_due_at(r.due_date, r.due_time) <= p_now
      and not exists (select 1 from public.reminder_notifications n where n.reminder_id = r.id and n.kind = 'due')
    union all
    select 'done', r.*, n.recipient_id
    from public.reminder_notifications n
    join public.reminders r on r.id = n.reminder_id
    where n.kind = 'done' and n.sent_at is null and r.done
  )
  select c.kind, c.id, c.org_id, c.contact_id, c.recipient, c.title, c.due_date, c.due_time, c.done_by,
    coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id, 'platform', s.platform, 'device_id', s.device_id, 'endpoint', s.endpoint, 'keys', s.keys
      ) order by s.created_at, s.id)
      from public.push_subscriptions s where s.user_id = c.recipient
    ), '[]'::jsonb)
  from candidates c
  join public.contacts ct on ct.id = c.contact_id and not ct.archived
  where public.user_can_read_contact(c.recipient, c.contact_id)
    and (c.visibility = 'shared' or public.user_can_read_contact(c.owner_id, c.contact_id))
  order by public.reminder_due_at(c.due_date, c.due_time), c.id
  limit greatest(coalesce(p_limit, 500), 0);
$$;

create function public.mark_reminder_notified(p_reminder_id uuid, p_kind public.reminder_notification_kind)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_kind = 'due' then
    insert into public.reminder_notifications (reminder_id, kind, sent_at)
    values (p_reminder_id, 'due', now())
    on conflict (reminder_id) where kind = 'due' do update set sent_at = coalesce(public.reminder_notifications.sent_at, now());
  else
    update public.reminder_notifications set sent_at = now()
    where reminder_id = p_reminder_id and kind = 'done' and sent_at is null;
  end if;
end;
$$;

revoke execute on function public.reminder_queue_done_notification() from public, anon, authenticated;
revoke execute on function public.reminder_due_at(date, time) from public, anon, authenticated;
revoke execute on function public.select_due_reminder_notifications(timestamptz, integer) from public, anon, authenticated;
revoke execute on function public.mark_reminder_notified(uuid, public.reminder_notification_kind) from public, anon, authenticated;
grant execute on function public.select_due_reminder_notifications(timestamptz, integer) to service_role;
grant execute on function public.mark_reminder_notified(uuid, public.reminder_notification_kind) to service_role;
