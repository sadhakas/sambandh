create function public.set_match_mark(
  p_id uuid,
  p_kind public.match_mark_kind,
  p_contact_a uuid default null,
  p_contact_b uuid default null,
  p_value text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_a uuid;
  v_b uuid;
  v_value text;
  v_existing uuid;
begin
  if v_uid is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_id is null or p_kind is null then
    raise exception 'invalid_mark' using errcode = '22023';
  end if;
  if exists (select 1 from public.match_marks where id = p_id and user_id <> v_uid) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if p_kind = 'not_same_person' then
    if p_contact_a is null or p_contact_b is null or p_contact_a = p_contact_b or p_value is not null then
      raise exception 'invalid_mark' using errcode = '22023';
    end if;
    if not public.can_read_contact(p_contact_a) or not public.can_read_contact(p_contact_b) then
      raise exception 'not_found' using errcode = 'P0002';
    end if;
    v_a := least(p_contact_a, p_contact_b);
    v_b := greatest(p_contact_a, p_contact_b);
  else
    if p_contact_a is not null or p_contact_b is not null then
      raise exception 'invalid_mark' using errcode = '22023';
    end if;
    v_value := case when position('@' in coalesce(p_value, '')) > 0
      then public.normalise_email(p_value) else public.normalise_phone(p_value, null) end;
    if v_value is null then
      raise exception 'invalid_value' using errcode = '22023';
    end if;
  end if;

  select id into v_existing from public.match_marks
  where user_id = v_uid and kind = p_kind
    and ((p_kind = 'not_same_person' and contact_a = v_a and contact_b = v_b) or (p_kind = 'ignore_value' and value = v_value));
  if v_existing is not null then
    return v_existing;
  end if;

  insert into public.match_marks (id, user_id, kind, contact_a, contact_b, value)
  values (p_id, v_uid, p_kind, v_a, v_b, v_value)
  on conflict (id) do nothing;
  return p_id;
end;
$$;

create function public.clear_match_mark(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_id is null then
    raise exception 'invalid_mark' using errcode = '22023';
  end if;
  delete from public.match_marks where id = p_id and user_id = auth.uid();
end;
$$;

-- User-level stream (marks span orgs, so it has its own cursor, separate from the per-org sync_pull).
-- A mark naming a contact the caller cannot read right now is withheld.
create function public.sync_pull_marks(
  p_cursor bigint default 0,
  p_limit integer default 500,
  p_protocol_version integer default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_cursor bigint := greatest(coalesce(p_cursor, 0), 0);
  v_limit integer := least(greatest(coalesce(p_limit, 500), 1), 1000);
  v_last bigint;
  v_head bigint;
  v_r record;
  v_m public.match_marks;
  v_changes jsonb := '[]'::jsonb;
begin
  if not public.sync_protocol_supported(p_protocol_version) then
    raise exception 'unsupported_protocol' using errcode = '22023';
  end if;
  if v_uid is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select coalesce(max(seq), 0) into v_head from public.match_mark_log where user_id = v_uid;
  select coalesce(max(w.seq), v_cursor) into v_last from (
    select seq from public.match_mark_log where user_id = v_uid and seq > v_cursor order by seq limit v_limit
  ) w;

  for v_r in
    select * from (
      select distinct on (mark_id) seq, mark_id from public.match_mark_log
      where user_id = v_uid and seq > v_cursor and seq <= v_last
      order by mark_id, seq desc
    ) d order by seq
  loop
    select * into v_m from public.match_marks where id = v_r.mark_id and user_id = v_uid;
    if not found then
      v_changes := v_changes || jsonb_build_object(
        'seq', v_r.seq, 'entity', 'match_mark', 'key', jsonb_build_array(v_r.mark_id), 'op', 'delete', 'data', null);
    elsif v_m.kind = 'ignore_value'
      or (public.can_read_contact(v_m.contact_a) and public.can_read_contact(v_m.contact_b)) then
      v_changes := v_changes || jsonb_build_object(
        'seq', v_r.seq, 'entity', 'match_mark', 'key', jsonb_build_array(v_r.mark_id), 'op', 'upsert',
        'data', jsonb_build_object(
          'id', v_m.id, 'kind', v_m.kind, 'contact_a', v_m.contact_a, 'contact_b', v_m.contact_b,
          'value', v_m.value, 'created_at', v_m.created_at));
    end if;
  end loop;

  return jsonb_build_object(
    'protocol_version', 1, 'changes', v_changes, 'next_cursor', v_last, 'head', v_head, 'has_more', v_head > v_last);
end;
$$;

revoke execute on function
  public.set_match_mark(uuid, public.match_mark_kind, uuid, uuid, text), public.clear_match_mark(uuid),
  public.sync_pull_marks(bigint, integer, integer)
  from public, anon;
grant execute on function
  public.set_match_mark(uuid, public.match_mark_kind, uuid, uuid, text), public.clear_match_mark(uuid),
  public.sync_pull_marks(bigint, integer, integer)
  to authenticated;
