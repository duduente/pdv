-- Public storefront routes (/agendar/:slug and /cardapio/:slug).
-- Anonymous visitors never read public.establishments or public.tenant_records directly:
-- these security definer functions return only whitelisted fields and validate every write.
-- Business refusals are returned as {"status": "<code>"} so the frontend can show the right screen.

-- Resolves a store by slug and checks status and contracted modules.
create or replace function public.public_storefront_store(p_slug text, p_kind text)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  store public.establishments%rowtype;
  modules jsonb;
begin
  if p_slug is null or length(p_slug) > 120 or p_kind not in ('booking', 'menu') then
    return jsonb_build_object('status', 'not_found');
  end if;
  select * into store from public.establishments where slug = lower(p_slug);
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  if store.status <> 'active' then
    return jsonb_build_object('status', 'inactive');
  end if;
  modules := coalesce(store.modules, '{}'::jsonb);
  if p_kind = 'booking' and coalesce((modules ->> 'agendamento')::boolean, false) is not true then
    return jsonb_build_object('status', 'module_disabled');
  end if;
  if p_kind = 'menu' and (
    coalesce((modules ->> 'cardapio')::boolean, false) is not true
    or coalesce((modules ->> 'delivery')::boolean, (modules ->> 'cardapio')::boolean, false) is not true
  ) then
    return jsonb_build_object('status', 'module_disabled');
  end if;
  return jsonb_build_object(
    'status', 'ok',
    'establishment', jsonb_build_object(
      'id', store.id,
      'slug', store.slug,
      'name', store.name,
      'theme', coalesce(store.theme, '{}'::jsonb),
      'whatsapp', store.whatsapp
    )
  );
end;
$$;

revoke all on function public.public_storefront_store(text, text) from public, anon, authenticated;

-- Reads one tenant record, returning a fallback when it is missing or has the wrong JSON type.
create or replace function public.public_storefront_record(p_tenant text, p_prefix text, p_type text, p_fallback jsonb)
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select coalesce(
    (select value from public.tenant_records
      where storage_key = p_prefix || ':' || p_tenant and tenant_id = p_tenant
        and jsonb_typeof(value) = p_type),
    p_fallback
  );
$$;

revoke all on function public.public_storefront_record(text, text, text, jsonb) from public, anon, authenticated;

-- Working hours used when the store has not configured its own (same as the panel's defaults).
create or replace function public.public_storefront_default_hours()
returns jsonb
language sql
immutable
set search_path = pg_catalog
as $$
  select '[
    {"day":"Segunda","enabled":true,"start":"09:00","end":"18:00"},
    {"day":"Terça","enabled":true,"start":"09:00","end":"18:00"},
    {"day":"Quarta","enabled":true,"start":"09:00","end":"18:00"},
    {"day":"Quinta","enabled":true,"start":"09:00","end":"18:00"},
    {"day":"Sexta","enabled":true,"start":"09:00","end":"20:00"},
    {"day":"Sábado","enabled":true,"start":"08:00","end":"16:00"},
    {"day":"Domingo","enabled":false,"start":"09:00","end":"14:00"}
  ]'::jsonb;
$$;

revoke all on function public.public_storefront_default_hours() from public, anon, authenticated;

