-- The accept screen names the inviter by full name (SPEC v3 §1.8, §1.13), email until they set one.
create or replace function public.get_invite(p_token text)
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
    'inviter_name', public.user_display_name(v_invite.invited_by),
    'creates_org', v_invite.role = 'owner',
    'expires_at', v_invite.expires_at
  );
end;
$$;
