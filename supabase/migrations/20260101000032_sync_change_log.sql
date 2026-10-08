create table public.org_sync_state (
  org_id uuid primary key,
  last_seq bigint not null default 0
);

create table public.sync_changes (
  id bigint generated always as identity primary key,
  org_id uuid not null,
  seq bigint,
  entity text not null,
  entity_key jsonb not null,
  contact_id uuid,
  pool_ids uuid[],
  created_at timestamptz not null default now()
);
create unique index sync_changes_org_seq_idx on public.sync_changes (org_id, seq) where seq is not null;

alter table public.org_sync_state enable row level security;
alter table public.sync_changes enable row level security;
revoke all on public.org_sync_state, public.sync_changes from anon, authenticated;

-- entity name, table, key columns, kind ('meta' | 'contact' | 'reminder')
create function public.sync_entity_config(p_entity text)
returns table (table_name text, key_columns text[], kind text)
language sql
immutable
set search_path = ''
as $$
  select c.t, c.k, c.kind
  from (values
    ('pools', 'pools', array['id'], 'meta'),
    ('levels', 'levels', array['id'], 'meta'),
    ('field_definitions', 'field_definitions', array['id'], 'meta'),
    ('field_options', 'field_options', array['id'], 'meta'),
    ('field_groups', 'field_groups', array['id'], 'meta'),
    ('field_group_members', 'field_group_members', array['group_id', 'field_id'], 'meta'),
    ('contacts', 'contacts', array['id'], 'contact'),
    ('contact_pools', 'contact_pools', array['contact_id', 'pool_id'], 'contact'),
    ('contact_phones', 'contact_phones', array['id'], 'contact'),
    ('contact_emails', 'contact_emails', array['id'], 'contact'),
    ('contact_tags', 'contact_tags', array['contact_id', 'tag'], 'contact'),
    ('contact_field_values', 'contact_field_values', array['contact_id', 'field_id'], 'contact'),
    ('timeline_entries', 'timeline_entries', array['id'], 'contact'),
    ('reminders', 'reminders', array['id'], 'reminder')
  ) as c (e, t, k, kind)
  where c.e = p_entity;
$$;

create function public.sync_log_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row jsonb := to_jsonb(coalesce(new, old));
  v_cfg record;
  v_contact uuid;
  v_pools uuid[];
begin
  select * into v_cfg from public.sync_entity_config(tg_argv[0]);
  if v_cfg.kind <> 'meta' then
    v_contact := case when tg_argv[0] = 'contacts' then (v_row ->> 'id')::uuid else (v_row ->> 'contact_id')::uuid end;
    if tg_op = 'DELETE' and tg_argv[0] <> 'contacts' and not exists (select 1 from public.contacts where id = v_contact) then
      return old;
    end if;
    select coalesce(array_agg(pool_id), '{}') into v_pools from public.contact_pools where contact_id = v_contact;
  end if;
  insert into public.sync_changes (org_id, entity, entity_key, contact_id, pool_ids)
  values (
    (v_row ->> 'org_id')::uuid,
    tg_argv[0],
    (select to_jsonb(array_agg(v_row ->> k order by o)) from unnest(v_cfg.key_columns) with ordinality as u (k, o)),
    v_contact,
    v_pools
  );
  return coalesce(new, old);
end;
$$;

-- Sequence numbers are assigned at commit time, under a per-org counter lock taken last, so
-- numbering follows commit order (a pull cursor can never skip a later-committed lower seq)
-- and the lock cannot take part in a deadlock with row locks.
create function public.sync_assign_seq()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_seq bigint;
begin
  if not exists (select 1 from public.orgs where id = new.org_id) then
    delete from public.sync_changes where id = new.id;
    return null;
  end if;
  insert into public.org_sync_state (org_id, last_seq) values (new.org_id, 1)
  on conflict (org_id) do update set last_seq = public.org_sync_state.last_seq + 1
  returning last_seq into v_seq;
  update public.sync_changes set seq = v_seq where id = new.id;
  return null;
end;
$$;

create constraint trigger sync_assign_seq
  after insert on public.sync_changes
  deferrable initially deferred
  for each row execute function public.sync_assign_seq();

create function public.sync_forget_org()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.sync_changes where org_id = old.id;
  delete from public.org_sync_state where org_id = old.id;
  return old;
end;
$$;
create trigger sync_forget_org after delete on public.orgs for each row execute function public.sync_forget_org();

do $$
declare
  v_e record;
begin
  for v_e in
    select e as entity, t as tbl from (values
      ('pools'), ('levels'), ('field_definitions'), ('field_options'), ('field_groups'), ('field_group_members'),
      ('contacts'), ('contact_pools'), ('contact_phones'), ('contact_emails'), ('contact_tags'),
      ('contact_field_values'), ('timeline_entries'), ('reminders')
    ) as x (e) cross join lateral (select e as t) y
  loop
    execute format(
      'create trigger sync_log_after after insert or update on public.%1$I for each row execute function public.sync_log_change(%2$L)',
      v_e.tbl, v_e.entity
    );
    execute format(
      'create trigger sync_log_before_delete before delete on public.%1$I for each row execute function public.sync_log_change(%2$L)',
      v_e.tbl, v_e.entity
    );
  end loop;
end;
$$;

revoke execute on function
  public.sync_entity_config(text), public.sync_log_change(), public.sync_assign_seq(), public.sync_forget_org()
  from public, anon, authenticated;
