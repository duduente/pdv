-- P0-01: store access revocation hierarchy, last-owner protection and audit trail.
-- Run as the database owner (postgres) after 20261216000000_protect_store_owner_revocation.sql:
--   psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/store_membership_revocation.sql
-- Uses synthetic users and stores; every change is rolled back.
\set ON_ERROR_STOP on
begin;

create function pg_temp.expect_error(p_sql text, p_state text, p_detail text default null, p_message_like text default null)
returns void
language plpgsql
as $$
declare
  actual_state text;
  actual_detail text;
  actual_message text;
begin
  begin
    execute p_sql;
  exception when others then
    get stacked diagnostics
      actual_state = returned_sqlstate,
      actual_detail = pg_exception_detail,
      actual_message = message_text;
    if actual_state <> p_state
      or (p_detail is not null and actual_detail is distinct from p_detail)
      or (p_message_like is not null and actual_message not like p_message_like) then
      raise exception 'Expected % / % / % but got % / % / % for: %',
        p_state, p_detail, p_message_like, actual_state, actual_detail, actual_message, p_sql;
    end if;
    return;
  end;
  raise exception 'Expected % but the statement succeeded: %', p_state, p_sql;
end;
$$;

create function pg_temp.act_as(p_user uuid)
returns void
language sql
as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  select set_config('request.jwt.claim.sub', coalesce(p_user::text, ''), true);
$$;

create function pg_temp.assert(p_condition boolean, p_message text)
returns void
language plpgsql
as $$
begin
  if p_condition is not true then
    raise exception 'Assertion failed: %', p_message;
  end if;
end;
$$;

-- Synthetic identities (the auth trigger creates the profiles).
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-4000-8000-00000000a001', 'p001-admin@example.test',   '{"username":"p001-admin"}'),
  ('00000000-0000-4000-8000-00000000a002', 'p001-owner@example.test',   '{"username":"p001-owner"}'),
  ('00000000-0000-4000-8000-00000000a003', 'p001-owner2@example.test',  '{"username":"p001-owner2"}'),
  ('00000000-0000-4000-8000-00000000a004', 'p001-manager@example.test', '{"username":"p001-manager"}'),
  ('00000000-0000-4000-8000-00000000a005', 'p001-peer@example.test',    '{"username":"p001-peer"}'),
  ('00000000-0000-4000-8000-00000000a006', 'p001-sub@example.test',     '{"username":"p001-sub"}'),
  ('00000000-0000-4000-8000-00000000a007', 'p001-sub2@example.test',    '{"username":"p001-sub2"}'),
  ('00000000-0000-4000-8000-00000000a008', 'p001-fin@example.test',     '{"username":"p001-fin"}'),
  ('00000000-0000-4000-8000-00000000a009', 'p001-ownerb@example.test',  '{"username":"p001-ownerb"}'),
  ('00000000-0000-4000-8000-00000000a00a', 'p001-gone@example.test',    '{"username":"p001-gone"}');
update public.profiles set role = 'super_admin' where id = '00000000-0000-4000-8000-00000000a001';

insert into public.establishments (id, slug, name) values
  ('p001-store-a', 'p001-store-a', 'P001 Loja A'),
  ('p001-store-b', 'p001-store-b', 'P001 Loja B');

insert into public.establishment_memberships (user_id, establishment_id, permissions) values
  ('00000000-0000-4000-8000-00000000a002', 'p001-store-a', array['*']),
  ('00000000-0000-4000-8000-00000000a003', 'p001-store-a', array['*']),
  ('00000000-0000-4000-8000-00000000a004', 'p001-store-a', array['manage-users', 'agendamento', 'dashboard']),
  ('00000000-0000-4000-8000-00000000a005', 'p001-store-a', array['manage-users', 'agendamento']),
  ('00000000-0000-4000-8000-00000000a006', 'p001-store-a', array['agendamento']),
  ('00000000-0000-4000-8000-00000000a007', 'p001-store-a', array['dashboard']),
  ('00000000-0000-4000-8000-00000000a008', 'p001-store-a', array['finance']),
  ('00000000-0000-4000-8000-00000000a009', 'p001-store-b', array['*']),
  ('00000000-0000-4000-8000-00000000a00a', 'p001-store-a', array['dashboard']),
  ('00000000-0000-4000-8000-00000000a006', 'p001-store-b', array['agendamento']);

