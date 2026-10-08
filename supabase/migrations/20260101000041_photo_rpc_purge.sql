create table public.storage_purge_queue (
  bucket_id text not null,
  name text not null,
  queued_at timestamptz not null default now(),
  primary key (bucket_id, name)
);
alter table public.storage_purge_queue enable row level security;
revoke all on public.storage_purge_queue from anon, authenticated;

create function public.set_contact_photo(p_contact_id uuid, p_path text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
begin
  v_org := public.assert_contact_editable(p_contact_id);
  if p_path is not null and (
    public.photo_path_contact(p_path) is distinct from p_contact_id
    or not exists (select 1 from storage.objects o where o.bucket_id = 'contact-photos' and o.name = p_path)
  ) then
    raise exception 'invalid_photo_path' using errcode = '22023';
  end if;
  update public.contacts set photo_path = p_path, updated_at = now() where id = p_contact_id;
end;
$$;

revoke execute on function public.set_contact_photo(uuid, text) from public, anon;
grant execute on function public.set_contact_photo(uuid, text) to authenticated;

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
  perform set_config('storage.allow_delete_query', 'true', true);
  with gone as (
    delete from storage.objects o
    where o.bucket_id = 'contact-photos' and o.name like v_c.org_id::text || '/' || p_contact_id::text || '/%'
    returning o.bucket_id, o.name
  )
  insert into public.storage_purge_queue (bucket_id, name)
  select g.bucket_id, g.name from gone g
  on conflict do nothing;
  perform set_config('storage.allow_delete_query', 'false', true);
  delete from public.contacts where id = p_contact_id;
  insert into public.purge_audit (org_id, contact_id, purged_by)
  values (v_c.org_id, p_contact_id, auth.uid());
end;
$$;
