-- Draft: do not apply until synchronization is completed and tested.
create table public.google_calendar_oauth_states (
  state_hash text primary key,
  tenant_id text not null,
  staff_user_id uuid not null,
  code_verifier text not null,
  expires_at timestamptz not null,
  foreign key (staff_user_id, tenant_id)
    references public.establishment_memberships(user_id, establishment_id) on delete cascade
);

create table public.google_calendar_connections (
  tenant_id text not null,
  staff_user_id uuid not null,
  encrypted_refresh_token text not null,
  google_subject text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (tenant_id, staff_user_id),
  foreign key (staff_user_id, tenant_id)
    references public.establishment_memberships(user_id, establishment_id) on delete cascade
);

create index google_calendar_oauth_states_expiry_idx on public.google_calendar_oauth_states(expires_at);
alter table public.google_calendar_oauth_states enable row level security;
alter table public.google_calendar_connections enable row level security;
revoke all on public.google_calendar_oauth_states from public, anon, authenticated;
revoke all on public.google_calendar_connections from public, anon, authenticated;
grant select, insert, update, delete on public.google_calendar_oauth_states to service_role;
grant select, insert, update, delete on public.google_calendar_connections to service_role;

create or replace function public.save_google_calendar_connection(
  target_tenant text, target_staff uuid, target_subject text, encrypted_token text
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if coalesce(target_tenant, '') = '' or target_staff is null
    or coalesce(target_subject, '') = '' or coalesce(encrypted_token, '') = '' then
    raise exception 'Dados de conexão inválidos.' using errcode = '22023';
  end if;
  insert into public.google_calendar_connections
    (tenant_id, staff_user_id, google_subject, encrypted_refresh_token)
  values (target_tenant, target_staff, target_subject, encrypted_token)
  on conflict (tenant_id, staff_user_id) do update
    set encrypted_refresh_token = excluded.encrypted_refresh_token, updated_at = now()
    where google_calendar_connections.google_subject = excluded.google_subject;
  return found;
end;
$$;
revoke all on function public.save_google_calendar_connection(text, uuid, text, text) from public, anon, authenticated;
grant execute on function public.save_google_calendar_connection(text, uuid, text, text) to service_role;
