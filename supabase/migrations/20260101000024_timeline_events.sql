create function public.timeline_record_event(
  p_contact_id uuid,
  p_event_type text,
  p_data jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
begin
  select org_id into v_org from public.contacts where id = p_contact_id;
  if v_org is null then
    return;
  end if;
  insert into public.timeline_entries (id, org_id, contact_id, kind, event_type, data, author_id, bulk_operation_id)
  values (
    gen_random_uuid(), v_org, p_contact_id, 'event', p_event_type, coalesce(p_data, '{}'::jsonb), auth.uid(),
    nullif(current_setting('app.bulk_operation_id', true), '')::uuid
  );
end;
$$;

create function public.timeline_on_contact_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.source = 'imported' then
    perform public.timeline_record_event(new.id, 'imported', jsonb_build_object('source_ref', new.source_ref));
  end if;
  return new;
end;
$$;

create function public.timeline_on_contact_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.level_id is distinct from old.level_id then
    perform public.timeline_record_event(new.id, 'level_changed', jsonb_build_object(
      'from_id', old.level_id,
      'to_id', new.level_id,
      'from_name', (select name from public.levels where id = old.level_id),
      'to_name', (select name from public.levels where id = new.level_id)
    ));
  end if;
  if new.archived is distinct from old.archived then
    perform public.timeline_record_event(new.id, case when new.archived then 'archived' else 'restored' end, '{}'::jsonb);
  end if;
  return new;
end;
$$;

create function public.timeline_on_contact_pool()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_contact uuid := case when tg_op = 'DELETE' then old.contact_id else new.contact_id end;
  v_pool uuid := case when tg_op = 'DELETE' then old.pool_id else new.pool_id end;
begin
  if tg_op = 'INSERT' and exists (select 1 from public.contacts where id = v_contact and created_at >= now()) then
    return new;
  end if;
  perform public.timeline_record_event(
    v_contact,
    case when tg_op = 'DELETE' then 'pool_removed' else 'pool_added' end,
    jsonb_build_object('pool_id', v_pool, 'pool_name', (select name from public.pools where id = v_pool))
  );
  return null;
end;
$$;

create function public.timeline_on_field_value()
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

create trigger timeline_contact_insert after insert on public.contacts
  for each row execute function public.timeline_on_contact_insert();
create trigger timeline_contact_update after update on public.contacts
  for each row execute function public.timeline_on_contact_update();
create trigger timeline_contact_pool after insert or delete on public.contact_pools
  for each row execute function public.timeline_on_contact_pool();
create trigger timeline_field_value after insert or update or delete on public.contact_field_values
  for each row execute function public.timeline_on_field_value();

revoke execute on function
  public.timeline_record_event(uuid, text, jsonb),
  public.timeline_on_contact_insert(),
  public.timeline_on_contact_update(),
  public.timeline_on_contact_pool(),
  public.timeline_on_field_value()
  from public, anon, authenticated;

do $$
declare
  v_def text := pg_get_functiondef('public.import_contacts(uuid, uuid, jsonb, boolean)'::regprocedure);
begin
  v_def := replace(
    v_def,
    E'begin\n  select * into v_pool from public.pools where id = p_pool_id;',
    E'begin\n  perform set_config(''app.bulk_operation_id'', p_batch_id::text, true);\n  select * into v_pool from public.pools where id = p_pool_id;'
  );
  if position('app.bulk_operation_id' in v_def) = 0 then
    raise exception 'import_contacts rewrite failed';
  end if;
  execute v_def;
end;
$$;
