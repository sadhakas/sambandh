create table public.sync_mutations (
  id uuid primary key,
  org_id uuid not null,
  user_id uuid not null,
  status text not null check (status in ('applied', 'rejected')),
  reason text,
  created_at timestamptz not null default now()
);
alter table public.sync_mutations enable row level security;
revoke all on public.sync_mutations from anon, authenticated;

create function public.sync_mutation_function(p_type text)
returns text
language sql
immutable
set search_path = ''
as $$
  select t from unnest(array[
    'create_contact', 'update_contact', 'set_contact_level', 'set_contact_field_value',
    'add_contact_to_pool', 'remove_contact_from_pool', 'set_contact_archived',
    'add_contact_phone', 'remove_contact_phone', 'add_contact_email', 'remove_contact_email',
    'add_contact_tag', 'remove_contact_tag',
    'add_note', 'log_call', 'edit_timeline_entry', 'change_timeline_time', 'delete_timeline_entry',
    'create_reminder', 'assign_reminder', 'set_reminder_done'
  ]) t where t = p_type;
$$;

create function public.sync_apply_mutation(p_type text, p_args jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_fn text := public.sync_mutation_function(p_type);
  v_proc record;
  v_key text;
  v_parts text[] := '{}';
  v_i integer;
begin
  if v_fn is null then
    raise exception 'unknown_mutation' using errcode = '22023';
  end if;
  if p_args is null or jsonb_typeof(p_args) <> 'object' then
    raise exception 'invalid_mutation' using errcode = '22023';
  end if;
  select p.proargnames as names, string_to_array(p.proargtypes::text, ' ')::oid[] as types
    into v_proc
  from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = v_fn;
  for v_key in select jsonb_object_keys(p_args) loop
    v_i := array_position(v_proc.names, v_key);
    if v_i is null then
      raise exception 'unknown_argument' using errcode = '22023';
    end if;
    v_parts := v_parts || case
      when format_type(v_proc.types[v_i], null) = 'jsonb' then
        format('%I => ($1 -> %L)', v_key, v_key)
      when format_type(v_proc.types[v_i], null) like '%[]' then
        format('%I => (select array_agg(x) from jsonb_array_elements_text($1 -> %L) x)::%s',
          v_key, v_key, format_type(v_proc.types[v_i], null))
      else
        format('%I => ($1 ->> %L)::%s', v_key, v_key, format_type(v_proc.types[v_i], null))
    end;
  end loop;
  execute format('select public.%I(%s)', v_fn, array_to_string(v_parts, ', ')) using p_args;
end;
$$;

create function public.sync_push(p_org_id uuid, p_protocol_version integer, p_batch jsonb)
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
  v_results jsonb := '[]'::jsonb;
begin
  if not public.sync_protocol_supported(p_protocol_version) then
    raise exception 'unsupported_protocol' using errcode = '22023';
  end if;
  if v_uid is null or public.org_role(p_org_id) is null then
    raise exception 'forbidden' using errcode = '42501';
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

revoke execute on function public.sync_mutation_function(text), public.sync_apply_mutation(text, jsonb)
  from public, anon, authenticated;
revoke execute on function public.sync_push(uuid, integer, jsonb) from public, anon;
grant execute on function public.sync_push(uuid, integer, jsonb) to authenticated;
