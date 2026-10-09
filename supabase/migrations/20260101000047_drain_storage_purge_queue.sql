create function public.url_encode_path(p_path text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_bytes bytea := convert_to(p_path, 'UTF8');
  v_out text := '';
  v_b integer;
begin
  for i in 0 .. length(v_bytes) - 1 loop
    v_b := get_byte(v_bytes, i);
    if (v_b between 48 and 57) or (v_b between 65 and 90) or (v_b between 97 and 122) or v_b in (45, 46, 95, 126, 47) then
      v_out := v_out || chr(v_b);
    else
      v_out := v_out || '%' || upper(lpad(to_hex(v_b), 2, '0'));
    end if;
  end loop;
  return v_out;
end;
$$;

revoke execute on function public.url_encode_path(text) from public, anon, authenticated, service_role;

-- pg_net is asynchronous: a run settles responses of earlier requests, then sends new ones.
create function public.drain_storage_purge_queue(p_batch integer default 100)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_base text;
  v_key text;
  r record;
  v_resp record;
  v_deleted integer := 0;
  v_failed integer := 0;
  v_sent integer := 0;
begin
  select s.decrypted_secret into v_base from vault.decrypted_secrets s where s.name = 'storage_base_url';
  select s.decrypted_secret into v_key from vault.decrypted_secrets s where s.name = 'storage_service_key';
  if v_base is null or v_key is null then
    raise exception 'storage_vault_not_configured' using errcode = '55000';
  end if;
  v_base := rtrim(v_base, '/');

  for r in
    select q.bucket_id, q.name, q.request_id, q.requested_at, q.tries
    from public.storage_purge_queue q
    where q.request_id is not null
    order by q.queued_at
    limit p_batch
    for update skip locked
  loop
    select s.status_code, s.error_msg, s.content into v_resp from net._http_response s where s.id = r.request_id;
    -- Storage reports a missing object as HTTP 400 with statusCode 404 in the body
    if found and (v_resp.status_code between 200 and 299 or v_resp.status_code = 404
        or (v_resp.status_code = 400 and v_resp.content like '%"statusCode":"404"%')) then
      delete from public.storage_purge_queue q where q.bucket_id = r.bucket_id and q.name = r.name;
      v_deleted := v_deleted + 1;
    elsif found or r.requested_at < now() - interval '10 minutes' then
      update public.storage_purge_queue q
      set tries = q.tries + 1,
          last_error = coalesce(v_resp.error_msg, 'http ' || v_resp.status_code::text, 'no response'),
          request_id = null,
          next_attempt_at = now() + least(interval '1 hour', interval '1 minute' * power(2, least(q.tries, 10)))
      where q.bucket_id = r.bucket_id and q.name = r.name;
      v_failed := v_failed + 1;
    end if;
  end loop;

  for r in
    select q.bucket_id, q.name
    from public.storage_purge_queue q
    where q.request_id is null and q.next_attempt_at <= now()
    order by q.queued_at
    limit p_batch
    for update skip locked
  loop
    update public.storage_purge_queue q
    set request_id = net.http_delete(
          url := v_base || '/storage/v1/object/' || public.url_encode_path(r.bucket_id || '/' || r.name),
          headers := jsonb_build_object('Authorization', 'Bearer ' || v_key, 'apikey', v_key)
        ),
        requested_at = now()
    where q.bucket_id = r.bucket_id and q.name = r.name;
    v_sent := v_sent + 1;
  end loop;

  return jsonb_build_object('deleted', v_deleted, 'failed', v_failed, 'sent', v_sent);
end;
$$;

revoke execute on function public.drain_storage_purge_queue(integer) from public, anon, authenticated, service_role;

select cron.schedule('drain-storage-purge-queue', '* * * * *', 'select public.drain_storage_purge_queue()');
