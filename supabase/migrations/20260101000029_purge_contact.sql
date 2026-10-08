create table public.purge_audit (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  contact_id uuid not null,
  purged_by uuid,
  purged_at timestamptz not null default now()
);
create index purge_audit_org_id_idx on public.purge_audit (org_id);

alter table public.purge_audit enable row level security;
revoke all on public.purge_audit from anon;
revoke insert, update, delete, truncate on public.purge_audit from authenticated;
create policy purge_audit_select on public.purge_audit
  for select to authenticated using (public.org_role(org_id) = 'owner');

create function public.purge_contact(p_contact_id uuid)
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
  delete from public.contacts where id = p_contact_id;
  insert into public.purge_audit (org_id, contact_id, purged_by)
  values (v_c.org_id, p_contact_id, auth.uid());
end;
$$;

revoke execute on function public.purge_contact(uuid) from public, anon;
grant execute on function public.purge_contact(uuid) to authenticated;
