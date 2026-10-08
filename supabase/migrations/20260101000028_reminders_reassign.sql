create or replace function public.reassign_reminders_on_removal(p_org_id uuid, p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_new_owner uuid;
  v_r record;
begin
  for v_r in
    select id, contact_id, title, visibility from public.reminders
    where org_id = p_org_id and assignee_id = p_user_id and owner_id <> p_user_id
    for update
  loop
    update public.reminders set assignee_id = null where id = v_r.id;
    if v_r.visibility = 'shared' then
      perform public.timeline_record_event(v_r.contact_id, 'reminder_assigned', jsonb_build_object(
        'reminder_id', v_r.id, 'title', v_r.title, 'from_id', p_user_id, 'to_id', null
      ));
    end if;
  end loop;

  select m.user_id into v_new_owner
  from public.org_members m
  where m.org_id = p_org_id and m.user_id <> p_user_id and m.role in ('owner', 'admin')
  order by (m.role = 'admin') desc, m.created_at, m.user_id
  limit 1;
  if v_new_owner is null then
    return;
  end if;
  update public.reminders
  set owner_id = v_new_owner,
      assignee_id = case when assignee_id = v_new_owner or assignee_id = p_user_id then null else assignee_id end
  where org_id = p_org_id and owner_id = p_user_id;
end;
$$;
