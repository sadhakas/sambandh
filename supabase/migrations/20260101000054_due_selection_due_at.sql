drop function public.select_due_reminder_notifications(timestamptz, integer);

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
  timezone text,
  due_at timestamptz,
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
      and r.due_at <= p_now
      and not exists (select 1 from public.reminder_notifications n where n.reminder_id = r.id and n.kind = 'due')
    union all
    select 'done', r.*, n.recipient_id
    from public.reminder_notifications n
    join public.reminders r on r.id = n.reminder_id
    where n.kind = 'done' and n.sent_at is null and r.done
  )
  select c.kind, c.id, c.org_id, c.contact_id, c.recipient, c.title, c.due_date, c.due_time, c.timezone, c.due_at, c.done_by,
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
  order by c.due_at, c.id
  limit greatest(coalesce(p_limit, 500), 0);
$$;

drop function public.reminder_due_at(date, time);

revoke execute on function public.select_due_reminder_notifications(timestamptz, integer) from public, anon, authenticated;
grant execute on function public.select_due_reminder_notifications(timestamptz, integer) to service_role;
