-- Run only against an empty disposable database named cash_close_test.
do $$ begin
  if current_database() <> 'cash_close_test' then raise exception 'Disposable database required'; end if;
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
end $$;
create table public.tenant_records (
  tenant_id text not null,
  storage_key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);
insert into public.tenant_records (tenant_id, storage_key, value) values
  ('a', 'cash-register:a', '{"activeSessionId":"s","sessions":[{"id":"s"}],"sales":[],"movements":[]}'),
  ('a', 'menu-orders:a', '[{"status":"pending","deliveryStatus":"production"}]'),
  ('a', 'commands:a', '[{"status":"open"}]'),
  ('b', 'menu-orders:b', '[{"status":"pending"}]');
alter table public.tenant_records enable row level security;
create policy cashier_read on public.tenant_records for select to authenticated using (storage_key = 'cash-register:a');
create policy cashier_update on public.tenant_records for update to authenticated using (storage_key = 'cash-register:a') with check (storage_key = 'cash-register:a');
grant select, update on public.tenant_records to authenticated;
create function public.has_store_permission(text, text) returns boolean language sql stable as $$ select false $$;
\ir ../migrations/20261112020000_atomic_employee_records.sql
\ir ../migrations/20261204060000_prevent_cash_close_with_open_orders.sql

set role authenticated;
do $$
declare register_value jsonb;
begin
  if exists (select 1 from public.tenant_records where storage_key = 'menu-orders:a') then
    raise exception 'Cashier can read private order data';
  end if;
  select value into register_value from public.tenant_records where storage_key = 'cash-register:a';
  begin
    perform public.commit_employee_records('a', jsonb_build_array(jsonb_build_object(
      'key', 'cash-register:a', 'exists', true, 'expected', register_value, 'write', true,
      'value', jsonb_set(register_value, '{activeSessionId}', 'null')
    )));
    raise exception 'Cash closed despite hidden open orders';
  exception when check_violation then null;
  end;
  begin
    perform public.close_cash_session('a', register_value, jsonb_set(register_value, '{activeSessionId}', 'null'));
    raise exception 'Cash closing RPC ignored hidden open orders';
  exception when check_violation then null;
  end;
end $$;
reset role;

do $$
declare order_value jsonb;
begin
  perform set_config('app.atomic_employee_write', '1', true);
  update public.tenant_records set value = '[]' where storage_key = 'commands:a';
  for order_value in select * from jsonb_array_elements('[
    {"status":"pending"},
    {"status":"paid","deliveryStatus":"production"},
    {"status":"pending","deliveryStatus":"dispatched"},
    {"status":"pending","deliveryStatus":"finalized"}
  ]'::jsonb) loop
    update public.tenant_records set value = jsonb_build_array(order_value) where storage_key = 'menu-orders:a';
    begin
      update public.tenant_records set value = jsonb_set(value, '{activeSessionId}', 'null')
        where storage_key = 'cash-register:a';
      raise exception 'Unfinished order allowed closure: %', order_value;
    exception when check_violation then null;
    end;
  end loop;
  update public.tenant_records set value = '[]' where storage_key = 'menu-orders:a';
  update public.tenant_records set value = '[{"status":"open"}]' where storage_key = 'commands:a';
  begin
    update public.tenant_records set value = jsonb_set(value, '{sessions,0,closedAt}', '"2026-01-01T10:00:00Z"')
      where storage_key = 'cash-register:a';
    raise exception 'Open command allowed the session to be closed';
  exception when check_violation then null;
  end;
  update public.tenant_records set value = 'null' where storage_key = 'commands:a';
  begin
    update public.tenant_records set value = jsonb_set(value, '{activeSessionId}', 'null')
      where storage_key = 'cash-register:a';
    raise exception 'Malformed commands allowed closure';
  exception when invalid_parameter_value then null;
  end;
  update public.tenant_records set value = '[{"status":"paid"}]' where storage_key = 'commands:a';
  update public.tenant_records set value = '[
    {"status":"pending","deliveryStatus":"cancelled"},
    {"status":"paid","deliveryStatus":"finalized"},
    {"status":"paid"}
  ]' where storage_key = 'menu-orders:a';
  perform set_config('app.atomic_employee_write', '0', true);
end $$;

set role authenticated;
do $$
declare register_value jsonb;
begin
  select value into register_value from public.tenant_records where storage_key = 'cash-register:a';
  perform public.close_cash_session('a', register_value, jsonb_set(register_value, '{activeSessionId}', 'null'));
  if (select value ->> 'activeSessionId' from public.tenant_records where storage_key = 'cash-register:a') is not null then
    raise exception 'Cash should have closed';
  end if;
end $$;
reset role;
