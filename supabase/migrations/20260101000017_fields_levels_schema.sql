create type public.field_type as enum (
  'text', 'number', 'date', 'select', 'multi_select', 'boolean', 'phone', 'email', 'url'
);

create table public.field_definitions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  name text not null check (length(btrim(name)) > 0),
  type public.field_type not null,
  archived boolean not null default false,
  position integer not null default 0,
  created_at timestamptz not null default now(),
  unique (id, org_id)
);
create index field_definitions_org_id_idx on public.field_definitions (org_id);

create table public.field_options (
  id uuid primary key default gen_random_uuid(),
  field_id uuid not null,
  org_id uuid not null,
  label text not null check (length(btrim(label)) > 0),
  archived boolean not null default false,
  position integer not null default 0,
  foreign key (field_id, org_id) references public.field_definitions (id, org_id) on delete cascade
);
create index field_options_field_id_idx on public.field_options (field_id);

create table public.field_groups (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  name text not null check (length(btrim(name)) > 0),
  created_at timestamptz not null default now(),
  unique (id, org_id)
);
create index field_groups_org_id_idx on public.field_groups (org_id);

create table public.field_group_members (
  group_id uuid not null,
  field_id uuid not null,
  org_id uuid not null,
  primary key (group_id, field_id),
  foreign key (group_id, org_id) references public.field_groups (id, org_id) on delete cascade,
  foreign key (field_id, org_id) references public.field_definitions (id, org_id) on delete cascade
);
create index field_group_members_field_id_idx on public.field_group_members (field_id);

create table public.levels (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  name text not null check (length(btrim(name)) > 0),
  position integer not null default 0,
  created_at timestamptz not null default now()
);
create index levels_org_id_idx on public.levels (org_id);

alter table public.field_definitions enable row level security;
alter table public.field_options enable row level security;
alter table public.field_groups enable row level security;
alter table public.field_group_members enable row level security;
alter table public.levels enable row level security;

revoke all on
  public.field_definitions, public.field_options, public.field_groups, public.field_group_members, public.levels
  from anon;
revoke insert, update, delete, truncate on
  public.field_definitions, public.field_options, public.field_groups, public.field_group_members, public.levels
  from authenticated;

create policy field_definitions_select on public.field_definitions
  for select to authenticated using (public.org_role(org_id) is not null);
create policy field_options_select on public.field_options
  for select to authenticated using (public.org_role(org_id) is not null);
create policy field_groups_select on public.field_groups
  for select to authenticated using (public.org_role(org_id) is not null);
create policy field_group_members_select on public.field_group_members
  for select to authenticated using (public.org_role(org_id) is not null);
create policy levels_select on public.levels
  for select to authenticated using (public.org_role(org_id) is not null);
