create function public.invite_new_token()
returns text
language sql
volatile
set search_path = ''
as $$
  select replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
$$;

create function public.invite_token_hash(p_token text)
returns bytea
language sql
immutable
set search_path = ''
as $$
  select sha256(convert_to(p_token, 'utf8'));
$$;

-- Caller must already be authorised for p_org_id; returns the raw token (stored only as a hash).
create function public.invite_create_internal(
  p_id uuid,
  p_org_id uuid,
  p_email text,
  p_role public.org_role,
  p_pool_roles jsonb
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(btrim(p_email));
  v_token text := public.invite_new_token();
  v_existing public.invites;
  v_pool_roles jsonb := coalesce(p_pool_roles, '[]'::jsonb);
  v_item jsonb;
begin
  if p_id is null or v_email is null or v_email !~ '^[^@\s]+@[^@\s]+$' then
    raise exception 'invalid email' using errcode = '22023';
  end if;
  if p_role not in ('admin', 'member') then
    raise exception 'role not allowed' using errcode = '42501';
  end if;
  if jsonb_typeof(v_pool_roles) <> 'array' then
    raise exception 'invalid pool roles' using errcode = '22023';
  end if;
  for v_item in select * from jsonb_array_elements(v_pool_roles) loop
    if jsonb_typeof(v_item) <> 'object'
      or (v_item ->> 'role') not in ('viewer', 'editor', 'admin')
      or not exists (
        select 1 from public.pools p
        where p.org_id = p_org_id and p.id::text = v_item ->> 'pool_id'
      ) then
      raise exception 'invalid pool roles' using errcode = '22023';
    end if;
  end loop;

  select * into v_existing from public.invites i where i.id = p_id;
  if found then
    if v_existing.org_id = p_org_id and v_existing.email = v_email and v_existing.role = p_role
      and v_existing.status = 'pending' and v_existing.pool_roles = v_pool_roles then
      update public.invites
      set token_hash = public.invite_token_hash(v_token), updated_at = now()
      where id = p_id;
      return v_token;
    end if;
    raise exception 'id already in use' using errcode = '23505';
  end if;

  if exists (
    select 1 from public.org_members m
    join auth.users u on u.id = m.user_id
    where m.org_id = p_org_id and lower(u.email) = v_email
  ) then
    raise exception 'already a member' using errcode = '23505';
  end if;
  update public.invites
  set status = 'expired', updated_at = now()
  where org_id = p_org_id and email = v_email and status = 'pending' and expires_at <= now();
  if exists (
    select 1 from public.invites i
    where i.org_id = p_org_id and i.email = v_email and i.status = 'pending'
  ) then
    raise exception 'pending invite exists' using errcode = '23505';
  end if;

  insert into public.invites (id, org_id, email, role, pool_roles, invited_by, token_hash)
  values (p_id, p_org_id, v_email, p_role, v_pool_roles, auth.uid(), public.invite_token_hash(v_token));
  return v_token;
end;
$$;

-- Org O/A only; role at most the inviter's own and never owner.
create function public.invite_check_inviter(p_org_id uuid, p_role public.org_role)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_mine public.org_role := public.org_role(p_org_id);
begin
  if v_mine is null or v_mine not in ('owner', 'admin') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_role = 'owner' or (p_role = 'admin' and v_mine not in ('owner', 'admin')) then
    raise exception 'role not allowed' using errcode = '42501';
  end if;
end;
$$;

create function public.create_invite(
  p_id uuid,
  p_org_id uuid,
  p_email text,
  p_role public.org_role default 'member',
  p_pool_roles jsonb default '[]'::jsonb
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.invite_check_inviter(p_org_id, p_role);
  return public.invite_create_internal(p_id, p_org_id, p_email, p_role, p_pool_roles);
end;
$$;

-- p_items: [{"id": uuid, "email": text}]. Per-item failures are reported, not raised.
create function public.create_invites(
  p_org_id uuid,
  p_role public.org_role,
  p_items jsonb,
  p_pool_roles jsonb default '[]'::jsonb
)
returns table (id uuid, email text, token text, error text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item jsonb;
begin
  perform public.invite_check_inviter(p_org_id, p_role);
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 200 then
    raise exception 'invalid items' using errcode = '22023';
  end if;
  for v_item in select * from jsonb_array_elements(p_items) loop
    id := null;
    email := v_item ->> 'email';
    token := null;
    error := null;
    begin
      id := (v_item ->> 'id')::uuid;
      token := public.invite_create_internal(id, p_org_id, email, p_role, p_pool_roles);
    exception
      when others then
        error := sqlerrm;
    end;
    return next;
  end loop;
end;
$$;

create function public.invite_check_manage(p_invite public.invites)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_invite.role = 'owner' then
    if not public.is_global_admin() then
      raise exception 'forbidden' using errcode = '42501';
    end if;
  elsif public.org_role(p_invite.org_id) is null or public.org_role(p_invite.org_id) not in ('owner', 'admin') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
end;
$$;

create function public.resend_invite(p_invite_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_invite public.invites;
  v_token text := public.invite_new_token();
begin
  select * into v_invite from public.invites i where i.id = p_invite_id for update;
  if not found then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  perform public.invite_check_manage(v_invite);
  if v_invite.status not in ('pending', 'expired') then
    raise exception 'invite cannot be resent' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.org_members m
    join auth.users u on u.id = m.user_id
    where m.org_id = v_invite.org_id and lower(u.email) = v_invite.email
  ) then
    raise exception 'already a member' using errcode = '23505';
  end if;
  if v_invite.status = 'expired' and exists (
    select 1 from public.invites i
    where i.org_id = v_invite.org_id and i.email = v_invite.email and i.status = 'pending' and i.id <> v_invite.id
  ) then
    raise exception 'pending invite exists' using errcode = '23505';
  end if;
  update public.invites
  set status = 'pending', token_hash = public.invite_token_hash(v_token),
      expires_at = now() + interval '7 days', updated_at = now()
  where id = p_invite_id;
  return v_token;
end;
$$;

create function public.revoke_invite(p_invite_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_invite public.invites;
begin
  select * into v_invite from public.invites i where i.id = p_invite_id for update;
  if not found then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  perform public.invite_check_manage(v_invite);
  if v_invite.status = 'revoked' then
    return;
  end if;
  if v_invite.status <> 'pending' then
    raise exception 'invite cannot be revoked' using errcode = '22023';
  end if;
  update public.invites set status = 'revoked', token_hash = null, updated_at = now() where id = p_invite_id;
end;
$$;

create function public.list_invites(p_org_id uuid)
returns table (
  id uuid,
  email text,
  role public.org_role,
  status public.invite_status,
  pool_roles jsonb,
  invited_by uuid,
  created_at timestamptz,
  expires_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if public.org_role(p_org_id) is null or public.org_role(p_org_id) not in ('owner', 'admin') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return query
  select i.id, i.email, i.role,
    case when i.status = 'pending' and i.expires_at <= now() then 'expired'::public.invite_status else i.status end,
    i.pool_roles, i.invited_by, i.created_at, i.expires_at
  from public.invites i
  where i.org_id = p_org_id
  order by i.created_at desc, i.id;
end;
$$;

revoke execute on function public.invite_new_token() from public, anon, authenticated;
revoke execute on function public.invite_token_hash(text) from public, anon, authenticated;
revoke execute on function public.invite_create_internal(uuid, uuid, text, public.org_role, jsonb) from public, anon, authenticated;
revoke execute on function public.invite_check_inviter(uuid, public.org_role) from public, anon, authenticated;
revoke execute on function public.invite_check_manage(public.invites) from public, anon, authenticated;
revoke execute on function public.create_invite(uuid, uuid, text, public.org_role, jsonb) from public, anon;
revoke execute on function public.create_invites(uuid, public.org_role, jsonb, jsonb) from public, anon;
revoke execute on function public.resend_invite(uuid) from public, anon;
revoke execute on function public.revoke_invite(uuid) from public, anon;
revoke execute on function public.list_invites(uuid) from public, anon;
grant execute on function public.create_invite(uuid, uuid, text, public.org_role, jsonb) to authenticated;
grant execute on function public.create_invites(uuid, public.org_role, jsonb, jsonb) to authenticated;
grant execute on function public.resend_invite(uuid) to authenticated;
grant execute on function public.revoke_invite(uuid) to authenticated;
grant execute on function public.list_invites(uuid) to authenticated;
