-- Draft: do not apply until the Google Calendar integration is completed.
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
