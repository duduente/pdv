-- Draft: do not apply until the Google Calendar integration is completed.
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
