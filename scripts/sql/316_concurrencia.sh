#!/usr/bin/env bash
# 316 · en varias conexiones: 1) el MISMO id a la vez desde dos aparatos: una fila; 2) anular a la vez: una vale y la otra es «repetida»; 3) anotar no espera
# a un cierre que tiene tomados el área y todos los lugares; 4) siete aparatos anotando, contando, mirando, anulando y cerrando a la vez: ninguna traba.
# Solo base local descartable (PGHOST/PGPORT/PGUSER del entorno); nunca staging ni prod.   bash scripts/sql/316_concurrencia.sh <base con la 316> [segundos]
set -euo pipefail
B=${1:?base local}; SEG=${2:-20}; case "${PGHOST:-}" in /*) ;; *) echo 'solo un socket local'; exit 1;; esac
q() { psql -XqAt -v ON_ERROR_STOP=1 -d "$B" -c "$1"; }
T=$(mktemp -d); OW=00000000-0000-4000-8000-000000000001; JE=00000000-0000-4000-8000-000000000002; cred() { printf 'c%s%s' "$1" "$(printf 'z%.0s' {1..40})"; }
q "create or replace function public._inv_conteo_fecha(p_dia date) returns date language sql immutable as 'select p_dia';
insert into auth.users (id, raw_user_meta_data) values ('$OW', '{\"full_name\": \"Ficticio 316\"}'); update public.profiles set role = 'owner', is_active = true where id = '$OW';
insert into public.locations (id, name) values ('p316k', 'Local Ficticio K');
insert into public.employees (id, full_name, role, is_active, location_id) values ('$JE', 'Jefa Ficticia', 'cocina', true, 'p316k');
insert into public.inv_jefes_area (employee_id, location_id, area, marcado_por) values ('$JE', 'p316k', 'cocina', '$OW');
insert into public.inv_conteo_areas (location_id, area, arranque, activo, por, cierre_desde) values ('p316k', 'cocina', '2026-01-01', true, '$OW', '2026-01-01');
insert into public.inv_lugares (id, location_id, area, nombre, orden, creado_por, creado_en) select md5('kl' || g)::uuid, 'p316k', 'cocina', 'L' || g, g, '$OW', '2026-07-01' from generate_series(1, 6) g;
insert into public.inv_productos (id, location_id, nombre, unidad, area, categoria, cuenta_pl, activo, creado_por, creado_rol) select md5('k' || g)::uuid, 'p316k', 'Prod K' || g, 'botella', 'cocina', 'alimentos', 'alimentos', true, '$OW', 'owner' from generate_series(1, 30) g;
insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, activo, por, en) select 'p316k', md5('kl' || (g % 6 + 1))::uuid, md5('k' || g)::uuid, g, true, '$OW', '2026-07-01' from generate_series(1, 30) g"
for i in 1 2 3 4 5 6 7; do q "insert into public.inv_dispositivos (location_id, nombre, areas, huella, habilitado_por) values ('p316k', 'T$i', array['cocina'], encode(sha256(convert_to('$(cred $i)', 'UTF8')), 'hex'), '$OW')"; done
anota() { echo "select public.inv_aparato_merma_anotar('$(cred "$1")', 'cocina', jsonb_build_object('id', '$2', 'empleado_id', '$JE', 'producto_id', md5('k' || $3)::uuid, 'cantidad', 1, 'unidad', 'botella', 'motivo', 'se_cayo', 'anotada_en', '2026-12-01T12:00:00Z'))"; }
anula() { echo "select public.inv_aparato_merma_anular('$(cred "$1")', 'cocina', '$JE', '$2', 'repetida')->>'repetida'"; }
ms() { date +%s%3N; }
# 1) y 2) la primera conexión se queda con la fila sin confirmar mientras llega la otra
I=$(q "select gen_random_uuid()")
( psql -XqAt -d "$B" -c "begin; $(anota 1 "$I" 1)->>'repetida'; select pg_sleep(1); commit" > "$T/a" ) & sleep 0.3; q "$(anota 2 "$I" 1)->>'repetida'" > "$T/b"; wait
[ "$(head -1 "$T/a")$(cat "$T/b")" = falsetrue ] && [ "$(q "select count(*) from inv_mermas where id = '$I'")" = 1 ] && echo 'OK 1: el mismo id desde dos aparatos a la vez, una fila' || { echo 'FALLA 1'; cat "$T/a" "$T/b"; exit 1; }
I2=$(q "select gen_random_uuid()"); q "$(anota 1 "$I2" 1 | sed "s/'2026-12-01T12:00:00Z'/now()/")" > /dev/null
( psql -XqAt -d "$B" -c "begin; $(anula 1 "$I2"); select pg_sleep(1); commit" > "$T/a" ) & sleep 0.3; q "$(anula 2 "$I2")" > "$T/b"; wait
[ "$(head -1 "$T/a")$(cat "$T/b")" = falsetrue ] && echo 'OK 2: anular a la vez, una sola vez' || { echo 'FALLA 2'; cat "$T/a" "$T/b"; exit 1; }
# 3) un cierre frenado con todo tomado: área, lugares y su propio aparato
( psql -XqAt -d "$B" -c "begin; select 1 from inv_conteo_areas where location_id = 'p316k' for update; select 1 from inv_lugares where location_id = 'p316k' order by id for update; select pg_sleep(3); commit" > /dev/null ) & sleep 0.4; t=$(ms)
q "$(anota 2 "$(q 'select gen_random_uuid()')" 2)" > /dev/null; q "select public.inv_aparato_merma_hoy('$(cred 2)', 'cocina')" > /dev/null; t=$(( $(ms) - t )); wait
[ "$t" -lt 1500 ] && echo "OK 3: con un cierre en curso, anotar y mirar tardan $t ms (sin esperarlo)" || { echo "FALLA 3 ($t ms)"; exit 1; }
# 4) carga: 1 y 2 anotan los MISMOS ids a la vez, 3 anula, 4 mira, 5 y 6 cuentan, 7 cierra y se reabre. Una conexión por aparato, sin pausa
antes=$(q "select deadlocks from pg_stat_database where datname = current_database()"); HOY=$(q "select now()")
q "create or replace function public.carga316_reabrir() returns void language plpgsql as \$f\$ begin
  perform 1 from inv_conteo_areas where location_id = 'p316k' for update; perform 1 from inv_lugares where location_id = 'p316k' order by id for update;   -- el orden de la 307
  update inv_conteo_cierres set reabierto_en = now(), reabierto_por = '$OW', reabierto_motivo = 'x' where location_id = 'p316k' and reabierto_en is null;
  update inv_conteo_envios set aprobado_por = null, aprobado_en = null, cierre_id = null where location_id = 'p316k' and estado = 'vigente' and aprobado_en is not null;   -- se vuelve a contar
  end \$f\$"
sql() { case $1 in
  1|2) anota "$1" "$(printf '00000000-0000-4000-9000-%012d' "$2")" $(($2 % 30 + 1)) | sed "s/2026-12-01T12:00:00Z/$HOY/"; echo '; select 1 where pg_sleep(0.1) is null' ;;
  3) echo "select public.inv_aparato_merma_anular('$C', 'cocina', '$JE', (select id from inv_mermas where anulada_en is null and momento > now() - interval '1 hour' order by random() limit 1), 'no_era')" ;;
  4) echo "select length(public.inv_aparato_merma_hoy('$C', 'cocina')::text)" ;;
  7) echo "do \$x\$ begin perform public.carga316_reabrir(); end \$x\$; select 1 where pg_sleep(0.3) is null; select public.inv_aparato_cierre_cerrar('$C', 'cocina', '$JE', gen_random_uuid(), public.inv_aparato_cierre_ver('$C', 'cocina')->>'huella', true) ? 'cierre'" ;;
  *) local L=$((RANDOM % 6 + 1)); echo "select public.inv_aparato_enviar('$C', jsonb_build_object('id', gen_random_uuid(), 'empleado_id', '$JE', 'lugar_id', md5('kl' || $L)::uuid, 'tipo', 'parcial', 'enviado_en', now(), 'reloj_aparato', now(), 'lineas', (select jsonb_agg(jsonb_build_object('producto_id', producto_id, 'cantidad', 1 + (random() * 9)::int, 'fuera_confirmado', true)) from inv_producto_lugar pl join inv_productos p on p.id = pl.producto_id where pl.activo and lugar_id = md5('kl' || $L)::uuid)))"; [ $((RANDOM % 3)) = 0 ] && echo '; select 1 where pg_sleep(0.2) is null' ;;
esac; }
for a in 1 2 3 4 5 6 7; do C=$(cred $a); n=$([ $a -le 2 ] && echo 190 || echo 6000); for k in $(seq 1 $n); do sql $a $k; echo ';'; done > "$T/c$a.sql" || true; done
for a in 1 2 3 4 5 6 7; do ( timeout "$SEG" psql -XqAt -d "$B" -f "$T/c$a.sql" > "$T/s$a" 2> "$T/e$a" || true ) & done; wait; sleep 1
des=$(q "select deadlocks from pg_stat_database where datname = current_database()"); hechos() { grep -c . "$T/s$1" || true; }
echo "   respuestas: anotar $(hechos 1)+$(hechos 2) · anular $(hechos 3) · mirar $(hechos 4) · contar $(hechos 5)+$(hechos 6) · cerrar $(hechos 7) · mermas $(q "select count(*) from inv_mermas where id::text like '00000000-0000-4000-9%'") · cierres $(q "select count(*) from inv_conteo_cierres where location_id = 'p316k'")"
grep -h ERROR "$T"/e* | sed 's/^psql:[^ ]* //' | sort | uniq -c | sort -rn | head -4 || true
[ "$des" = "$antes" ] && [ "$(q "select count(*) from inv_mermas where id::text like '00000000-0000-4000-9%'")" = 190 ] && [ "$(q "select count(*) from inv_conteo_cierres where location_id = 'p316k'")" -gt 20 ] && echo "OK 4: $SEG s con siete aparatos a la vez: 0 trabas y 190 ids, 190 mermas" || { echo "FALLA 4: trabas $antes → $des"; exit 1; }
