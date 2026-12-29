#!/usr/bin/env bash
# 314 · en varias conexiones: 1) con el cálculo de las dudas TARDANDO, «Cerrar» desde la MISMA tablet no espera; 2) dos tablets que miran a
# la vez no duplican ni se traban; 3) dos respuestas a la vez: queda una y la otra va a la historia; 4) una tablet que abre los avisos justo
# cuando otra cierra no se traba con ese cierre (los dos toman los lugares por id). Solo base local descartable
# (PGHOST/PGPORT/PGUSER del entorno); nunca staging ni prod.   bash scripts/sql/314_concurrencia.sh <base con la 314>
set -euo pipefail
B=${1:?base local}; case "${PGHOST:-}" in /*) ;; *) echo 'solo un socket local'; exit 1;; esac
q() { psql -XqAt -v ON_ERROR_STOP=1 -d "$B" -c "$1"; }
T=$(mktemp -d); C1=$(printf 'z%.0s' {1..40}); C2=${C1}2; OW=00000000-0000-4000-8000-000000000001; JE=00000000-0000-4000-8000-000000000002; LU=00000000-0000-4000-8000-000000000003
q "create or replace function public._inv_conteo_fecha(p_dia date) returns date language sql immutable as 'select p_dia';
insert into auth.users (id, raw_user_meta_data) values ('$OW', '{\"full_name\": \"Ficticio 314\"}');
insert into public.locations (id, name) values ('p314k', 'Local Ficticio K');
insert into public.employees (id, full_name, role, is_active, location_id) values ('$JE', 'Jefa Ficticia', 'cocina', true, 'p314k');
insert into public.inv_jefes_area (employee_id, location_id, area, marcado_por) values ('$JE', 'p314k', 'cocina', '$OW');
insert into public.inv_conteo_areas (location_id, area, arranque, activo, por, cierre_desde) values ('p314k', 'cocina', '2026-01-01', true, '$OW', '2026-01-01');
insert into public.inv_dispositivos (id, location_id, nombre, areas, huella, habilitado_por) select md5(c)::uuid, 'p314k', 'T', array['cocina'], encode(sha256(convert_to(c, 'UTF8')), 'hex'), '$OW' from unnest(array['$C1', '$C2']) c;
insert into public.inv_lugares (id, location_id, area, nombre, orden, creado_por, creado_en) values ('$LU', 'p314k', 'cocina', 'Lugar K', 1, '$OW', '2026-07-01');
insert into public.inv_productos (id, location_id, nombre, unidad, area, categoria, cuenta_pl, activo, creado_por, creado_rol) select md5('k' || g)::uuid, 'p314k', 'Prod K' || g, 'botella', 'cocina', 'alimentos', 'alimentos', true, '$OW', 'owner' from generate_series(1, 9) g;
insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, activo, por, en) select 'p314k', '$LU', md5('k' || g)::uuid, g, true, '$OW', '2026-07-01' from generate_series(1, 9) g;
insert into public.inv_conteo_envios (id, location_id, area, lugar_id, fecha_conteo, empleado_id, dispositivo_id, tipo, enviado_en) select md5('ke' || d)::uuid, 'p314k', 'cocina', '$LU', public._inv_hoy_cr() - d, '$JE', md5('$C1')::uuid, 'completo', now() - d * interval '1 day' from unnest(array[0, 7]) d;
insert into public.inv_conteo_lineas (envio_id, producto_id, cantidad) select md5('ke' || d)::uuid, md5('k' || g)::uuid, case d when 0 then 1 else 9 end from unnest(array[0, 7]) d, generate_series(1, 9) g"
dudas() { echo "select jsonb_array_length(public.inv_aparato_dudas('$1', 'cocina', '$JE')->'dudas')"; }
ms() { date +%s%3N; }
# 1) el cálculo tarda 4 s; el cierre desde la misma tablet no lo espera
q "alter function public._inv_dudas_calcular(text, text, date) rename to _calc314; create function public._inv_dudas_calcular(p_local text, p_area text, p_fecha date) returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as 'begin perform pg_sleep(4); return public._calc314(p_local, p_area, p_fecha); end'"
( q "$(dudas "$C1")" > "$T/a" 2>&1 ) & sleep 0.5; t=$(ms)
H=$(q "select public.inv_aparato_cierre_ver('$C1', 'cocina')->>'huella'")
q "select public.inv_aparato_cierre_cerrar('$C1', 'cocina', '$JE', gen_random_uuid(), '$H', true) ? 'cierre'" > "$T/b"; t=$(( $(ms) - t )); wait
[ "$(cat "$T/b")" = t ] && [ "$t" -lt 2500 ] && [ "$(cat "$T/a")" = 5 ] && echo "OK 1: cerró en $t ms con el cálculo todavía andando" || { echo "FALLA 1 ($t ms)"; cat "$T/a" "$T/b"; exit 1; }
q "drop function public._inv_dudas_calcular(text, text, date); alter function public._calc314(text, text, date) rename to _inv_dudas_calcular; delete from public.inv_conteo_dudas where location_id = 'p314k'"
# 2) dos tablets a la vez, varias vueltas
for i in 1 2 3 4 5 6; do c=$C1; [ $((i % 2)) = 0 ] && c=$C2; q "$(dudas "$c")" > "$T/d$i" 2>&1 & done; wait
[ "$(cat "$T"/d* | sort -u)" = 5 ] && [ "$(q "select count(*) from inv_conteo_dudas where location_id = 'p314k'")" = 9 ] && echo 'OK 2: seis miradas a la vez, 9 dudas, sin trabarse' || { echo 'FALLA 2'; cat "$T"/d*; exit 1; }
# 3) dos respuestas distintas a la misma duda
read -r D HU < <(psql -XqAt -F' ' -d "$B" -c "select id, huella from inv_conteo_dudas where location_id = 'p314k' order by puesto limit 1")
resp() { echo "select public.inv_aparato_duda_responder('$1', 'cocina', '$JE', '$D', '$HU', '$2')->>'ok'"; }
( psql -XqAt -d "$B" -c "begin; $(resp "$C1" se_uso); select pg_sleep(1); commit" > "$T/a" ) & sleep 0.3; q "$(resp "$C2" antes_mal)" > "$T/b"; wait
[ "$(q "select causa || ':' || (historia->0->>'causa') || ':' || jsonb_array_length(historia) from inv_conteo_dudas where id = '$D'")" = 'antes_mal:se_uso:1' ] && echo 'OK 3: queda la última y la otra en la historia' || { echo 'FALLA 3'; exit 1; }
# 4) 14 lugares, cada uno con un producto sin número. Una tercera conexión frena un lugar del medio para alinear a las dos: la de los avisos ya tomó
#    los anteriores de SU lista y espera ese; el cierre va por id. En otro orden, cada una espera lo que tiene la otra y la base mata a una.
q "insert into public.inv_lugares (id, location_id, area, nombre, orden, creado_por, creado_en) select md5('kl' || g)::uuid, 'p314k', 'cocina', 'L' || g, g, '$OW', '2026-07-01' from generate_series(1, 14) g;
insert into public.inv_productos (id, location_id, nombre, unidad, area, categoria, cuenta_pl, activo, creado_por, creado_rol, costo_manual, costo_manual_por, costo_manual_en) select md5('kp' || g)::uuid, 'p314k', 'Prod KP' || g, 'ud', 'cocina', 'alimentos', 'alimentos', true, '$OW', 'owner', (g * 37) % 100 + 1, '$OW', now() from generate_series(1, 14) g;
insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, activo, por, en) select 'p314k', md5('kl' || g)::uuid, md5('kp' || g)::uuid, g, true, '$OW', '2026-07-01' from generate_series(1, 14) g;
insert into public.inv_conteo_envios (id, location_id, area, lugar_id, fecha_conteo, empleado_id, dispositivo_id, tipo, enviado_en) select md5('kle' || g)::uuid, 'p314k', 'cocina', md5('kl' || g)::uuid, public._inv_hoy_cr() - 7, '$JE', md5('$C1')::uuid, 'completo', now() - interval '7 days' from generate_series(1, 14) g;
insert into public.inv_conteo_lineas (envio_id, producto_id, cantidad) select md5('kle' || g)::uuid, md5('kp' || g)::uuid, 5 from generate_series(1, 14) g"
# un lugar que la lista (por plata) toca después de uno de id más bajo, y antes de otro más bajo todavía
L=$(q "with f as (select (x->>'lugar_id')::uuid l, (x->>'puesto')::int n from jsonb_array_elements(public._inv_dudas_calcular('p314k', 'cocina', public._inv_hoy_cr())->'dudas') x where x->>'clase' = 'lugar_sin_numero')
  select l from f where exists (select 1 from f a where a.n < f.n and a.l < f.l) and exists (select 1 from f m where m.n > f.n and m.l < all (select a.l from f a where a.n < f.n)) order by n limit 1")
[ -n "$L" ] || { echo 'FALLA 4: sin un lugar para alinear'; exit 1; }
for v in 1 2; do
  q "delete from public.inv_conteo_dudas where location_id = 'p314k'; update public.inv_conteo_envios set aprobado_por = null, aprobado_en = null, cierre_id = null where location_id = 'p314k' and cierre_id is not null; delete from public.inv_conteo_cierres where location_id = 'p314k'"
  H=$(q "select public.inv_aparato_cierre_ver('$C1', 'cocina')->>'huella'")
  ( psql -XqAt -d "$B" -c "begin; select 1 from inv_lugares where id = '$L' for update; select pg_sleep(1.5); commit" > /dev/null ) & sleep 0.4
  ( q "$(dudas "$C2")" > "$T/a" 2>&1 || true ) & sleep 0.4
  q "select public.inv_aparato_cierre_cerrar('$C1', 'cocina', '$JE', gen_random_uuid(), '$H', true) ? 'cierre'" > "$T/b" 2>&1 || true; wait
  [ "$(cat "$T/a")" = 5 ] && [ "$(cat "$T/b")" = t ] && echo "OK 4.$v: avisos y cierre a la vez, sin trabarse" || { echo "FALLA 4.$v"; cat "$T/a" "$T/b"; exit 1; }
done
