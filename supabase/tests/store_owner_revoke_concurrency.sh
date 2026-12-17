#!/usr/bin/env bash
# P0-01: two concurrent revocations of the last two owners of a store must not both succeed.
# Run against a disposable database that already has the migrations applied, e.g.:
#   PGHOST=127.0.0.1 PGPORT=54322 PGUSER=postgres P001_DB=postgres supabase/tests/store_owner_revoke_concurrency.sh
# The script commits synthetic rows (prefix p001-conc) and removes them at the end.
set -euo pipefail
db=(psql -XqAt -v ON_ERROR_STOP=1 -d "${P001_DB:?set P001_DB to a disposable database with the migrations applied}")
admin=00000000-0000-4000-8000-00000000c001
owner1=00000000-0000-4000-8000-00000000c002
owner2=00000000-0000-4000-8000-00000000c003
store=p001-conc-store
claims="{\"sub\":\"$admin\",\"role\":\"authenticated\"}"

tmp=$(mktemp -d)
cleanup() {
  "${db[@]}" <<SQL >/dev/null 2>&1 || true
delete from public.establishments where id = '$store';
delete from auth.users where id in ('$admin', '$owner1', '$owner2');
SQL
  rm -f "$tmp"/{input,output,second}
  rmdir "$tmp"
}
trap cleanup EXIT

"${db[@]}" <<SQL
insert into auth.users (id, email, raw_user_meta_data) values
  ('$admin', 'p001-conc-admin@example.test', '{"username":"p001-conc-admin"}'),
  ('$owner1', 'p001-conc-owner1@example.test', '{"username":"p001-conc-owner1"}'),
  ('$owner2', 'p001-conc-owner2@example.test', '{"username":"p001-conc-owner2"}');
update public.profiles set role = 'super_admin' where id = '$admin';
insert into public.establishments (id, slug, name) values ('$store', '$store', 'P001 Concorrência');
insert into public.establishment_memberships (user_id, establishment_id, permissions) values
  ('$owner1', '$store', array['*']),
  ('$owner2', '$store', array['*']);
SQL

wait_for() {
  for _ in {1..100}; do
    if "$@"; then return; fi
    sleep 0.05
  done
  echo "Timeout waiting for $*" >&2
  exit 1
}
blocked() {
  [[ $("${db[@]}" -c "select count(*) from pg_stat_activity where application_name = 'p001-second-revoke' and wait_event_type = 'Lock'") == 1 ]]
}

mkfifo "$tmp/input"
"${db[@]}" < "$tmp/input" > "$tmp/output" 2>&1 &
first=$!
exec 3>"$tmp/input"
echo "begin; select set_config('request.jwt.claims', '$claims', true); set local role authenticated;" >&3
echo "select public.revoke_store_membership('$store', '$owner1');" >&3
echo '\echo ready-first' >&3
wait_for grep -q ready-first "$tmp/output"

PGAPPNAME=p001-second-revoke "${db[@]}" \
  -c "select set_config('request.jwt.claims', '$claims', false)" \
  -c "set role authenticated" \
  -c "select public.revoke_store_membership('$store', '$owner2')" > "$tmp/second" 2>&1 &
second=$!
wait_for blocked

echo 'commit;' >&3
exec 3>&-
wait "$first"
if wait "$second"; then
  echo 'Both owners were removed concurrently' >&2
  cat "$tmp/second" >&2
  exit 1
fi
grep -Fq 'pelo menos um responsável' "$tmp/second" || { cat "$tmp/second" >&2; exit 1; }
remaining=$("${db[@]}" -c "select string_agg(user_id::text, ',') from public.establishment_memberships where establishment_id = '$store'")
[[ "$remaining" == "$owner2" ]] || { echo "Unexpected owners left: $remaining" >&2; exit 1; }
echo 'OK store owner revocation is serialized: one revocation succeeded, the other got last_owner'
