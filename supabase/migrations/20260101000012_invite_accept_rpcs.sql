-- Resolves the invite state for the calling session; never mutates.
create function public.invite_state(p_invite public.invites)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user auth.users;
begin
  select * into v_user from auth.users u where u.id = auth.uid();
  if not found or lower(v_user.email) <> p_invite.email then
    return 'wrong_email';
  end if;
  if v_user.email_confirmed_at is null then
    return 'unverified_email';
  end if;
  if p_invite.status = 'pending' and p_invite.expires_at <= now() then
    return 'expired';
  end if;
  return case p_invite.status
    when 'pending' then 'pending'
    when 'accepted' then 'used'
    else p_invite.status::text
  end;
end;
$$;

create function public.get_invite(p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_invite public.invites;
  v_state text;
begin
  if auth.uid() is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into v_invite from public.invites i
  where i.token_hash = public.invite_token_hash(coalesce(p_token, ''));
  if not found then
    return jsonb_build_object('state', 'not_found');
  end if;
  v_state := public.invite_state(v_invite);
  if v_state = 'wrong_email' then
    return jsonb_build_object('state', v_state, 'invited_email', v_invite.email);
  end if;
  return jsonb_build_object(
    'state', v_state,
    'invited_email', v_invite.email,
    'org_id', v_invite.org_id,
    'org_name', (select o.name from public.orgs o where o.id = v_invite.org_id),
    'role', v_invite.role,
    'inviter_email', (select u.email from auth.users u where u.id = v_invite.invited_by),
    'creates_org', v_invite.role = 'owner',
    'expires_at', v_invite.expires_at
  );
end;
$$;

-- Locks and validates the invite for accept/decline; raises a stable error message per state.
create function public.invite_lock_actionable(p_token text)
returns public.invites
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_invite public.invites;
  v_state text;
begin
  if auth.uid() is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into v_invite from public.invites i
  where i.token_hash = public.invite_token_hash(coalesce(p_token, ''))
  for update;
  if not found then
    raise exception 'invite_not_found' using errcode = 'P0002';
  end if;
  v_state := public.invite_state(v_invite);
  if v_state <> 'pending' then
    raise exception 'invite_%', v_state using errcode = '22023';
  end if;
  return v_invite;
end;
$$;

create function public.accept_invite(p_token text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_invite public.invites := public.invite_lock_actionable(p_token);
  v_item jsonb;
begin
  if exists (
    select 1 from public.org_members m where m.org_id = v_invite.org_id and m.user_id = auth.uid()
  ) then
    raise exception 'invite_already_member' using errcode = '23505';
  end if;
  insert into public.org_members (org_id, user_id, role)
  values (v_invite.org_id, auth.uid(), v_invite.role);
  for v_item in select * from jsonb_array_elements(v_invite.pool_roles) loop
    insert into public.pool_members (pool_id, user_id, role)
    select p.id, auth.uid(), (v_item ->> 'role')::public.pool_role
    from public.pools p
    where p.id::text = v_item ->> 'pool_id' and p.org_id = v_invite.org_id and not p.archived
    on conflict (pool_id, user_id) do nothing;
  end loop;
  update public.invites
  set status = 'accepted', accepted_by = auth.uid(), responded_at = now(), updated_at = now()
  where id = v_invite.id;
  return v_invite.org_id;
end;
$$;

create function public.decline_invite(p_token text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_invite public.invites := public.invite_lock_actionable(p_token);
begin
  update public.invites
  set status = 'declined', responded_at = now(), updated_at = now()
  where id = v_invite.id;
end;
$$;

revoke execute on function public.invite_state(public.invites) from public, anon, authenticated;
revoke execute on function public.invite_lock_actionable(text) from public, anon, authenticated;
revoke execute on function public.get_invite(text) from public, anon;
revoke execute on function public.accept_invite(text) from public, anon;
revoke execute on function public.decline_invite(text) from public, anon;
grant execute on function public.get_invite(text) to authenticated;
grant execute on function public.accept_invite(text) to authenticated;
grant execute on function public.decline_invite(text) to authenticated;
