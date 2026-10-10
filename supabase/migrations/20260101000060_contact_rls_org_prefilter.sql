-- RLS performance on contact data: the select policies called can_read_contact for every row
-- of every org, so any table read cost grew with the whole database (an outsider's read of
-- contacts took seconds). Reading a contact already requires membership of its org (pool
-- roles join org_members), so the policies now first keep only rows of the caller's orgs,
-- evaluated once per query. Who can read what is unchanged.

create function public.my_org_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select m.org_id from public.org_members m where m.user_id = auth.uid();
$$;

revoke execute on function public.my_org_ids() from public, anon;
grant execute on function public.my_org_ids() to authenticated;

alter policy contacts_select on public.contacts
  using (org_id in (select public.my_org_ids()) and public.can_read_contact(id));
alter policy contact_pools_select on public.contact_pools
  using (org_id in (select public.my_org_ids()) and public.can_read_contact(contact_id));
alter policy contact_phones_select on public.contact_phones
  using (org_id in (select public.my_org_ids()) and public.can_read_contact(contact_id));
alter policy contact_emails_select on public.contact_emails
  using (org_id in (select public.my_org_ids()) and public.can_read_contact(contact_id));
alter policy contact_tags_select on public.contact_tags
  using (org_id in (select public.my_org_ids()) and public.can_read_contact(contact_id));
alter policy contact_field_values_select on public.contact_field_values
  using (org_id in (select public.my_org_ids()) and public.can_read_contact(contact_id));
alter policy timeline_entries_select on public.timeline_entries
  using (deleted_at is null and org_id in (select public.my_org_ids()) and public.can_read_contact(contact_id));
