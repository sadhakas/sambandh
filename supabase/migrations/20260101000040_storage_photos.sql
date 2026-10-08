insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('contact-photos', 'contact-photos', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- object name: <org_id>/<contact_id>/<uuid>; returns the contact id only when the path names an existing contact of that org
create function public.photo_path_contact(p_name text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select c.id
  from public.contacts c
  where p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and c.org_id = split_part(p_name, '/', 1)::uuid
    and c.id = split_part(p_name, '/', 2)::uuid;
$$;

create function public.can_read_photo(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(public.can_read_contact(public.photo_path_contact(p_name)), false);
$$;

create function public.can_write_photo(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    public.can_edit_contact(public.photo_path_contact(p_name))
      and not exists (
        select 1 from public.contacts c where c.id = public.photo_path_contact(p_name) and c.archived
      ),
    false
  );
$$;

revoke execute on function public.photo_path_contact(text), public.can_read_photo(text), public.can_write_photo(text) from public, anon;
grant execute on function public.photo_path_contact(text), public.can_read_photo(text), public.can_write_photo(text) to authenticated, service_role;

drop policy if exists contact_photos_select on storage.objects;
drop policy if exists contact_photos_insert on storage.objects;
drop policy if exists contact_photos_update on storage.objects;
drop policy if exists contact_photos_delete on storage.objects;

create policy contact_photos_select on storage.objects
  for select to authenticated
  using (bucket_id = 'contact-photos' and public.can_read_photo(name));
create policy contact_photos_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'contact-photos' and public.can_write_photo(name));
create policy contact_photos_update on storage.objects
  for update to authenticated
  using (bucket_id = 'contact-photos' and public.can_write_photo(name))
  with check (bucket_id = 'contact-photos' and public.can_write_photo(name));
create policy contact_photos_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'contact-photos' and public.can_write_photo(name));
