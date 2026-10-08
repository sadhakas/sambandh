create function public.timeline_add_entry(
  p_id uuid,
  p_contact_id uuid,
  p_kind public.timeline_kind,
  p_body text,
  p_outcome public.call_outcome,
  p_occurred_at timestamptz
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.contacts;
  v_existing public.timeline_entries;
begin
  if auth.uid() is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into v_existing from public.timeline_entries where id = p_id;
  if found then
    if v_existing.author_id is distinct from auth.uid() or v_existing.contact_id <> p_contact_id
       or v_existing.kind <> p_kind or not public.can_read_contact(p_contact_id) then
      raise exception 'forbidden' using errcode = '42501';
    end if;
    return p_id;
  end if;
  select * into v_c from public.contacts where id = p_contact_id;
  if not found or not public.can_read_contact(p_contact_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_c.archived then
    raise exception 'contact_archived' using errcode = '22023';
  end if;
  if p_occurred_at is not null and p_occurred_at > now() + interval '1 day' then
    raise exception 'invalid_time' using errcode = '22023';
  end if;
  insert into public.timeline_entries (id, org_id, contact_id, kind, body, call_outcome, author_id, occurred_at)
  values (p_id, v_c.org_id, p_contact_id, p_kind, coalesce(p_body, ''), p_outcome, auth.uid(), coalesce(p_occurred_at, now()));
  return p_id;
end;
$$;

create function public.add_note(p_id uuid, p_contact_id uuid, p_body text, p_occurred_at timestamptz default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_body is null or length(btrim(p_body)) = 0 then
    raise exception 'empty_note' using errcode = '22023';
  end if;
  return public.timeline_add_entry(p_id, p_contact_id, 'note', p_body, null, p_occurred_at);
end;
$$;

create function public.log_call(
  p_id uuid,
  p_contact_id uuid,
  p_outcome public.call_outcome,
  p_body text default '',
  p_occurred_at timestamptz default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_outcome is null then
    raise exception 'invalid_outcome' using errcode = '22023';
  end if;
  return public.timeline_add_entry(p_id, p_contact_id, 'call', p_body, p_outcome, p_occurred_at);
end;
$$;

create function public.timeline_lock_own_entry(p_id uuid)
returns public.timeline_entries
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_e public.timeline_entries;
begin
  select * into v_e from public.timeline_entries where id = p_id and deleted_at is null for update;
  if not found or v_e.kind not in ('note', 'call') or v_e.author_id is distinct from auth.uid()
     or not public.can_read_contact(v_e.contact_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return v_e;
end;
$$;

create function public.edit_timeline_entry(p_id uuid, p_body text, p_outcome public.call_outcome default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_e public.timeline_entries;
begin
  v_e := public.timeline_lock_own_entry(p_id);
  if v_e.kind = 'note' and (p_body is null or length(btrim(p_body)) = 0) then
    raise exception 'empty_note' using errcode = '22023';
  end if;
  update public.timeline_entries
  set body = coalesce(p_body, body),
      call_outcome = case when kind = 'call' then coalesce(p_outcome, call_outcome) else null end,
      edited_at = now()
  where id = p_id;
end;
$$;

create function public.change_timeline_time(p_id uuid, p_occurred_at timestamptz)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.timeline_lock_own_entry(p_id);
  if p_occurred_at is null or p_occurred_at > now() + interval '1 day' then
    raise exception 'invalid_time' using errcode = '22023';
  end if;
  update public.timeline_entries set occurred_at = p_occurred_at, occurred_at_changed = true where id = p_id;
end;
$$;

create function public.delete_timeline_entry(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_e public.timeline_entries;
begin
  select * into v_e from public.timeline_entries where id = p_id for update;
  if not found or v_e.kind not in ('note', 'call') or not public.can_read_contact(v_e.contact_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_e.author_id is distinct from auth.uid() and not exists (
    select 1 from public.contact_pools cp
    where cp.contact_id = v_e.contact_id and public.pool_role(cp.pool_id) = 'admin'
  ) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_e.deleted_at is not null then
    return;
  end if;
  update public.timeline_entries set deleted_at = now(), deleted_by = auth.uid() where id = p_id;
end;
$$;

create function public.contact_last_contacted(p_contact_id uuid)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select max(t.occurred_at)
  from public.timeline_entries t
  where t.contact_id = p_contact_id and t.kind in ('note', 'call') and t.deleted_at is null
    and public.can_read_contact(p_contact_id);
$$;

revoke execute on function
  public.timeline_add_entry(uuid, uuid, public.timeline_kind, text, public.call_outcome, timestamptz),
  public.timeline_lock_own_entry(uuid),
  public.add_note(uuid, uuid, text, timestamptz),
  public.log_call(uuid, uuid, public.call_outcome, text, timestamptz),
  public.edit_timeline_entry(uuid, text, public.call_outcome),
  public.change_timeline_time(uuid, timestamptz),
  public.delete_timeline_entry(uuid),
  public.contact_last_contacted(uuid)
  from public, anon, authenticated;
grant execute on function
  public.add_note(uuid, uuid, text, timestamptz),
  public.log_call(uuid, uuid, public.call_outcome, text, timestamptz),
  public.edit_timeline_entry(uuid, text, public.call_outcome),
  public.change_timeline_time(uuid, timestamptz),
  public.delete_timeline_entry(uuid),
  public.contact_last_contacted(uuid)
  to authenticated;
