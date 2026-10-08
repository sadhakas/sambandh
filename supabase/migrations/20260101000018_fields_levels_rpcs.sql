create function public.assert_org_admin(p_org_id uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not coalesce(public.org_role(p_org_id) in ('owner', 'admin'), false) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
end;
$$;

create function public.level_contact_count(p_level_id uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select 0::bigint;
$$;

create function public.level_move_contacts(p_level_id uuid, p_move_to uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  select;
$$;

create function public.create_field(
  p_id uuid,
  p_org_id uuid,
  p_name text,
  p_type public.field_type,
  p_options jsonb default '[]'
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing public.field_definitions;
  v_opt jsonb;
  v_pos integer := 0;
begin
  perform public.assert_org_admin(p_org_id);
  select * into v_existing from public.field_definitions where id = p_id;
  if found then
    if v_existing.org_id <> p_org_id then
      raise exception 'forbidden' using errcode = '42501';
    end if;
    return p_id;
  end if;
  p_options := coalesce(p_options, '[]'::jsonb);
  if jsonb_typeof(p_options) <> 'array' then
    raise exception 'invalid_options' using errcode = '22023';
  end if;
  if jsonb_array_length(p_options) > 0 and p_type not in ('select', 'multi_select') then
    raise exception 'invalid_options' using errcode = '22023';
  end if;
  insert into public.field_definitions (id, org_id, name, type, position)
  values (
    p_id, p_org_id, p_name, p_type,
    coalesce((select max(f.position) + 1 from public.field_definitions f where f.org_id = p_org_id), 0)
  );
  for v_opt in select * from jsonb_array_elements(p_options) loop
    insert into public.field_options (id, field_id, org_id, label, position)
    values ((v_opt ->> 'id')::uuid, p_id, p_org_id, v_opt ->> 'label', v_pos);
    v_pos := v_pos + 1;
  end loop;
  return p_id;
end;
$$;

create function public.update_field(p_field_id uuid, p_name text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
begin
  select org_id into v_org from public.field_definitions where id = p_field_id;
  if v_org is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  perform public.assert_org_admin(v_org);
  update public.field_definitions set name = p_name where id = p_field_id;
end;
$$;

create function public.set_field_archived(p_field_id uuid, p_archived boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
begin
  select org_id into v_org from public.field_definitions where id = p_field_id;
  if v_org is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  perform public.assert_org_admin(v_org);
  update public.field_definitions set archived = coalesce(p_archived, false) where id = p_field_id;
end;
$$;

create function public.upsert_field_option(
  p_id uuid,
  p_field_id uuid,
  p_label text,
  p_archived boolean default false
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_field public.field_definitions;
  v_existing public.field_options;
begin
  select * into v_field from public.field_definitions where id = p_field_id;
  if not found then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  perform public.assert_org_admin(v_field.org_id);
  if v_field.type not in ('select', 'multi_select') then
    raise exception 'invalid_options' using errcode = '22023';
  end if;
  select * into v_existing from public.field_options where id = p_id;
  if found then
    if v_existing.field_id <> p_field_id then
      raise exception 'forbidden' using errcode = '42501';
    end if;
    update public.field_options
    set label = p_label, archived = coalesce(p_archived, false)
    where id = p_id;
  else
    insert into public.field_options (id, field_id, org_id, label, archived, position)
    values (
      p_id, p_field_id, v_field.org_id, p_label, coalesce(p_archived, false),
      coalesce((select max(o.position) + 1 from public.field_options o where o.field_id = p_field_id), 0)
    );
  end if;
  return p_id;
end;
$$;

create function public.create_field_group(p_id uuid, p_org_id uuid, p_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing public.field_groups;
begin
  perform public.assert_org_admin(p_org_id);
  select * into v_existing from public.field_groups where id = p_id;
  if found then
    if v_existing.org_id <> p_org_id then
      raise exception 'forbidden' using errcode = '42501';
    end if;
    return p_id;
  end if;
  insert into public.field_groups (id, org_id, name) values (p_id, p_org_id, p_name);
  return p_id;
end;
$$;

create function public.update_field_group(p_group_id uuid, p_name text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
begin
  select org_id into v_org from public.field_groups where id = p_group_id;
  if v_org is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  perform public.assert_org_admin(v_org);
  update public.field_groups set name = p_name where id = p_group_id;
end;
$$;

create function public.set_field_group_members(p_group_id uuid, p_field_ids uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
begin
  select org_id into v_org from public.field_groups where id = p_group_id;
  if v_org is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  perform public.assert_org_admin(v_org);
  p_field_ids := coalesce(p_field_ids, '{}');
  if exists (
    select 1 from unnest(p_field_ids) f(id)
    where not exists (
      select 1 from public.field_definitions d where d.id = f.id and d.org_id = v_org
    )
  ) then
    raise exception 'unknown_field' using errcode = '22023';
  end if;
  delete from public.field_group_members
  where group_id = p_group_id and field_id <> all (p_field_ids);
  insert into public.field_group_members (group_id, field_id, org_id)
  select p_group_id, f.id, v_org from unnest(p_field_ids) f(id)
  on conflict do nothing;
end;
$$;

create function public.delete_field_group(p_group_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
begin
  select org_id into v_org from public.field_groups where id = p_group_id;
  if v_org is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  perform public.assert_org_admin(v_org);
  delete from public.field_groups where id = p_group_id;
end;
$$;

create function public.create_level(p_id uuid, p_org_id uuid, p_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing public.levels;
begin
  perform public.assert_org_admin(p_org_id);
  select * into v_existing from public.levels where id = p_id;
  if found then
    if v_existing.org_id <> p_org_id then
      raise exception 'forbidden' using errcode = '42501';
    end if;
    return p_id;
  end if;
  insert into public.levels (id, org_id, name, position)
  values (
    p_id, p_org_id, p_name,
    coalesce((select max(l.position) + 1 from public.levels l where l.org_id = p_org_id), 0)
  );
  return p_id;
end;
$$;

create function public.update_level(p_level_id uuid, p_name text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
begin
  select org_id into v_org from public.levels where id = p_level_id;
  if v_org is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  perform public.assert_org_admin(v_org);
  update public.levels set name = p_name where id = p_level_id;
end;
$$;

create function public.reorder_levels(p_org_id uuid, p_level_ids uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.assert_org_admin(p_org_id);
  p_level_ids := coalesce(p_level_ids, '{}');
  if cardinality(p_level_ids) <> (select count(*) from public.levels where org_id = p_org_id)
     or exists (
       select 1 from unnest(p_level_ids) l(id)
       where not exists (select 1 from public.levels v where v.id = l.id and v.org_id = p_org_id)
     )
     or (select count(distinct id) from unnest(p_level_ids) l(id)) <> cardinality(p_level_ids) then
    raise exception 'invalid_order' using errcode = '22023';
  end if;
  update public.levels l
  set position = o.ord - 1
  from unnest(p_level_ids) with ordinality o(id, ord)
  where l.id = o.id;
end;
$$;

-- An in-use level needs p_move_to (another level in the same org) or p_clear.
create function public.delete_level(p_level_id uuid, p_move_to uuid default null, p_clear boolean default false)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
begin
  select org_id into v_org from public.levels where id = p_level_id for update;
  if v_org is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  perform public.assert_org_admin(v_org);
  if p_move_to is not null then
    if p_move_to = p_level_id
       or not exists (select 1 from public.levels where id = p_move_to and org_id = v_org) then
      raise exception 'invalid_target_level' using errcode = '22023';
    end if;
  end if;
  if public.level_contact_count(p_level_id) > 0 then
    if p_move_to is null and not coalesce(p_clear, false) then
      raise exception 'level_in_use' using errcode = '23503';
    end if;
    perform public.level_move_contacts(p_level_id, p_move_to);
  end if;
  delete from public.levels where id = p_level_id;
end;
$$;

revoke execute on function
  public.assert_org_admin(uuid),
  public.level_contact_count(uuid),
  public.level_move_contacts(uuid, uuid),
  public.create_field(uuid, uuid, text, public.field_type, jsonb),
  public.update_field(uuid, text),
  public.set_field_archived(uuid, boolean),
  public.upsert_field_option(uuid, uuid, text, boolean),
  public.create_field_group(uuid, uuid, text),
  public.update_field_group(uuid, text),
  public.set_field_group_members(uuid, uuid[]),
  public.delete_field_group(uuid),
  public.create_level(uuid, uuid, text),
  public.update_level(uuid, text),
  public.reorder_levels(uuid, uuid[]),
  public.delete_level(uuid, uuid, boolean)
  from public, anon, authenticated;
grant execute on function
  public.create_field(uuid, uuid, text, public.field_type, jsonb),
  public.update_field(uuid, text),
  public.set_field_archived(uuid, boolean),
  public.upsert_field_option(uuid, uuid, text, boolean),
  public.create_field_group(uuid, uuid, text),
  public.update_field_group(uuid, text),
  public.set_field_group_members(uuid, uuid[]),
  public.delete_field_group(uuid),
  public.create_level(uuid, uuid, text),
  public.update_level(uuid, text),
  public.reorder_levels(uuid, uuid[]),
  public.delete_level(uuid, uuid, boolean)
  to authenticated;
