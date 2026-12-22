#!/usr/bin/env bash
# 307 · dos toques a la vez en dos conexiones: un solo cierre y un solo correo tomado; y un envío que llega MIENTRAS se cierra
# no queda dado por cerrado. Solo base local descartable (PGHOST/PGPORT/PGUSER del entorno); nunca staging ni prod.
#   bash scripts/sql/307_concurrencia.sh <base con la 307>
set -euo pipefail
B=${1:?base local}; case "${PGHOST:-}" in /*) ;; *) echo 'solo un socket local'; exit 1;; esac
q() { psql -XqAt -v ON_ERROR_STOP=1 -d "$B" -c "$1"; }
CRED=$(printf 'z%.0s' {1..40}); OW=00000000-0000-4000-8000-000000000001; JE=00000000-0000-4000-8000-000000000002
LU=00000000-0000-4000-8000-000000000003; PR=00000000-0000-4000-8000-000000000004
q "create or replace function public._inv_conteo_fecha(p_dia date) returns date language sql immutable as 'select p_dia';
insert into auth.users (id, raw_user_meta_data) values ('$OW', '{\"full_name\": \"Ficticio 307\"}');
insert into public.locations (id, name) values ('p307k', 'Local Ficticio K');
insert into public.employees (id, full_name, role, is_active, location_id) values ('$JE', 'Jefa Ficticia', 'cocina', true, 'p307k');
insert into public.inv_jefes_area (employee_id, location_id, area, marcado_por) values ('$JE', 'p307k', 'cocina', '$OW');
insert into public.inv_conteo_areas (location_id, area, arranque, activo, por, cierre_desde) values ('p307k', 'cocina', '2026-01-01', true, '$OW', '2026-01-01');
insert into public.inv_dispositivos (location_id, nombre, areas, huella, habilitado_por) select 'p307k', 'T' || i, array['cocina'], encode(sha256(convert_to(case i when 1 then '$CRED' else '${CRED}2' end, 'UTF8')), 'hex'), '$OW' from generate_series(1, 2) i;
insert into public.inv_lugares (id, location_id, area, nombre, orden, creado_por, creado_en) values ('$LU', 'p307k', 'cocina', 'Lugar K', 1, '$OW', '2026-07-01');
insert into public.inv_productos (id, location_id, nombre, unidad, area, categoria, cuenta_pl, activo, creado_por, creado_rol) values ('$PR', 'p307k', 'Prod K', 'botella', 'cocina', 'alimentos', 'alimentos', true, '$OW', 'owner');
insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, activo, por, en) values ('p307k', '$LU', '$PR', 1, true, '$OW', '2026-07-01')"
env() { echo "select public.inv_aparato_enviar('$1', jsonb_build_object('id', gen_random_uuid(), 'empleado_id', '$JE', 'lugar_id', '$LU', 'tipo', 'completo', 'enviado_en', now(), 'reloj_aparato', now(), 'lineas', jsonb_build_array(jsonb_build_object('producto_id', '$PR', 'cantidad', $2))))"; }
q "$(env "$CRED" 5)" >/dev/null
H=$(q "select public.inv_aparato_cierre_ver('$CRED', 'cocina')->>'huella'")
cerrar() { echo "select public.inv_aparato_cierre_cerrar('$1', 'cocina', '$JE', gen_random_uuid(), '$H', false)->>'repetido'"; }
# 1) dos tablets tocan «Cerrar» a la vez, con ids distintos (la primera retiene la transacción 1 s)
( psql -XqAt -d "$B" -c "begin; $(cerrar "$CRED"); select pg_sleep(1); commit" > /tmp/k307a ) & sleep 0.3
q "$(cerrar "${CRED}2")" > /tmp/k307b; wait
[ "$(grep -c . <(grep -h true /tmp/k307a /tmp/k307b))" = 1 ] && [ "$(q "select count(*) from inv_conteo_cierres where location_id = 'p307k'")" = 1 ] && echo 'OK 1: un solo cierre' || { echo 'FALLA 1'; exit 1; }
# 2) dos pedidos de correo a la vez: uno solo lo toma
C=$(q "select id from inv_conteo_cierres where location_id = 'p307k'")
( psql -XqAt -d "$B" -c "begin; select public.inv_cierre_correo_tomar('$C', true)->>'tomar'; select pg_sleep(1); commit" > /tmp/k307a ) & sleep 0.3
q "select public.inv_cierre_correo_tomar('$C', true)->>'tomar'" > /tmp/k307b; wait
[ "$(grep -h true /tmp/k307a /tmp/k307b | wc -l)" = 1 ] && echo 'OK 2: un solo correo' || { echo 'FALLA 2'; exit 1; }
# 3) un conteo nuevo entra mientras se cierra: espera y REABRE. El lugar aprobado completo pide reconteo antes.
q "update inv_conteo_envios set reconteo_motivo = 'otra vez', reconteo_por = '$OW', reconteo_en = now() where location_id = 'p307k'; update inv_conteo_cierres set reabierto_en = now(), reabierto_motivo = 'prueba' where location_id = 'p307k'"
H=$(q "select public.inv_aparato_cierre_ver('$CRED', 'cocina')->>'huella'")
( psql -XqAt -d "$B" -c "begin; select public.inv_aparato_cierre_cerrar('$CRED', 'cocina', '$JE', gen_random_uuid(), '$H', true)->>'repetido'; select pg_sleep(1); commit" > /tmp/k307a ) & sleep 0.3
q "$(env "${CRED}2" 9)" >/dev/null; wait
[ "$(q "select n || ':' || (reabierto_en is not null) from inv_conteo_cierres where location_id = 'p307k' order by n desc limit 1")" = '2:true' ] && echo 'OK 3: el envío que llegó mientras se cerraba reabre' || { echo 'FALLA 3'; exit 1; }
