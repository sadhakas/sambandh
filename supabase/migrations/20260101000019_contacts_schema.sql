create type public.contact_source as enum ('manual', 'imported');

alter table public.pools add constraint pools_id_org_id_key unique (id, org_id);
alter table public.levels add constraint levels_id_org_id_key unique (id, org_id);

create table public.contacts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  full_name text not null check (length(btrim(full_name)) > 0),
  address text not null default '',
  photo_path text,
  level_id uuid,
  source public.contact_source not null default 'manual',
  source_ref text,
  archived boolean not null default false,
  archived_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, org_id),
  foreign key (level_id, org_id) references public.levels (id, org_id) on delete restrict
);
create index contacts_org_id_idx on public.contacts (org_id);
create index contacts_level_id_idx on public.contacts (level_id);

create table public.contact_pools (
  contact_id uuid not null,
  pool_id uuid not null,
  org_id uuid not null,
  added_by uuid,
  added_at timestamptz not null default now(),
  primary key (contact_id, pool_id),
  foreign key (contact_id, org_id) references public.contacts (id, org_id) on delete cascade,
  foreign key (pool_id, org_id) references public.pools (id, org_id) on delete cascade
);
create index contact_pools_pool_id_idx on public.contact_pools (pool_id);

create table public.contact_phones (
  id uuid primary key default gen_random_uuid(),
  contact_id uuid not null,
  org_id uuid not null,
  value text not null check (length(btrim(value)) > 0),
  label text not null default '',
  position integer not null default 0,
  foreign key (contact_id, org_id) references public.contacts (id, org_id) on delete cascade
);
create index contact_phones_contact_id_idx on public.contact_phones (contact_id);

create table public.contact_emails (
  id uuid primary key default gen_random_uuid(),
  contact_id uuid not null,
  org_id uuid not null,
  value text not null check (length(btrim(value)) > 0),
  label text not null default '',
  position integer not null default 0,
  foreign key (contact_id, org_id) references public.contacts (id, org_id) on delete cascade
);
create index contact_emails_contact_id_idx on public.contact_emails (contact_id);

create table public.contact_tags (
  contact_id uuid not null,
  org_id uuid not null,
  tag text not null check (length(btrim(tag)) > 0),
  primary key (contact_id, tag),
  foreign key (contact_id, org_id) references public.contacts (id, org_id) on delete cascade
);

create table public.contact_field_values (
  contact_id uuid not null,
  field_id uuid not null,
  org_id uuid not null,
  value jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (contact_id, field_id),
  foreign key (contact_id, org_id) references public.contacts (id, org_id) on delete cascade,
  foreign key (field_id, org_id) references public.field_definitions (id, org_id) on delete restrict
);
create index contact_field_values_field_id_idx on public.contact_field_values (field_id);

create function public.can_read_contact(p_contact_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null and exists (
    select 1 from public.contact_pools cp
    where cp.contact_id = p_contact_id and public.pool_role(cp.pool_id) is not null
  );
$$;

create function public.can_edit_contact(p_contact_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null and exists (
    select 1 from public.contact_pools cp
    where cp.contact_id = p_contact_id and public.pool_role(cp.pool_id) in ('editor', 'admin')
  );
$$;

revoke execute on function public.can_read_contact(uuid), public.can_edit_contact(uuid) from public, anon;
grant execute on function public.can_read_contact(uuid), public.can_edit_contact(uuid) to authenticated, service_role;

alter table public.contacts enable row level security;
alter table public.contact_pools enable row level security;
alter table public.contact_phones enable row level security;
alter table public.contact_emails enable row level security;
alter table public.contact_tags enable row level security;
alter table public.contact_field_values enable row level security;

revoke all on
  public.contacts, public.contact_pools, public.contact_phones, public.contact_emails,
  public.contact_tags, public.contact_field_values
  from anon;
revoke insert, update, delete, truncate on
  public.contacts, public.contact_pools, public.contact_phones, public.contact_emails,
  public.contact_tags, public.contact_field_values
  from authenticated;

create policy contacts_select on public.contacts
  for select to authenticated using (public.can_read_contact(id));
create policy contact_pools_select on public.contact_pools
  for select to authenticated using (public.can_read_contact(contact_id));
create policy contact_phones_select on public.contact_phones
  for select to authenticated using (public.can_read_contact(contact_id));
create policy contact_emails_select on public.contact_emails
  for select to authenticated using (public.can_read_contact(contact_id));
create policy contact_tags_select on public.contact_tags
  for select to authenticated using (public.can_read_contact(contact_id));
create policy contact_field_values_select on public.contact_field_values
  for select to authenticated using (public.can_read_contact(contact_id));
