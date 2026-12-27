#!/usr/bin/env bash
# 323 · en varias conexiones: 1) dos tablets contestan a la vez lo mismo pedido: un solo conteo nuevo, y a la segunda se le avisa; 2) cada una contesta una mitad a la
# vez: entra una sola vez, con las dos; 3) pedir y contestar a la vez: nada queda «cumplido» sin contarse; 4) seis aparatos contestando, contando como la app vieja,
# mirando la lista, cerrando y pidiendo a la vez, y productos que entran y salen del lugar: ninguna traba y nunca dos conteos vigentes ni un pedido cumplido sin respuesta.
# Solo base local descartable (PGHOST/PGPORT/PGUSER del entorno); nunca staging ni prod.   bash scripts/sql/323_concurrencia.sh <base con la 323> [segundos]
set -euo pipefail
B=${1:?base local}; SEG=${2:-20}; case "${PGHOST:-}" in /*) ;; *) echo 'solo un socket local'; exit 1;; esac
q() { psql -XqAt -v ON_ERROR_STOP=1 -d "$B" -c "$1"; }
T=$(mktemp -d); OW=00000000-0000-4000-8000-000000000001; JE=00000000-0000-4000-8000-000000000002; cred() { printf 'c%s%s' "$1" "$(printf 'z%.0s' {1..40})"; }
q "create or replace function public._inv_conteo_fecha(p_dia date) returns date language sql immutable as 'select p_dia';
insert into auth.users (id, raw_user_meta_data) values ('$OW', '{\"full_name\": \"Ficticio 323\"}'); update public.profiles set role = 'owner', is_active = true where id = '$OW';
insert into public.locations (id, name) values ('p323k', 'Local Ficticio K');
insert into public.employees (id, full_name, role, is_active, location_id) values ('$JE', 'Jefa Ficticia', 'cocina', true, 'p323k');
insert into public.inv_jefes_area (employee_id, location_id, area, marcado_por) values ('$JE', 'p323k', 'cocina', '$OW');
insert into public.inv_conteo_areas (location_id, area, arranque, activo, por, cierre_desde) values ('p323k', 'cocina', '2026-01-01', true, '$OW', '2026-01-01');
insert into public.inv_lugares (id, location_id, area, nombre, orden, creado_por, creado_en) select md5('kl' || g)::uuid, 'p323k', 'cocina', 'L' || g, g, '$OW', '2026-07-01' from generate_series(1, 4) g;
insert into public.inv_productos (id, location_id, nombre, unidad, area, categoria, cuenta_pl, activo, creado_por, creado_rol) select md5('k' || g)::uuid, 'p323k', 'Prod K' || g, 'botella', 'cocina', 'alimentos', 'alimentos', true, '$OW', 'owner' from generate_series(1, 24) g;
insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, activo, por, en) select 'p323k', md5('kl' || (g % 4 + 1))::uuid, md5('k' || g)::uuid, g, true, '$OW', '2026-07-01' from generate_series(1, 24) g;
create function public.k323_env(c text, l int, tipo text, rec boolean, prods uuid[], n numeric, id uuid default gen_random_uuid()) returns jsonb language sql as \$f\$ select public.inv_aparato_enviar(c, jsonb_build_object('id', id, 'empleado_id', '$JE', 'lugar_id', md5('kl' || l)::uuid, 'tipo', tipo, 'enviado_en', now(), 'reloj_aparato', now(),
  'lineas', (select coalesce(jsonb_agg(jsonb_build_object('producto_id', x, 'cantidad', n, 'fuera_confirmado', true)), '[]') from unnest(prods) x)) || case when rec then jsonb_build_object('reconteo', jsonb_build_object('pedido', (select pedido from public._inv_reconteo_abierto(md5('kl' || l)::uuid, public._inv_hoy_cr())))) else '{}' end) \$f\$;
create function public.k323_todos(l int) returns uuid[] language sql stable as \$f\$ select array_agg(pl.producto_id order by pl.producto_id) from public.inv_producto_lugar pl join public.inv_productos p on p.id = pl.producto_id where pl.activo and p.activo and pl.lugar_id = md5('kl' || l)::uuid \$f\$;
create function public.k323_pedir(l int, prods uuid[]) returns jsonb language plpgsql as \$f\$ begin perform set_config('request.jwt.claims', '{\"sub\": \"$OW\", \"role\": \"authenticated\"}', false);
  return public.inv_conteo_pedir_reconteo((select id from public.inv_conteo_envios where lugar_id = md5('kl' || l)::uuid and estado = 'vigente' and fecha_conteo = public._inv_hoy_cr()), 'de nuevo', prods); end \$f\$"
for i in 1 2 3 4 5 6; do q "insert into public.inv_dispositivos (location_id, nombre, areas, huella, habilitado_por) values ('p323k', 'T$i', array['cocina'], encode(sha256(convert_to('$(cred $i)', 'UTF8')), 'hex'), '$OW')"; done
for l in 1 2 3 4; do q "select k323_env('$(cred 1)', $l, 'completo', false, k323_todos($l), 7)" > /dev/null; done
vig() { q "select count(*) || ' ' || count(*) filter (where estado = 'vigente') from inv_conteo_envios where lugar_id = md5('kl$1')::uuid"; }
# 1) la primera se queda con el lugar sin confirmar mientras llega la otra, con otro número
q "select k323_pedir(1, (k323_todos(1))[1:1])" > /dev/null; P=$(q "select pedido from inv_conteo_reconteos where lugar_id = md5('kl1')::uuid and estado = 'pendiente'")
( psql -XqAt -d "$B" -c "begin; select k323_env('$(cred 1)', 1, 'parcial', true, (k323_todos(1))[1:1], 8)->>'cumplido'; select pg_sleep(1); commit" > "$T/a" ) & sleep 0.3
q "select k323_env('$(cred 2)', 1, 'parcial', true, (k323_todos(1))[1:1], 9)" > "$T/b"; wait
[ "$(head -1 "$T/a")" = true ] && grep -q ya_recontado "$T/b" && [ "$(vig 1)" = '2 1' ] && [ "$(q "select cantidad from inv_conteo_reconteos where pedido = '$P'")" = 8 ] && echo 'OK 1: lo mismo desde dos tablets a la vez: un conteo nuevo, y a la segunda se le avisa' || { echo 'FALLA 1'; cat "$T/a" "$T/b"; vig 1; exit 1; }
# 2) mitad y mitad
q "select k323_pedir(2, (k323_todos(2))[1:2])" > /dev/null
( psql -XqAt -d "$B" -c "begin; select k323_env('$(cred 1)', 2, 'parcial', true, (k323_todos(2))[1:1], 8)->>'cumplido'; select pg_sleep(1); commit" > "$T/a" ) & sleep 0.3
q "select k323_env('$(cred 2)', 2, 'parcial', true, (k323_todos(2))[2:2], 9)->>'cumplido'" > "$T/b"; wait
[ "$(head -1 "$T/a")$(cat "$T/b")" = falsetrue ] && [ "$(vig 2)" = '2 1' ] && [ "$(q "select sum(l.cantidad) from inv_conteo_lineas l join inv_conteo_envios e on e.id = l.envio_id where e.lugar_id = md5('kl2')::uuid and e.estado = 'vigente'")" = 45 ] && echo 'OK 2: cada tablet una mitad a la vez: entra una sola vez, con las dos y lo no pedido igual' || { echo 'FALLA 2'; cat "$T/a" "$T/b"; vig 2; exit 1; }
# 3) gerencia suma otro producto mientras la tablet contesta el primero
q "select k323_pedir(3, (k323_todos(3))[1:1])" > /dev/null
( psql -XqAt -d "$B" -c "begin; select k323_pedir(3, (k323_todos(3))[2:2])->>'agregados'; select pg_sleep(1); commit" > "$T/a" ) & sleep 0.3
q "select k323_env('$(cred 2)', 3, 'parcial', true, (k323_todos(3))[1:1], 9)->>'cumplido'" > "$T/b"; wait
[ "$(head -1 "$T/a")$(cat "$T/b")" = 1false ] && [ "$(vig 3)" = '1 1' ] && echo 'OK 3: pedir otro mientras se contesta: no se cumple hasta contar los dos' || { echo 'FALLA 3'; cat "$T/a" "$T/b"; vig 3; exit 1; }
# 4) carga: 1 y 2 contestan pedidos, 3 cuenta como la app vieja, 4 mira la lista y el cierre, 5 cierra y se reabre, 6 pide; y un producto por lugar entra y sale
antes=$(q "select deadlocks from pg_stat_database where datname = current_database()")
sql() { local L=$((RANDOM % 4 + 1)); case $1 in
  1|2) echo "select k323_env('$C', $L, 'parcial', true, array(select x from unnest(k323_todos($L)) x where exists (select 1 from inv_conteo_reconteos r where r.producto_id = x and r.estado = 'pendiente') and random() < 0.7), 1 + (random() * 9)::int)->>'cumplido' where exists (select 1 from inv_conteo_reconteos where lugar_id = md5('kl$L')::uuid and estado = 'pendiente')" ;;
  3) echo "select k323_env('$C', $L, 'completo', false, k323_todos($L), 7)->>'tipo'; select 1 where pg_sleep(0.05) is null" ;;
  4) echo "select length(public.inv_aparato_catalogo('$C', 'cocina')::text) + length(public.inv_aparato_cierre_ver('$C', 'cocina')::text)" ;;
  5) echo "select public.inv_aparato_cierre_cerrar('$C', 'cocina', '$JE', gen_random_uuid(), public.inv_aparato_cierre_ver('$C', 'cocina')->>'huella', true) ? 'cierre'; select 1 where pg_sleep(0.1) is null" ;;
  6) echo "select k323_pedir($L, (select array_agg(x) from unnest(k323_todos($L)) x where random() < 0.4))->>'agregados'; select 1 where pg_sleep(0.03) is null; begin; select 1 from inv_lugares where id = md5('kl$L')::uuid for update; update inv_productos set activo = not activo where id = md5('k$L')::uuid; commit" ;;
esac; }
for a in 1 2 3 4 5 6; do C=$(cred $a); for k in $(seq 1 3000); do sql $a; echo ';'; done > "$T/c$a.sql"; done
for a in 1 2 3 4 5 6; do ( timeout "$SEG" psql -XqAt -d "$B" -f "$T/c$a.sql" > "$T/s$a" 2> "$T/e$a" || true ) & done; wait; sleep 1
des=$(q "select deadlocks from pg_stat_database where datname = current_database()"); hechos() { grep -c . "$T/s$1" || true; }
echo "   respuestas: contestar $(hechos 1)+$(hechos 2) · app vieja $(hechos 3) · mirar $(hechos 4) · cerrar $(hechos 5) · pedir $(hechos 6) · $(q "select string_agg(estado || ' ' || n, ' · ' order by estado) from (select estado, count(*) n from inv_conteo_reconteos group by 1) x")"
grep -h ERROR "$T"/e* | sed 's/^psql:[^ ]* //' | sort | uniq -c | sort -rn | head -6 || true
mal=$(q "select (select count(*) from inv_conteo_reconteos r where r.estado = 'cumplido' and not exists (select 1 from inv_conteo_lineas l where l.envio_id = r.envio_id and l.producto_id = r.producto_id and l.cantidad = r.cantidad))
  + (select count(*) from (select 1 from inv_conteo_reconteos where estado in ('pendiente', 'contado') group by lugar_id, fecha_conteo having count(distinct pedido) > 1) x)
  + (select count(*) from inv_conteo_envios e where e.estado = 'vigente' and (e.reconteo_en is not null) <> exists (select 1 from inv_conteo_reconteos r where r.lugar_id = e.lugar_id and r.fecha_conteo = e.fecha_conteo and r.estado in ('pendiente', 'contado')))")
[ "$des" = "$antes" ] && [ "$mal" = 0 ] && [ "$(q "select count(*) from inv_conteo_reconteos where estado = 'cumplido'")" -gt 50 ] && echo "OK 4: $SEG s con seis aparatos a la vez: 0 trabas, y cada pedido cumplido tiene su número en el conteo que lo cumplió" || { echo "FALLA 4: trabas $antes → $des · incoherencias $mal"; exit 1; }
