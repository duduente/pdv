-- Only run in an empty, disposable database named calendar_sync_test.
do $$ begin
  if current_database() <> 'calendar_sync_test' then raise exception 'Disposable test database required'; end if;
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role; end if;
end $$;
create table public.establishments (id text primary key);
create table public.establishment_memberships (
  user_id uuid not null,
  establishment_id text not null references public.establishments(id),
  primary key(user_id, establishment_id)
);
create table public.tenant_records (
  storage_key text primary key,
  tenant_id text references public.establishments(id),
  value jsonb not null,
  updated_at timestamptz not null default now()
);
create function public.has_store_permission(text, text) returns boolean language sql as $$ select false $$;
insert into public.establishments values ('test');
insert into public.establishment_memberships values
  ('00000000-0000-0000-0000-000000000001', 'test'),
  ('00000000-0000-0000-0000-000000000002', 'test'),
  ('00000000-0000-0000-0000-000000000003', 'test');
insert into public.tenant_records (storage_key, tenant_id, value) values
  ('appointments:test', 'test', '[
    {"id":"a","professional":"Ana"},
    {"id":"b","professional":"Bruno"},
    {"id":"c","professional":"Desconhecido"},
    {"id":"d","professional":"Qualquer profissional"},
    {"id":"e","professional":"ana"}
  ]'),
  ('store-finances:test', 'test', '{"employees":{"employees":[
    {"name":"Ana","userId":"00000000-0000-0000-0000-000000000001","active":true},
    {"name":"Ana","userId":"00000000-0000-0000-0000-000000000002","active":false},
    {"name":"Bruno","userId":"00000000-0000-0000-0000-000000000002","active":true},
    {"name":"Bruno","userId":"00000000-0000-0000-0000-000000000003","active":true}
  ]}}'),
  ('services:test', 'test', '[{"name":"Corte","duration":30}]');
