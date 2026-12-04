do $$ begin
  if current_database() <> 'calendar_sync_test' then raise exception 'Disposable test database required'; end if;
end $$;
update public.tenant_records set value = '[
  {"id":"paid","professional":"Bruno","service":"Corte","durationMinutes":30,"date":"2026-12-10","time":"09:00","paymentStatus":"paid","status":"completed"},
  {"id":"current","professional":"Bruno","service":"Corte","durationMinutes":30,"date":"2026-12-10","time":"10:00","status":"confirmed"},
  {"id":"occupied","professional":"Bruno","service":"Corte","durationMinutes":30,"date":"2026-12-10","time":"11:00","status":"confirmed"}
]' where storage_key = 'appointments:test';
update public.tenant_records set value = '[{"name":"Corte","duration":5}]' where storage_key = 'services:test';
do $$
declare
  paid jsonb;
  current_item jsonb;
  result text;
  staff uuid := '00000000-0000-0000-0000-000000000002';
begin
  select value -> 0, value -> 1 into paid, current_item
    from public.tenant_records where storage_key = 'appointments:test';
  result := public.apply_google_calendar_change('test', 'paid', staff, paid, null, null, true);
  if result <> 'paid' or (select value -> 0 from public.tenant_records where storage_key = 'appointments:test') <> paid then
    raise exception 'O cancelamento de atendimento pago não foi bloqueado';
  end if;
  result := public.apply_google_calendar_change('test', 'paid', staff, paid, '2026-12-10', '13:00', false);
  if result <> 'paid' or (select value -> 0 from public.tenant_records where storage_key = 'appointments:test') <> paid then
    raise exception 'A alteração de atendimento pago não foi bloqueada';
  end if;
  result := public.apply_google_calendar_change('test', 'current', staff, current_item, '2026-12-10', '11:15', false);
  if result <> 'overlap' or (select value -> 1 from public.tenant_records where storage_key = 'appointments:test') <> current_item then
    raise exception 'A sobreposição não foi bloqueada';
  end if;
  result := public.apply_google_calendar_change('test', 'current', staff, current_item || '{"clientName":"antigo"}', '2026-12-10', '12:00', false);
  if result <> 'changed_in_pdv' then
    raise exception 'Uma versão antiga foi aceita';
  end if;
  update public.tenant_records set value = value #- '{2,durationMinutes}' where storage_key = 'appointments:test';
  result := public.apply_google_calendar_change('test', 'current', staff, current_item, '2026-12-10', '11:15', false);
  if result <> 'conflict_unknown' then
    raise exception 'Duração histórica desconhecida não foi sinalizada';
  end if;
  update public.tenant_records set value = jsonb_set(value, '{2,durationMinutes}', '30') where storage_key = 'appointments:test';
  result := public.apply_google_calendar_change('test', 'current', staff, current_item, '2026-12-10', '11:30', false);
  if result <> 'applied' or (select value -> 1 ->> 'time' from public.tenant_records where storage_key = 'appointments:test') <> '11:30' then
    raise exception 'Um horário disponível não foi aplicado';
  end if;
end $$;
begin;
set local role authenticated;
do $$
begin
  if (select count(*) from public.appointment_staff_links) <> 0 then
    raise exception 'A política RLS expôs vínculos sem permissão';
  end if;
  begin
    perform public.apply_google_calendar_change('test', 'paid',
      '00000000-0000-0000-0000-000000000002', '{}'::jsonb, null, null, true);
    raise exception 'Usuário autenticado não deve aplicar alterações diretamente';
  exception when insufficient_privilege then null;
  end;
end $$;
rollback;
