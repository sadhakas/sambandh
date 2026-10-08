create function public.set_org_default_country(p_org_id uuid, p_country text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_iso text := upper(btrim(p_country));
begin
  perform public.assert_org_admin(p_org_id);
  if v_iso is not null and not exists (select 1 from public.country_calling_codes where iso = v_iso) then
    raise exception 'invalid_country' using errcode = '22023';
  end if;
  update public.orgs set default_country = v_iso where id = p_org_id;
end;
$$;

create table public.import_batches (
  id uuid primary key,
  org_id uuid not null references public.orgs (id) on delete cascade,
  pool_id uuid not null,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  result jsonb not null,
  foreign key (pool_id, org_id) references public.pools (id, org_id) on delete cascade
);

alter table public.import_batches enable row level security;
revoke all on public.import_batches from anon;
revoke insert, update, delete, truncate on public.import_batches from authenticated;
create policy import_batches_select on public.import_batches
  for select to authenticated using (created_by = auth.uid());

create function public.import_contacts(
  p_batch_id uuid,
  p_pool_id uuid,
  p_rows jsonb,
  p_add_existing boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pool public.pools;
  v_batch public.import_batches;
  v_country text;
  v_row jsonb;
  v_idx integer := 0;
  v_id uuid;
  v_name text;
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
         or jsonb_typeof(coalesce(v_row -> 'tags', '[]'::jsonb)) <> 'array' then
        raise exception 'invalid_row';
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
      where c.org_id = v_pool.org_id and (
        exists (select 1 from public.contact_phones p
                where p.contact_id = c.id and p.org_id = c.org_id and p.normalised = any (v_norm_phones))
        or exists (select 1 from public.contact_emails m
                   where m.contact_id = c.id and m.org_id = c.org_id and m.normalised = any (v_norm_emails))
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

      insert into public.contacts (id, org_id, full_name, address, source, source_ref, created_by)
      values (
        v_id, v_pool.org_id, v_name, coalesce(v_row ->> 'address', ''), 'imported',
        coalesce(v_row ->> 'source_ref', p_batch_id::text), auth.uid()
      );
      insert into public.contact_pools (contact_id, pool_id, org_id, added_by)
      values (v_id, p_pool_id, v_pool.org_id, auth.uid());
      perform public.contact_apply_phones(v_id, v_pool.org_id, v_row -> 'phones');
      perform public.contact_apply_emails(v_id, v_pool.org_id, v_row -> 'emails');
      perform public.contact_apply_tags(
        v_id, v_pool.org_id,
        coalesce((select array_agg(t) from jsonb_array_elements_text(coalesce(v_row -> 'tags', '[]'::jsonb)) t), '{}')
      );
      v_created := v_created + 1;
      v_report := v_report || jsonb_build_array(jsonb_build_object(
        'index', v_idx, 'id', v_id, 'status', 'created', 'reason', null,
        'matched_contact_id', null, 'added_to_pool', false));
    exception when others then
      v_invalid := v_invalid + 1;
      v_report := v_report || jsonb_build_array(jsonb_build_object(
        'index', v_idx, 'id', v_id, 'status', 'invalid', 'reason', 'invalid_row',
        'matched_contact_id', null, 'added_to_pool', false));
    end;
  end loop;

  v_result := jsonb_build_object(
    'batch_id', p_batch_id, 'created', v_created, 'skipped', v_skipped, 'invalid', v_invalid,
    'added_to_pool', v_added_count, 'rows', v_report);
  update public.import_batches set result = v_result where id = p_batch_id;
  return v_result;
end;
$$;

revoke execute on function
  public.set_org_default_country(uuid, text), public.import_contacts(uuid, uuid, jsonb, boolean)
  from public, anon, authenticated;
grant execute on function
  public.set_org_default_country(uuid, text), public.import_contacts(uuid, uuid, jsonb, boolean)
  to authenticated;
