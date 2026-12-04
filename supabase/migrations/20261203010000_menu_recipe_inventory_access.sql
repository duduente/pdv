drop policy if exists "menu managers can read inventory for recipes" on public.tenant_records;
create policy "menu managers can read inventory for recipes" on public.tenant_records
  for select to authenticated
  using (
    tenant_id is not null
    and storage_key = 'inventory:' || tenant_id
    and (
      public.has_store_permission(tenant_id, 'cardapio')
      or public.has_store_permission(tenant_id, 'delivery')
    )
  );

drop policy if exists "delivery can create inventory for recipe deductions" on public.tenant_records;
create policy "delivery can create inventory for recipe deductions" on public.tenant_records
  for insert to authenticated
  with check (
    tenant_id is not null
    and storage_key = 'inventory:' || tenant_id
    and public.has_store_permission(tenant_id, 'delivery')
  );

drop policy if exists "delivery can deduct recipe ingredients" on public.tenant_records;
create policy "delivery can deduct recipe ingredients" on public.tenant_records
  for update to authenticated
  using (
    tenant_id is not null
    and storage_key = 'inventory:' || tenant_id
    and public.has_store_permission(tenant_id, 'delivery')
  )
  with check (
    tenant_id is not null
    and storage_key = 'inventory:' || tenant_id
    and public.has_store_permission(tenant_id, 'delivery')
  );

drop policy if exists "delivery can read inventory movements" on public.tenant_records;
create policy "delivery can read inventory movements" on public.tenant_records
  for select to authenticated
  using (
    tenant_id is not null
    and storage_key = 'inventory-movements:' || tenant_id
    and public.has_store_permission(tenant_id, 'delivery')
  );

drop policy if exists "delivery can create inventory movements" on public.tenant_records;
create policy "delivery can create inventory movements" on public.tenant_records
  for insert to authenticated
  with check (
    tenant_id is not null
    and storage_key = 'inventory-movements:' || tenant_id
    and public.has_store_permission(tenant_id, 'delivery')
  );

drop policy if exists "delivery can update inventory movements" on public.tenant_records;
create policy "delivery can update inventory movements" on public.tenant_records
  for update to authenticated
  using (
    tenant_id is not null
    and storage_key = 'inventory-movements:' || tenant_id
    and public.has_store_permission(tenant_id, 'delivery')
  )
  with check (
    tenant_id is not null
    and storage_key = 'inventory-movements:' || tenant_id
    and public.has_store_permission(tenant_id, 'delivery')
  );
