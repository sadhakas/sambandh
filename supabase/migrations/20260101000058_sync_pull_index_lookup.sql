-- sync_pull performance: the per-change row lookup compared `t.<key>::text = '<value>'`, which
-- cannot use the primary key index, so every change scanned the whole table (all orgs). The
-- untyped literal is now coerced to the key column's type and the lookup is an index probe.
-- Changes are collected in an array instead of re-copying a growing jsonb array per change.
-- Behaviour is unchanged.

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
  v_changes jsonb[] := '{}';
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
        v_changes := array_append(v_changes, jsonb_build_object(
          'seq', v_r.seq, 'entity', 'contact', 'key', jsonb_build_array(v_r.contact_id), 'op', 'access_revoked', 'data', null));
      end if;
      continue;
    end if;
    select * into v_cfg from public.sync_entity_config(v_r.entity);
    select string_agg(format('t.%I = %L', k, v_r.entity_key ->> (o::integer - 1)), ' and ' order by o)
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
      v_changes := array_append(v_changes, jsonb_build_object(
        'seq', v_r.seq, 'entity', v_r.entity, 'key', v_r.entity_key,
        'op', case when v_data is null then 'delete' else 'upsert' end, 'data', v_data));
    elsif v_cfg.kind = 'reminder' and v_data is not null and public.can_read_contact(v_r.contact_id) then
      -- A reminder that left this reader's view (private, reassigned away, or its owner lost
      -- the contact) is a delete for them, so a copy pulled earlier does not linger.
      v_changes := array_append(v_changes, jsonb_build_object(
        'seq', v_r.seq, 'entity', v_r.entity, 'key', v_r.entity_key, 'op', 'delete', 'data', null));
    end if;
  end loop;

  return jsonb_build_object(
    'protocol_version', 1, 'changes', to_jsonb(v_changes), 'next_cursor', v_last, 'head', v_head, 'has_more', v_head > v_last);
end;
$$;
