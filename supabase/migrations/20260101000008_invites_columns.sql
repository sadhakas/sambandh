alter table public.invites
  add column invited_by uuid references auth.users (id) on delete set null,
  add column token_hash bytea,
  add column pool_roles jsonb not null default '[]'::jsonb check (jsonb_typeof(pool_roles) = 'array'),
  add column updated_at timestamptz not null default now();

create unique index invites_one_pending_idx on public.invites (org_id, email) where status = 'pending';
create unique index invites_token_hash_idx on public.invites (token_hash) where token_hash is not null;

create function public.expire_lapsed_invites()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.invites
  set status = 'expired', updated_at = now()
  where org_id = new.org_id and email = new.email and status = 'pending' and expires_at <= now();
  return new;
end;
$$;

create trigger invites_expire_lapsed
before insert on public.invites
for each row execute function public.expire_lapsed_invites();

revoke all on function public.expire_lapsed_invites() from public, anon, authenticated;