-- 1. Delegated manager removes an authorized subordinate.
select pg_temp.act_as('00000000-0000-4000-8000-00000000a004');
set local role authenticated;
select public.revoke_store_membership('p001-store-a', '00000000-0000-4000-8000-00000000a006');
reset role;
select pg_temp.assert(exists (select 1 from auth.users where id = '00000000-0000-4000-8000-00000000a006'),
  '1: the Auth identity of the removed user still exists');
select pg_temp.assert(not exists (select 1 from public.establishment_memberships
  where user_id = '00000000-0000-4000-8000-00000000a006' and establishment_id = 'p001-store-a'),
  '1: membership in store A was revoked');
select pg_temp.assert(exists (select 1 from public.establishment_memberships
  where user_id = '00000000-0000-4000-8000-00000000a006' and establishment_id = 'p001-store-b'),
  '1: membership in store B is untouched');
select pg_temp.assert((select count(*) = 1 from public.store_membership_events
  where actor_id = '00000000-0000-4000-8000-00000000a004'
    and target_user_id = '00000000-0000-4000-8000-00000000a006'
    and establishment_id = 'p001-store-a'
    and action = 'membership_revoked'
    and previous_permissions = array['agendamento']),
  '1: one revocation event recorded');

-- 2-5. Delegated manager is refused for owners, peers, superiors, other stores and self.
select pg_temp.act_as('00000000-0000-4000-8000-00000000a004');
set local role authenticated;
select pg_temp.expect_error($$select public.revoke_store_membership('p001-store-a', '00000000-0000-4000-8000-00000000a002')$$, '42501', 'forbidden');
select pg_temp.expect_error($$select public.revoke_store_membership('p001-store-a', '00000000-0000-4000-8000-00000000a005')$$, '42501', 'forbidden');
select pg_temp.expect_error($$select public.revoke_store_membership('p001-store-a', '00000000-0000-4000-8000-00000000a008')$$, '42501', 'forbidden');
select pg_temp.expect_error($$select public.revoke_store_membership('p001-store-b', '00000000-0000-4000-8000-00000000a006')$$, '42501', 'forbidden');
select pg_temp.expect_error($$select public.revoke_store_membership('p001-store-a', '00000000-0000-4000-8000-00000000a004')$$, '22023', 'self');
select pg_temp.expect_error($$select public.revoke_store_membership('p001-store-a', '00000000-0000-4000-8000-00000000a009')$$, 'P0002', 'not_found');

-- 11. Listing carries the same verdict.
select pg_temp.assert((
  select jsonb_object_agg(username, removable order by username)
  from public.list_store_members('p001-store-a')
) = '{"p001-fin": false, "p001-gone": true, "p001-peer": false, "p001-sub2": true, "p001-owner": false, "p001-owner2": false}'::jsonb,
  '11: list_store_members removable flags for the delegated manager');
select pg_temp.assert(not exists (select 1 from public.list_store_members('p001-store-a')
  where user_id = '00000000-0000-4000-8000-00000000a004'), '11: listing excludes the caller');
select pg_temp.expect_error($$select * from public.list_store_members('p001-store-b')$$, '42501', 'forbidden');

-- Audit trail is visible only to owners and the Super Admin, and is append-only.
select pg_temp.assert((select count(*) = 0 from public.store_membership_events), 'audit: delegated manager cannot read events');
select pg_temp.expect_error($$insert into public.store_membership_events (target_user_id, action) values ('00000000-0000-4000-8000-00000000a004', 'membership_revoked')$$, '42501');
select pg_temp.expect_error($$delete from public.store_membership_events$$, '42501');
reset role;

