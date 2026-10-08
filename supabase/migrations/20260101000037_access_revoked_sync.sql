create function public.sync_mutation_revoked(p_user_id uuid, p_org_id uuid, p_type text, p_args jsonb)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_contact uuid;
begin
  v_contact := (p_args ->> 'p_contact_id')::uuid;
  if v_contact is null and p_type in ('edit_timeline_entry', 'change_timeline_time', 'delete_timeline_entry') then
    select contact_id into v_contact from public.timeline_entries where id = (p_args ->> 'p_id')::uuid;
  elsif v_contact is null and p_type in ('assign_reminder', 'set_reminder_done') then
    select contact_id into v_contact from public.reminders where id = (p_args ->> 'p_id')::uuid;
  end if;
  return v_contact is not null
    and exists (
      select 1 from public.sync_changes
      where org_id = p_org_id and entity = 'access_revoked' and contact_id = v_contact
        and entity_key ->> 0 = p_user_id::text)
    and not public.user_can_read_contact(p_user_id, v_contact);
exception when others then
  return false;
end;
$$;

revoke execute on function public.sync_mutation_revoked(uuid, uuid, text, jsonb) from public, anon, authenticated;

create or replace function public.sync_pull(
  p_org_id uuid,
  p_cursor bigint,
  p_limit integer default 500,
  p_protocol_version integer default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_cursor bigint := greatest(coalesce(p_cursor, 0), 0);
  v_limit integer := least(greatest(coalesce(p_limit, 500), 1), 1000);
  v_last bigint;
  v_head bigint;
  v_r record;
  v_cfg record;
  v_where text;
  v_data jsonb;
  v_visible boolean;
  v_changes jsonb := '[]'::jsonb;
begin
  if not public.sync_protocol_supported(p_protocol_version) then
    raise exception 'unsupported_protocol' using errcode = '22023';
  end if;
  if auth.uid() is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if public.org_role(p_org_id) is null then
    if not exists (select 1 from public.former_members where org_id = p_org_id and user_id = auth.uid()) then
      raise exception 'forbidden' using errcode = '42501';
    end if;
    select coalesce(last_seq, 0) into v_head from public.org_sync_state where org_id = p_org_id;
    return jsonb_build_object(
      'protocol_version', 1,
      'changes', jsonb_build_array(jsonb_build_object(
        'seq', coalesce(v_head, 0), 'entity', 'org', 'key', jsonb_build_array(p_org_id), 'op', 'access_revoked', 'data', null)),
      'next_cursor', v_cursor, 'head', coalesce(v_head, 0), 'has_more', false);
  end if;
  select coalesce(last_seq, 0) into v_head from public.org_sync_state where org_id = p_org_id;
  v_head := coalesce(v_head, 0);
  select coalesce(max(w.seq), v_cursor) into v_last from (
    select seq from public.sync_changes where org_id = p_org_id and seq > v_cursor order by seq limit v_limit
  ) w;

  for v_r in
    select * from (
      select distinct on (entity, entity_key) seq, entity, entity_key, contact_id, pool_ids
      from public.sync_changes
      where org_id = p_org_id and seq > v_cursor and seq <= v_last
      order by entity, entity_key, seq desc
    ) d order by seq
  loop
    if v_r.entity = 'access_revoked' then
      if v_r.entity_key ->> 0 = auth.uid()::text and not public.user_can_read_contact(auth.uid(), v_r.contact_id) then
        v_changes := v_changes || jsonb_build_object(
          'seq', v_r.seq, 'entity', 'contact', 'key', jsonb_build_array(v_r.contact_id), 'op', 'access_revoked', 'data', null);
      end if;
      continue;
    end if;
    select * into v_cfg from public.sync_entity_config(v_r.entity);
    select string_agg(format('t.%I::text = %L', k, v_r.entity_key ->> (o::integer - 1)), ' and ' order by o)
      into v_where from unnest(v_cfg.key_columns) with ordinality as u (k, o);
    execute format('select to_jsonb(t) from public.%I t where %s', v_cfg.table_name, v_where) into v_data;
    if v_r.entity = 'timeline_entries' and v_data ->> 'deleted_at' is not null then
      v_data := null;
    end if;

    if v_cfg.kind = 'meta' then
      v_visible := true;
    elsif v_cfg.kind = 'reminder' then
      v_visible := case
        when v_data is null then public.can_read_contact(v_r.contact_id)
        else public.reminder_visible(
          (v_data ->> 'visibility')::public.reminder_visibility,
          (v_data ->> 'owner_id')::uuid, (v_data ->> 'assignee_id')::uuid, v_r.contact_id)
      end;
    else
      v_visible := public.can_read_contact(v_r.contact_id)
        or (v_data is null and exists (
          select 1 from unnest(v_r.pool_ids) p where public.pool_role(p) is not null));
    end if;

    if coalesce(v_visible, false) then
      v_changes := v_changes || jsonb_build_object(
        'seq', v_r.seq, 'entity', v_r.entity, 'key', v_r.entity_key,
        'op', case when v_data is null then 'delete' else 'upsert' end, 'data', v_data);
    end if;
  end loop;

  return jsonb_build_object(
    'protocol_version', 1, 'changes', v_changes, 'next_cursor', v_last, 'head', v_head, 'has_more', v_head > v_last);
end;
$$;


create or replace function public.sync_push(p_org_id uuid, p_protocol_version integer, p_batch jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_elem jsonb;
  v_id uuid;
  v_prev public.sync_mutations;
  v_status text;
  v_reason text;
  v_state text;
  v_msg text;
  v_former boolean := false;
  v_results jsonb := '[]'::jsonb;
begin
  if not public.sync_protocol_supported(p_protocol_version) then
    raise exception 'unsupported_protocol' using errcode = '22023';
  end if;
  if v_uid is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if public.org_role(p_org_id) is null then
    v_former := exists (select 1 from public.former_members where org_id = p_org_id and user_id = v_uid);
    if not v_former then
      raise exception 'forbidden' using errcode = '42501';
    end if;
  end if;
  if p_batch is null or jsonb_typeof(p_batch) <> 'array' then
    raise exception 'invalid_batch' using errcode = '22023';
  end if;
  if jsonb_array_length(p_batch) > 500 then
    raise exception 'batch_too_large' using errcode = '22023';
  end if;

  for v_elem in select * from jsonb_array_elements(p_batch) loop
    begin
      v_id := (v_elem ->> 'id')::uuid;
    exception when others then
      v_id := null;
    end;
    if v_id is null then
      v_results := v_results || jsonb_build_object('id', null, 'status', 'rejected', 'reason', 'invalid_mutation');
      continue;
    end if;

    if v_former then
      v_results := v_results || jsonb_build_object('id', v_id, 'status', 'rejected', 'reason', 'access_revoked');
      continue;
    end if;

    select * into v_prev from public.sync_mutations where id = v_id;
    if found then
      if v_prev.user_id <> v_uid or v_prev.org_id <> p_org_id then
        v_results := v_results || jsonb_build_object('id', v_id, 'status', 'rejected', 'reason', 'forbidden');
      else
        v_results := v_results || jsonb_build_object(
          'id', v_id, 'status', v_prev.status, 'reason', v_prev.reason, 'replayed', true);
      end if;
      continue;
    end if;

    if public.sync_mutation_revoked(v_uid, p_org_id, v_elem ->> 'type', v_elem -> 'args') then
      insert into public.sync_mutations (id, org_id, user_id, status, reason)
      values (v_id, p_org_id, v_uid, 'rejected', 'access_revoked');
      v_results := v_results || jsonb_build_object('id', v_id, 'status', 'rejected', 'reason', 'access_revoked');
      continue;
    end if;

    begin
      perform public.sync_apply_mutation(v_elem ->> 'type', v_elem -> 'args');
      v_status := 'applied';
      v_reason := null;
    exception when others then
      get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
      v_status := 'rejected';
      v_reason := case when v_msg ~ '^[a-z_]+$' then v_msg else 'error_' || v_state end;
    end;
    insert into public.sync_mutations (id, org_id, user_id, status, reason)
    values (v_id, p_org_id, v_uid, v_status, v_reason);
    v_results := v_results || jsonb_build_object('id', v_id, 'status', v_status, 'reason', v_reason);
  end loop;

  return jsonb_build_object('protocol_version', 1, 'results', v_results);
end;
$$;

