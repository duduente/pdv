-- P0-01: delegated managers must not remove store owners or superiors, revoking
-- store access must not delete the global Auth identity, and every store must
-- keep at least one owner (membership with '*').

-- Append-only trail of access revocations and account deletions.
create table if not exists public.store_membership_events (
  id uuid primary key default gen_random_uuid(),
  occurred_at timestamptz not null default now(),
  actor_id uuid,
  establishment_id text,
  target_user_id uuid not null,
  action text not null check (action in ('membership_revoked', 'membership_restored', 'account_deleted')),
  previous_permissions text[] not null default '{}'::text[],
  details jsonb not null default '{}'::jsonb
);

create index if not exists store_membership_events_establishment_idx
  on public.store_membership_events (establishment_id, occurred_at desc);
create index if not exists store_membership_events_target_idx
  on public.store_membership_events (target_user_id, occurred_at desc);

alter table public.store_membership_events enable row level security;

drop policy if exists "store_membership_events_read_owner_or_admin" on public.store_membership_events;
create policy "store_membership_events_read_owner_or_admin" on public.store_membership_events
  for select to authenticated
  using (
    public.is_super_admin()
    or (establishment_id is not null and public.has_store_permission(establishment_id, '*'))
  );

revoke insert, update, delete, truncate on public.store_membership_events from public, anon, authenticated;

create or replace function public.prevent_store_membership_event_changes()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  raise exception 'Store membership events are append-only.' using errcode = '42501';
end;
$$;

drop trigger if exists prevent_store_membership_event_changes on public.store_membership_events;
create trigger prevent_store_membership_event_changes
  before update or delete on public.store_membership_events
  for each row execute procedure public.prevent_store_membership_event_changes();

-- Single source of the removal hierarchy. Returns null when p_actor may revoke
-- p_target_user_id's access to p_establishment_id, or one of:
-- 'forbidden', 'not_found', 'self', 'last_owner'.
create or replace function public.store_membership_revocation_error(
  p_actor uuid,
  p_establishment_id text,
  p_target_user_id uuid
)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  actor_is_super_admin boolean;
  actor_permissions text[];
  target_permissions text[];
begin
  if p_actor is null then
    return 'forbidden';
  end if;

  select exists (
    select 1 from public.profiles where id = p_actor and role = 'super_admin'
  ) into actor_is_super_admin;

  if not actor_is_super_admin then
    select memberships.permissions into actor_permissions
      from public.establishment_memberships memberships
      where memberships.user_id = p_actor
        and memberships.establishment_id = p_establishment_id;
    if actor_permissions is null
      or not (actor_permissions && array['*', 'manage-users']::text[]) then
      return 'forbidden';
    end if;
  end if;

  if p_actor = p_target_user_id then
    return 'self';
  end if;

  select memberships.permissions into target_permissions
    from public.establishment_memberships memberships
    join public.profiles profiles on profiles.id = memberships.user_id
    where memberships.user_id = p_target_user_id
      and memberships.establishment_id = p_establishment_id
      and profiles.role = 'merchant';
  if not found then
    return 'not_found';
  end if;

  if target_permissions @> array['*']::text[] then
    if not actor_is_super_admin then
      return 'forbidden';
    end if;
    if not exists (
      select 1 from public.establishment_memberships others
      where others.establishment_id = p_establishment_id
        and others.user_id <> p_target_user_id
        and others.permissions @> array['*']::text[]
    ) then
      return 'last_owner';
    end if;
    return null;
  end if;

  if actor_is_super_admin or actor_permissions @> array['*']::text[] then
    return null;
  end if;

  if target_permissions @> array['manage-users']::text[]
    or not (target_permissions <@ actor_permissions) then
    return 'forbidden';
  end if;

  return null;
end;
$$;

revoke execute on function public.store_membership_revocation_error(uuid, text, uuid) from public, anon, authenticated;

