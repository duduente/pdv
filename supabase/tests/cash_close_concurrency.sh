#!/usr/bin/env bash
# Run after cash_close_open_orders.sql in the same disposable PostgreSQL instance.
set -euo pipefail
db=(psql -XqAt -v ON_ERROR_STOP=1 -d cash_close_test)
[[ $("${db[@]}" -c 'select current_database()') == cash_close_test ]]
tmp=$(mktemp -d)
trap 'rm -f "$tmp"/{input,output,reader}; rmdir "$tmp"' EXIT
mkfifo "$tmp/input"
"${db[@]}" < "$tmp/input" > "$tmp/output" &
writer=$!
exec 3>"$tmp/input"
# Wait for a real lock conflict, not a fixed delay between two requests.
wait_for() {
  for _ in {1..100}; do
    if "$@"; then return; fi
    sleep 0.05
  done
  echo "Timeout waiting for $*" >&2
  exit 1
}
blocked() {
  [[ $("${db[@]}" -c "select count(*) from pg_stat_activity where application_name='cash-close-reader' and wait_event_type='Lock'") == 1 ]]
}
run_case() {
  local key=$1 value=$2 expected=$3
  "${db[@]}" <<'SQL'
begin;
set local app.atomic_employee_write='1';
update tenant_records set value='{"activeSessionId":"s","sessions":[{"id":"s","openingAmount":10}],"sales":[],"movements":[]}'
  where storage_key='cash-register:a';
update tenant_records set value='[]' where storage_key in ('commands:a','menu-orders:a');
commit;
SQL
  if [[ "$key" == close ]]; then
    echo "begin; select close_cash_session('a',value,10,'first','Ana') from tenant_records where storage_key='cash-register:a';" >&3
  elif [[ "$key" == payment ]]; then
    echo "begin; select commit_employee_records('a',jsonb_build_array(jsonb_build_object(
      'key','cash-register:a','exists',true,'expected',value,'write',true,'value',jsonb_set(value,'{sales}','$value'::jsonb))))
      from tenant_records where storage_key='cash-register:a';" >&3
  else
    echo "begin; select commit_employee_records('a',jsonb_build_array(jsonb_build_object(
      'key','$key:a','exists',true,'expected',value,'write',true,'value','$value'::jsonb)))
      from tenant_records where storage_key='$key:a';" >&3
  fi
  echo "\\echo ready-$key" >&3
  wait_for grep -q "ready-$key" "$tmp/output"
  PGAPPNAME=cash-close-reader "${db[@]}" -c "set role authenticated; select close_cash_session('a',value,10,'second','Bia')
    from tenant_records where storage_key='cash-register:a'" > "$tmp/reader" 2>&1 &
  local reader=$!
  wait_for blocked
  echo 'commit;' >&3
  if wait "$reader"; then echo "Unexpected close for $key" >&2; exit 1; fi
  grep -Fq "$expected" "$tmp/reader" || { cat "$tmp/reader"; exit 1; }
  local state
  state=$("${db[@]}" -c "select coalesce(value->>'activeSessionId','closed'), jsonb_array_length(coalesce(value->'auditEvents','[]')) from tenant_records where storage_key='cash-register:a'")
  if [[ "$key" == close ]]; then [[ "$state" == 'closed|1' ]]; else [[ "$state" == 's|0' ]]; fi
  echo "OK $key"
}
run_case commands '[{"status":"open"}]' '1 comanda(s)'
run_case menu-orders '[{"status":"pending","deliveryStatus":"production"}]' '1 pedido(s)'
run_case payment '[{"sessionId":"s","paymentMethod":"dinheiro","total":20}]' 'outro dispositivo'
run_case close '' 'outro dispositivo'
exec 3>&-
wait "$writer"
