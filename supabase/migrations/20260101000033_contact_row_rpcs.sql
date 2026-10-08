create function public.add_contact_phone(p_id uuid, p_contact_id uuid, p_value text, p_label text default '')
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
begin
  v_org := public.assert_contact_editable(p_contact_id);
  if p_value is null or length(btrim(p_value)) = 0 then
    raise exception 'invalid_value' using errcode = '22023';
  end if;
  if exists (select 1 from public.contact_phones where id = p_id and contact_id <> p_contact_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  insert into public.contact_phones (id, contact_id, org_id, value, label, position)
  select p_id, p_contact_id, v_org, p_value, coalesce(p_label, ''), coalesce(max(position) + 1, 0)
  from public.contact_phones where contact_id = p_contact_id
  on conflict (id) do nothing;
end;
$$;

create function public.remove_contact_phone(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_contact uuid;
begin
  select contact_id into v_contact from public.contact_phones where id = p_id;
  if not found then
    return;
  end if;
  perform public.assert_contact_editable(v_contact);
  delete from public.contact_phones where id = p_id;
end;
$$;

create function public.add_contact_email(p_id uuid, p_contact_id uuid, p_value text, p_label text default '')
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
begin
  v_org := public.assert_contact_editable(p_contact_id);
  if p_value is null or length(btrim(p_value)) = 0 then
    raise exception 'invalid_value' using errcode = '22023';
  end if;
  if exists (select 1 from public.contact_emails where id = p_id and contact_id <> p_contact_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  insert into public.contact_emails (id, contact_id, org_id, value, label, position)
  select p_id, p_contact_id, v_org, p_value, coalesce(p_label, ''), coalesce(max(position) + 1, 0)
  from public.contact_emails where contact_id = p_contact_id
  on conflict (id) do nothing;
end;
$$;

create function public.remove_contact_email(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_contact uuid;
begin
  select contact_id into v_contact from public.contact_emails where id = p_id;
  if not found then
    return;
  end if;
  perform public.assert_contact_editable(v_contact);
  delete from public.contact_emails where id = p_id;
end;
$$;

create function public.add_contact_tag(p_contact_id uuid, p_tag text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
begin
  v_org := public.assert_contact_editable(p_contact_id);
  if p_tag is null or length(btrim(p_tag)) = 0 then
    raise exception 'invalid_value' using errcode = '22023';
  end if;
  insert into public.contact_tags (contact_id, org_id, tag) values (p_contact_id, v_org, btrim(p_tag))
  on conflict do nothing;
end;
$$;

create function public.remove_contact_tag(p_contact_id uuid, p_tag text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.assert_contact_editable(p_contact_id);
  delete from public.contact_tags where contact_id = p_contact_id and tag = btrim(p_tag);
end;
$$;

revoke execute on function
  public.add_contact_phone(uuid, uuid, text, text), public.remove_contact_phone(uuid),
  public.add_contact_email(uuid, uuid, text, text), public.remove_contact_email(uuid),
  public.add_contact_tag(uuid, text), public.remove_contact_tag(uuid, text)
  from public, anon;
grant execute on function
  public.add_contact_phone(uuid, uuid, text, text), public.remove_contact_phone(uuid),
  public.add_contact_email(uuid, uuid, text, text), public.remove_contact_email(uuid),
  public.add_contact_tag(uuid, text), public.remove_contact_tag(uuid, text)
  to authenticated;
