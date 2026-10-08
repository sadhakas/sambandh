create type public.invite_status as enum ('pending', 'accepted', 'declined', 'expired', 'revoked');

create table public.invites (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  email text not null check (email = lower(email)),
  role public.org_role not null default 'member',
  status public.invite_status not null default 'pending',
  expires_at timestamptz not null default now() + interval '7 days',
  created_at timestamptz not null default now()
);
create index invites_email_idx on public.invites (email);

alter table public.invites enable row level security;
revoke all on public.invites from anon, authenticated;
