-- Run after guard_cash_close_with_open_orders, under the same register lock.
-- All writers, including commit_employee_records, must supply a complete close request.
create or replace function public.settle_cash_session()
returns trigger language plpgsql security invoker
set search_path = public, pg_temp
as $$
declare
  sid text := old.value ->> 'activeSessionId';
  idx integer;
  opened jsonb;
  counted numeric;
  expected numeric;
  cash_sales numeric;
  adjustments numeric;
  event jsonb;
  events jsonb := coalesce(old.value -> 'auditEvents', '[]'::jsonb);
  stamp timestamptz := clock_timestamp();
begin
  if old.storage_key <> 'cash-register:' || old.tenant_id or nullif(sid, '') is null then
    return new;
  end if;
  if new.value ->> 'activeSessionId' = sid and exists (
    select from jsonb_array_elements(new.value -> 'sessions') s
    where s ->> 'id' = sid and s ->> 'closedAt' is null
  ) then return new; end if;

  select min(ord - 1) into idx
    from jsonb_array_elements(old.value -> 'sessions') with ordinality as s(item, ord)
    where item ->> 'id' = sid having count(*) = 1;
  opened := old.value -> 'sessions' -> idx;
  event := new.value -> 'auditEvents' -> -1;
  if idx is null or opened ->> 'closedAt' is not null
    or jsonb_typeof(opened -> 'openingAmount') is distinct from 'number'
    or jsonb_typeof(old.value -> 'sales') is distinct from 'array'
    or jsonb_typeof(old.value -> 'movements') is distinct from 'array'
    or new.value -> 'activeSessionId' is distinct from 'null'::jsonb
    or new.value -> 'sessions' -> idx ->> 'id' is distinct from sid
    or jsonb_typeof(new.value -> 'sessions' -> idx -> 'countedCash') is distinct from 'number'
    or event ->> 'entityType' is distinct from 'cash_session'
    or event ->> 'entityId' is distinct from sid or event ->> 'action' is distinct from 'closed'
    or nullif(trim(event ->> 'id'), '') is null or nullif(trim(event ->> 'actorName'), '') is null
    or exists (select from jsonb_array_elements(events) e where e ->> 'id' = event ->> 'id')
  then
    raise exception 'Fechamento incompleto. Confira a sessão, a contagem e o registro de auditoria.' using errcode = '23514';
  end if;
  counted := (new.value -> 'sessions' -> idx ->> 'countedCash')::numeric;
  if counted < 0 or counted <> round(counted, 2) then
    raise exception 'Informe um valor contado não negativo com até duas casas decimais.' using errcode = '22023';
  end if;

  select coalesce(sum(case
    when jsonb_array_length(nullif(s -> 'paymentSplits', 'null')) > 0 then
      (select sum((p ->> 'amount')::numeric) from jsonb_array_elements(s -> 'paymentSplits') p where p ->> 'method' = 'dinheiro')
    when s ->> 'paymentMethod' = 'dinheiro' then (s ->> 'total')::numeric
    else 0 end), 0) into cash_sales
    from jsonb_array_elements(old.value -> 'sales') s
    where s ->> 'sessionId' = sid and s ->> 'status' is distinct from 'cancelled';
  select coalesce(sum(case m ->> 'type'
    when 'supply' then (m ->> 'amount')::numeric
    when 'withdrawal' then -(m ->> 'amount')::numeric else 0 end), 0) into adjustments
    from jsonb_array_elements(old.value -> 'movements') m
    where m ->> 'sessionId' = sid and m ->> 'cancelledAt' is null;
  expected := round((opened ->> 'openingAmount')::numeric + cash_sales + adjustments, 2);

  -- Preserve the persisted ledger. Only the count and event identity come from the request.
  new.value := jsonb_set(old.value, array['sessions', idx::text], opened || jsonb_build_object(
    'closedAt', stamp, 'expectedCash', expected, 'countedCash', counted, 'difference', counted - expected
  )) || jsonb_build_object('activeSessionId', null, 'auditEvents', events || jsonb_build_array(jsonb_build_object(
    'id', event ->> 'id', 'entityType', 'cash_session', 'entityId', sid, 'action', 'closed',
    'actorId', auth.uid(), 'actorName', event ->> 'actorName', 'occurredAt', stamp,
    'summary', format('Caixa fechado. Esperado R$ %s, contado R$ %s, diferença R$ %s.',
      expected, round(counted, 2), counted - expected)
  )));
  return new;
end;
$$;

revoke all on function public.settle_cash_session() from public, anon, authenticated;
drop trigger if exists settle_cash_session on public.tenant_records;
create trigger settle_cash_session before update on public.tenant_records
  for each row execute function public.settle_cash_session();

drop function if exists public.close_cash_session(text, jsonb, jsonb);
create or replace function public.close_cash_session(
  target_tenant text, expected_register jsonb, counted_cash numeric, event_id text, actor_name text
) returns jsonb language plpgsql security invoker
set search_path = public, pg_temp
as $$
declare
  sid text := expected_register ->> 'activeSessionId';
  result jsonb;
  request jsonb;
begin
  if nullif(sid, '') is null then
    raise exception 'Não há sessão ativa para fechar.' using errcode = '22023';
  end if;
  request := expected_register || jsonb_build_object(
    'activeSessionId', null,
    'sessions', (select jsonb_agg(case when s ->> 'id' = sid then s || jsonb_build_object('countedCash', counted_cash)
      else s end order by ord) from jsonb_array_elements(expected_register -> 'sessions') with ordinality as t(s, ord)),
    'auditEvents', jsonb_build_array(jsonb_build_object('id', event_id, 'entityType', 'cash_session',
      'entityId', sid, 'action', 'closed', 'actorName', actor_name))
  );
  perform public.commit_employee_records(target_tenant, jsonb_build_array(jsonb_build_object(
    'key', 'cash-register:' || target_tenant, 'exists', true, 'expected', expected_register,
    'write', true, 'value', request
  )));
  select value into strict result from public.tenant_records
    where tenant_id = target_tenant and storage_key = 'cash-register:' || target_tenant;
  return result;
end;
$$;
revoke all on function public.close_cash_session(text,jsonb,numeric,text,text) from public, anon;
grant execute on function public.close_cash_session(text,jsonb,numeric,text,text) to authenticated;
