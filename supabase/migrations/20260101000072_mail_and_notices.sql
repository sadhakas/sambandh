-- SPEC v3 §1.6, §1.8, §6.5: the server emails invite links and, when push cannot reach them,
-- reminder assignments. Mail goes out through an HTTP mail API with pg_net, configured in Vault:
--   mail_api_url    e.g. https://api.brevo.com/v3/smtp/email (locally Mailpit's /api/v1/send)
--   mail_api_key    the provider's API key (not needed for Mailpit)
--   mail_from       sender address
--   app_public_url  origin the links point at
-- Without mail_api_url, mail_from or app_public_url nothing is queued or sent.
create table public.mail_outbox (
  id bigint generated always as identity primary key,
  kind text not null,
  to_email text not null,
  subject text not null,
  html text,
  body text,
  created_at timestamptz not null default now(),
  request_id bigint,
  requested_at timestamptz,
  sent_at timestamptz,
  tries integer not null default 0,
  last_error text
);
create index mail_outbox_pending_idx on public.mail_outbox (id) where sent_at is null;
alter table public.mail_outbox enable row level security;
revoke all on public.mail_outbox from anon, authenticated;

create function public.vault_secret(p_name text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select nullif(s.decrypted_secret, '') from vault.decrypted_secrets s where s.name = p_name;
$$;

create function public.html_escape(p_value text)
returns text
language sql
immutable
set search_path = ''
as $$
  select replace(replace(replace(replace(coalesce(p_value, ''), '&', '&amp;'), '<', '&lt;'), '>', '&gt;'), '"', '&quot;');
$$;

create function public.mail_send(p_id bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text := public.vault_secret('mail_api_url');
  v_key text := public.vault_secret('mail_api_key');
  v_from text := public.vault_secret('mail_from');
  v_m public.mail_outbox;
  v_headers jsonb := jsonb_build_object('Content-Type', 'application/json', 'Accept', 'application/json');
  v_body jsonb;
begin
  if v_url is null or v_from is null then
    return;
  end if;
  select * into v_m from public.mail_outbox m
  where m.id = p_id and m.sent_at is null and m.request_id is null and m.html is not null
  for update;
  if not found then
    return;
  end if;
  if v_url like '%brevo.com%' then
    v_headers := v_headers || jsonb_build_object('api-key', coalesce(v_key, ''));
    v_body := jsonb_build_object(
      'sender', jsonb_build_object('email', v_from, 'name', 'Sambandh'),
      'to', jsonb_build_array(jsonb_build_object('email', v_m.to_email)),
      'subject', v_m.subject, 'htmlContent', v_m.html, 'textContent', v_m.body
    );
  else
    v_body := jsonb_build_object(
      'From', jsonb_build_object('Email', v_from, 'Name', 'Sambandh'),
      'To', jsonb_build_array(jsonb_build_object('Email', v_m.to_email)),
      'Subject', v_m.subject, 'HTML', v_m.html, 'Text', v_m.body
    );
  end if;
  update public.mail_outbox
  set request_id = net.http_post(url := v_url, headers := v_headers, body := v_body, timeout_milliseconds := 15000),
      requested_at = now()
  where id = p_id;
end;
$$;

-- Queues one message and sends it when the transaction commits. Never raises: mail must not undo
-- the change that caused it.
create function public.mail_enqueue(p_kind text, p_to text, p_subject text, p_html text, p_body text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
begin
  if coalesce(p_to, '') = '' or public.vault_secret('mail_api_url') is null or public.vault_secret('mail_from') is null then
    return;
  end if;
  insert into public.mail_outbox (kind, to_email, subject, html, body)
  values (p_kind, p_to, p_subject, p_html, p_body) returning id into v_id;
  begin
    perform public.mail_send(v_id);
  exception when others then
    update public.mail_outbox set last_error = sqlerrm where id = v_id;
  end;
end;
$$;

create function public.mail_layout(p_heading text, p_lines text[], p_button text, p_link text)
returns text
language sql
immutable
set search_path = ''
as $$
  select '<div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#111">'
    || '<h1 style="font-size:20px;margin:0 0 12px">' || public.html_escape(p_heading) || '</h1>'
    || coalesce((select string_agg('<p style="margin:0 0 12px;line-height:1.5">' || public.html_escape(l) || '</p>', '') from unnest(p_lines) l), '')
    || '<p style="margin:20px 0"><a href="' || public.html_escape(p_link)
    || '" style="background:#111;color:#fff;text-decoration:none;padding:12px 20px;border-radius:10px;display:inline-block">'
    || public.html_escape(p_button) || '</a></p>'
    || '<p style="margin:0;font-size:12px;color:#666;word-break:break-all">' || public.html_escape(p_link) || '</p></div>';
$$;

create function public.invite_mail(p_invite_id uuid, p_token text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_base text := rtrim(public.vault_secret('app_public_url'), '/');
  v_i public.invites;
  v_org text;
  v_inviter text;
  v_link text;
  v_lines text[];
begin
  select * into v_i from public.invites where id = p_invite_id;
  if v_base is null or not found or p_token is null then
    return;
  end if;
  select o.name into v_org from public.orgs o where o.id = v_i.org_id;
  v_inviter := coalesce(public.user_display_name(v_i.invited_by), 'Sambandh');
  v_link := v_base || '/invite#token=' || p_token;
  v_lines := array[
    case when v_i.role = 'owner'
      then v_inviter || ' invited you to set up ' || v_org || ' on Sambandh.'
      else v_inviter || ' invited you to join ' || v_org || ' on Sambandh.' end,
    'The link works for 7 days and only for ' || v_i.email || '.'
  ];
  perform public.mail_enqueue(
    'invite', v_i.email, 'You are invited to ' || v_org || ' on Sambandh',
    public.mail_layout('Join ' || v_org, v_lines, 'Open the invite', v_link),
    array_to_string(v_lines, E'\n') || E'\n\n' || v_link
  );
exception when others then
  null;
end;
$$;

-- Mail goes out wherever an invite link is made: create (single and list) and resend.
alter function public.invite_create_internal(uuid, uuid, text, public.org_role, jsonb) rename to invite_create_quiet;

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
  v_token text := public.invite_create_quiet(p_id, p_org_id, p_email, p_role, p_pool_roles);
begin
  perform public.invite_mail(p_id, v_token);
  return v_token;
end;
$$;

alter function public.resend_invite(uuid) rename to resend_invite_quiet;

create function public.resend_invite(p_invite_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_token text := public.resend_invite_quiet(p_invite_id);
begin
  perform public.invite_mail(p_invite_id, v_token);
  return v_token;
end;
$$;

-- What a signed-out visitor sees on the invite page. The token is the secret; nothing is
-- returned without the right one, and nothing here grants access.
create function public.peek_invite(p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_invite public.invites;
begin
  if coalesce(p_token, '') = '' then
    raise exception 'invalid_token' using errcode = '22023';
  end if;
  select * into v_invite from public.invites i
  where i.token_hash = public.invite_token_hash(p_token);
  if not found then
    return jsonb_build_object('state', 'not_found');
  end if;
  return jsonb_build_object(
    'state', case
      when v_invite.status = 'pending' and v_invite.expires_at <= now() then 'expired'
      when v_invite.status = 'accepted' then 'used'
      else v_invite.status::text end,
    'invited_email', v_invite.email,
    'org_name', (select o.name from public.orgs o where o.id = v_invite.org_id),
    'inviter_name', public.user_display_name(v_invite.invited_by),
    'role', v_invite.role,
    'creates_org', v_invite.role = 'owner',
    'has_account', exists (select 1 from auth.users u where lower(u.email) = v_invite.email and u.email_confirmed_at is not null)
  );
end;
$$;

-- Reminder assignment (§6.5): queued when a reminder gets an assignee other than the person acting.
alter table public.reminder_notifications drop constraint reminder_notifications_check;
alter table public.reminder_notifications add constraint reminder_notifications_recipient
  check ((kind = 'due') = (recipient_id is null));

create function public.reminder_assigned_mail(p_notification_id bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_base text := rtrim(public.vault_secret('app_public_url'), '/');
  v_n public.reminder_notifications;
  v_r public.reminders;
  v_to text;
  v_contact text;
  v_lines text[];
  v_link text;
begin
  select * into v_n from public.reminder_notifications where id = p_notification_id;
  select * into v_r from public.reminders where id = v_n.reminder_id;
  if v_base is null or v_r.id is null or v_r.done or v_r.assignee_id is distinct from v_n.recipient_id
     or not public.user_can_read_contact(v_n.recipient_id, v_r.contact_id) then
    return;
  end if;
  select u.email into v_to from auth.users u where u.id = v_n.recipient_id;
  select c.full_name into v_contact from public.contacts c where c.id = v_r.contact_id;
  v_link := v_base || '/contacts/' || v_r.contact_id;
  v_lines := array[
    coalesce(public.user_display_name(v_r.owner_id), 'Someone') || ' assigned you a reminder about ' || v_contact || '.',
    v_r.title,
    'Due ' || to_char(v_r.due_date, 'FMDD Mon YYYY') || coalesce(' at ' || to_char(v_r.due_time, 'HH24:MI'), '') || '.'
  ];
  perform public.mail_enqueue(
    'reminder_assigned', v_to, 'Reminder assigned to you: ' || v_r.title,
    public.mail_layout('Reminder assigned to you', v_lines, 'Open ' || v_contact, v_link),
    array_to_string(v_lines, E'\n') || E'\n\n' || v_link
  );
exception when others then
  null;
end;
$$;

create function public.reminder_queue_assigned_notification()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
begin
  if new.assignee_id is null or new.done or new.assignee_id is not distinct from auth.uid()
     or (tg_op = 'UPDATE' and new.assignee_id is not distinct from old.assignee_id) then
    return null;
  end if;
  insert into public.reminder_notifications (reminder_id, kind, recipient_id)
  values (new.id, 'assigned', new.assignee_id) returning id into v_id;
  -- No registered device: there is no app session to push to, so mail at once.
  if not exists (select 1 from public.push_subscriptions s where s.user_id = new.assignee_id) then
    perform public.reminder_assigned_mail(v_id);
    update public.reminder_notifications set sent_at = now() where id = v_id;
  end if;
  return null;
end;
$$;

create trigger reminders_queue_assigned_notification
  after insert or update of assignee_id on public.reminders
  for each row execute function public.reminder_queue_assigned_notification();

drop function public.select_due_reminder_notifications(timestamptz, integer);

create function public.select_due_reminder_notifications(p_now timestamptz default now(), p_limit integer default 500)
returns table (
  kind public.reminder_notification_kind,
  reminder_id uuid,
  org_id uuid,
  contact_id uuid,
  recipient_id uuid,
  title text,
  due_date date,
  due_time time,
  timezone text,
  due_at timestamptz,
  done_by uuid,
  devices jsonb
)
language sql
stable
security definer
set search_path = ''
as $$
  with candidates as (
    select 'due'::public.reminder_notification_kind as kind, r.*, coalesce(r.assignee_id, r.owner_id) as recipient
    from public.reminders r
    where not r.done
      and r.due_at <= p_now
      and not exists (select 1 from public.reminder_notifications n where n.reminder_id = r.id and n.kind = 'due')
    union all
    select 'done', r.*, n.recipient_id
    from public.reminder_notifications n
    join public.reminders r on r.id = n.reminder_id
    where n.kind = 'done' and n.sent_at is null and r.done
    union all
    select distinct on (r.id) 'assigned', r.*, n.recipient_id
    from public.reminder_notifications n
    join public.reminders r on r.id = n.reminder_id
    where n.kind = 'assigned' and n.sent_at is null and not r.done and r.assignee_id = n.recipient_id
  )
  select c.kind, c.id, c.org_id, c.contact_id, c.recipient, c.title, c.due_date, c.due_time, c.timezone, c.due_at, c.done_by,
    coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id, 'platform', s.platform, 'device_id', s.device_id, 'endpoint', s.endpoint, 'keys', s.keys
      ) order by s.created_at, s.id)
      from public.push_subscriptions s where s.user_id = c.recipient
    ), '[]'::jsonb)
  from candidates c
  join public.contacts ct on ct.id = c.contact_id and not ct.archived
  where public.user_can_read_contact(c.recipient, c.contact_id)
    and (c.visibility = 'shared' or public.user_can_read_contact(c.owner_id, c.contact_id))
  order by c.due_at, c.id
  limit greatest(coalesce(p_limit, 500), 0);
$$;

drop function public.mark_reminder_notified(uuid, public.reminder_notification_kind);

-- p_delivered false on an assignment means no device took the push: the assignee gets mail instead.
create function public.mark_reminder_notified(
  p_reminder_id uuid,
  p_kind public.reminder_notification_kind,
  p_delivered boolean default true
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
begin
  if p_kind = 'due' then
    insert into public.reminder_notifications (reminder_id, kind, sent_at)
    values (p_reminder_id, 'due', now())
    on conflict (reminder_id) where kind = 'due' do update set sent_at = coalesce(public.reminder_notifications.sent_at, now());
    return;
  end if;
  if p_kind = 'assigned' and not coalesce(p_delivered, true) then
    select max(n.id) into v_id from public.reminder_notifications n
    where n.reminder_id = p_reminder_id and n.kind = 'assigned' and n.sent_at is null;
    if v_id is not null then
      perform public.reminder_assigned_mail(v_id);
    end if;
  end if;
  update public.reminder_notifications set sent_at = now()
  where reminder_id = p_reminder_id and kind = p_kind and sent_at is null;
end;
$$;

-- Every minute: settle answers, retry failures, and mail assignments that push never picked up
-- (push not configured, or the sender is down).
create function public.drain_mail_outbox()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_resp record;
begin
  for r in
    select m.id, m.request_id, m.requested_at from public.mail_outbox m
    where m.sent_at is null and m.request_id is not null
    order by m.id limit 200 for update skip locked
  loop
    select s.status_code, s.error_msg into v_resp from net._http_response s where s.id = r.request_id;
    if found and v_resp.status_code between 200 and 299 then
      update public.mail_outbox set sent_at = now(), html = null, body = null where id = r.id;
    elsif found or r.requested_at < now() - interval '10 minutes' then
      update public.mail_outbox
      set tries = tries + 1, request_id = null,
          last_error = coalesce(v_resp.error_msg, 'http ' || v_resp.status_code::text, 'no response')
      where id = r.id;
    end if;
  end loop;

  for r in
    select m.id from public.mail_outbox m
    where m.sent_at is null and m.request_id is null and m.html is not null and m.tries < 5
      and m.created_at > now() - interval '2 days'
    order by m.id limit 200
  loop
    perform public.mail_send(r.id);
  end loop;

  for r in
    select n.id from public.reminder_notifications n
    where n.kind = 'assigned' and n.sent_at is null and n.created_at < now() - interval '3 minutes'
    order by n.id limit 200 for update skip locked
  loop
    perform public.reminder_assigned_mail(r.id);
    update public.reminder_notifications set sent_at = now() where id = r.id;
  end loop;

  update public.mail_outbox set html = null, body = null
  where sent_at is null and html is not null and created_at <= now() - interval '2 days';
  delete from public.mail_outbox where created_at < now() - interval '30 days';
end;
$$;

select cron.schedule('drain-mail-outbox', '* * * * *', 'select public.drain_mail_outbox()');

revoke execute on function
  public.vault_secret(text), public.html_escape(text), public.mail_send(bigint),
  public.mail_enqueue(text, text, text, text, text), public.mail_layout(text, text[], text, text),
  public.invite_mail(uuid, text), public.invite_create_quiet(uuid, uuid, text, public.org_role, jsonb),
  public.invite_create_internal(uuid, uuid, text, public.org_role, jsonb),
  public.reminder_assigned_mail(bigint), public.reminder_queue_assigned_notification(),
  public.drain_mail_outbox()
  from public, anon, authenticated;
revoke execute on function public.resend_invite_quiet(uuid), public.resend_invite(uuid) from public, anon;
revoke execute on function public.resend_invite_quiet(uuid) from authenticated;
grant execute on function public.resend_invite(uuid) to authenticated;
revoke execute on function public.select_due_reminder_notifications(timestamptz, integer) from public, anon, authenticated;
revoke execute on function public.mark_reminder_notified(uuid, public.reminder_notification_kind, boolean) from public, anon, authenticated;
grant execute on function public.select_due_reminder_notifications(timestamptz, integer) to service_role;
grant execute on function public.mark_reminder_notified(uuid, public.reminder_notification_kind, boolean) to service_role;
revoke execute on function public.peek_invite(text) from public;
grant execute on function public.peek_invite(text) to anon, authenticated;
