create or replace function public.guard_cash_close_with_open_orders()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  active_id text;
  orders jsonb;
  commands jsonb;
  open_orders integer;
  open_commands integer;
begin
  if old.storage_key <> 'cash-register:' || old.tenant_id then
    return new;
  end if;
  active_id := old.value ->> 'activeSessionId';
  if active_id is null or active_id = '' then
    return new;
  end if;
  if jsonb_typeof(new.value -> 'sessions') is distinct from 'array' then
    raise exception 'Dados das sessões de caixa inválidos.' using errcode = '22023';
  end if;
  if new.value ->> 'activeSessionId' = active_id and exists (
    select 1 from jsonb_array_elements(new.value -> 'sessions') session
    where session ->> 'id' = active_id and session ->> 'closedAt' is null
  ) then
    return new;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('commands:' || old.tenant_id, 0));
  perform pg_advisory_xact_lock(hashtextextended('menu-orders:' || old.tenant_id, 0));
  select value into orders from public.tenant_records
    where tenant_id = old.tenant_id and storage_key = 'menu-orders:' || old.tenant_id;
  select value into commands from public.tenant_records
    where tenant_id = old.tenant_id and storage_key = 'commands:' || old.tenant_id;
  orders := coalesce(orders, '[]'::jsonb);
  commands := coalesce(commands, '[]'::jsonb);
  if jsonb_typeof(orders) is distinct from 'array' or jsonb_typeof(commands) is distinct from 'array' then
    raise exception 'Não foi possível verificar os pedidos e comandas: dados inválidos.' using errcode = '22023';
  end if;

  select count(*) into open_orders from jsonb_array_elements(orders) item
    where coalesce(item ->> 'deliveryStatus', case when item ->> 'status' = 'paid' then 'finalized' else 'production' end) <> 'cancelled'
      and (coalesce(item ->> 'deliveryStatus', case when item ->> 'status' = 'paid' then 'finalized' else 'production' end) <> 'finalized'
        or item ->> 'status' is distinct from 'paid');
  select count(*) into open_commands from jsonb_array_elements(commands) item
    where item ->> 'status' is distinct from 'paid';
  if open_orders > 0 or open_commands > 0 then
    raise exception 'Não é possível fechar o caixa: % pedido(s) não finalizado(s) e % comanda(s) aberta(s). Finalize ou cancele os pedidos e feche as comandas.',
      open_orders, open_commands using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function public.guard_cash_close_with_open_orders() from public, anon, authenticated;
drop trigger if exists guard_cash_close_with_open_orders on public.tenant_records;
create trigger guard_cash_close_with_open_orders
  before update on public.tenant_records
  for each row execute function public.guard_cash_close_with_open_orders();

create or replace function public.close_cash_session(target_tenant text, expected_register jsonb, updated_register jsonb)
returns void
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  if jsonb_typeof(expected_register) is distinct from 'object'
    or coalesce(expected_register ->> 'activeSessionId', '') = ''
    or jsonb_typeof(updated_register) is distinct from 'object'
    or updated_register ->> 'activeSessionId' is not null then
    raise exception 'Fechamento de caixa inválido.' using errcode = '22023';
  end if;
  perform public.commit_employee_records(target_tenant, jsonb_build_array(jsonb_build_object(
    'key', 'cash-register:' || target_tenant,
    'exists', true,
    'expected', expected_register,
    'write', true,
    'value', updated_register
  )));
end;
$$;

revoke all on function public.close_cash_session(text, jsonb, jsonb) from public, anon;
grant execute on function public.close_cash_session(text, jsonb, jsonb) to authenticated;
