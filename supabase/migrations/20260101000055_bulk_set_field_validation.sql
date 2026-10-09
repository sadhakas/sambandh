create function public.assert_field_value(p_field public.field_definitions, p_value jsonb)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_opt jsonb;
begin
  if p_value is null or p_value = 'null'::jsonb then
    return;
  end if;
  if p_field.archived then
    raise exception 'field_archived' using errcode = '22023';
  end if;
  if p_field.type = 'number' and jsonb_typeof(p_value) <> 'number' then
    raise exception 'invalid_value' using errcode = '22023';
  elsif p_field.type = 'boolean' and jsonb_typeof(p_value) <> 'boolean' then
    raise exception 'invalid_value' using errcode = '22023';
  elsif p_field.type in ('text', 'date', 'phone', 'email', 'url') and jsonb_typeof(p_value) <> 'string' then
    raise exception 'invalid_value' using errcode = '22023';
  elsif p_field.type = 'date' and (p_value #>> '{}') !~ '^\d{4}-\d{2}-\d{2}$' then
    raise exception 'invalid_value' using errcode = '22023';
  elsif p_field.type = 'select' then
    if jsonb_typeof(p_value) <> 'string' or not exists (
      select 1 from public.field_options o
      where o.field_id = p_field.id and not o.archived and o.id::text = p_value #>> '{}'
    ) then
      raise exception 'invalid_value' using errcode = '22023';
    end if;
  elsif p_field.type = 'multi_select' then
    if jsonb_typeof(p_value) <> 'array' then
      raise exception 'invalid_value' using errcode = '22023';
    end if;
    for v_opt in select * from jsonb_array_elements(p_value) loop
      if jsonb_typeof(v_opt) <> 'string' or not exists (
        select 1 from public.field_options o
        where o.field_id = p_field.id and not o.archived and o.id::text = v_opt #>> '{}'
      ) then
        raise exception 'invalid_value' using errcode = '22023';
      end if;
    end loop;
  end if;
end;
$$;

revoke execute on function public.assert_field_value(public.field_definitions, jsonb) from public, anon, authenticated;

create or replace function public.contact_apply_field(p_contact_id uuid, p_org_id uuid, p_field_id uuid, p_value jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_f public.field_definitions;
begin
  select * into v_f from public.field_definitions where id = p_field_id and org_id = p_org_id;
  if not found then
    raise exception 'invalid_field' using errcode = '22023';
  end if;
  if p_value is null or p_value = 'null'::jsonb then
    delete from public.contact_field_values where contact_id = p_contact_id and field_id = p_field_id;
    return;
  end if;
  perform public.assert_field_value(v_f, p_value);
  insert into public.contact_field_values (contact_id, field_id, org_id, value)
  values (p_contact_id, p_field_id, p_org_id, p_value)
  on conflict (contact_id, field_id) do update set value = excluded.value, updated_at = now();
end;
$$;

create or replace function public.bulk_set_field(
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
  perform public.assert_field_value(v_field, v_value);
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
