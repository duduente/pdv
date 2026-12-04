do $$ begin
  if current_database() <> 'calendar_sync_test' then raise exception 'Disposable test database required'; end if;
end $$;
select pg_sleep(1);
do $$
declare
  result text;
begin
  result := public.apply_google_calendar_change(
    'test', 'current', '00000000-0000-0000-0000-000000000002',
    '{"id":"current","professional":"Bruno","service":"Corte","durationMinutes":30,"date":"2026-12-10","time":"11:30","status":"confirmed"}',
    '2026-12-10', '13:00', false
  );
  if result <> 'changed_in_pdv' then raise exception 'Versão concorrente não foi detectada: %', result; end if;
  if (select value -> 1 ->> 'time' from public.tenant_records where storage_key = 'appointments:test') <> '12:00' then
    raise exception 'A alteração concorrente foi sobrescrita';
  end if;
end $$;
