-- Google Calendar setup. Apply once after existing PDV migrations.

begin;

-- Appointment data remains in tenant_records. This sidecar does not expose
-- employee financial data and is maintained in the same transaction.
create table public.appointment_staff_links (
  tenant_id text not null references public.establishments(id) on delete cascade,
  appointment_id text not null,
  staff_user_id uuid,
  professional_name text not null,
  staff_review_reason text,
  primary key (tenant_id, appointment_id),
  foreign key (staff_user_id, tenant_id)
    references public.establishment_memberships(user_id, establishment_id) on delete set null (staff_user_id)
);

alter table public.appointment_staff_links enable row level security;
revoke all on public.appointment_staff_links from public, anon, authenticated;
grant select on public.appointment_staff_links to authenticated;
grant select, insert, update, delete on public.appointment_staff_links to service_role;
create policy "appointment staff links visible to appointment managers"
  on public.appointment_staff_links for select to authenticated
  using (public.has_store_permission(tenant_id, 'agendamento'));

create or replace function public.mark_removed_appointment_staff()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if old.staff_user_id is not null and new.staff_user_id is null
    and new.staff_review_reason is null
    and new.professional_name <> 'Qualquer profissional' then
    new.staff_review_reason := 'staff_not_found';
  end if;
  return new;
end;
$$;
revoke all on function public.mark_removed_appointment_staff() from public, anon, authenticated;
create trigger mark_removed_appointment_staff
  before update on public.appointment_staff_links
  for each row execute function public.mark_removed_appointment_staff();