create or replace function public.public_storefront_slot_interval(p_tenant text)
returns integer
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select case
    when jsonb_typeof(value) = 'number' and (value #>> '{}')::numeric between 5 and 720
      and (value #>> '{}')::numeric = trunc((value #>> '{}')::numeric)
      then (value #>> '{}')::integer
    else 30
  end
  from (select public.public_storefront_record(p_tenant, 'appointment-duration', 'number', '30'::jsonb) as value) as setting;
$$;

revoke all on function public.public_storefront_slot_interval(text) from public, anon, authenticated;

-- GET /agendar/:slug
create or replace function public.get_public_booking(p_slug text)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  store jsonb := public.public_storefront_store(p_slug, 'booking');
  tenant text;
  today date := (now() at time zone 'America/Sao_Paulo')::date;
begin
  if store ->> 'status' <> 'ok' then
    return store;
  end if;
  tenant := store #>> '{establishment,id}';
  return store || jsonb_build_object(
    'services', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', item ->> 'id', 'name', item ->> 'name',
        'price', item -> 'price', 'duration', item -> 'duration'
      ))
      from jsonb_array_elements(public.public_storefront_record(tenant, 'services', 'array', '[]'::jsonb)) item
      where jsonb_typeof(item) = 'object' and item ? 'id' and item ? 'name'
    ), '[]'::jsonb),
    'professionals', coalesce((
      select jsonb_agg(jsonb_build_object('id', item ->> 'id', 'name', item ->> 'name', 'role', coalesce(item ->> 'role', '')))
      from jsonb_array_elements(public.public_storefront_record(tenant, 'professionals', 'array', '[]'::jsonb)) item
      where jsonb_typeof(item) = 'object' and item ? 'id' and item ? 'name'
    ), '[]'::jsonb),
    'workingHours', public.public_storefront_record(tenant, 'working-hours', 'array', public.public_storefront_default_hours()),
    'slotIntervalMinutes', public.public_storefront_slot_interval(tenant),
    'slotMode', case
      when public.public_storefront_record(tenant, 'appointment-slot-mode', 'string', '"per-appointment"'::jsonb) #>> '{}' = 'per-professional'
        then 'per-professional' else 'per-appointment'
    end,
    -- Only the occupied time ranges: never the clients' names or phone numbers.
    'busySlots', coalesce((
      select jsonb_agg(jsonb_build_object(
        'date', item ->> 'date', 'time', item ->> 'time',
        'durationMinutes', item -> 'durationMinutes', 'professional', item ->> 'professional'
      ))
      from jsonb_array_elements(public.public_storefront_record(tenant, 'appointments', 'array', '[]'::jsonb)) item
      where jsonb_typeof(item) = 'object'
        and coalesce(item ->> 'status', 'confirmed') <> 'cancelled'
        and item ->> 'date' ~ '^\d{4}-\d{2}-\d{2}$'
        and item ->> 'date' >= to_char(today, 'YYYY-MM-DD')
        and item ->> 'date' <= to_char(today + 13, 'YYYY-MM-DD')
    ), '[]'::jsonb)
  );
end;
$$;

-- GET /cardapio/:slug
create or replace function public.get_public_menu(p_slug text)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  store jsonb := public.public_storefront_store(p_slug, 'menu');
  tenant text;
  settings jsonb;
begin
  if store ->> 'status' <> 'ok' then
    return store;
  end if;
  tenant := store #>> '{establishment,id}';
  settings := public.public_storefront_record(tenant, 'delivery-settings', 'object', '{}'::jsonb);
  return store || jsonb_build_object(
    -- No unit costs or recipes (ingredients) leave the database.
    'menuItems', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', item ->> 'id', 'name', item ->> 'name', 'description', coalesce(item ->> 'description', ''),
        'price', item -> 'price', 'category', coalesce(item ->> 'category', ''), 'image', coalesce(item ->> 'image', '')
      ))
      from jsonb_array_elements(public.public_storefront_record(tenant, 'menu-items', 'array', '[]'::jsonb)) item
      where jsonb_typeof(item) = 'object' and item ? 'id' and item ? 'name' and jsonb_typeof(item -> 'price') = 'number'
    ), '[]'::jsonb),
    'menuCategories', coalesce((
      select jsonb_agg(jsonb_build_object('id', item ->> 'id', 'name', item ->> 'name'))
      from jsonb_array_elements(public.public_storefront_record(tenant, 'menu-categories', 'array', '[]'::jsonb)) item
      where jsonb_typeof(item) = 'object' and item ? 'id' and item ? 'name'
    ), '[]'::jsonb),
    'deliverySettings', jsonb_build_object(
      'deliveryFee', case when jsonb_typeof(settings -> 'deliveryFee') = 'number' and (settings ->> 'deliveryFee')::numeric >= 0
        then round((settings ->> 'deliveryFee')::numeric, 2) else 0 end,
      'menuHelpEnabled', coalesce((settings ->> 'menuHelpEnabled')::boolean, false),
      'estimatedDeliveryTimeMinutes', case when jsonb_typeof(settings -> 'estimatedDeliveryTimeMinutes') = 'number'
        then settings -> 'estimatedDeliveryTimeMinutes' else null end
    )
  );
end;
$$;