select pg_temp.act_as('00000000-0000-4000-8000-00000000a002');
set local role authenticated;
select pg_temp.assert((select count(*) = 1 from public.store_membership_events where establishment_id = 'p001-store-a'),
  'audit: owner reads events of the store');
reset role;

-- 12. Re-admitting a removed user with the same e-mail (regression of keeping the account).
select pg_temp.act_as('00000000-0000-4000-8000-00000000a004');
set local role authenticated;
select public.revoke_store_membership('p001-store-a', '00000000-0000-4000-8000-00000000a00a');
-- Cannot grant a permission the delegated manager does not have.
select pg_temp.expect_error($$select public.restore_store_membership('p001-store-a', 'p001-gone@example.test', 'p001-gone', 'Gone', array['finance'])$$, '42501', 'forbidden');
select pg_temp.expect_error($$select public.restore_store_membership('p001-store-a', 'p001-gone@example.test', 'p001-gone', 'Gone', array['*'])$$, '22023', 'invalid_permissions');
-- Unknown e-mail: null, so the caller creates a new account.
select pg_temp.assert(public.restore_store_membership('p001-store-a', 'p001-nobody@example.test', 'p001-nobody', 'Nobody', array['dashboard']) is null,
  '12: unknown e-mail returns null');
-- Accounts that still have store access, or were never in this store, stay out of reach.
select pg_temp.expect_error($$select public.restore_store_membership('p001-store-a', 'p001-fin@example.test', 'p001-fin', 'Fin', array['dashboard'])$$, '23505', 'email_in_use');
select pg_temp.expect_error($$select public.restore_store_membership('p001-store-a', 'p001-sub@example.test', 'p001-sub', 'Sub', array['agendamento'])$$, '23505', 'email_in_use');
select pg_temp.expect_error($$select public.restore_store_membership('p001-store-a', 'p001-gone@example.test', 'p001-fin', 'Gone', array['dashboard'])$$, '23505', 'username_in_use');
select pg_temp.assert(public.restore_store_membership('p001-store-a', 'P001-Gone@Example.test', 'p001-gone', 'Gone Again', array['dashboard'])
  = '00000000-0000-4000-8000-00000000a00a', '12: removed user is re-admitted with the same e-mail');
reset role;
select pg_temp.assert((select permissions = array['dashboard'] from public.establishment_memberships
  where user_id = '00000000-0000-4000-8000-00000000a00a' and establishment_id = 'p001-store-a'),
  '12: membership restored with the requested permissions');
select pg_temp.assert((select display_name = 'Gone Again' from public.profiles where id = '00000000-0000-4000-8000-00000000a00a'),
  '12: display name updated');
select pg_temp.assert((select count(*) = 1 from public.store_membership_events
  where target_user_id = '00000000-0000-4000-8000-00000000a00a' and action = 'membership_restored'
    and actor_id = '00000000-0000-4000-8000-00000000a004'),
  '12: restoration event recorded');
-- An account whose removal history includes another store is not re-admitted.
select pg_temp.act_as('00000000-0000-4000-8000-00000000a009');
set local role authenticated;
select public.revoke_store_membership('p001-store-b', '00000000-0000-4000-8000-00000000a006');
reset role;
select pg_temp.act_as('00000000-0000-4000-8000-00000000a004');
set local role authenticated;
select pg_temp.expect_error($$select public.restore_store_membership('p001-store-a', 'p001-sub@example.test', 'p001-sub', 'Sub', array['agendamento'])$$, '23505', 'email_in_use');
reset role;
select pg_temp.act_as(null);
set local role anon;
select pg_temp.expect_error($$select public.restore_store_membership('p001-store-a', 'p001-gone@example.test', 'p001-gone', 'Gone', array['dashboard'])$$, '42501', null, 'permission denied%');
reset role;

