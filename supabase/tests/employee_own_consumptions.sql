-- Run only against an empty disposable database named employee_consumptions_test.
do $$ begin
  if current_database() <> 'employee_consumptions_test' then raise exception 'Disposable database required'; end if;
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
end $$;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
create table public.establishments (id text primary key, modules jsonb not null);
create table public.establishment_memberships (user_id uuid not null, establishment_id text not null);
create table public.tenant_records (tenant_id text, storage_key text primary key, value jsonb not null);
insert into public.establishments values ('a', '{"employees":true}'), ('b', '{"employees":true}'), ('disabled', '{"employees":false}');
insert into public.establishment_memberships values
  ('00000000-0000-0000-0000-000000000001', 'a'),
  ('00000000-0000-0000-0000-000000000002', 'a'),
  ('00000000-0000-0000-0000-000000000003', 'a'),
  ('00000000-0000-0000-0000-000000000001', 'disabled');
insert into public.tenant_records values ('a', 'store-finances:a', '{
  "employees":{"employees":[
    {"id":"a1","name":"Ana","userId":"00000000-0000-0000-0000-000000000001","salaryCents":12345},
    {"id":"b1","name":"Bia","userId":"00000000-0000-0000-0000-000000000002","salaryCents":99999}
  ],"consumptions":[
    {"consumptionId":"1","employeeId":"a1","month":"2026-01","amountCents":1000,"discountPercent":0,"private":"secret"},
    {"consumptionId":"2","employeeId":"b1","month":"2026-01","amountCents":2000,"discountPercent":0}
  ],"settlements":[{"private":"secret"}]}
}');
\ir ../migrations/20261204050000_employee_own_consumptions.sql
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
do $$
declare result jsonb;
begin
  result := public.get_my_employee_consumptions('a');
  if result ->> 'employeeName' <> 'Ana'
    or jsonb_array_length(result -> 'consumptions') <> 1
    or result #>> '{consumptions,0,consumptionId}' <> '1'
    or result::text like '%secret%' or result::text like '%99999%' then
    raise exception 'Projection leaked or omitted data: %', result;
  end if;
  begin
    perform public.get_my_employee_consumptions('b');
    raise exception 'Cross-tenant access allowed';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.get_my_employee_consumptions('disabled');
    raise exception 'Disabled module access allowed';
  exception when insufficient_privilege then null;
  end;
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000003', false);
do $$ begin
  begin
    perform public.get_my_employee_consumptions('a');
    raise exception 'Unlinked user allowed';
  exception when insufficient_privilege then null;
  end;
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
reset role;
update public.tenant_records set value = jsonb_set(value, '{employees,employees,1,userId}', '"00000000-0000-0000-0000-000000000001"')
  where storage_key = 'store-finances:a';
set role authenticated;
do $$ begin
  begin
    perform public.get_my_employee_consumptions('a');
    raise exception 'Duplicate user links accepted';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
update public.tenant_records set value = jsonb_set(value, '{employees,employees,1,userId}', '"00000000-0000-0000-0000-000000000002"')
  where storage_key = 'store-finances:a';
update public.tenant_records set value = jsonb_set(value, '{employees,employees,1,id}', '"a1"')
  where storage_key = 'store-finances:a';
set role authenticated;
do $$ begin
  begin
    perform public.get_my_employee_consumptions('a');
    raise exception 'Duplicate employee IDs accepted';
  exception when invalid_parameter_value then null;
  end;
end $$;
reset role;
do $$ begin
  if has_function_privilege('anon', 'public.get_my_employee_consumptions(text)', 'EXECUTE') then
    raise exception 'Anonymous execution allowed';
  end if;
end $$;