-- Appends one item to an atomic tenant record (appointments:/menu-orders:) using the same
-- advisory lock and write guard as commit_employee_records, so concurrent panel commits
-- detect the change and reload instead of overwriting it.
create or replace function public.public_storefront_append(p_tenant text, p_prefix text, p_item jsonb)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  record_key text := p_prefix || ':' || p_tenant;
begin
  perform set_config('app.atomic_employee_write', '1', true);
  insert into public.tenant_records (storage_key, tenant_id, value, updated_at)
  values (record_key, p_tenant, jsonb_build_array(p_item), now())
  on conflict (storage_key) do update
    set value = case when jsonb_typeof(public.tenant_records.value) = 'array'
        then public.tenant_records.value || jsonb_build_array(p_item)
        else jsonb_build_array(p_item) end,
      updated_at = now()
    where public.tenant_records.tenant_id = p_tenant;
  perform set_config('app.atomic_employee_write', '0', true);
end;
$$;

revoke all on function public.public_storefront_append(text, text, jsonb) from public, anon, authenticated;

-- Daily limit of public bookings/orders per contact (WhatsApp/phone) and store.
-- The contact is kept only as a sha256 hash of the store id and its digits, never in clear text.
-- Only the security definer functions below touch this table: RLS on, no policies, no grants.
create table if not exists public.public_storefront_rate_limits (
  tenant_id text not null references public.establishments (id) on delete cascade,
  kind text not null check (kind in ('appointment', 'order')),
  contact_hash text not null,
  day date not null,
  hits integer not null default 0,
  primary key (tenant_id, kind, contact_hash, day)
);
create index if not exists public_storefront_rate_limits_day_idx on public.public_storefront_rate_limits (day);
alter table public.public_storefront_rate_limits enable row level security;
revoke all on table public.public_storefront_rate_limits from public, anon, authenticated;

-- Limits per contact, store and day (America/Sao_Paulo). Change the numbers here.
create or replace function public.public_storefront_daily_limit(p_kind text)
returns integer
language sql
immutable
set search_path = pg_catalog
as $$
  select case p_kind
    when 'appointment' then 3
    when 'order' then 5
  end;
$$;

revoke all on function public.public_storefront_daily_limit(text) from public, anon, authenticated;

-- Counts one use for the contact today; returns false (and counts nothing) when the limit was reached.
-- Called right before the write, so only accepted bookings/orders count. Past days are removed here.
create or replace function public.public_storefront_take_quota(p_tenant text, p_kind text, p_contact text)
returns boolean
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
  v_today date := (now() at time zone 'America/Sao_Paulo')::date;
  v_hash text := encode(sha256(convert_to(
    p_tenant || ':' || regexp_replace(coalesce(p_contact, ''), '\D', '', 'g'), 'UTF8')), 'hex');
  v_hits integer;
begin
  delete from public.public_storefront_rate_limits where day < v_today;
  insert into public.public_storefront_rate_limits as quota (tenant_id, kind, contact_hash, day, hits)
  values (p_tenant, p_kind, v_hash, v_today, 1)
  on conflict (tenant_id, kind, contact_hash, day) do update
    set hits = quota.hits + 1
    where quota.hits < public.public_storefront_daily_limit(p_kind)
  returning quota.hits into v_hits;
  return v_hits is not null;
end;
$$;

revoke all on function public.public_storefront_take_quota(text, text, text) from public, anon, authenticated;

