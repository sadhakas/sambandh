create table public.bulk_operations (
  id uuid primary key,
  actor_id uuid not null,
  kind text not null,
  result jsonb,
  created_at timestamptz not null default now()
);

alter table public.bulk_operations enable row level security;
revoke all on public.bulk_operations from anon, authenticated;

create function public.bulk_begin(p_operation_id uuid, p_kind text, p_contact_ids uuid[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_op public.bulk_operations;
begin
  if auth.uid() is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_operation_id is null or p_contact_ids is null then
    raise exception 'invalid_arguments' using errcode = '22023';
  end if;
  if cardinality(p_contact_ids) > 500 then
    raise exception 'batch_too_large' using errcode = '22023';
  end if;
  insert into public.bulk_operations (id, actor_id, kind) values (p_operation_id, auth.uid(), p_kind)
  on conflict (id) do nothing;
  if not found then
    select * into v_op from public.bulk_operations where id = p_operation_id;
    if v_op.actor_id <> auth.uid() or v_op.kind <> p_kind then
      raise exception 'forbidden' using errcode = '42501';
    end if;
    return v_op.result;
  end if;
  perform set_config('app.bulk_operation_id', p_operation_id::text, true);
  return null;
end;
$$;

create function public.bulk_finish(p_operation_id uuid, p_total int, p_applied int, p_existing int)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_result jsonb := jsonb_build_object(
    'operation_id', p_operation_id,
    'applied', p_applied,
    'skipped', p_total - p_applied,
    'skipped_existing', p_existing
  );
begin
  perform set_config('app.bulk_operation_id', '', true);
  update public.bulk_operations set result = v_result where id = p_operation_id;
  return v_result;
end;
$$;

revoke execute on function
  public.bulk_begin(uuid, text, uuid[]),
  public.bulk_finish(uuid, int, int, int)
  from public, anon, authenticated;
