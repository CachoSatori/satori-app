#!/usr/bin/env bash
# 325 · dos conexiones a la vez: escribir a una persona, o agregarla, mientras otro aparato cierra; eliminar mientras se paga o se sella el día; pagar mientras se elimina;
# eliminar dos veces. Solo base local descartable; nunca staging ni prod.
#   PGHOST=/socket bash scripts/sql/325_concurrencia.sh <base con la 318, la 319 y la 325>
set -euo pipefail
B=${1:?base local}; case "${PGHOST:-}" in /*) ;; *) echo 'solo un socket local'; exit 1;; esac
q() { psql -XqAt -v ON_ERROR_STOP=1 -d "$B" -c "$1"; }
U=00000000-0000-4000-8000-0000000032; A=${U}0a; K=${U}0b; T=${U}01; C=${U}0c
q "insert into auth.users (id, raw_user_meta_data) values ('$A', '{\"full_name\": \"Ana Ficticia\"}'), ('$C', '{\"full_name\": \"Caja Ficticia\"}') on conflict do nothing;
update public.profiles set role = 'owner', is_active = true where id = '$A'; update public.profiles set role = 'cajero', is_active = true where id = '$C';
insert into public.locations (id, name) values ('p325k', 'Local Ficticio K') on conflict do nothing;
insert into public.profile_locations (profile_id, location_id, principal) values ('$C', 'p325k', true) on conflict do nothing;
insert into public.role_tip_points (role, points) values ('salonero', 10), ('cocina', 5) on conflict (role) do nothing;
insert into public.employees (id, full_name, role, is_active, location_id) values ('$A', 'Ana Ficticia', 'salonero', true, 'p325k'), ('$K', 'Kai Ficticio', 'cocina', true, 'p325k') on conflict do nothing" >/dev/null
arma() { q "delete from public.cash_cierres_dia where location_id = 'p325k'; delete from public.cash_movements where location_id = 'p325k'; delete from public.tip_sessions where location_id = 'p325k';
insert into public.tip_sessions (id, session_date, shift_type, exchange_rate, status, opened_by, closed_by, pool_efectivo_crc, pool_total_crc, location_id, created_at) values ('$T', '$1', 'PM', 500, '$2', '$A', '$C', 30000, 30000, 'p325k', now() + interval '1 hour');
insert into public.tip_entries (session_id, employee_id, hours_worked, points, payout_crc) values ('$T', '$A', 8, 80, 30000)"; }
YO() { echo "select set_config('request.jwt.claims', '{\"sub\": \"$1\", \"role\": \"authenticated\"}', false); set role authenticated"; }
CERRAR="update public.tip_sessions set status = 'closed' where id = '$T'"
ELIM() { echo "select public.propina_turno_eliminar('$1', '$T', 'motivo')"; }
D=$(mktemp -d); ok() { echo "OK $1"; }; mal() { echo "FALLA $1"; cat "$D"/*; exit 1; }
# 1) cambian las horas mientras otro aparato cierra: espera y no entra
arma 1998-02-01 open; ( psql -XqAt -d "$B" -c "$(YO "$C"); begin; $CERRAR; select pg_sleep(1); commit" >"$D/a" 2>&1 ) & sleep 0.3
q "$(YO "$C"); update public.tip_entries set hours_worked = 6 where session_id = '$T'" >"$D/b" 2>&1 || true; wait
[ "$(q "select hours_worked || '/' || rol_cierre from public.tip_entries where session_id = '$T'")" = 8.00/salonero ] && grep -q 'ya está cerrado' "$D/b" && ok '1: horas en el medio de un cierre, no entran' || mal 1
# 2) agregan a alguien mientras otro aparato cierra
arma 1998-02-02 open; ( psql -XqAt -d "$B" -c "$(YO "$C"); begin; $CERRAR; select pg_sleep(1); commit" >"$D/a" 2>&1 ) & sleep 0.3
q "$(YO "$C"); insert into public.tip_entries (session_id, employee_id, hours_worked) values ('$T', '$K', 6)" >"$D/b" 2>&1 || true; wait
[ "$(q "select count(*) from public.tip_entries where session_id = '$T'")" = 1 ] && grep -q 'ya está cerrado' "$D/b" && ok '2: una persona en el medio de un cierre, no entra' || mal 2
# 3) guardaban a una persona y otro cierra: el cierre espera y termina, sin trabarse
arma 1998-02-03 open; ( psql -XqAt -d "$B" -c "$(YO "$C"); begin; update public.tip_entries set hours_worked = 6 where session_id = '$T'; select pg_sleep(1); commit" >"$D/a" 2>&1 ) & sleep 0.3
q "$(YO "$C"); $CERRAR" >"$D/b" 2>&1; wait
[ "$(q "select status from public.tip_sessions where id = '$T'")" = closed ] && ! grep -qi 'deadlock\|ERROR' "$D/a" "$D/b" && [ -z "$(q "select rol_cierre from public.tip_entries where session_id = '$T'")" ] && ok '3: cierra sin trabarse, y lo que no cuadra queda sin puesto' || mal 3
# 4) registran el pago mientras se elimina: espera, lo ve y no elimina
arma 1998-02-04 closed; ( psql -XqAt -d "$B" -c "begin; insert into public.cash_movements (created_by, movement_type, amount_crc, description, subcategory, method, caja_origen, status, location_id) values ('$A', 'egreso_personal', 30000, 'Propinas turno 1998-02-04 Noche', 'Propinas por turno', 'Efectivo', 'Registradora', 'aprobado', 'p325k'); select pg_sleep(1); commit" >"$D/a" 2>&1 ) & sleep 0.3
q "$(YO "$A"); $(ELIM "$(q 'select gen_random_uuid()')")" >"$D/b" 2>&1 || true; wait
[ "$(q "select count(*) from public.tip_sessions where id = '$T'")" = 1 ] && grep -q 'ya está pagado' "$D/b" && ok '4: lo pagan en el medio, no se elimina' || mal 4
# 5) sellan el día mientras se elimina
arma 1998-02-05 closed; ( psql -XqAt -d "$B" -c "begin; insert into public.cash_cierres_dia (session_date, tipo, location_id) values ('1998-02-05', 'completo', 'p325k'); select pg_sleep(1); commit" >"$D/a" 2>&1 ) & sleep 0.3
q "$(YO "$A"); $(ELIM "$(q 'select gen_random_uuid()')")" >"$D/b" 2>&1 || true; wait
[ "$(q "select count(*) from public.tip_sessions where id = '$T'")" = 1 ] && grep -q 'ya cerró' "$D/b" && ok '5: sellan el día en el medio, no se elimina' || mal 5
# 6) doble toque: el mismo pedido en dos conexiones
arma 1998-02-06 closed; q "alter table public.propina_turnos_eliminados disable trigger user; delete from public.propina_turnos_eliminados where location_id = 'p325k'; alter table public.propina_turnos_eliminados enable trigger user"; I=$(q 'select gen_random_uuid()')
( psql -XqAt -d "$B" -c "$(YO "$A"); begin; $(ELIM "$I"); select pg_sleep(1); commit" >"$D/a" 2>&1 ) & sleep 0.3
q "$(YO "$A"); $(ELIM "$I")" >"$D/b" 2>&1 || true; wait
[ "$(q "select count(*) from public.propina_turnos_eliminados where location_id = 'p325k'")" = 1 ] && grep -q '"repetido": true' "$D/b" && ok '6: doble toque, un solo registro' || mal 6
# 7) eliminan y, antes de que termine, otro aparato registra el pago: espera y no entra
q "alter table public.propina_turnos_eliminados disable trigger user; delete from public.propina_turnos_eliminados where location_id = 'p325k'; alter table public.propina_turnos_eliminados enable trigger user"
arma 1998-02-07 closed; PAGO="insert into public.cash_movements (created_by, movement_type, amount_crc, description, subcategory, method, caja_origen, status, location_id) values ('$C', 'egreso_personal', 0, 'Propinas turno 1998-02-07 Noche', 'Propinas por turno', 'Efectivo', 'Registradora', 'aprobado', 'p325k')"
( psql -XqAt -d "$B" -c "$(YO "$A"); begin; $(ELIM "$(q 'select gen_random_uuid()')"); select pg_sleep(1); commit" >"$D/a" 2>&1 ) & sleep 0.3
q "$(YO "$C"); $PAGO" >"$D/b" 2>&1 || true; wait
[ "$(q "select count(*) from public.cash_movements where location_id = 'p325k'")" = 0 ] && grep -q 'se eliminó' "$D/b" && ok '7: pagan mientras se elimina, el pago no entra' || mal 7
rm -rf "$D"
