-- Storage removes the blob only for rows it deletes itself, so purge must leave the
-- storage.objects row for the drain job's API delete. Policies already deny access once the contact is gone.
create or replace function public.purge_contact(p_contact_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.contacts;
begin
  select * into v_c from public.contacts where id = p_contact_id for update;
  if not found or coalesce(public.org_role(v_c.org_id) = 'owner', false) is not true then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if not v_c.archived then
    raise exception 'contact_not_archived' using errcode = '22023';
  end if;
  insert into public.storage_purge_queue (bucket_id, name)
  select o.bucket_id, o.name
  from storage.objects o
  where o.bucket_id = 'contact-photos' and o.name like v_c.org_id::text || '/' || p_contact_id::text || '/%'
  on conflict do nothing;
  delete from public.contacts where id = p_contact_id;
  insert into public.purge_audit (org_id, contact_id, purged_by)
  values (v_c.org_id, p_contact_id, auth.uid());
end;
$$;