create or replace function public.refresh_appointment_staff_links(target_tenant text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  appointment_list jsonb;
  employee_list jsonb;
  item jsonb;
  candidate_count integer;
  candidate uuid;
  current_name text;
  reason text;
begin
  perform pg_advisory_xact_lock(hashtextextended('appointment-staff-links:' || target_tenant, 0));
  select value into appointment_list from public.tenant_records
    where storage_key = 'appointments:' || target_tenant and tenant_id = target_tenant;
  if appointment_list is null then
    return;
  end if;
  if jsonb_typeof(appointment_list) <> 'array' then
    raise exception 'Lista de agendamentos inválida na loja %.', target_tenant;
  end if;
  if exists (
    select 1 from jsonb_array_elements(appointment_list) entry
    where jsonb_typeof(entry) <> 'object' or coalesce(entry ->> 'id', '') = ''
  ) or (select count(*) from jsonb_array_elements(appointment_list))
    <> (select count(distinct entry ->> 'id') from jsonb_array_elements(appointment_list) entry) then
    raise exception 'Agendamentos sem identificador único na loja %.', target_tenant;
  end if;

  select value #> '{employees,employees}' into employee_list from public.tenant_records
    where storage_key = 'store-finances:' || target_tenant and tenant_id = target_tenant;
  if employee_list is null then
    employee_list := '[]'::jsonb;
  elsif jsonb_typeof(employee_list) <> 'array' then
    raise exception 'Lista de funcionários inválida na loja %.', target_tenant;
  end if;

  for item in select entry from jsonb_array_elements(appointment_list) entry loop
    current_name := coalesce(item ->> 'professional', '');
    candidate := null;
    reason := null;
    if current_name <> 'Qualquer profissional' then
      select count(*), (array_agg(m.user_id))[1]
      into candidate_count, candidate
      from jsonb_array_elements(employee_list) employee
      join public.establishment_memberships m
        on m.establishment_id = target_tenant and m.user_id::text = employee ->> 'userId'
      where employee ->> 'name' = current_name
        and employee -> 'active' = 'true'::jsonb;
      if candidate_count <> 1 then
        candidate := null;
        reason := case when candidate_count = 0 then 'staff_not_found' else 'staff_ambiguous' end;
      end if;
    end if;
    insert into public.appointment_staff_links
      (tenant_id, appointment_id, staff_user_id, professional_name, staff_review_reason)
    values (target_tenant, item ->> 'id', candidate, current_name, reason)
    on conflict (tenant_id, appointment_id) do update
      set staff_user_id = excluded.staff_user_id,
          professional_name = excluded.professional_name,
          staff_review_reason = excluded.staff_review_reason;
  end loop;

  delete from public.appointment_staff_links link
    where link.tenant_id = target_tenant
      and not exists (
        select 1 from jsonb_array_elements(appointment_list) as entry(value)
        where entry.value ->> 'id' = link.appointment_id
      );
end;
$$;
revoke all on function public.refresh_appointment_staff_links(text) from public, anon, authenticated;

create or replace function public.update_appointment_staff_links()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.tenant_id is not null and new.storage_key in
      ('appointments:' || new.tenant_id, 'store-finances:' || new.tenant_id) then
    perform public.refresh_appointment_staff_links(new.tenant_id);
  end if;
  return new;
end;
$$;
revoke all on function public.update_appointment_staff_links() from public, anon, authenticated;

create trigger update_appointment_staff_links
  after insert or update of value on public.tenant_records
  for each row execute function public.update_appointment_staff_links();

do $$
declare
  tenant record;
begin
  for tenant in
    select tenant_id from public.tenant_records
    where tenant_id is not null and storage_key = 'appointments:' || tenant_id
    order by tenant_id
  loop
    perform public.refresh_appointment_staff_links(tenant.tenant_id);
  end loop;
end;
$$;
alter table public.appointment_staff_links add column sync_review_reason text;

-- Only the server-side synchronization worker may apply external changes.
create or replace function public.apply_google_calendar_change(
  target_tenant text,
  target_appointment text,
  target_staff uuid,
  expected_appointment jsonb,
  new_date text,
  new_time text,
  cancel_appointment boolean
)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  record_value jsonb;
  actual jsonb;
  candidate jsonb;
  other jsonb;
  duration integer;
  other_duration integer;
  start_time timestamp;
  other_start timestamp;
  mapped_staff uuid;
  other_staff uuid;
  reason text;
  updated_value jsonb;
  prior_setting text;
begin
  if target_tenant is null or target_tenant = '' or target_appointment is null
    or target_staff is null or expected_appointment is null or cancel_appointment is null then
    raise exception 'Solicitação de sincronização inválida.' using errcode = '22023';
  end if;

  -- Match the lock order of commit_employee_records before reading either record.
  perform pg_advisory_xact_lock(hashtextextended('appointments:' || target_tenant, 0));
  perform pg_advisory_xact_lock(hashtextextended('store-finances:' || target_tenant, 0));
  select value into record_value from public.tenant_records
    where storage_key = 'appointments:' || target_tenant and tenant_id = target_tenant for update;
  if jsonb_typeof(record_value) is distinct from 'array' then
    raise exception 'Lista de agendamentos indisponível.' using errcode = '22023';
  end if;
  select item into actual from jsonb_array_elements(record_value) item
    where item ->> 'id' = target_appointment;
  if actual is null then
    raise exception 'Agendamento não encontrado.' using errcode = '22023';
  end if;

  perform public.refresh_appointment_staff_links(target_tenant);
  select staff_user_id into mapped_staff from public.appointment_staff_links
    where tenant_id = target_tenant and appointment_id = target_appointment;
  if actual is distinct from expected_appointment then
    reason := 'changed_in_pdv';
  elsif mapped_staff is distinct from target_staff then
    reason := 'staff_changed';
  elsif actual ->> 'paymentStatus' = 'paid' then
    reason := 'paid';
  elsif cancel_appointment then
    candidate := jsonb_set(actual, '{status}', '"cancelled"'::jsonb);
  else
    if new_date !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      or new_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
      or new_date is null or new_time is null then
      raise exception 'Data ou horário inválido.' using errcode = '22023';
    end if;
    start_time := (new_date || ' ' || new_time)::timestamp;
    if coalesce(actual ->> 'durationMinutes', '') ~ '^[0-9]{1,4}$' then
      duration := (actual ->> 'durationMinutes')::integer;
    end if;
    if duration is null or duration not between 1 and 1440 then
      reason := 'duration_unknown';
    end if;
    if reason is null then
      for other in select item from jsonb_array_elements(record_value) item
        where item ->> 'id' <> target_appointment
          and coalesce(item ->> 'status', '') <> 'cancelled'
      loop
        select staff_user_id into other_staff from public.appointment_staff_links
          where tenant_id = target_tenant and appointment_id = other ->> 'id';
        if other_staff is not null and other_staff <> target_staff then
          continue;
        end if;
        if coalesce(other ->> 'date', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
          or coalesce(other ->> 'time', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
          reason := 'conflict_unknown';
          exit;
        end if;
        other_start := ((other ->> 'date') || ' ' || (other ->> 'time'))::timestamp;
        -- Even the maximum supported duration cannot overlap outside this window.
        if other_start >= start_time + interval '1440 minutes'
          or start_time >= other_start + interval '1440 minutes' then
          continue;
        end if;
        other_duration := null;
        if coalesce(other ->> 'durationMinutes', '') ~ '^[0-9]{1,4}$' then
          other_duration := (other ->> 'durationMinutes')::integer;
        end if;
        if other_duration is null or other_duration not between 1 and 1440 then
          reason := 'conflict_unknown';
          exit;
        end if;
        if start_time < other_start + make_interval(mins => other_duration)
          and other_start < start_time + make_interval(mins => duration) then
          reason := 'overlap';
          exit;
        end if;
      end loop;
    end if;
    if reason is null then
      candidate := jsonb_set(jsonb_set(actual, '{date}', to_jsonb(new_date)), '{time}', to_jsonb(new_time));
    end if;
  end if;

  if reason is not null then
    update public.appointment_staff_links set sync_review_reason = reason
      where tenant_id = target_tenant and appointment_id = target_appointment;
    return reason;
  end if;
  select jsonb_agg(case when item ->> 'id' = target_appointment then candidate else item end order by ordinality)
    into updated_value from jsonb_array_elements(record_value) with ordinality as a(item, ordinality);
  prior_setting := current_setting('app.atomic_employee_write', true);
  perform set_config('app.atomic_employee_write', '1', true);
  update public.tenant_records set value = updated_value, updated_at = now()
    where storage_key = 'appointments:' || target_tenant and tenant_id = target_tenant;
  perform set_config('app.atomic_employee_write', coalesce(prior_setting, '0'), true);
  update public.appointment_staff_links set sync_review_reason = null
    where tenant_id = target_tenant and appointment_id = target_appointment;
  return 'applied';
end;
$$;
revoke all on function public.apply_google_calendar_change(text, text, uuid, jsonb, text, text, boolean)
  from public, anon, authenticated;
grant execute on function public.apply_google_calendar_change(text, text, uuid, jsonb, text, text, boolean)
  to service_role;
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
create table public.google_calendar_event_links (
  tenant_id text not null references public.establishments(id) on delete cascade,
  appointment_id text not null,
  staff_user_id uuid not null,
  event_id text not null,
  appointment_snapshot jsonb not null,
  google_date text not null,
  google_time text not null,
  google_etag text,
  remote_deleted boolean not null default false,
  primary key (tenant_id, appointment_id),
  unique (staff_user_id, event_id)
);

alter table public.google_calendar_event_links enable row level security;
revoke all on public.google_calendar_event_links from public, anon, authenticated;
grant select, insert, update, delete on public.google_calendar_event_links to service_role;

-- A remote write is not a new baseline if the booking changed during the request.
create or replace function public.remember_google_calendar_baseline(
  target_tenant text,
  target_appointment text,
  target_staff uuid,
  target_event text,
  expected_appointment jsonb,
  google_etag text,
  remote_deleted boolean
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  actual jsonb;
  mapped_staff uuid;
  staff_reason text;
  sync_reason text;
begin
  if target_tenant is null or target_tenant = '' or target_appointment is null or target_appointment = ''
    or target_staff is null or target_event is null
    or length(target_event) not between 5 and 1024 or target_event !~ '^[a-v0-9]+$'
    or expected_appointment is null or remote_deleted is null
    or (not remote_deleted and coalesce(google_etag, '') = '') then
    raise exception 'Dados de sincronização inválidos.' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('appointments:' || target_tenant, 0));
  perform pg_advisory_xact_lock(hashtextextended('store-finances:' || target_tenant, 0));
  select item into actual from public.tenant_records record,
    jsonb_array_elements(record.value) item
    where record.storage_key = 'appointments:' || target_tenant and record.tenant_id = target_tenant
      and item ->> 'id' = target_appointment;
  if actual is distinct from expected_appointment then return false; end if;
  perform public.refresh_appointment_staff_links(target_tenant);
  select staff_user_id, staff_review_reason, sync_review_reason into mapped_staff, staff_reason, sync_reason
    from public.appointment_staff_links
    where tenant_id = target_tenant and appointment_id = target_appointment;
  if mapped_staff is distinct from target_staff or staff_reason is not null or sync_reason is not null then
    return false;
  end if;
  insert into public.google_calendar_event_links (
    tenant_id, appointment_id, staff_user_id, event_id, appointment_snapshot,
    google_date, google_time, google_etag, remote_deleted
  ) values (
    target_tenant, target_appointment, target_staff, target_event, expected_appointment,
    expected_appointment ->> 'date', expected_appointment ->> 'time', google_etag, remote_deleted
  )
  on conflict (tenant_id, appointment_id) do update set
    staff_user_id = excluded.staff_user_id, event_id = excluded.event_id,
    appointment_snapshot = excluded.appointment_snapshot, google_date = excluded.google_date,
    google_time = excluded.google_time, google_etag = excluded.google_etag,
    remote_deleted = excluded.remote_deleted
  where google_calendar_event_links.staff_user_id = excluded.staff_user_id
    and google_calendar_event_links.event_id = excluded.event_id;
  return found;
end;
$$;

revoke all on function public.remember_google_calendar_baseline(text, text, uuid, text, jsonb, text, boolean)
  from public, anon, authenticated;
grant execute on function public.remember_google_calendar_baseline(text, text, uuid, text, jsonb, text, boolean)
  to service_role;

create or replace function public.mark_google_calendar_review(
  target_tenant text, target_appointment text, review_reason text
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if coalesce(target_tenant, '') = '' or coalesce(target_appointment, '') = ''
    or coalesce(review_reason, '') = '' then
    raise exception 'Dados de revisão inválidos.' using errcode = '22023';
  end if;
  update public.appointment_staff_links
    set sync_review_reason = coalesce(sync_review_reason, review_reason)
    where tenant_id = target_tenant and appointment_id = target_appointment;
  if not found then
    raise exception 'Agendamento não encontrado para revisão.' using errcode = '22023';
  end if;
end;
$$;
revoke all on function public.mark_google_calendar_review(text, text, text) from public, anon, authenticated;
grant execute on function public.mark_google_calendar_review(text, text, text) to service_role;

commit;