-- Revokes one store membership as the authenticated caller. Never deletes the
-- Auth identity: an account without memberships simply has no store access.
create or replace function public.revoke_store_membership(p_establishment_id text, p_target_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  actor uuid := (select auth.uid());
  reason text;
  removed_permissions text[];
begin
  if actor is null then
    raise exception 'Authentication required.' using errcode = '42501', detail = 'forbidden';
  end if;

  -- Authorize the caller before taking any lock.
  if not (public.is_super_admin() or public.has_store_permission(p_establishment_id, 'manage-users')) then
    raise exception 'Você não tem permissão para remover usuários desta loja.' using errcode = '42501', detail = 'forbidden';
  end if;

  -- Serialize revocations within the store so two concurrent removals cannot
  -- both pass the "another owner remains" check.
  perform 1 from public.establishment_memberships
    where establishment_id = p_establishment_id
    order by user_id
    for update;

  reason := public.store_membership_revocation_error(actor, p_establishment_id, p_target_user_id);
  if reason = 'not_found' then
    raise exception 'Usuário não encontrado nesta loja.' using errcode = 'P0002', detail = reason;
  elsif reason = 'self' then
    raise exception 'Você não pode remover o próprio acesso.' using errcode = '22023', detail = reason;
  elsif reason = 'last_owner' then
    raise exception 'A loja precisa manter pelo menos um responsável com acesso total.' using errcode = 'P0001', detail = reason;
  elsif reason is not null then
    raise exception 'Você não pode remover o acesso de um responsável ou de alguém com permissões que você não possui.'
      using errcode = '42501', detail = 'forbidden';
  end if;

  delete from public.establishment_memberships
    where user_id = p_target_user_id
      and establishment_id = p_establishment_id
    returning permissions into removed_permissions;

  insert into public.store_membership_events
    (actor_id, establishment_id, target_user_id, action, previous_permissions)
  values
    (actor, p_establishment_id, p_target_user_id, 'membership_revoked', coalesce(removed_permissions, '{}'::text[]));

  return jsonb_build_object('revoked', true, 'userId', p_target_user_id, 'establishmentId', p_establishment_id);
end;
$$;

revoke execute on function public.revoke_store_membership(text, uuid) from public, anon;
grant execute on function public.revoke_store_membership(text, uuid) to authenticated;

-- Re-admits an account whose access to this store was revoked, so a removed
-- user can be registered again with the same e-mail. Only accounts with no
-- store access left, whose revocation history belongs exclusively to this
-- store, are eligible; any other existing account stays out of reach.
-- Returns the user id, or null when no account uses p_email (caller creates one).
create or replace function public.restore_store_membership(
  p_establishment_id text,
  p_email text,
  p_username text,
  p_display_name text,
  p_permissions text[]
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  actor uuid := (select auth.uid());
  actor_is_super_admin boolean := public.is_super_admin();
  actor_permissions text[];
  target uuid;
  allowed_permissions constant text[] := array[
    'dashboard', 'agendamento', 'cardapio', 'estoque', 'comandas', 'delivery',
    'pdv-sales', 'pdv-movements', 'pdv-reports', 'pdv-sessions',
    'finance', 'store-settings', 'manage-users'
  ];
  normalized_username text := nullif(lower(btrim(coalesce(p_username, ''))), '');
  permissions_to_grant text[] := array(select distinct unnest(coalesce(p_permissions, '{}'::text[])));
begin
  if actor is null then
    raise exception 'Authentication required.' using errcode = '42501', detail = 'forbidden';
  end if;
  if not (actor_is_super_admin or public.has_store_permission(p_establishment_id, 'manage-users')) then
    raise exception 'Você não tem permissão para gerenciar usuários desta loja.' using errcode = '42501', detail = 'forbidden';
  end if;
  if cardinality(permissions_to_grant) = 0 or not (permissions_to_grant <@ allowed_permissions) then
    raise exception 'Permissões inválidas.' using errcode = '22023', detail = 'invalid_permissions';
  end if;
  if not actor_is_super_admin then
    select permissions into actor_permissions from public.establishment_memberships
      where user_id = actor and establishment_id = p_establishment_id;
    if not (actor_permissions @> array['*']::text[]) and not (permissions_to_grant <@ actor_permissions) then
      raise exception 'Você não pode conceder permissões que não possui.' using errcode = '42501', detail = 'forbidden';
    end if;
  end if;

  select id into target from auth.users where lower(email) = lower(btrim(coalesce(p_email, '')));
  if target is null then
    return null;
  end if;

  -- Serialize with concurrent revocations and restorations of this account.
  perform 1 from public.profiles where id = target for update;

  if not exists (select 1 from public.profiles where id = target and role = 'merchant')
    or exists (select 1 from public.establishment_memberships where user_id = target)
    or not exists (
      select 1 from public.store_membership_events
      where target_user_id = target and establishment_id = p_establishment_id and action = 'membership_revoked'
    )
    or exists (
      select 1 from public.store_membership_events
      where target_user_id = target and action = 'membership_revoked'
        and establishment_id is distinct from p_establishment_id
    ) then
    raise exception 'Este e-mail já pertence a outra conta.' using errcode = '23505', detail = 'email_in_use';
  end if;

  if normalized_username is not null and exists (
    select 1 from public.profiles where username = normalized_username and id <> target
  ) then
    raise exception 'Este nome de usuário já está em uso.' using errcode = '23505', detail = 'username_in_use';
  end if;

  update public.profiles
    set username = coalesce(normalized_username, username),
        display_name = coalesce(nullif(btrim(coalesce(p_display_name, '')), ''), normalized_username, display_name)
    where id = target;

  insert into public.establishment_memberships (user_id, establishment_id, permissions)
    values (target, p_establishment_id, permissions_to_grant);

  insert into public.store_membership_events
    (actor_id, establishment_id, target_user_id, action, previous_permissions, details)
  values
    (actor, p_establishment_id, target, 'membership_restored', '{}'::text[],
     jsonb_build_object('permissions', permissions_to_grant));

  return target;
end;
$$;

revoke execute on function public.restore_store_membership(text, text, text, text, text[]) from public, anon;
grant execute on function public.restore_store_membership(text, text, text, text, text[]) to authenticated;

-- Store members visible to a user manager, with the server-side removal verdict.
create or replace function public.list_store_members(p_establishment_id text)
returns table (
  user_id uuid,
  username text,
  display_name text,
  permissions text[],
  removable boolean
)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
begin
  if not (public.is_super_admin() or public.has_store_permission(p_establishment_id, 'manage-users')) then
    raise exception 'Você não tem permissão para gerenciar usuários desta loja.' using errcode = '42501', detail = 'forbidden';
  end if;

  return query
    select
      memberships.user_id,
      profiles.username,
      profiles.display_name,
      memberships.permissions,
      public.store_membership_revocation_error((select auth.uid()), p_establishment_id, memberships.user_id) is null
    from public.establishment_memberships memberships
    join public.profiles profiles on profiles.id = memberships.user_id
    where memberships.establishment_id = p_establishment_id
      and memberships.user_id <> (select auth.uid())
      and profiles.role = 'merchant'
    order by memberships.created_at;
end;
$$;

revoke execute on function public.list_store_members(text) from public, anon;
grant execute on function public.list_store_members(text) to authenticated;

-- Stores where the user is the only owner. Used by the Super Admin account
-- deletion flow (service role) to refuse with a clear message.
create or replace function public.sole_owner_establishments(p_user_id uuid)
returns table (id text, name text)
language sql
stable
security definer
set search_path = public
as $$
  select establishments.id, establishments.name
  from public.establishment_memberships memberships
  join public.establishments establishments on establishments.id = memberships.establishment_id
  where memberships.user_id = p_user_id
    and memberships.permissions @> array['*']::text[]
    and not exists (
      select 1 from public.establishment_memberships others
      where others.establishment_id = memberships.establishment_id
        and others.user_id <> p_user_id
        and others.permissions @> array['*']::text[]
    )
  order by establishments.name;
$$;

revoke execute on function public.sole_owner_establishments(uuid) from public, anon, authenticated;
grant execute on function public.sole_owner_establishments(uuid) to service_role;

-- Database backstop: no delete, update or cascade may leave an existing store
-- without an owner. Deleting the store itself still cascades normally.
create or replace function public.guard_last_store_owner()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not (old.permissions @> array['*']::text[]) then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  if tg_op = 'UPDATE'
    and new.permissions @> array['*']::text[]
    and new.establishment_id = old.establishment_id
    and new.user_id = old.user_id then
    return new;
  end if;

  if not exists (select 1 from public.establishments where id = old.establishment_id) then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  perform 1 from public.establishment_memberships others
    where others.establishment_id = old.establishment_id
      and others.user_id <> old.user_id
      and others.permissions @> array['*']::text[]
    for update;
  if not found then
    raise exception 'A loja precisa manter pelo menos um responsável com acesso total.'
      using errcode = '23514', detail = 'last_owner';
  end if;

  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

drop trigger if exists guard_last_store_owner on public.establishment_memberships;
create trigger guard_last_store_owner
  before update or delete on public.establishment_memberships
  for each row execute procedure public.guard_last_store_owner();

-- Deleting an account must not erase the store's support history.
alter table public.support_conversations alter column user_id drop not null;
alter table public.support_conversations drop constraint if exists support_conversations_user_id_fkey;
alter table public.support_conversations
  add constraint support_conversations_user_id_fkey
  foreign key (user_id) references public.profiles (id) on delete set null;