-- 6. Owner removes a delegated manager but not a co-owner.
select pg_temp.act_as('00000000-0000-4000-8000-00000000a002');
set local role authenticated;
select public.revoke_store_membership('p001-store-a', '00000000-0000-4000-8000-00000000a005');
select pg_temp.expect_error($$select public.revoke_store_membership('p001-store-a', '00000000-0000-4000-8000-00000000a003')$$, '42501', 'forbidden');
reset role;

-- 7. Super Admin removes an owner only while another owner remains.
select pg_temp.act_as('00000000-0000-4000-8000-00000000a001');
set local role authenticated;
select public.revoke_store_membership('p001-store-a', '00000000-0000-4000-8000-00000000a003');
select pg_temp.expect_error($$select public.revoke_store_membership('p001-store-a', '00000000-0000-4000-8000-00000000a002')$$, 'P0001', 'last_owner');
-- Direct writes allowed by RLS still hit the database guard.
select pg_temp.expect_error($$delete from public.establishment_memberships where user_id = '00000000-0000-4000-8000-00000000a002' and establishment_id = 'p001-store-a'$$, '23514', 'last_owner');
select pg_temp.expect_error($$update public.establishment_memberships set permissions = array['dashboard'] where user_id = '00000000-0000-4000-8000-00000000a002' and establishment_id = 'p001-store-a'$$, '23514', 'last_owner');
reset role;

-- 10. Anonymous callers cannot execute the RPCs; helpers are not exposed.
select pg_temp.act_as(null);
set local role anon;
select pg_temp.expect_error($$select public.revoke_store_membership('p001-store-a', '00000000-0000-4000-8000-00000000a007')$$, '42501', null, 'permission denied%');
select pg_temp.expect_error($$select * from public.list_store_members('p001-store-a')$$, '42501', null, 'permission denied%');
reset role;
select pg_temp.act_as('00000000-0000-4000-8000-00000000a004');
set local role authenticated;
select pg_temp.expect_error($$select public.store_membership_revocation_error('00000000-0000-4000-8000-00000000a001', 'p001-store-a', '00000000-0000-4000-8000-00000000a002')$$, '42501', null, 'permission denied%');
select pg_temp.expect_error($$select * from public.sole_owner_establishments('00000000-0000-4000-8000-00000000a002')$$, '42501', null, 'permission denied%');
reset role;

-- Events stay immutable even for the database owner.
select pg_temp.expect_error($$update public.store_membership_events set action = 'account_deleted'$$, '42501');

-- 8. Deleting the only owner's account is blocked; deleting the store itself still cascades.
select pg_temp.assert((select array_agg(id) from public.sole_owner_establishments('00000000-0000-4000-8000-00000000a009')) = array['p001-store-b'],
  '8: sole_owner_establishments reports store B');
select pg_temp.expect_error($$delete from auth.users where id = '00000000-0000-4000-8000-00000000a009'$$, '23514', 'last_owner');
delete from public.establishments where id = 'p001-store-b';
select pg_temp.assert(not exists (select 1 from public.establishment_memberships where establishment_id = 'p001-store-b'),
  '8: store deletion cascades its memberships');

-- 9. Deleting a regular account keeps the store's support history.
insert into public.support_conversations (establishment_id, establishment_name, user_id, user_name)
values ('p001-store-a', 'P001 Loja A', '00000000-0000-4000-8000-00000000a007', 'p001-sub2');
delete from auth.users where id = '00000000-0000-4000-8000-00000000a007';
select pg_temp.assert(exists (select 1 from public.support_conversations
  where establishment_id = 'p001-store-a' and user_name = 'p001-sub2' and user_id is null),
  '9: support conversation survives with user_id = null');

\echo 'store_membership_revocation: all checks passed'
rollback;
