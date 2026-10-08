create function public.bulk_set_level(
  p_operation_id uuid,
  p_contact_ids uuid[],
  p_level_id uuid,
  p_overwrite boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_prev jsonb;
  v_level public.levels;
  v_c record;
  v_total int;
  v_applied int := 0;
  v_existing int := 0;
begin
  v_prev := public.bulk_begin(p_operation_id, 'level', p_contact_ids);
  if v_prev is not null then
    return v_prev;
  end if;
  if p_level_id is not null then
    select * into v_level from public.levels where id = p_level_id;
    if not found or public.org_role(v_level.org_id) is null then
      raise exception 'invalid_level' using errcode = '22023';
    end if;
  end if;
  select count(distinct t) into v_total from unnest(p_contact_ids) t;
  for v_c in
    select c.id, c.org_id, c.archived, c.level_id from public.contacts c
    where c.id = any (p_contact_ids) order by c.id for update
  loop
    if v_c.archived or not public.can_edit_contact(v_c.id)
       or (p_level_id is not null and v_c.org_id <> v_level.org_id)
       or v_c.level_id is not distinct from p_level_id then
      continue;
    end if;
    if v_c.level_id is not null and not coalesce(p_overwrite, false) then
      v_existing := v_existing + 1;
      continue;
    end if;
    update public.contacts set level_id = p_level_id, updated_at = now() where id = v_c.id;
    v_applied := v_applied + 1;
  end loop;
  return public.bulk_finish(p_operation_id, v_total, v_applied, v_existing);
end;
$$;

create function public.bulk_set_tags(
  p_operation_id uuid,
  p_contact_ids uuid[],
  p_tags text[],
  p_overwrite boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_prev jsonb;
  v_tags text[];
  v_cur text[];
  v_add text[];
  v_remove text[];
  v_c record;
  v_total int;
  v_applied int := 0;
begin
  v_prev := public.bulk_begin(p_operation_id, 'tags', p_contact_ids);
  if v_prev is not null then
    return v_prev;
  end if;
  select coalesce(array_agg(distinct btrim(t)), '{}') into v_tags
  from unnest(coalesce(p_tags, '{}')) t where length(btrim(t)) > 0;
  select count(distinct t) into v_total from unnest(p_contact_ids) t;
  for v_c in
    select c.id, c.org_id, c.archived from public.contacts c
    where c.id = any (p_contact_ids) order by c.id for update
  loop
    if v_c.archived or not public.can_edit_contact(v_c.id) then
      continue;
    end if;
    select coalesce(array_agg(tag), '{}') into v_cur from public.contact_tags where contact_id = v_c.id;
    select coalesce(array_agg(t), '{}') into v_add from unnest(v_tags) t where t <> all (v_cur);
    select coalesce(array_agg(t), '{}') into v_remove from unnest(v_cur) t
    where coalesce(p_overwrite, false) and t <> all (v_tags);
    if cardinality(v_add) = 0 and cardinality(v_remove) = 0 then
      continue;
    end if;
    perform public.contact_apply_tags(
      v_c.id, v_c.org_id,
      case when coalesce(p_overwrite, false) then v_tags else v_cur || v_add end
    );
    update public.contacts set updated_at = now() where id = v_c.id;
    perform public.timeline_record_event(
      v_c.id, 'tags_changed', jsonb_build_object('added', to_jsonb(v_add), 'removed', to_jsonb(v_remove))
    );
    v_applied := v_applied + 1;
  end loop;
  return public.bulk_finish(p_operation_id, v_total, v_applied, 0);
end;
$$;

create function public.bulk_set_field(
  p_operation_id uuid,
  p_contact_ids uuid[],
  p_field_id uuid,
  p_value jsonb,
  p_overwrite boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_prev jsonb;
  v_field public.field_definitions;
  v_value jsonb := case when p_value = 'null'::jsonb then null else p_value end;
  v_cur jsonb;
  v_has boolean;
  v_c record;
  v_total int;
  v_applied int := 0;
  v_existing int := 0;
begin
  v_prev := public.bulk_begin(p_operation_id, 'field', p_contact_ids);
  if v_prev is not null then
    return v_prev;
  end if;
  select * into v_field from public.field_definitions where id = p_field_id;
  if not found or public.org_role(v_field.org_id) is null then
    raise exception 'invalid_field' using errcode = '22023';
  end if;
  select count(distinct t) into v_total from unnest(p_contact_ids) t;
  for v_c in
    select c.id, c.org_id, c.archived from public.contacts c
    where c.id = any (p_contact_ids) order by c.id for update
  loop
    if v_c.archived or v_c.org_id <> v_field.org_id or not public.can_edit_contact(v_c.id) then
      continue;
    end if;
    select value, true into v_cur, v_has from public.contact_field_values
    where contact_id = v_c.id and field_id = p_field_id;
    v_has := coalesce(v_has, false);
    if (v_value is null and not v_has) or (v_has and v_cur = v_value) then
      continue;
    end if;
    if v_has and not coalesce(p_overwrite, false) then
      v_existing := v_existing + 1;
      continue;
    end if;
    perform public.contact_apply_field(v_c.id, v_c.org_id, p_field_id, v_value);
    update public.contacts set updated_at = now() where id = v_c.id;
    v_applied := v_applied + 1;
  end loop;
  return public.bulk_finish(p_operation_id, v_total, v_applied, v_existing);
end;
$$;

revoke execute on function
  public.bulk_set_level(uuid, uuid[], uuid, boolean),
  public.bulk_set_tags(uuid, uuid[], text[], boolean),
  public.bulk_set_field(uuid, uuid[], uuid, jsonb, boolean)
  from public, anon;
grant execute on function
  public.bulk_set_level(uuid, uuid[], uuid, boolean),
  public.bulk_set_tags(uuid, uuid[], text[], boolean),
  public.bulk_set_field(uuid, uuid[], uuid, jsonb, boolean)
  to authenticated;
