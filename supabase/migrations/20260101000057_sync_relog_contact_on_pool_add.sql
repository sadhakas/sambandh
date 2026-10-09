-- A contact added to another pool becomes visible to that pool's readers, but its rows were
-- logged before their cursors (T19: no backfill). Re-log pointers to the contact and every
-- child row, so the next pull of any new reader delivers the whole contact. Skipped when the
-- contact was created in the same transaction (its rows are being logged anyway).
create function public.sync_relog_contact()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_contact public.contacts;
  v_pools uuid[];
begin
  select * into v_contact from public.contacts where id = new.contact_id;
  if not found or v_contact.created_at = now() then
    return new;
  end if;
  select coalesce(array_agg(pool_id), '{}') into v_pools from public.contact_pools where contact_id = new.contact_id;

  insert into public.sync_changes (org_id, entity, entity_key, contact_id, pool_ids)
  select v_contact.org_id, e, k, new.contact_id, v_pools
  from (
    select 'contacts', jsonb_build_array(v_contact.id::text)
    union all
    select 'contact_pools', jsonb_build_array(contact_id::text, pool_id::text)
      from public.contact_pools where contact_id = new.contact_id and pool_id <> new.pool_id
    union all
    select 'contact_phones', jsonb_build_array(id::text) from public.contact_phones where contact_id = new.contact_id
    union all
    select 'contact_emails', jsonb_build_array(id::text) from public.contact_emails where contact_id = new.contact_id
    union all
    select 'contact_tags', jsonb_build_array(contact_id::text, tag) from public.contact_tags where contact_id = new.contact_id
    union all
    select 'contact_field_values', jsonb_build_array(contact_id::text, field_id::text)
      from public.contact_field_values where contact_id = new.contact_id
    union all
    select 'timeline_entries', jsonb_build_array(id::text)
      from public.timeline_entries where contact_id = new.contact_id and deleted_at is null
    union all
    select 'reminders', jsonb_build_array(id::text) from public.reminders where contact_id = new.contact_id
  ) as rows (e, k);
  return new;
end;
$$;

revoke execute on function public.sync_relog_contact() from public, anon, authenticated;

create trigger sync_relog_contact after insert on public.contact_pools
  for each row execute function public.sync_relog_contact();
