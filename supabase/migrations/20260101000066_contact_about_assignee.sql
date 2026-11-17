-- SPEC v3 §3.1: every contact has an about line and an assignee (by default its creator). The
-- assignee must be able to read the contact, and is cleared when that stops being true.
alter table public.contacts add column about text not null default '' check (length(about) <= 500);
alter table public.contacts add column assignee_id uuid;
create index contacts_assignee_idx on public.contacts (assignee_id) where assignee_id is not null;

update public.contacts c set assignee_id = c.created_by
where c.created_by is not null and public.user_can_read_contact(c.created_by, c.id);

-- Imports and any other insert without an assignee: the creator.
create function public.contacts_default_assignee()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.assignee_id := coalesce(new.assignee_id, new.created_by);
  return new;
end;
$$;

create trigger contacts_default_assignee before insert on public.contacts
  for each row execute function public.contacts_default_assignee();

create function public.timeline_on_contact_assignee()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.timeline_record_event(new.id, 'assignee_changed', jsonb_build_object(
    'from_id', old.assignee_id, 'to_id', new.assignee_id
  ));
  return null;
end;
$$;

create trigger contacts_assignee_event after update of assignee_id on public.contacts
  for each row when (old.assignee_id is distinct from new.assignee_id)
  execute function public.timeline_on_contact_assignee();

create function public.contacts_clear_lost_assignee()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_table_name = 'contact_pools' then
    update public.contacts c set assignee_id = null, updated_at = now()
    where c.id = old.contact_id and c.assignee_id is not null
      and not public.user_can_read_contact(c.assignee_id, c.id);
  elsif tg_table_name = 'pool_members' then
    update public.contacts c set assignee_id = null, updated_at = now()
    where c.assignee_id = old.user_id
      and c.org_id = (select p.org_id from public.pools p where p.id = old.pool_id)
      and not public.user_can_read_contact(old.user_id, c.id);
  elsif exists (select 1 from public.orgs o where o.id = old.org_id) then
    update public.contacts c set assignee_id = null, updated_at = now()
    where c.assignee_id = old.user_id and c.org_id = old.org_id
      and not public.user_can_read_contact(old.user_id, c.id);
  end if;
  return null;
end;
$$;

create trigger contact_pools_clear_assignee after delete on public.contact_pools
  for each row execute function public.contacts_clear_lost_assignee();
create trigger pool_members_clear_assignee after delete on public.pool_members
  for each row execute function public.contacts_clear_lost_assignee();
create trigger org_members_clear_assignee after delete or update of role on public.org_members
  for each row execute function public.contacts_clear_lost_assignee();

create function public.set_contact_assignee(p_contact_id uuid, p_assignee_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.assert_contact_editable(p_contact_id);
  if p_assignee_id is not null and not public.user_can_read_contact(p_assignee_id, p_contact_id) then
    raise exception 'invalid_assignee' using errcode = '22023';
  end if;
  update public.contacts set assignee_id = p_assignee_id, updated_at = now()
  where id = p_contact_id and assignee_id is distinct from p_assignee_id;
end;
$$;

drop function public.update_contact(uuid, text, text, text);

create function public.update_contact(
  p_contact_id uuid,
  p_full_name text default null,
  p_address text default null,
  p_source_ref text default null,
  p_about text default null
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
      about = coalesce(btrim(p_about), about),
      updated_at = now()
  where id = p_contact_id;
end;
$$;

create or replace function public.sync_mutation_function(p_type text)
returns text
language sql
immutable
set search_path = ''
as $$
  select t from unnest(array[
    'create_contact', 'update_contact', 'set_contact_level', 'set_contact_field_value',
    'add_contact_to_pool', 'remove_contact_from_pool', 'set_contact_archived', 'set_contact_assignee',
    'add_contact_phone', 'remove_contact_phone', 'add_contact_email', 'remove_contact_email',
    'add_contact_tag', 'remove_contact_tag',
    'add_note', 'log_call', 'edit_timeline_entry', 'change_timeline_time', 'delete_timeline_entry',
    'create_reminder', 'assign_reminder', 'set_reminder_done'
  ]) t where t = p_type;
$$;

revoke execute on function public.contacts_default_assignee(), public.timeline_on_contact_assignee(),
  public.contacts_clear_lost_assignee()
  from public, anon, authenticated;
revoke execute on function public.sync_mutation_function(text) from public, anon, authenticated;
revoke execute on function
  public.set_contact_assignee(uuid, uuid), public.update_contact(uuid, text, text, text, text)
  from public, anon;
grant execute on function
  public.set_contact_assignee(uuid, uuid), public.update_contact(uuid, text, text, text, text)
  to authenticated;
