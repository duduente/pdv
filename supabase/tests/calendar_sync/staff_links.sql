do $$
begin
  if current_database() <> 'calendar_sync_test' then raise exception 'Disposable test database required'; end if;
  if (select staff_user_id::text from public.appointment_staff_links where appointment_id = 'a')
      is distinct from '00000000-0000-0000-0000-000000000001' then
    raise exception 'O único funcionário ativo não foi vinculado';
  end if;
  if (select staff_review_reason from public.appointment_staff_links where appointment_id = 'b')
      is distinct from 'staff_ambiguous'
    or (select staff_user_id from public.appointment_staff_links where appointment_id = 'b') is not null then
    raise exception 'Nome ambíguo foi vinculado';
  end if;
  if (select staff_review_reason from public.appointment_staff_links where appointment_id = 'c')
      is distinct from 'staff_not_found'
    or (select staff_review_reason from public.appointment_staff_links where appointment_id = 'e')
      is distinct from 'staff_not_found' then
    raise exception 'Nome inexistente ou diferente não foi sinalizado';
  end if;
  if (select staff_review_reason from public.appointment_staff_links where appointment_id = 'd') is not null
    or (select staff_user_id from public.appointment_staff_links where appointment_id = 'd') is not null then
    raise exception 'Qualquer profissional deve aguardar atribuição';
  end if;
end $$;
update public.tenant_records
  set value = jsonb_set(value, '{employees,employees,3,active}', 'false')
  where storage_key = 'store-finances:test';
do $$
begin
  if (select staff_user_id::text from public.appointment_staff_links where appointment_id = 'b')
      is distinct from '00000000-0000-0000-0000-000000000002'
    or (select staff_review_reason from public.appointment_staff_links where appointment_id = 'b') is not null then
    raise exception 'Alteração de funcionário não atualizou o vínculo';
  end if;
end $$;
update public.tenant_records
  set value = value || '[{"id":"f","professional":"Ana"}]'::jsonb
  where storage_key = 'appointments:test';
do $$
begin
  if (select staff_user_id::text from public.appointment_staff_links where appointment_id = 'f')
      is distinct from '00000000-0000-0000-0000-000000000001' then
    raise exception 'Novo agendamento não foi vinculado';
  end if;
end $$;
delete from public.establishment_memberships
  where user_id = '00000000-0000-0000-0000-000000000001' and establishment_id = 'test';
do $$
begin
  if (select staff_user_id from public.appointment_staff_links where appointment_id = 'a') is not null
    or (select staff_review_reason from public.appointment_staff_links where appointment_id = 'a')
      is distinct from 'staff_not_found' then
    raise exception 'Remoção do subusuário não sinalizou revisão';
  end if;
end $$;
