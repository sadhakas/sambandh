-- SPEC v3 §6.1, §6.3: a call is logged the moment it is started, so the outcome is optional, and
-- the entry records its channel (phone or WhatsApp).
alter table public.timeline_entries drop constraint timeline_call_shape;
alter table public.timeline_entries add column call_channel text
  check (call_channel in ('phone', 'whatsapp'));
alter table public.timeline_entries add constraint timeline_call_shape check (
  (kind = 'call' and author_id is not null and event_type is null and call_channel is not null)
  or (kind <> 'call' and call_channel is null)
) not valid;
update public.timeline_entries set call_channel = 'phone' where kind = 'call';
alter table public.timeline_entries validate constraint timeline_call_shape;

drop function public.timeline_add_entry(uuid, uuid, public.timeline_kind, text, public.call_outcome, timestamptz);

create function public.timeline_add_entry(
  p_id uuid,
  p_contact_id uuid,
  p_kind public.timeline_kind,
  p_body text,
  p_outcome public.call_outcome,
  p_occurred_at timestamptz,
  p_channel text default null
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
  insert into public.timeline_entries
    (id, org_id, contact_id, kind, body, call_outcome, call_channel, author_id, occurred_at)
  values
    (p_id, v_c.org_id, p_contact_id, p_kind, coalesce(p_body, ''), p_outcome, p_channel, auth.uid(),
     coalesce(p_occurred_at, now()));
  return p_id;
end;
$$;

drop function public.log_call(uuid, uuid, public.call_outcome, text, timestamptz);

create function public.log_call(
  p_id uuid,
  p_contact_id uuid,
  p_outcome public.call_outcome default null,
  p_body text default '',
  p_occurred_at timestamptz default null,
  p_channel text default 'phone'
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(p_channel, 'phone') not in ('phone', 'whatsapp') then
    raise exception 'invalid_channel' using errcode = '22023';
  end if;
  return public.timeline_add_entry(p_id, p_contact_id, 'call', p_body, p_outcome, p_occurred_at, coalesce(p_channel, 'phone'));
end;
$$;

revoke execute on function
  public.timeline_add_entry(uuid, uuid, public.timeline_kind, text, public.call_outcome, timestamptz, text)
  from public, anon, authenticated;
revoke execute on function public.log_call(uuid, uuid, public.call_outcome, text, timestamptz, text) from public, anon;
grant execute on function public.log_call(uuid, uuid, public.call_outcome, text, timestamptz, text) to authenticated;
