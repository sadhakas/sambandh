create table public.invite_sends (
  id bigint generated always as identity primary key,
  org_id uuid not null references public.orgs (id) on delete cascade,
  invite_id uuid not null references public.invites (id) on delete cascade,
  actor_id uuid,
  created_at timestamptz not null default now()
);

create index invite_sends_actor_idx on public.invite_sends (org_id, actor_id, created_at);
create index invite_sends_invite_idx on public.invite_sends (invite_id, created_at);

alter table public.invite_sends enable row level security;
revoke all on public.invite_sends from anon, authenticated;

-- Every issued or rotated token counts as a send: 200 per actor per org per hour, 5 per invite per hour.
create function public.invite_throttle()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.token_hash is null
    or (tg_op = 'UPDATE' and new.token_hash is not distinct from old.token_hash) then
    return new;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(new.org_id::text || coalesce(auth.uid()::text, ''), 0));
  if (select count(*) from public.invite_sends s
      where s.org_id = new.org_id and s.actor_id is not distinct from auth.uid()
        and s.created_at > now() - interval '1 hour') >= 200
    or (select count(*) from public.invite_sends s
      where s.invite_id = new.id and s.created_at > now() - interval '1 hour') >= 5 then
    raise exception 'rate_limited' using errcode = '53400';
  end if;
  insert into public.invite_sends (org_id, invite_id, actor_id) values (new.org_id, new.id, auth.uid());
  return new;
end;
$$;

revoke execute on function public.invite_throttle() from public, anon, authenticated;

create trigger invite_throttle
after insert or update of token_hash on public.invites
for each row execute function public.invite_throttle();
