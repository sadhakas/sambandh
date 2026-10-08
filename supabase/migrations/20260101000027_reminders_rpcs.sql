create function public.create_reminder(
  p_id uuid,
  p_contact_id uuid,
  p_title text,
  p_due_date date,
  p_due_time time default null,
  p_visibility public.reminder_visibility default 'private',
  p_assignee_id uuid default null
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
  if v_c.archived then
    raise exception 'contact_archived' using errcode = '22023';
  end if;
  if v_assignee is not null and not public.user_can_read_contact(v_assignee, p_contact_id) then
    raise exception 'invalid_assignee' using errcode = '22023';
  end if;
  insert into public.reminders (id, org_id, contact_id, title, due_date, due_time, visibility, owner_id, assignee_id)
  values (p_id, v_c.org_id, p_contact_id, v_title, p_due_date, p_due_time, p_visibility, v_uid, v_assignee);
  if p_visibility = 'shared' then
    perform public.timeline_record_event(p_contact_id, 'reminder_created', jsonb_build_object(
      'reminder_id', p_id, 'title', v_title, 'due_date', p_due_date, 'assignee_id', v_assignee
    ));
  end if;
  return p_id;
end;
$$;

create function public.assign_reminder(p_id uuid, p_assignee_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_r public.reminders;
  v_c public.contacts;
  v_assignee uuid := case when p_assignee_id = auth.uid() then null else p_assignee_id end;
begin
  select * into v_r from public.reminders where id = p_id for update;
  if v_uid is null or not found or v_r.owner_id <> v_uid or not public.can_read_contact(v_r.contact_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_assignee is not null and not public.can_edit_contact(v_r.contact_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into v_c from public.contacts where id = v_r.contact_id;
  if v_c.archived then
    raise exception 'contact_archived' using errcode = '22023';
  end if;
  if v_assignee is not null and not public.user_can_read_contact(v_assignee, v_r.contact_id) then
    raise exception 'invalid_assignee' using errcode = '22023';
  end if;
  if v_assignee is not distinct from v_r.assignee_id then
    return;
  end if;
  update public.reminders set assignee_id = v_assignee where id = p_id;
  if v_r.visibility = 'shared' then
    perform public.timeline_record_event(v_r.contact_id, 'reminder_assigned', jsonb_build_object(
      'reminder_id', p_id, 'title', v_r.title, 'from_id', v_r.assignee_id, 'to_id', v_assignee
    ));
  end if;
end;
$$;

create function public.set_reminder_done(p_id uuid, p_done boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_r public.reminders;
begin
  select * into v_r from public.reminders where id = p_id for update;
  if v_uid is null or not found
     or not public.reminder_visible(v_r.visibility, v_r.owner_id, v_r.assignee_id, v_r.contact_id)
     or v_uid not in (v_r.owner_id, coalesce(v_r.assignee_id, v_r.owner_id)) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_done is null then
    raise exception 'invalid_reminder' using errcode = '22023';
  end if;
  if p_done = v_r.done then
    return;
  end if;
  update public.reminders
  set done = p_done,
      done_at = case when p_done then now() end,
      done_by = case when p_done then v_uid end
  where id = p_id;
  if p_done and v_r.visibility = 'shared' then
    perform public.timeline_record_event(v_r.contact_id, 'reminder_completed', jsonb_build_object(
      'reminder_id', p_id, 'title', v_r.title
    ));
  end if;
end;
$$;

revoke execute on function
  public.create_reminder(uuid, uuid, text, date, time, public.reminder_visibility, uuid),
  public.assign_reminder(uuid, uuid),
  public.set_reminder_done(uuid, boolean)
  from public, anon, authenticated;
grant execute on function
  public.create_reminder(uuid, uuid, text, date, time, public.reminder_visibility, uuid),
  public.assign_reminder(uuid, uuid),
  public.set_reminder_done(uuid, boolean)
  to authenticated;
