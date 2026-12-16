-- Execute after 20261210000000_public_storefront_routes.sql in the Supabase SQL Editor.
-- Creates its own test stores and rolls every change back at the end.
begin;

-- Fixtures (as the SQL Editor's privileged role).
insert into public.establishments (id, slug, name, status, modules, theme, whatsapp) values
  ('pst-active', 'pst-loja-ativa', 'Loja Ativa', 'active',
    '{"agendamento": true, "cardapio": true, "delivery": true}', '{"accentColor": "#111111"}', '5511999990000'),
  ('pst-inactive', 'pst-loja-inativa', 'Loja Inativa', 'inactive',
    '{"agendamento": true, "cardapio": true, "delivery": true}', '{}', ''),
  ('pst-nomodules', 'pst-loja-sem-modulos', 'Loja Sem Modulos', 'active',
    '{"agendamento": false, "cardapio": false}', '{}', ''),
  ('pst-other', 'pst-outra-loja', 'Outra Loja', 'active',
    '{"agendamento": true, "cardapio": true, "delivery": true}', '{}', '');

select set_config('app.atomic_employee_write', '1', true), set_config('app.staff_projection_write', '1', true);
insert into public.tenant_records (storage_key, tenant_id, value) values
  ('services:pst-active', 'pst-active', '[{"id": "svc-1", "name": "Corte", "price": 50, "duration": 30}]'),
  ('professionals:pst-active', 'pst-active', '[{"id": "pro-1", "name": "Ana", "role": "Barbeira", "commissionPercent": 40}]'),
  ('working-hours:pst-active', 'pst-active', '[
    {"day":"Domingo","enabled":true,"start":"00:00","end":"23:30"},
    {"day":"Segunda","enabled":true,"start":"00:00","end":"23:30"},
    {"day":"Terça","enabled":true,"start":"00:00","end":"23:30"},
    {"day":"Quarta","enabled":true,"start":"00:00","end":"23:30"},
    {"day":"Quinta","enabled":true,"start":"00:00","end":"23:30"},
    {"day":"Sexta","enabled":true,"start":"00:00","end":"23:30"},
    {"day":"Sábado","enabled":true,"start":"00:00","end":"23:30"}]'),
  ('appointment-duration:pst-active', 'pst-active', '30'),
  ('appointments:pst-active', 'pst-active', jsonb_build_array(jsonb_build_object(
    'id', 'appt-existing', 'clientName', 'Cliente Secreto', 'whatsapp', '5511988887777', 'service', 'Corte',
    'professional', 'Ana', 'date', to_char((now() at time zone 'America/Sao_Paulo')::date + 1, 'YYYY-MM-DD'),
    'time', '10:00', 'durationMinutes', 30, 'status', 'confirmed'))),
  ('menu-items:pst-active', 'pst-active', '[
    {"id": "item-1", "name": "Burger", "description": "", "price": 25.5, "unitCost": 9.1, "category": "c1", "image": "",
     "ingredients": [{"productId": "p1", "quantity": 1}]},
    {"id": "item-2", "name": "Refri", "description": "", "price": 6, "unitCost": 2, "category": "c1", "image": ""}]'),
  ('menu-categories:pst-active', 'pst-active', '[{"id": "c1", "name": "Lanches"}]'),
  ('delivery-settings:pst-active', 'pst-active', '{"deliveryFee": 7}'),
  ('menu-items:pst-other', 'pst-other', '[{"id": "other-item", "name": "Outro", "price": 1, "category": "", "image": ""}]');
select set_config('app.atomic_employee_write', '0', true), set_config('app.staff_projection_write', '0', true);

-- A counter left from a previous day: removed by the next public write.
insert into public.public_storefront_rate_limits (tenant_id, kind, contact_hash, day, hits) values
  ('pst-active', 'order', repeat('0', 64), (now() at time zone 'America/Sao_Paulo')::date - 1, 5);

create temporary table pst_context as
select to_char((now() at time zone 'America/Sao_Paulo')::date + 1, 'YYYY-MM-DD') as tomorrow;
grant select on pst_context to anon;

set local role anon;
do $$
declare
  result jsonb;
  tomorrow text := (select tomorrow from pst_context);
  base_order jsonb;
begin
  -- Anonymous visitors cannot read the tables directly.
  if exists (select 1 from public.establishments) or exists (select 1 from public.tenant_records) then
    raise exception 'FALHA: anon conseguiu ler as tabelas diretamente.';
  end if;

  -- Store status and modules.
  if public.get_public_booking('nao-existe') ->> 'status' <> 'not_found' then raise exception 'FALHA: slug inexistente'; end if;
  if public.get_public_booking('pst-loja-inativa') ->> 'status' <> 'inactive' then raise exception 'FALHA: loja inativa (agenda)'; end if;
  if public.get_public_menu('pst-loja-inativa') ->> 'status' <> 'inactive' then raise exception 'FALHA: loja inativa (cardápio)'; end if;
  if public.get_public_booking('pst-loja-sem-modulos') ->> 'status' <> 'module_disabled' then raise exception 'FALHA: módulo agendamento'; end if;
  if public.get_public_menu('pst-loja-sem-modulos') ->> 'status' <> 'module_disabled' then raise exception 'FALHA: módulo cardápio'; end if;

  -- Booking data: only public fields, busy slots without client data.
  result := public.get_public_booking('pst-loja-ativa');
  if result ->> 'status' <> 'ok' or result #>> '{establishment,name}' <> 'Loja Ativa' then
    raise exception 'FALHA: agenda da loja ativa: %', result;
  end if;
  if result::text like '%Cliente Secreto%' or result::text like '%5511988887777%' or result::text like '%commissionPercent%' then
    raise exception 'FALHA: agenda expôs dados privados: %', result;
  end if;
  if jsonb_array_length(result -> 'busySlots') <> 1 or result #>> '{busySlots,0,time}' <> '10:00' then
    raise exception 'FALHA: horários ocupados: %', result -> 'busySlots';
  end if;

  -- Menu data: no costs or recipes, no other store's items.
  result := public.get_public_menu('pst-loja-ativa');
  if result ->> 'status' <> 'ok' or jsonb_array_length(result -> 'menuItems') <> 2
    or (result #>> '{deliverySettings,deliveryFee}')::numeric <> 7 then
    raise exception 'FALHA: cardápio da loja ativa: %', result;
  end if;
  if result::text like '%unitCost%' or result::text like '%ingredients%' or result::text like '%other-item%' then
    raise exception 'FALHA: cardápio expôs dados privados: %', result;
  end if;

  -- Appointment: occupied slot, invalid input, past date, valid booking and double booking.
  result := public.create_public_appointment('pst-loja-ativa', jsonb_build_object(
    'serviceId', 'svc-1', 'date', tomorrow, 'time', '10:00', 'clientName', 'Maria', 'whatsapp', '11 98888-1111'));
  if result ->> 'status' <> 'slot_unavailable' then raise exception 'FALHA: horário ocupado aceito: %', result; end if;

  result := public.create_public_appointment('pst-loja-ativa', jsonb_build_object(
    'serviceId', 'nao-existe', 'date', tomorrow, 'time', '11:00', 'clientName', 'Maria', 'whatsapp', '11 98888-1111'));
  if result ->> 'status' <> 'invalid_input' then raise exception 'FALHA: serviço inexistente aceito: %', result; end if;

  result := public.create_public_appointment('pst-loja-ativa', jsonb_build_object(
    'serviceId', 'svc-1', 'date', '2020-01-01', 'time', '11:00', 'clientName', 'Maria', 'whatsapp', '11 98888-1111'));
  if result ->> 'status' <> 'slot_unavailable' then raise exception 'FALHA: data passada aceita: %', result; end if;

  result := public.create_public_appointment('pst-loja-ativa', jsonb_build_object(
    'serviceId', 'svc-1', 'date', tomorrow, 'time', '11:15', 'clientName', 'Maria', 'whatsapp', '11 98888-1111'));
  if result ->> 'status' <> 'slot_unavailable' then raise exception 'FALHA: horário fora da grade aceito: %', result; end if;

  result := public.create_public_appointment('pst-loja-ativa', jsonb_build_object(
    'serviceId', 'svc-1', 'professionalId', 'pro-1', 'date', tomorrow, 'time', '11:00',
    'clientName', 'Maria', 'whatsapp', '11 98888-1111'));
  if result ->> 'status' <> 'ok' or result #>> '{appointment,professional}' <> 'Ana'
    or (result #>> '{appointment,durationMinutes}')::integer <> 30 then
    raise exception 'FALHA: agendamento válido recusado: %', result;
  end if;

  result := public.create_public_appointment('pst-loja-ativa', jsonb_build_object(
    'serviceId', 'svc-1', 'date', tomorrow, 'time', '11:00', 'clientName', 'João', 'whatsapp', '11 97777-2222'));
  if result ->> 'status' <> 'slot_unavailable' then raise exception 'FALHA: agendamento duplicado aceito: %', result; end if;

  result := public.create_public_appointment('pst-loja-inativa', jsonb_build_object(
    'serviceId', 'svc-1', 'date', tomorrow, 'time', '12:00', 'clientName', 'Maria', 'whatsapp', '11 98888-1111'));
  if result ->> 'status' <> 'inactive' then raise exception 'FALHA: agendamento em loja inativa: %', result; end if;

  -- Order: prices come from the menu, totals must match, other stores' items are rejected.
  base_order := jsonb_build_object(
    'items', jsonb_build_array(
      jsonb_build_object('productId', 'item-1', 'quantity', 2, 'price', 0.01),
      jsonb_build_object('productId', 'item-2', 'quantity', 1)),
    'customerName', 'Carlos', 'address', 'Rua A, 100', 'postalCode', '01001-000',
    'phone', '11 96666-3333', 'document', '123.456.789-09',
    'paymentSplits', jsonb_build_array(jsonb_build_object('method', 'pix', 'amount', 64)));

  result := public.create_public_order('pst-loja-ativa',
    jsonb_set(base_order, '{paymentSplits}', '[{"method": "pix", "amount": 7.02}]'));
  if result ->> 'status' <> 'total_mismatch' or (result ->> 'total')::numeric <> 64 then
    raise exception 'FALHA: total adulterado aceito: %', result;
  end if;

  result := public.create_public_order('pst-loja-ativa',
    jsonb_set(base_order, '{items}', '[{"productId": "other-item", "quantity": 1}]'));
  if result ->> 'status' <> 'invalid_input' then raise exception 'FALHA: item de outra loja aceito: %', result; end if;

  result := public.create_public_order('pst-loja-ativa',
    jsonb_set(base_order, '{items}', '[{"productId": "item-1", "quantity": 1.5}]'));
  if result ->> 'status' <> 'invalid_input' then raise exception 'FALHA: quantidade fracionada aceita: %', result; end if;

  result := public.create_public_order('pst-loja-ativa', base_order);
  if result ->> 'status' <> 'ok' or (result #>> '{order,subtotal}')::numeric <> 57
    or (result #>> '{order,total}')::numeric <> 64 or result #>> '{order,trackingToken}' is null then
    raise exception 'FALHA: pedido válido recusado: %', result;
  end if;

  -- The new order is visible through the existing public tracking function.
  if not exists (select 1 from public.get_public_order_tracking((result #>> '{order,trackingToken}')::uuid)) then
    raise exception 'FALHA: pedido não aparece no acompanhamento.';
  end if;

  result := public.create_public_order('pst-loja-sem-modulos', base_order);
  if result ->> 'status' <> 'module_disabled' then raise exception 'FALHA: pedido sem módulo: %', result; end if;

  -- Daily limit per contact and store: 3 bookings. The same number in another format counts as the same contact.
  for i in 0..2 loop
    result := public.create_public_appointment('pst-loja-ativa', jsonb_build_object(
      'serviceId', 'svc-1', 'date', tomorrow, 'time', to_char(time '12:00' + i * interval '30 minutes', 'HH24:MI'),
      'clientName', 'Limite', 'whatsapp', case when i = 1 then '11955554444' else '(11) 95555-4444' end));
    if result ->> 'status' <> 'ok' then raise exception 'FALHA: agendamento % dentro do limite recusado: %', i + 1, result; end if;
  end loop;
  result := public.create_public_appointment('pst-loja-ativa', jsonb_build_object(
    'serviceId', 'svc-1', 'date', tomorrow, 'time', '13:30', 'clientName', 'Limite', 'whatsapp', '11 95555-4444'));
  if result ->> 'status' <> 'rate_limited' then raise exception 'FALHA: 4º agendamento do mesmo contato aceito: %', result; end if;
  -- Invalid input is still reported before the limit.
  result := public.create_public_appointment('pst-loja-ativa', jsonb_build_object(
    'serviceId', 'nao-existe', 'date', tomorrow, 'time', '13:30', 'clientName', 'Limite', 'whatsapp', '11 95555-4444'));
  if result ->> 'status' <> 'invalid_input' then raise exception 'FALHA: validação depois do limite: %', result; end if;
  result := public.create_public_appointment('pst-loja-ativa', jsonb_build_object(
    'serviceId', 'svc-1', 'date', tomorrow, 'time', '13:30', 'clientName', 'Outro', 'whatsapp', '11 94444-5555'));
  if result ->> 'status' <> 'ok' then raise exception 'FALHA: limite bloqueou outro contato: %', result; end if;

  -- Daily limit for orders: 5 per contact and store (one was already sent above with this phone).
  for i in 2..5 loop
    result := public.create_public_order('pst-loja-ativa', base_order);
    if result ->> 'status' <> 'ok' then raise exception 'FALHA: pedido % dentro do limite recusado: %', i, result; end if;
  end loop;
  result := public.create_public_order('pst-loja-ativa', jsonb_set(base_order, '{phone}', '"(11) 96666-3333"'));
  if result ->> 'status' <> 'rate_limited' then raise exception 'FALHA: 6º pedido do mesmo contato aceito: %', result; end if;
  result := public.create_public_order('pst-loja-ativa',
    jsonb_set(base_order, '{paymentSplits}', '[{"method": "pix", "amount": 1}]'));
  if result ->> 'status' <> 'total_mismatch' then raise exception 'FALHA: validação do total depois do limite: %', result; end if;
  result := public.create_public_order('pst-loja-ativa', jsonb_set(base_order, '{phone}', '"11 93333-6666"'));
  if result ->> 'status' <> 'ok' then raise exception 'FALHA: limite bloqueou outro telefone: %', result; end if;

  -- Visitors cannot read or change the control table, nor call its helpers.
  begin
    perform 1 from public.public_storefront_rate_limits;
    raise exception 'FALHA: anon leu a tabela de limites.';
  exception when insufficient_privilege then null;
  end;
  begin
    delete from public.public_storefront_rate_limits;
    raise exception 'FALHA: anon apagou a tabela de limites.';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.public_storefront_take_quota('pst-active', 'order', '1');
    raise exception 'FALHA: anon executou a função de limite.';
  exception when insufficient_privilege then null;
  end;

  -- Internal helpers are not callable by visitors.
  begin
    perform public.public_storefront_append('pst-active', 'menu-orders', '{}'::jsonb);
    raise exception 'FALHA: anon executou função interna.';
  exception when insufficient_privilege then null;
  end;
end;
$$;
reset role;

-- Stored records keep the panel's format.
do $$
declare
  orders jsonb := (select value from public.tenant_records where storage_key = 'menu-orders:pst-active');
  appointments jsonb := (select value from public.tenant_records where storage_key = 'appointments:pst-active');
begin
  -- 1 + 4 orders within the limit + 1 from another phone; the refused ones were not stored.
  if jsonb_array_length(orders) <> 6 or orders #>> '{0,items,0,price}' <> '25.50'
    or (orders #>> '{0,deliveryFee}')::numeric <> 7 or orders #>> '{0,document}' <> '12345678909' then
    raise exception 'FALHA: pedido gravado: %', orders;
  end if;
  -- existing + Maria + 3 within the limit + 1 from another contact.
  if jsonb_array_length(appointments) <> 6 or appointments #>> '{1,clientName}' <> 'Maria'
    or appointments #>> '{1,whatsapp}' <> '11 98888-1111' then
    raise exception 'FALHA: agendamento gravado: %', appointments;
  end if;
  -- The control table keeps hashes only, never the contact in clear text.
  if exists (select 1 from public.public_storefront_rate_limits
      where contact_hash like '%95555%' or contact_hash like '%96666%' or contact_hash !~ '^[0-9a-f]{64}$') then
    raise exception 'FALHA: contato guardado em claro na tabela de limites.';
  end if;
  if (select hits from public.public_storefront_rate_limits
      where tenant_id = 'pst-active' and kind = 'appointment'
        and contact_hash = encode(sha256(convert_to('pst-active:11955554444', 'UTF8')), 'hex')) <> 3
    or (select hits from public.public_storefront_rate_limits
      where tenant_id = 'pst-active' and kind = 'order'
        and contact_hash = encode(sha256(convert_to('pst-active:11966663333', 'UTF8')), 'hex')) <> 5 then
    raise exception 'FALHA: contagem da tabela de limites.';
  end if;
  if not (select relrowsecurity from pg_class where oid = 'public.public_storefront_rate_limits'::regclass)
    or has_table_privilege('anon', 'public.public_storefront_rate_limits', 'select')
    or has_table_privilege('authenticated', 'public.public_storefront_rate_limits', 'select') then
    raise exception 'FALHA: tabela de limites sem RLS ou com acesso público.';
  end if;
  if exists (select 1 from public.public_storefront_rate_limits
      where day < (now() at time zone 'America/Sao_Paulo')::date) then
    raise exception 'FALHA: contadores de dias anteriores não foram apagados.';
  end if;
  raise notice 'OK: rotas públicas validadas.';
end;
$$;

rollback;
