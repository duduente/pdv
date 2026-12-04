begin;
do $$ begin
  if current_database() <> 'calendar_sync_test' then raise exception 'Disposable test database required'; end if;
end $$;
select pg_advisory_xact_lock(hashtextextended('appointments:test', 0));
update public.tenant_records set value = jsonb_set(value, '{1,time}', '"12:00"')
  where storage_key = 'appointments:test';
select pg_sleep(4);
commit;
