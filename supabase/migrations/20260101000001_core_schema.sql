create type public.org_role as enum ('owner', 'admin', 'member');
create type public.pool_role as enum ('viewer', 'editor', 'admin');

create table public.orgs (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) > 0),
  created_at timestamptz not null default now()
);

create table public.org_members (
  org_id uuid not null references public.orgs (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role public.org_role not null default 'member',
  created_at timestamptz not null default now(),
  primary key (org_id, user_id)
);
create index org_members_user_id_idx on public.org_members (user_id);

create table public.pools (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  name text not null check (length(btrim(name)) > 0),
  description text not null default '',
  color text not null default '#64748b',
  archived boolean not null default false,
  created_at timestamptz not null default now()
);
create index pools_org_id_idx on public.pools (org_id);

create table public.pool_members (
  pool_id uuid not null references public.pools (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role public.pool_role not null default 'viewer',
  created_at timestamptz not null default now(),
  primary key (pool_id, user_id)
);
create index pool_members_user_id_idx on public.pool_members (user_id);

create table public.global_admins (
  email text primary key check (email = lower(email)),
  user_id uuid unique references auth.users (id) on delete set null
);

insert into public.global_admins (email) values ('sadhakashq@gmail.com');
