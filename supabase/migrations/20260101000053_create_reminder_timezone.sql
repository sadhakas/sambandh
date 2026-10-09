drop function public.create_reminder(uuid, uuid, text, date, time, public.reminder_visibility, uuid);

create function public.create_reminder(
  p_id uuid,
  p_contact_id uuid,
  p_title text,
  p_due_date date,
  p_due_time time default null,
  p_visibility public.reminder_visibility default 'private',
  p_assignee_id uuid default null,
  p_timezone text default 'UTC'
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_c public.contacts;
  v_existing public.reminders;
  v_assignee uuid := case when p_assignee_id = auth.uid() then null else p_assignee_id end;
  v_title text := btrim(coalesce(p_title, ''));
begin
  if v_uid is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into v_existing from public.reminders where id = p_id;
  if found then
    if v_existing.owner_id <> v_uid or v_existing.contact_id <> p_contact_id or not public.can_read_contact(p_contact_id) then
      raise exception 'forbidden' using errcode = '42501';
    end if;
    return p_id;
  end if;
  select * into v_c from public.contacts where id = p_contact_id;
  if not found or not public.can_read_contact(p_contact_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if (p_visibility = 'shared' or v_assignee is not null) and not public.can_edit_contact(p_contact_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_title = '' or p_due_date is null or p_visibility is null then
    raise exception 'invalid_reminder' using errcode = '22023';
  end if;
  if p_timezone is null or not exists (select 1 from pg_catalog.pg_timezone_names z where z.name = p_timezone) then
    raise exception 'invalid_timezone' using errcode = '22023';
  end if;
  if v_c.archived then
    raise exception 'contact_archived' using errcode = '22023';
  end if;
  if v_assignee is not null and not public.user_can_read_contact(v_assignee, p_contact_id) then
    raise exception 'invalid_assignee' using errcode = '22023';
  end if;
  insert into public.reminders (id, org_id, contact_id, title, due_date, due_time, visibility, owner_id, assignee_id, timezone)
  values (p_id, v_c.org_id, p_contact_id, v_title, p_due_date, p_due_time, p_visibility, v_uid, v_assignee, p_timezone);
  if p_visibility = 'shared' then
    perform public.timeline_record_event(p_contact_id, 'reminder_created', jsonb_build_object(
      'reminder_id', p_id, 'title', v_title, 'due_date', p_due_date, 'timezone', p_timezone, 'assignee_id', v_assignee
    ));
  end if;
  return p_id;
end;
$$;

revoke execute on function public.create_reminder(uuid, uuid, text, date, time, public.reminder_visibility, uuid, text) from public, anon, authenticated;
grant execute on function public.create_reminder(uuid, uuid, text, date, time, public.reminder_visibility, uuid, text) to authenticated;
