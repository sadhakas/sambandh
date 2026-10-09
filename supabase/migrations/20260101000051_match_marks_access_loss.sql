-- Marks naming a contact the user can no longer read are removed at the access-loss event.
create or replace function public.sync_log_access_revoked(p_org_id uuid, p_user_id uuid, p_contact_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.sync_changes (org_id, entity, entity_key, contact_id)
  values (p_org_id, 'access_revoked', to_jsonb(array[p_user_id::text, p_contact_id::text]), p_contact_id);
  delete from public.match_marks
  where user_id = p_user_id and (contact_a = p_contact_id or contact_b = p_contact_id);
$$;

-- Leaving or being removed from an org revokes the whole org at once (no per-contact events).
create function public.match_marks_org_member_removed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.match_marks m
  where m.user_id = old.user_id
    and (m.contact_a in (select id from public.contacts where org_id = old.org_id)
      or m.contact_b in (select id from public.contacts where org_id = old.org_id));
  return old;
end;
$$;
create trigger match_marks_org_member_removed after delete on public.org_members
  for each row execute function public.match_marks_org_member_removed();

revoke execute on function public.match_marks_org_member_removed() from public, anon, authenticated;
