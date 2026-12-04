insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('product-pictures', 'product-pictures', true, 8388608, array['image/jpeg']),
  ('product-images', 'product-images', true, 8388608, array['image/jpeg'])
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "product images are publicly readable" on storage.objects;
create policy "product images are publicly readable" on storage.objects
  for select to anon, authenticated
  using (bucket_id in ('product-pictures', 'product-images'));

drop policy if exists "members can upload product images" on storage.objects;
create policy "members can upload product images" on storage.objects
  for insert to authenticated
  with check (
    bucket_id in ('product-pictures', 'product-images')
    and public.can_access_establishment((storage.foldername(name))[1])
  );

drop policy if exists "members can update product images" on storage.objects;
create policy "members can update product images" on storage.objects
  for update to authenticated
  using (
    bucket_id in ('product-pictures', 'product-images')
    and public.can_access_establishment((storage.foldername(name))[1])
  )
  with check (
    bucket_id in ('product-pictures', 'product-images')
    and public.can_access_establishment((storage.foldername(name))[1])
  );

drop policy if exists "members can delete product images" on storage.objects;
create policy "members can delete product images" on storage.objects
  for delete to authenticated
  using (
    bucket_id in ('product-pictures', 'product-images')
    and public.can_access_establishment((storage.foldername(name))[1])
  );
