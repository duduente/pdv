do $$
declare
  item jsonb;
  staff uuid := '00000000-0000-0000-0000-000000000002';
begin
  if current_database() <> 'calendar_sync_test' then raise exception 'Disposable test database required'; end if;
  select value -> 1 into item from public.tenant_records where storage_key = 'appointments:test';
  if public.remember_google_calendar_baseline('test', 'current', staff, 'abcde', item || '{"time":"09:00"}', '"1"', false) then
    raise exception 'Uma versão antiga foi salva como base';
  end if;
  if not public.remember_google_calendar_baseline('test', 'current', staff, 'abcde', item, '"1"', false) then
    raise exception 'Base válida não foi salva';
  end if;
  if (select appointment_snapshot from public.google_calendar_event_links
      where tenant_id = 'test' and appointment_id = 'current') is distinct from item then
    raise exception 'O retrato do agendamento não foi preservado';
  end if;
  update public.appointment_staff_links set sync_review_reason = 'changed_in_google'
    where tenant_id = 'test' and appointment_id = 'current';
  perform public.mark_google_calendar_review('test', 'current', 'changed_in_pdv');
  if (select sync_review_reason from public.appointment_staff_links
      where tenant_id = 'test' and appointment_id = 'current') <> 'changed_in_google' then
    raise exception 'Uma revisão pendente foi substituída';
  end if;
  if public.remember_google_calendar_baseline('test', 'current', staff, 'abcde', item, '"2"', false) then
    raise exception 'Uma revisão pendente foi sobrescrita';
  end if;
  update public.appointment_staff_links set sync_review_reason = null
    where tenant_id = 'test' and appointment_id = 'current';
  if public.remember_google_calendar_baseline('test', 'current', staff, 'abcdf', item, '"2"', false) then
    raise exception 'O evento vinculado foi substituído';
  end if;
end $$;
begin;
set local role authenticated;
do $$
begin
  begin
    perform public.remember_google_calendar_baseline('test', 'current',
      '00000000-0000-0000-0000-000000000002', 'abcde', '{}'::jsonb, '"1"', false);
    raise exception 'Usuário autenticado não deve salvar bases diretamente';
  exception when insufficient_privilege then null;
  end;
  begin
    perform count(*) from public.google_calendar_event_links;
    raise exception 'Usuário autenticado não deve consultar bases diretamente';
  exception when insufficient_privilege then null;
  end;
end $$;
rollback;
