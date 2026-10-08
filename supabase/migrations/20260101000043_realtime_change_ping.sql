-- After a change gets its commit-ordered seq, ping the topics allowed to see it. Pings carry only
-- the seq and entity name (never row data or keys); clients then call sync_pull.
-- Meta entities ping the org topic; contact-scoped entities ping each pool topic of the contact.
-- Reminders (may be private) and access_revoked (per-user) are never broadcast.
create or replace function public.sync_assign_seq()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_seq bigint;
  v_kind text;
  v_pool uuid;
begin
  if not exists (select 1 from public.orgs where id = new.org_id) then
    delete from public.sync_changes where id = new.id;
    return null;
  end if;
  insert into public.org_sync_state (org_id, last_seq) values (new.org_id, 1)
  on conflict (org_id) do update set last_seq = public.org_sync_state.last_seq + 1
  returning last_seq into v_seq;
  update public.sync_changes set seq = v_seq where id = new.id;

  select kind into v_kind from public.sync_entity_config(new.entity);
  if v_kind = 'meta' then
    perform realtime.send(jsonb_build_object('seq', v_seq, 'entity', new.entity), 'change', 'org:' || new.org_id, true);
  elsif v_kind = 'contact' then
    foreach v_pool in array coalesce(new.pool_ids, '{}') loop
      perform realtime.send(jsonb_build_object('seq', v_seq, 'entity', new.entity), 'change', 'pool:' || v_pool, true);
    end loop;
  end if;
  return null;
end;
$$;
