do $$
begin
  if current_database() <> 'calendar_sync_test' then raise exception 'Disposable test database required'; end if;
  if has_table_privilege('authenticated', 'public.google_calendar_connections', 'SELECT')
    or has_table_privilege('anon', 'public.google_calendar_oauth_states', 'SELECT')
    or has_table_privilege('authenticated', 'public.google_calendar_event_links', 'SELECT')
    or not has_table_privilege('service_role', 'public.google_calendar_connections', 'INSERT')
    or not has_table_privilege('service_role', 'public.google_calendar_oauth_states', 'DELETE')
    or has_function_privilege('authenticated', 'public.save_google_calendar_connection(text,uuid,text,text)', 'EXECUTE') then
    raise exception 'Permissões dos tokens ou estados OAuth estão incorretas';
  end if;
  if not (select relrowsecurity from pg_class where oid = 'public.google_calendar_connections'::regclass)
    or not (select relrowsecurity from pg_class where oid = 'public.google_calendar_oauth_states'::regclass)
    or not (select relrowsecurity from pg_class where oid = 'public.google_calendar_event_links'::regclass) then
    raise exception 'RLS dos tokens ou estados OAuth está desabilitado';
  end if;
end $$;
do $$
declare
  staff uuid := '00000000-0000-0000-0000-000000000002';
begin
  if not public.save_google_calendar_connection('test', staff, 'google-a', 'encrypted-a') then
    raise exception 'Conexão inicial não foi salva';
  end if;
  if public.save_google_calendar_connection('test', staff, 'google-b', 'encrypted-b') then
    raise exception 'Uma conta Google diferente substituiu a conexão existente';
  end if;
  if (select encrypted_refresh_token from public.google_calendar_connections
      where tenant_id = 'test' and staff_user_id = staff) <> 'encrypted-a' then
    raise exception 'Token da conta anterior foi sobrescrito';
  end if;
  if not public.save_google_calendar_connection('test', staff, 'google-a', 'encrypted-a2') then
    raise exception 'Reconexão da mesma conta não foi salva';
  end if;
end $$;
