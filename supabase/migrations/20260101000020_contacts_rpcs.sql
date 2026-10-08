create function public.assert_contact_editable(p_contact_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.contacts;
begin
  select * into v_c from public.contacts where id = p_contact_id for update;
  if not found or not public.can_edit_contact(p_contact_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_c.archived then
    raise exception 'contact_archived' using errcode = '22023';
  end if;
  return v_c.org_id;
end;
$$;

create function public.contact_apply_phones(p_contact_id uuid, p_org_id uuid, p_items jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item jsonb;
  v_pos integer := 0;
  v_ids uuid[] := '{}';
  v_id uuid;
begin
  p_items := coalesce(p_items, '[]'::jsonb);
  if jsonb_typeof(p_items) <> 'array' then
    raise exception 'invalid_phones' using errcode = '22023';
  end if;
  for v_item in select * from jsonb_array_elements(p_items) loop
    v_id := (v_item ->> 'id')::uuid;
    if exists (select 1 from public.contact_phones where id = v_id and contact_id <> p_contact_id) then
      raise exception 'forbidden' using errcode = '42501';
    end if;
    insert into public.contact_phones (id, contact_id, org_id, value, label, position)
    values (v_id, p_contact_id, p_org_id, v_item ->> 'value', coalesce(v_item ->> 'label', ''), v_pos)
    on conflict (id) do update set value = excluded.value, label = excluded.label, position = excluded.position;
    v_ids := v_ids || v_id;
    v_pos := v_pos + 1;
  end loop;
  delete from public.contact_phones where contact_id = p_contact_id and id <> all (v_ids);
end;
$$;

create function public.contact_apply_emails(p_contact_id uuid, p_org_id uuid, p_items jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item jsonb;
  v_pos integer := 0;
  v_ids uuid[] := '{}';
  v_id uuid;
begin
  p_items := coalesce(p_items, '[]'::jsonb);
  if jsonb_typeof(p_items) <> 'array' then
    raise exception 'invalid_emails' using errcode = '22023';
  end if;
  for v_item in select * from jsonb_array_elements(p_items) loop
    v_id := (v_item ->> 'id')::uuid;
    if exists (select 1 from public.contact_emails where id = v_id and contact_id <> p_contact_id) then
      raise exception 'forbidden' using errcode = '42501';
    end if;
    insert into public.contact_emails (id, contact_id, org_id, value, label, position)
    values (v_id, p_contact_id, p_org_id, v_item ->> 'value', coalesce(v_item ->> 'label', ''), v_pos)
    on conflict (id) do update set value = excluded.value, label = excluded.label, position = excluded.position;
    v_ids := v_ids || v_id;
    v_pos := v_pos + 1;
  end loop;
  delete from public.contact_emails where contact_id = p_contact_id and id <> all (v_ids);
end;
$$;

create function public.contact_apply_tags(p_contact_id uuid, p_org_id uuid, p_tags text[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tags text[];
begin
  select coalesce(array_agg(distinct btrim(t)), '{}') into v_tags
  from unnest(coalesce(p_tags, '{}')) t where length(btrim(t)) > 0;
  delete from public.contact_tags where contact_id = p_contact_id and tag <> all (v_tags);
  insert into public.contact_tags (contact_id, org_id, tag)
  select p_contact_id, p_org_id, t from unnest(v_tags) t
  on conflict do nothing;
end;
$$;

create function public.contact_apply_field(p_contact_id uuid, p_org_id uuid, p_field_id uuid, p_value jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_f public.field_definitions;
  v_opt jsonb;
begin
  select * into v_f from public.field_definitions where id = p_field_id and org_id = p_org_id;
  if not found then
    raise exception 'invalid_field' using errcode = '22023';
  end if;
  if p_value is null or p_value = 'null'::jsonb then
    delete from public.contact_field_values where contact_id = p_contact_id and field_id = p_field_id;
    return;
  end if;
  if v_f.archived then
    raise exception 'field_archived' using errcode = '22023';
  end if;
  if v_f.type = 'number' and jsonb_typeof(p_value) <> 'number' then
    raise exception 'invalid_value' using errcode = '22023';
  elsif v_f.type = 'boolean' and jsonb_typeof(p_value) <> 'boolean' then
    raise exception 'invalid_value' using errcode = '22023';
  elsif v_f.type in ('text', 'date', 'phone', 'email', 'url') and jsonb_typeof(p_value) <> 'string' then
    raise exception 'invalid_value' using errcode = '22023';
  elsif v_f.type = 'date' and (p_value #>> '{}') !~ '^\d{4}-\d{2}-\d{2}$' then
    raise exception 'invalid_value' using errcode = '22023';
  elsif v_f.type = 'select' then
    if jsonb_typeof(p_value) <> 'string' or not exists (
      select 1 from public.field_options o
      where o.field_id = p_field_id and not o.archived and o.id::text = p_value #>> '{}'
    ) then
      raise exception 'invalid_value' using errcode = '22023';
    end if;
  elsif v_f.type = 'multi_select' then
    if jsonb_typeof(p_value) <> 'array' then
      raise exception 'invalid_value' using errcode = '22023';
    end if;
    for v_opt in select * from jsonb_array_elements(p_value) loop
      if jsonb_typeof(v_opt) <> 'string' or not exists (
        select 1 from public.field_options o
        where o.field_id = p_field_id and not o.archived and o.id::text = v_opt #>> '{}'
      ) then
        raise exception 'invalid_value' using errcode = '22023';
      end if;
    end loop;
  end if;
  insert into public.contact_field_values (contact_id, field_id, org_id, value)
  values (p_contact_id, p_field_id, p_org_id, p_value)
  on conflict (contact_id, field_id) do update set value = excluded.value, updated_at = now();
end;
$$;

create function public.create_contact(
  p_id uuid,
  p_pool_id uuid,
  p_full_name text,
  p_address text default '',
  p_source public.contact_source default 'manual',
  p_source_ref text default null,
  p_level_id uuid default null,
  p_phones jsonb default '[]',
  p_emails jsonb default '[]',
  p_tags text[] default '{}',
  p_fields jsonb default '[]'
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pool public.pools;
  v_existing public.contacts;
  v_item jsonb;
begin
  select * into v_pool from public.pools where id = p_pool_id;
  if not found or coalesce(public.pool_role(p_pool_id) in ('editor', 'admin'), false) is not true then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into v_existing from public.contacts where id = p_id;
  if found then
    if v_existing.org_id <> v_pool.org_id or not public.can_edit_contact(p_id) then
      raise exception 'forbidden' using errcode = '42501';
    end if;
    return p_id;
  end if;
  if v_pool.archived then
    raise exception 'pool_archived' using errcode = '22023';
  end if;
  if p_level_id is not null and not exists (
    select 1 from public.levels l where l.id = p_level_id and l.org_id = v_pool.org_id
  ) then
    raise exception 'invalid_level' using errcode = '22023';
  end if;
  if jsonb_typeof(coalesce(p_fields, '[]'::jsonb)) <> 'array' then
    raise exception 'invalid_fields' using errcode = '22023';
  end if;
  insert into public.contacts (id, org_id, full_name, address, level_id, source, source_ref, created_by)
  values (
    p_id, v_pool.org_id, p_full_name, coalesce(p_address, ''), p_level_id,
    coalesce(p_source, 'manual'), p_source_ref, auth.uid()
  );
  insert into public.contact_pools (contact_id, pool_id, org_id, added_by)
  values (p_id, p_pool_id, v_pool.org_id, auth.uid());
  perform public.contact_apply_phones(p_id, v_pool.org_id, p_phones);
  perform public.contact_apply_emails(p_id, v_pool.org_id, p_emails);
  perform public.contact_apply_tags(p_id, v_pool.org_id, p_tags);
  for v_item in select * from jsonb_array_elements(coalesce(p_fields, '[]'::jsonb)) loop
    perform public.contact_apply_field(p_id, v_pool.org_id, (v_item ->> 'field_id')::uuid, v_item -> 'value');
  end loop;
  return p_id;
end;
$$;

create function public.update_contact(
  p_contact_id uuid,
  p_full_name text default null,
  p_address text default null,
  p_source_ref text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.assert_contact_editable(p_contact_id);
  update public.contacts
  set full_name = coalesce(p_full_name, full_name),
      address = coalesce(p_address, address),
      source_ref = coalesce(p_source_ref, source_ref),
      updated_at = now()
  where id = p_contact_id;
end;
$$;

create function public.set_contact_level(p_contact_id uuid, p_level_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
begin
  v_org := public.assert_contact_editable(p_contact_id);
  if p_level_id is not null and not exists (
    select 1 from public.levels l where l.id = p_level_id and l.org_id = v_org
  ) then
    raise exception 'invalid_level' using errcode = '22023';
  end if;
  update public.contacts set level_id = p_level_id, updated_at = now() where id = p_contact_id;
end;
$$;

create function public.set_contact_phones(p_contact_id uuid, p_phones jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
begin
  v_org := public.assert_contact_editable(p_contact_id);
  perform public.contact_apply_phones(p_contact_id, v_org, p_phones);
  update public.contacts set updated_at = now() where id = p_contact_id;
end;
$$;

create function public.set_contact_emails(p_contact_id uuid, p_emails jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
begin
  v_org := public.assert_contact_editable(p_contact_id);
  perform public.contact_apply_emails(p_contact_id, v_org, p_emails);
  update public.contacts set updated_at = now() where id = p_contact_id;
end;
$$;

create function public.set_contact_tags(p_contact_id uuid, p_tags text[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
begin
  v_org := public.assert_contact_editable(p_contact_id);
  perform public.contact_apply_tags(p_contact_id, v_org, p_tags);
  update public.contacts set updated_at = now() where id = p_contact_id;
end;
$$;

create function public.set_contact_field_value(p_contact_id uuid, p_field_id uuid, p_value jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
begin
  v_org := public.assert_contact_editable(p_contact_id);
  perform public.contact_apply_field(p_contact_id, v_org, p_field_id, p_value);
  update public.contacts set updated_at = now() where id = p_contact_id;
end;
$$;

create function public.add_contact_to_pool(p_contact_id uuid, p_pool_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
  v_pool public.pools;
begin
  v_org := public.assert_contact_editable(p_contact_id);
  select * into v_pool from public.pools where id = p_pool_id;
  if not found or v_pool.org_id <> v_org
     or coalesce(public.pool_role(p_pool_id) in ('editor', 'admin'), false) is not true then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if exists (select 1 from public.contact_pools where contact_id = p_contact_id and pool_id = p_pool_id) then
    return;
  end if;
  if v_pool.archived then
    raise exception 'pool_archived' using errcode = '22023';
  end if;
  insert into public.contact_pools (contact_id, pool_id, org_id, added_by)
  values (p_contact_id, p_pool_id, v_org, auth.uid());
  update public.contacts set updated_at = now() where id = p_contact_id;
end;
$$;

create function public.remove_contact_from_pool(p_contact_id uuid, p_pool_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.assert_contact_editable(p_contact_id);
  if coalesce(public.pool_role(p_pool_id) in ('editor', 'admin'), false) is not true then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if not exists (select 1 from public.contact_pools where contact_id = p_contact_id and pool_id = p_pool_id) then
    return;
  end if;
  if (select count(*) from public.contact_pools where contact_id = p_contact_id) <= 1 then
    raise exception 'last_pool' using errcode = '23514';
  end if;
  delete from public.contact_pools where contact_id = p_contact_id and pool_id = p_pool_id;
  update public.contacts set updated_at = now() where id = p_contact_id;
end;
$$;

create function public.set_contact_archived(p_contact_id uuid, p_archived boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.contacts;
begin
  select * into v_c from public.contacts where id = p_contact_id for update;
  if not found or not public.can_edit_contact(p_contact_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  update public.contacts
  set archived = coalesce(p_archived, false),
      archived_at = case when coalesce(p_archived, false) then coalesce(v_c.archived_at, now()) else null end,
      updated_at = now()
  where id = p_contact_id;
end;
$$;

create or replace function public.level_contact_count(p_level_id uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select count(*) from public.contacts where level_id = p_level_id;
$$;

create or replace function public.level_move_contacts(p_level_id uuid, p_move_to uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.contacts set level_id = p_move_to, updated_at = now() where level_id = p_level_id;
$$;

revoke execute on function
  public.assert_contact_editable(uuid),
  public.contact_apply_phones(uuid, uuid, jsonb),
  public.contact_apply_emails(uuid, uuid, jsonb),
  public.contact_apply_tags(uuid, uuid, text[]),
  public.contact_apply_field(uuid, uuid, uuid, jsonb),
  public.create_contact(uuid, uuid, text, text, public.contact_source, text, uuid, jsonb, jsonb, text[], jsonb),
  public.update_contact(uuid, text, text, text),
  public.set_contact_level(uuid, uuid),
  public.set_contact_phones(uuid, jsonb),
  public.set_contact_emails(uuid, jsonb),
  public.set_contact_tags(uuid, text[]),
  public.set_contact_field_value(uuid, uuid, jsonb),
  public.add_contact_to_pool(uuid, uuid),
  public.remove_contact_from_pool(uuid, uuid),
  public.set_contact_archived(uuid, boolean)
  from public, anon, authenticated;
grant execute on function
  public.create_contact(uuid, uuid, text, text, public.contact_source, text, uuid, jsonb, jsonb, text[], jsonb),
  public.update_contact(uuid, text, text, text),
  public.set_contact_level(uuid, uuid),
  public.set_contact_phones(uuid, jsonb),
  public.set_contact_emails(uuid, jsonb),
  public.set_contact_tags(uuid, text[]),
  public.set_contact_field_value(uuid, uuid, jsonb),
  public.add_contact_to_pool(uuid, uuid),
  public.remove_contact_from_pool(uuid, uuid),
  public.set_contact_archived(uuid, boolean)
  to authenticated;
