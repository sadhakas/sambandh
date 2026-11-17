-- SPEC v3 Appendix A: org owners and admins move contacts from one pool to another in one step.
-- The contact joins the target pool before it leaves the source, so it is never without a pool.
create function public.move_contacts(p_contact_ids uuid[], p_from_pool uuid, p_to_pool uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_from public.pools;
  v_to public.pools;
  v_id uuid;
  v_moved integer := 0;
begin
  select * into v_from from public.pools where id = p_from_pool;
  select * into v_to from public.pools where id = p_to_pool;
  if v_from.id is null or v_to.id is null or v_from.org_id <> v_to.org_id then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  perform public.assert_org_admin(v_from.org_id);
  if p_from_pool = p_to_pool or coalesce(cardinality(p_contact_ids), 0) > 5000 then
    raise exception 'invalid_move' using errcode = '22023';
  end if;
  if v_to.archived then
    raise exception 'pool_archived' using errcode = '22023';
  end if;
  for v_id in
    select c.id from public.contacts c
    join public.contact_pools cp on cp.contact_id = c.id and cp.pool_id = p_from_pool
    where c.id = any (coalesce(p_contact_ids, '{}'))
    order by c.id
    for update of c
  loop
    insert into public.contact_pools (contact_id, pool_id, org_id, added_by)
    values (v_id, p_to_pool, v_from.org_id, auth.uid())
    on conflict do nothing;
    delete from public.contact_pools where contact_id = v_id and pool_id = p_from_pool;
    update public.contacts set updated_at = now() where id = v_id;
    v_moved := v_moved + 1;
  end loop;
  return v_moved;
end;
$$;

revoke execute on function public.move_contacts(uuid[], uuid, uuid) from public, anon;
grant execute on function public.move_contacts(uuid[], uuid, uuid) to authenticated;
