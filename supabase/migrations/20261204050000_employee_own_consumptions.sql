create or replace function public.get_my_employee_consumptions(target_tenant text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  employee_list jsonb;
  consumption_list jsonb;
  employee_record jsonb;
  employee_count integer;
  results jsonb;
begin
  if auth.uid() is null or not exists (
    select 1 from public.establishment_memberships m
    join public.establishments e on e.id = m.establishment_id
    where m.user_id = auth.uid() and m.establishment_id = target_tenant
      and e.modules -> 'employees' = 'true'::jsonb
  ) then
    raise exception 'Acesso não autorizado.' using errcode = '42501';
  end if;

  select value #> '{employees,employees}', value #> '{employees,consumptions}'
    into employee_list, consumption_list
    from public.tenant_records
    where tenant_id = target_tenant and storage_key = 'store-finances:' || target_tenant;
  if employee_list is null or consumption_list is null then
    raise exception 'Cadastro de funcionários indisponível.' using errcode = '22023';
  end if;
  if jsonb_typeof(employee_list) <> 'array' or jsonb_typeof(consumption_list) <> 'array' then
    raise exception 'Dados de funcionários inválidos.' using errcode = '22023';
  end if;

  select count(*), (array_agg(item))[1] into employee_count, employee_record
    from jsonb_array_elements(employee_list) item
    where item ->> 'userId' = auth.uid()::text;
  if employee_count <> 1 or coalesce(employee_record ->> 'id', '') = '' then
    raise exception 'Seu subusuário não possui vínculo único com um funcionário. Procure o responsável da loja.'
      using errcode = '42501';
  end if;
  if (select count(*) from jsonb_array_elements(employee_list) item
      where item ->> 'id' = employee_record ->> 'id') <> 1 then
    raise exception 'Identificador de funcionário duplicado. Procure o responsável da loja.' using errcode = '22023';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'consumptionId', item -> 'consumptionId',
    'month', item -> 'month',
    'amountCents', item -> 'amountCents',
    'discountPercent', item -> 'discountPercent',
    'description', item -> 'description',
    'createdAt', item -> 'createdAt',
    'cancelled', item -> 'cancelled'
  )), '[]'::jsonb) into results
    from jsonb_array_elements(consumption_list) item
    where item ->> 'employeeId' = employee_record ->> 'id';
  return jsonb_build_object('employeeName', employee_record ->> 'name', 'consumptions', results);
end;
$$;

revoke all on function public.get_my_employee_consumptions(text) from public, anon;
grant execute on function public.get_my_employee_consumptions(text) to authenticated;
