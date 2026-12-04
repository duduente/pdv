-- Draft: do not apply until synchronization is completed and tested.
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
