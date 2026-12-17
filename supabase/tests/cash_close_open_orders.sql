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
  ('a', 'cash-register:a', '{"activeSessionId":"s","sessions":[{"id":"s","openingAmount":50}],"sales":[],"movements":[]}'),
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

create schema auth;
grant usage on schema auth to authenticated;
create function auth.uid() returns uuid language sql as $$ select '11111111-1111-1111-1111-111111111111'::uuid $$;
\ir ../migrations/20261215000000_cash_session_settlement.sql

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
    perform public.close_cash_session('a', register_value, 60, 'close-a', 'Ana');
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

do $$ begin
  perform set_config('app.atomic_employee_write', '1', true);
  update public.tenant_records set value = value || '{
    "sales":[
      {"sessionId":"s","paymentMethod":"dinheiro","total":10},
      {"sessionId":"s","paymentMethod":"dinheiro","total":50,"paymentSplits":[{"method":"dinheiro","amount":12.35},{"method":"pix","amount":37.65}]},
      {"sessionId":"s","paymentMethod":"dinheiro","total":80,"status":"cancelled"},
      {"sessionId":"other","paymentMethod":"dinheiro","total":100}
    ],
    "movements":[
      {"sessionId":"s","type":"supply","amount":5},
      {"sessionId":"s","type":"withdrawal","amount":15},
      {"sessionId":"s","type":"withdrawal","amount":40,"cancelledAt":"2026-01-01"}
    ],"auditEvents":[{"id":"open"}]
  }'::jsonb where storage_key = 'cash-register:a';
end $$;
set role authenticated;
do $$
declare register_value jsonb; result jsonb;
begin
  select value into register_value from public.tenant_records where storage_key = 'cash-register:a';
  begin
    perform public.commit_employee_records('a', jsonb_build_array(jsonb_build_object(
      'key','cash-register:a','exists',true,'expected',register_value,'write',true,
      'value',jsonb_set(register_value, '{activeSessionId}', 'null'))));
    raise exception 'Incomplete close accepted';
  exception when check_violation then null;
  end;
  begin
    perform public.close_cash_session('a', register_value, -1, 'bad', 'Ana');
    raise exception 'Negative count accepted';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.close_cash_session('a', register_value, 60, null, 'Ana');
    raise exception 'Missing audit ID accepted';
  exception when check_violation then null;
  end;
  result := public.close_cash_session('a', register_value, 60, 'close-a', 'Ana');
  if not (result @> '{"activeSessionId":null,"sessions":[{"id":"s","expectedCash":62.35,"countedCash":60,"difference":-2.35}],
    "auditEvents":[{"id":"open"},{"id":"close-a","action":"closed","actorName":"Ana","entityId":"s"}]}')
    or result -> 'movements' is distinct from register_value -> 'movements'
    or result -> 'sales' is distinct from register_value -> 'sales'
    or result #>> '{auditEvents,1,actorId}' is distinct from auth.uid()::text
    or result #>> '{sessions,0,closedAt}' is null
    or result #>> '{sessions,0,closedAt}' is distinct from result #>> '{auditEvents,1,occurredAt}'
    or result is distinct from (select value from public.tenant_records where storage_key='cash-register:a')
  then raise exception 'Incorrect settlement: %', result; end if;
  begin
    perform public.close_cash_session('a', register_value, 60, 'second', 'Ana');
    raise exception 'Duplicate close accepted';
  exception when serialization_failure then null;
  end;
end $$;
reset role;
