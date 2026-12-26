#!/usr/bin/env bash
# 318 · dos conexiones a la vez: el mismo pedido dos veces deja UN movimiento; dos encargados sobre el mismo turno, uno solo guarda;
# sellar el cierre del día espera a la corrección y la corrección ve el cierre; un ajuste o un pago viejo que cambia en el medio se ve. Solo base local descartable; nunca staging ni prod.
#   PGHOST=/socket bash scripts/sql/318_concurrencia.sh <base con la 318>
set -euo pipefail
B=${1:?base local}; case "${PGHOST:-}" in /*) ;; *) echo 'solo un socket local'; exit 1;; esac
q() { psql -XqAt -v ON_ERROR_STOP=1 -d "$B" -c "$1"; }
U=00000000-0000-4000-8000-0000000031; A=${U}0a; T=${U}01; S=${U}02; M=${U}03
q "insert into auth.users (id, raw_user_meta_data) values ('$A', '{\"full_name\": \"Ana Ficticia\"}'); update public.profiles set role = 'owner', is_active = true where id = '$A';
insert into public.locations (id, name) values ('p318k', 'Local Ficticio K') on conflict do nothing;
insert into public.employees (id, full_name, role, is_active, location_id) values ('$A', 'Ana Ficticia', 'salonero', true, 'p318k')" >/dev/null
arma() { q "delete from public.cash_cierres_dia where location_id = 'p318k'; delete from public.cash_movements where location_id = 'p318k'; delete from public.cash_sessions where location_id = 'p318k'; delete from public.tip_sessions where location_id = 'p318k';
insert into public.tip_sessions (id, session_date, shift_type, exchange_rate, status, opened_by, pool_total_crc, location_id) values ('$T', '$1', 'PM', 500, 'closed', '$A', 30000, 'p318k');
insert into public.tip_entries (session_id, employee_id, hours_worked, tip_amount_crc, points, payout_crc) values ('$T', '$A', 8, 30000, 80, 30000);
insert into public.cash_sessions (id, opened_by, session_date, status, location_id) values ('$S', '$A', '$1', 'closed', 'p318k');
insert into public.cash_movements (id, session_id, created_by, movement_type, amount_crc, description, subcategory, method, caja_origen, status, location_id) values ('$M', '$S', '$A', 'egreso_personal', 30000, 'Propinas turno $1 Noche', 'Propinas por turno', 'Efectivo', 'Registradora', 'aprobado', 'p318k')"; }
YO="select set_config('request.jwt.claims', '{\"sub\": \"$A\", \"role\": \"authenticated\"}', false)"
huella() { q "$YO; select public.propina_correccion_previa('$T')->>'huella'" | tail -1; }
corr() { echo "$YO; select public.propina_turno_corregir('$1', '$T', '$H', '[{\"employee_id\": \"$A\", \"hours_worked\": 8, \"tip_amount_crc\": $2, \"points\": 80, \"payout_crc\": $2}]', null, '{\"pool_efectivo_crc\": 0, \"pool_efectivo_usd\": 0, \"pool_barra_crc\": 0, \"pool_barra_electronico_crc\": 0, \"pool_total_crc\": $2}', 'motivo', $3)"; }
n() { q "select count(*) from public.cash_movements where location_id = 'p318k' and subcategory = 'Ajuste de propinas'"; }
D=$(mktemp -d)
# 1) doble toque: mismo pedido en dos conexiones (la primera retiene la transacción 1 s)
arma 1998-01-01; q "insert into public.cash_cierres_dia (session_date, tipo, location_id) values ('1998-01-01', 'completo', 'p318k')"; H=$(huella); I=$(q 'select gen_random_uuid()')
( psql -XqAt -d "$B" -c "begin; $(corr "$I" 35000 "'efectivo_hoy'"); select pg_sleep(1); commit" >"$D/a" 2>&1 ) & sleep 0.3
q "$(corr "$I" 35000 "'efectivo_hoy'")" >"$D/b" 2>&1; wait
[ "$(n)" = 1 ] && grep -q '"repetido": true' "$D/b" && echo 'OK 1: doble toque, un movimiento' || { echo 'FALLA 1'; cat "$D"/*; exit 1; }
# 2) dos encargados con pedidos distintos sobre lo mismo: el segundo no guarda
arma 1998-01-02; q "insert into public.cash_cierres_dia (session_date, tipo, location_id) values ('1998-01-02', 'completo', 'p318k')"; H=$(huella)
( psql -XqAt -d "$B" -c "begin; $(corr "$(q 'select gen_random_uuid()')" 35000 "'efectivo_hoy'"); select pg_sleep(1); commit" >"$D/a" 2>&1 ) & sleep 0.3
q "$(corr "$(q 'select gen_random_uuid()')" 36000 "'efectivo_hoy'")" >"$D/b" 2>&1 || true; wait
[ "$(n)" = 1 ] && grep -q 'otro aparato' "$D/b" && echo 'OK 2: dos aparatos, guarda uno' || { echo 'FALLA 2'; cat "$D"/*; exit 1; }
# 3) sellan el cierre mientras se corrige con el día abierto: el sellado espera; una corrección que llega durante el sellado lo ve y no guarda
arma 1998-01-03; q "insert into public.cash_cierres_dia (session_date, tipo, location_id) values ('1998-01-03', 'parcial_mediodia', 'p318k')"; H=$(huella)
( psql -XqAt -d "$B" -c "begin; update public.cash_cierres_dia set tipo = 'completo' where session_date = '1998-01-03'; select pg_sleep(1); commit" >"$D/a" 2>&1 ) & sleep 0.3
q "$(corr "$(q 'select gen_random_uuid()')" 35000 null)" >"$D/b" 2>&1 || true; wait
[ "$(q "select amount_crc from public.cash_movements where id = '$M'")" = 30000.00 ] && grep -q 'otro aparato' "$D/b" && echo 'OK 3: se selló mientras tanto, no pisa el pago' || { echo 'FALLA 3'; cat "$D"/*; exit 1; }
# 4) mientras alguien rechaza (o edita) un ajuste, llega otra corrección: espera, ve el cambio y no guarda
arma 1998-01-04; q "insert into public.cash_cierres_dia (session_date, tipo, location_id) values ('1998-01-04', 'completo', 'p318k')"; H=$(huella)
q "$(corr "$(q 'select gen_random_uuid()')" 35000 "'efectivo_hoy'")" >/dev/null; H=$(huella)
( psql -XqAt -d "$B" -c "begin; update public.cash_movements set status = 'rechazado' where location_id = 'p318k' and subcategory = 'Ajuste de propinas'; select pg_sleep(1); commit" >"$D/a" 2>&1 ) & sleep 0.3
q "$(corr "$(q 'select gen_random_uuid()')" 37000 "'efectivo_hoy'")" >"$D/b" 2>&1 || true; wait
[ "$(n)" = 1 ] && grep -q 'otro aparato' "$D/b" && echo 'OK 4: cambian un ajuste en el medio, no guarda' || { echo 'FALLA 4'; cat "$D"/*; exit 1; }
# 5) mientras devuelven a «Pagado» un pago rechazado que tenía algo anotado, llega otra corrección: espera, lo ve y no guarda
arma 1998-01-05; q "insert into public.cash_cierres_dia (session_date, tipo, location_id) values ('1998-01-05', 'completo', 'p318k')"; H=$(huella)
q "$(corr "$(q 'select gen_random_uuid()')" 25000 "'no_se_recupera'")" >/dev/null; q "update public.cash_movements set status = 'rechazado' where id = '$M'"; H=$(huella)
( psql -XqAt -d "$B" -c "begin; update public.cash_movements set status = 'aprobado' where id = '$M'; select pg_sleep(1); commit" >"$D/a" 2>&1 ) & sleep 0.3
q "$(corr "$(q 'select gen_random_uuid()')" 30000 null)" >"$D/b" 2>&1 || true; wait
[ "$(q "select count(*) from public.propina_correcciones where turno_fecha = '1998-01-05'")" = 1 ] && grep -q 'otro aparato' "$D/b" && echo 'OK 5: vuelve un pago rechazado en el medio, no guarda' || { echo 'FALLA 5'; cat "$D"/*; exit 1; }
rm -rf "$D"