-- POST /agendar/:slug
-- p_input: {serviceId, professionalId?, date: 'YYYY-MM-DD', time: 'HH:MM', clientName, whatsapp}
create or replace function public.create_public_appointment(p_slug text, p_input jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
  store jsonb := public.public_storefront_store(p_slug, 'booking');
  tenant text;
  service jsonb;
  professional jsonb;
  professional_name text := 'Qualquer profissional';
  client_name text := btrim(coalesce(p_input ->> 'clientName', ''));
  whatsapp text := btrim(coalesce(p_input ->> 'whatsapp', ''));
  target_date date;
  target_time time;
  slot_start integer;
  day_hours jsonb;
  day_names text[] := array['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
  local_now timestamp := now() at time zone 'America/Sao_Paulo';
  interval_minutes integer;
  slot_mode text;
  duration integer;
  open_minutes integer;
  close_minutes integer;
  appointments jsonb;
  appointment jsonb;
begin
  if store ->> 'status' <> 'ok' then
    return store;
  end if;
  tenant := store #>> '{establishment,id}';

  if jsonb_typeof(p_input) is distinct from 'object' or length(p_input::text) > 4000
    or length(client_name) not between 2 and 120
    or length(regexp_replace(whatsapp, '\D', '', 'g')) not between 8 and 15 or length(whatsapp) > 30
    or coalesce(p_input ->> 'date', '') !~ '^\d{4}-\d{2}-\d{2}$'
    or coalesce(p_input ->> 'time', '') !~ '^([01]\d|2[0-3]):[0-5]\d$' then
    return jsonb_build_object('status', 'invalid_input');
  end if;
  begin
    target_date := (p_input ->> 'date')::date;
  exception when others then
    return jsonb_build_object('status', 'invalid_input');
  end;
  target_time := (p_input ->> 'time')::time;
  slot_start := extract(hour from target_time)::integer * 60 + extract(minute from target_time)::integer;

  select item into service
  from jsonb_array_elements(public.public_storefront_record(tenant, 'services', 'array', '[]'::jsonb)) item
  where jsonb_typeof(item) = 'object' and item ->> 'id' = p_input ->> 'serviceId'
  limit 1;
  if service is null then
    return jsonb_build_object('status', 'invalid_input');
  end if;
  duration := case when jsonb_typeof(service -> 'duration') = 'number'
      and (service ->> 'duration')::numeric between 1 and 1440
      and (service ->> 'duration')::numeric = trunc((service ->> 'duration')::numeric)
    then (service ->> 'duration')::integer end;

  if nullif(p_input ->> 'professionalId', '') is not null then
    select item into professional
    from jsonb_array_elements(public.public_storefront_record(tenant, 'professionals', 'array', '[]'::jsonb)) item
    where jsonb_typeof(item) = 'object' and item ->> 'id' = p_input ->> 'professionalId'
    limit 1;
    if professional is null then
      return jsonb_build_object('status', 'invalid_input');
    end if;
    professional_name := professional ->> 'name';
  end if;

  -- Booking window: today (America/Sao_Paulo) up to 13 days ahead, never in the past.
  if target_date < local_now::date or target_date > local_now::date + 13
    or (target_date = local_now::date and target_time <= local_now::time) then
    return jsonb_build_object('status', 'slot_unavailable');
  end if;

  select item into day_hours
  from jsonb_array_elements(public.public_storefront_record(tenant, 'working-hours', 'array', public.public_storefront_default_hours())) item
  where item ->> 'day' = day_names[extract(dow from target_date)::integer + 1]
  limit 1;
  if day_hours is null or coalesce((day_hours ->> 'enabled')::boolean, false) is not true
    or coalesce(day_hours ->> 'start', '') !~ '^\d{2}:\d{2}$' or coalesce(day_hours ->> 'end', '') !~ '^\d{2}:\d{2}$' then
    return jsonb_build_object('status', 'slot_unavailable');
  end if;
  open_minutes := split_part(day_hours ->> 'start', ':', 1)::integer * 60 + split_part(day_hours ->> 'start', ':', 2)::integer;
  close_minutes := split_part(day_hours ->> 'end', ':', 1)::integer * 60 + split_part(day_hours ->> 'end', ':', 2)::integer;
  interval_minutes := public.public_storefront_slot_interval(tenant);
  if slot_start < open_minutes or slot_start >= close_minutes or (slot_start - open_minutes) % interval_minutes <> 0 then
    return jsonb_build_object('status', 'slot_unavailable');
  end if;

  -- Same lock as commit_employee_records: concurrent bookings are serialized.
  perform pg_advisory_xact_lock(hashtextextended('appointments:' || tenant, 0));
  appointments := public.public_storefront_record(tenant, 'appointments', 'array', '[]'::jsonb);
  slot_mode := public.public_storefront_record(tenant, 'appointment-slot-mode', 'string', '"per-appointment"'::jsonb) #>> '{}';

  if slot_mode = 'per-professional' then
    -- Overlap with the same professional (or an "any professional" booking). Unknown durations block the slot.
    if duration is null or exists (
      select 1 from jsonb_array_elements(appointments) item
      where jsonb_typeof(item) = 'object'
        and coalesce(item ->> 'status', 'confirmed') <> 'cancelled'
        and item ->> 'date' = p_input ->> 'date'
        and (professional_name = 'Qualquer profissional'
          or item ->> 'professional' in (professional_name, 'Qualquer profissional'))
        and (
          coalesce(item ->> 'time', '') !~ '^\d{2}:\d{2}$'
          or jsonb_typeof(item -> 'durationMinutes') is distinct from 'number'
          or (
            slot_start < split_part(item ->> 'time', ':', 1)::integer * 60 + split_part(item ->> 'time', ':', 2)::integer
              + (item ->> 'durationMinutes')::numeric
            and split_part(item ->> 'time', ':', 1)::integer * 60 + split_part(item ->> 'time', ':', 2)::integer
              < slot_start + duration
          )
        )
    ) then
      return jsonb_build_object('status', 'slot_unavailable');
    end if;
  elsif exists (
    select 1 from jsonb_array_elements(appointments) item
    where jsonb_typeof(item) = 'object'
      and coalesce(item ->> 'status', 'confirmed') <> 'cancelled'
      and item ->> 'date' = p_input ->> 'date'
      and item ->> 'time' = p_input ->> 'time'
  ) then
    return jsonb_build_object('status', 'slot_unavailable');
  end if;

  if not public.public_storefront_take_quota(tenant, 'appointment', whatsapp) then
    return jsonb_build_object('status', 'rate_limited');
  end if;

  appointment := jsonb_strip_nulls(jsonb_build_object(
    'id', gen_random_uuid()::text,
    'clientName', client_name,
    'service', service ->> 'name',
    'durationMinutes', duration,
    'professional', professional_name,
    'date', p_input ->> 'date',
    'time', p_input ->> 'time',
    'whatsapp', whatsapp,
    'status', 'confirmed',
    'paymentStatus', 'unpaid',
    'source', 'public'
  ));
  perform public.public_storefront_append(tenant, 'appointments', appointment);

  return jsonb_build_object(
    'status', 'ok',
    'appointment', appointment - 'whatsapp' - 'source'
  );
end;
$$;

-- POST /cardapio/:slug (delivery order)
-- p_input: {items: [{productId, quantity}], customerName, address, postalCode, phone, document,
--           paymentSplits: [{method, amount}]}
create or replace function public.create_public_order(p_slug text, p_input jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
  store jsonb := public.public_storefront_store(p_slug, 'menu');
  tenant text;
  menu jsonb;
  order_items jsonb;
  requested_lines integer;
  subtotal numeric;
  delivery_fee numeric;
  splits jsonb;
  splits_total numeric;
  settings jsonb;
  customer_name text := btrim(coalesce(p_input ->> 'customerName', ''));
  address text := btrim(coalesce(p_input ->> 'address', ''));
  phone text := btrim(coalesce(p_input ->> 'phone', ''));
  postal_code text := regexp_replace(coalesce(p_input ->> 'postalCode', ''), '\D', '', 'g');
  document text := regexp_replace(coalesce(p_input ->> 'document', ''), '\D', '', 'g');
  tracking_token uuid := gen_random_uuid();
  new_order jsonb;
begin
  if store ->> 'status' <> 'ok' then
    return store;
  end if;
  tenant := store #>> '{establishment,id}';

  if jsonb_typeof(p_input) is distinct from 'object' or length(p_input::text) > 20000
    or jsonb_typeof(p_input -> 'items') is distinct from 'array'
    or jsonb_array_length(p_input -> 'items') not between 1 and 50
    or jsonb_typeof(p_input -> 'paymentSplits') is distinct from 'array'
    or jsonb_array_length(p_input -> 'paymentSplits') not between 1 and 4
    or length(customer_name) not between 2 and 120
    or length(address) not between 5 and 300
    or length(regexp_replace(phone, '\D', '', 'g')) not between 8 and 15 or length(phone) > 30
    or postal_code !~ '^(\d{8})?$'
    or length(document) not in (11, 14) then
    return jsonb_build_object('status', 'invalid_input');
  end if;

  -- Every line needs a known product and an integer quantity from 1 to 99; duplicates are rejected.
  if exists (
    select 1 from jsonb_array_elements(p_input -> 'items') line
    where jsonb_typeof(line) <> 'object'
      or jsonb_typeof(line -> 'quantity') is distinct from 'number'
      or (line ->> 'quantity')::numeric not between 1 and 99
      or (line ->> 'quantity')::numeric <> trunc((line ->> 'quantity')::numeric)
  ) or (select count(distinct line ->> 'productId') from jsonb_array_elements(p_input -> 'items') line)
      <> jsonb_array_length(p_input -> 'items') then
    return jsonb_build_object('status', 'invalid_input');
  end if;

  menu := public.public_storefront_record(tenant, 'menu-items', 'array', '[]'::jsonb);
  requested_lines := jsonb_array_length(p_input -> 'items');

  -- Prices always come from the store's menu, never from the request.
  select
    jsonb_agg(jsonb_build_object(
      'productId', item ->> 'id', 'name', item ->> 'name',
      'price', round((item ->> 'price')::numeric, 2), 'quantity', (line ->> 'quantity')::integer
    ) order by line_index),
    count(*),
    sum(round((item ->> 'price')::numeric, 2) * (line ->> 'quantity')::integer)
  into order_items, requested_lines, subtotal
  from jsonb_array_elements(p_input -> 'items') with ordinality as lines(line, line_index)
  join lateral (
    select menu_item as item from jsonb_array_elements(menu) menu_item
    where jsonb_typeof(menu_item) = 'object' and menu_item ->> 'id' = line ->> 'productId'
      and jsonb_typeof(menu_item -> 'price') = 'number' and (menu_item ->> 'price')::numeric >= 0
    limit 1
  ) found on true;

  if requested_lines <> jsonb_array_length(p_input -> 'items') then
    return jsonb_build_object('status', 'invalid_input');
  end if;

  settings := public.public_storefront_record(tenant, 'delivery-settings', 'object', '{}'::jsonb);
  delivery_fee := case when jsonb_typeof(settings -> 'deliveryFee') = 'number' and (settings ->> 'deliveryFee')::numeric >= 0
    then round((settings ->> 'deliveryFee')::numeric, 2) else 0 end;
  subtotal := round(subtotal, 2);

  -- Payment information is what the customer intends to pay on delivery; it must cover the exact total.
  if exists (
    select 1 from jsonb_array_elements(p_input -> 'paymentSplits') split
    where jsonb_typeof(split) <> 'object'
      or coalesce(split ->> 'method', '') not in ('dinheiro', 'pix', 'credito', 'debito', 'outro')
      or jsonb_typeof(split -> 'amount') is distinct from 'number'
      or (split ->> 'amount')::numeric <= 0
  ) then
    return jsonb_build_object('status', 'invalid_input');
  end if;
  select
    jsonb_agg(jsonb_build_object('method', split ->> 'method', 'amount', round((split ->> 'amount')::numeric, 2))),
    sum(round((split ->> 'amount')::numeric, 2))
  into splits, splits_total
  from jsonb_array_elements(p_input -> 'paymentSplits') split;
  if splits_total <> subtotal + delivery_fee then
    return jsonb_build_object('status', 'total_mismatch', 'total', subtotal + delivery_fee);
  end if;

  new_order := jsonb_strip_nulls(jsonb_build_object(
    'id', gen_random_uuid()::text,
    'establishmentId', tenant,
    'createdAt', to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'items', order_items,
    'total', subtotal,
    'status', 'pending',
    'channel', 'website',
    'orderType', 'delivery',
    'trackingToken', tracking_token::text,
    'customerName', customer_name,
    'address', address,
    'postalCode', nullif(postal_code, ''),
    'phone', phone,
    'document', document,
    'deliveryFee', delivery_fee,
    'paymentMethod', splits -> 0 ->> 'method',
    'paymentSplits', splits,
    'deliveryStatus', 'production'
  ));

  perform pg_advisory_xact_lock(hashtextextended('menu-orders:' || tenant, 0));
  if not public.public_storefront_take_quota(tenant, 'order', phone) then
    return jsonb_build_object('status', 'rate_limited');
  end if;
  perform public.public_storefront_append(tenant, 'menu-orders', new_order);

  return jsonb_build_object(
    'status', 'ok',
    'order', jsonb_build_object(
      'id', new_order ->> 'id',
      'trackingToken', tracking_token,
      'items', order_items,
      'subtotal', subtotal,
      'deliveryFee', delivery_fee,
      'total', subtotal + delivery_fee,
      'paymentSplits', splits
    )
  );
end;
$$;

revoke all on function public.get_public_booking(text) from public;
revoke all on function public.get_public_menu(text) from public;
revoke all on function public.create_public_appointment(text, jsonb) from public;
revoke all on function public.create_public_order(text, jsonb) from public;
grant execute on function public.get_public_booking(text) to anon, authenticated;
grant execute on function public.get_public_menu(text) to anon, authenticated;
grant execute on function public.create_public_appointment(text, jsonb) to anon, authenticated;
grant execute on function public.create_public_order(text, jsonb) to anon, authenticated;
