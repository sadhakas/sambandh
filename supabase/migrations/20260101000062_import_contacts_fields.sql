-- import_contacts rows may carry a level and custom field values (§5.3 column-to-field mapping):
-- row keys `level_id` (a level of the pool's org) and `fields` ([{field_id, value}], values checked
-- like any field edit). A row whose level or field value is refused is reported invalid with the
-- reason (invalid_level, invalid_field, invalid_value, field_archived) and creates nothing.
-- An imported contact gets its one collapsed `imported` event (§6.1), so the field values written
-- with it make no field_edited events.

create or replace function public.import_contacts(p_batch_id uuid, p_pool_id uuid, p_rows jsonb, p_add_existing boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_pool public.pools;
  v_batch public.import_batches;
  v_country text;
  v_row jsonb;
  v_idx integer := 0;
  v_id uuid;
  v_name text;
  v_level uuid;
  v_field jsonb;
  v_msg text;
  v_norm_phones text[];
  v_norm_emails text[];
  v_match uuid;
  v_match_archived boolean;
  v_added boolean;
  v_created integer := 0;
  v_skipped integer := 0;
  v_invalid integer := 0;
  v_added_count integer := 0;
  v_report jsonb := '[]'::jsonb;
  v_result jsonb;
begin
  perform set_config('app.bulk_operation_id', p_batch_id::text, true);
  select * into v_pool from public.pools where id = p_pool_id;
  if not found or coalesce(public.pool_role(p_pool_id) in ('editor', 'admin'), false) is not true then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into v_batch from public.import_batches where id = p_batch_id;
  if found then
    if v_batch.created_by <> auth.uid() or v_batch.pool_id <> p_pool_id then
      raise exception 'forbidden' using errcode = '42501';
    end if;
    return v_batch.result;
  end if;
  if v_pool.archived then
    raise exception 'pool_archived' using errcode = '22023';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'invalid_rows' using errcode = '22023';
  end if;
  if jsonb_array_length(p_rows) > 1000 then
    raise exception 'batch_too_large' using errcode = '22023';
  end if;
  insert into public.import_batches (id, org_id, pool_id, created_by, result)
  values (p_batch_id, v_pool.org_id, p_pool_id, auth.uid(), '{}'::jsonb);
  select default_country into v_country from public.orgs where id = v_pool.org_id;

  for v_row in select * from jsonb_array_elements(p_rows) loop
    v_idx := v_idx + 1;
    v_id := null;
    begin
      if jsonb_typeof(v_row) <> 'object' then
        raise exception 'invalid_row';
      end if;
      v_id := (v_row ->> 'id')::uuid;
      v_name := btrim(coalesce(v_row ->> 'full_name', ''));
      if v_id is null or v_name = '' then
        raise exception 'invalid_row';
      end if;
      if jsonb_typeof(coalesce(v_row -> 'phones', '[]'::jsonb)) <> 'array'
         or jsonb_typeof(coalesce(v_row -> 'emails', '[]'::jsonb)) <> 'array'
         or jsonb_typeof(coalesce(v_row -> 'tags', '[]'::jsonb)) <> 'array'
         or jsonb_typeof(coalesce(v_row -> 'fields', '[]'::jsonb)) <> 'array' then
        raise exception 'invalid_row';
      end if;
      v_level := nullif(v_row ->> 'level_id', '')::uuid;
      if v_level is not null and not exists (
        select 1 from public.levels where id = v_level and org_id = v_pool.org_id
      ) then
        raise exception 'invalid_level';
      end if;

      select coalesce(array_agg(n), '{}') into v_norm_phones from (
        select public.normalise_phone(e ->> 'value', v_country) n
        from jsonb_array_elements(coalesce(v_row -> 'phones', '[]'::jsonb)) e
      ) s where n is not null;
      select coalesce(array_agg(n), '{}') into v_norm_emails from (
        select public.normalise_email(e ->> 'value') n
        from jsonb_array_elements(coalesce(v_row -> 'emails', '[]'::jsonb)) e
      ) s where n is not null;

      select c.id, c.archived into v_match, v_match_archived
      from public.contacts c
      where c.org_id = v_pool.org_id and c.id in (
        select p.contact_id from public.contact_phones p
        where p.org_id = v_pool.org_id and p.normalised = any (v_norm_phones)
        union
        select m.contact_id from public.contact_emails m
        where m.org_id = v_pool.org_id and m.normalised = any (v_norm_emails)
      )
      order by c.created_at, c.id
      limit 1;

      if v_match is null and exists (select 1 from public.contacts where id = v_id) then
        v_skipped := v_skipped + 1;
        v_report := v_report || jsonb_build_array(jsonb_build_object(
          'index', v_idx, 'id', v_id, 'status', 'skipped', 'reason', 'duplicate',
          'matched_contact_id', null, 'added_to_pool', false));
        continue;
      end if;

      if v_match is not null then
        v_added := false;
        if coalesce(p_add_existing, false) and not v_match_archived
           and public.can_edit_contact(v_match)
           and not exists (select 1 from public.contact_pools where contact_id = v_match and pool_id = p_pool_id) then
          insert into public.contact_pools (contact_id, pool_id, org_id, added_by)
          values (v_match, p_pool_id, v_pool.org_id, auth.uid());
          update public.contacts set updated_at = now() where id = v_match;
          v_added := true;
          v_added_count := v_added_count + 1;
        end if;
        v_skipped := v_skipped + 1;
        v_report := v_report || jsonb_build_array(jsonb_build_object(
          'index', v_idx, 'id', v_id, 'status', 'skipped', 'reason', 'duplicate',
          'matched_contact_id', case when public.can_read_contact(v_match) then v_match else null end,
          'added_to_pool', v_added));
        continue;
      end if;

      insert into public.contacts (id, org_id, full_name, address, source, source_ref, level_id, created_by)
      values (
        v_id, v_pool.org_id, v_name, coalesce(v_row ->> 'address', ''), 'imported',
        coalesce(v_row ->> 'source_ref', p_batch_id::text), v_level, auth.uid()
      );
      insert into public.contact_pools (contact_id, pool_id, org_id, added_by)
      values (v_id, p_pool_id, v_pool.org_id, auth.uid());
      perform public.contact_apply_phones(v_id, v_pool.org_id, v_row -> 'phones');
      perform public.contact_apply_emails(v_id, v_pool.org_id, v_row -> 'emails');
      perform public.contact_apply_tags(
        v_id, v_pool.org_id,
        coalesce((select array_agg(t) from jsonb_array_elements_text(coalesce(v_row -> 'tags', '[]'::jsonb)) t), '{}')
      );
      for v_field in select * from jsonb_array_elements(coalesce(v_row -> 'fields', '[]'::jsonb)) loop
        if jsonb_typeof(v_field) <> 'object' then
          raise exception 'invalid_row';
        end if;
        perform public.contact_apply_field(v_id, v_pool.org_id, (v_field ->> 'field_id')::uuid, v_field -> 'value');
      end loop;
      v_created := v_created + 1;
      v_report := v_report || jsonb_build_array(jsonb_build_object(
        'index', v_idx, 'id', v_id, 'status', 'created', 'reason', null,
        'matched_contact_id', null, 'added_to_pool', false));
    exception when others then
      get stacked diagnostics v_msg = message_text;
      v_invalid := v_invalid + 1;
      v_report := v_report || jsonb_build_array(jsonb_build_object(
        'index', v_idx, 'id', v_id, 'status', 'invalid',
        'reason', case when v_msg in ('invalid_level', 'invalid_field', 'invalid_value', 'field_archived') then v_msg else 'invalid_row' end,
        'matched_contact_id', null, 'added_to_pool', false));
    end;
  end loop;

  v_result := jsonb_build_object(
    'batch_id', p_batch_id, 'created', v_created, 'skipped', v_skipped, 'invalid', v_invalid,
    'added_to_pool', v_added_count, 'rows', v_report);
  update public.import_batches set result = v_result where id = p_batch_id;
  return v_result;
end;
$function$;

create or replace function public.timeline_on_field_value()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_contact uuid := case when tg_op = 'DELETE' then old.contact_id else new.contact_id end;
  v_field uuid := case when tg_op = 'DELETE' then old.field_id else new.field_id end;
  v_old jsonb := case when tg_op = 'INSERT' then 'null'::jsonb else old.value end;
  v_new jsonb := case when tg_op = 'DELETE' then 'null'::jsonb else new.value end;
  v_bulk uuid := nullif(current_setting('app.bulk_operation_id', true), '')::uuid;
  v_entry public.timeline_entries;
begin
  if v_old = v_new or not exists (select 1 from public.contacts where id = v_contact) then
    return null;
  end if;
  -- Values written with an imported contact belong to its one `imported` event.
  if v_bulk is not null and exists (
    select 1 from public.contacts
    where id = v_contact and source = 'imported' and created_at >= now()
  ) then
    return null;
  end if;
  if v_bulk is null then
    select * into v_entry from public.timeline_entries
    where contact_id = v_contact and kind = 'event' and event_type = 'field_edited'
      and data ->> 'field_id' = v_field::text
      and author_id is not distinct from auth.uid()
      and bulk_operation_id is null and deleted_at is null
      and occurred_at > now() - interval '5 minutes'
    order by occurred_at desc, created_at desc
    limit 1
    for update;
    if found then
      if v_entry.data -> 'old' = v_new then
        delete from public.timeline_entries where id = v_entry.id;
      else
        update public.timeline_entries
        set data = jsonb_set(data, '{new}', v_new), occurred_at = now()
        where id = v_entry.id;
      end if;
      return null;
    end if;
  end if;
  perform public.timeline_record_event(v_contact, 'field_edited', jsonb_build_object(
    'field_id', v_field,
    'field_name', (select name from public.field_definitions where id = v_field),
    'old', v_old,
    'new', v_new
  ));
  return null;
end;
$$;
