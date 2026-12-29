#!/usr/bin/env bash
# Tiempo de inv_compras_sincronizar con y sin la 336, con volumen parecido al de prod (1020 facturas, 5406 líneas con regla, 330 fotos).
# Solo Postgres local: arma y borra las bases m336_*. BASE = una base con los cuerpos de prod (ledger 307), sin la 336.
#   PGHOST=… PGPORT=… PGUSER=… bash scripts/sql/336_medir.sh <BASE> [vueltas]
set -euo pipefail
R=$(cd "$(dirname "$0")/../.." && pwd); BASE=${1:?base}; N=${2:-3}
db() { psql -X -q -v ON_ERROR_STOP=1 -d "$@"; }
db postgres -c "drop database if exists m336_vol" -c "create database m336_vol template $BASE" 2>/dev/null
python3 "$R/scripts/sql/336_pruebas.py" --siembra | db m336_vol >/dev/null
for r in $(seq "$N"); do for v in sin con; do
  db postgres -c "drop database if exists m336_$v" -c "create database m336_$v template m336_vol" 2>/dev/null
  if [ $v = con ]; then db m336_con -f "$R/supabase/migrations/336_compras_hora_llegada.sql"; fi
  db "m336_$v" -c 'vacuum analyze'
  L=$([ $v = con ] && echo "delete from inv_llegada_desde; select set_config('request.jwt.claims', json_build_object('sub', (select id from _ow336), 'role', 'authenticated')::text, false);" || echo '')
  [ $v = con ] && LL="select inv_llegadas_sincronizar('p336v');" || LL="select 1;"
  db "m336_$v" -At <<Q | grep -E '^Time' | sed 's/ (.*//; s/Time: //' | paste -sd'|' | sed "s/^/$v 336 · carga de 5406 | repetida | llegadas | cambian 60 reglas | repetida: /"
select set_config('request.jwt.claims', json_build_object('sub', (select id from _ow336), 'role', 'authenticated')::text, false);
$L
\\timing on
select inv_compras_sincronizar('p336v');
\\timing off
vacuum analyze inv_movimientos;
\\timing on
select inv_compras_sincronizar('p336v');
$LL
\\timing off
update inv_linea_producto set factor = 2 where location_id = 'p336v' and vigente and codigo_comercial in (select 'V-' || i from generate_series(1, 60) i);
with v as (update inv_linea_producto set vigente = false, reemplazado_en = now() where location_id = 'p336v' and factor = 2 and vigente returning *)
select count(*) from v;
insert into inv_linea_producto (location_id, proveedor, llave, codigo_comercial, detalle_norm, unidad, producto_id, factor, creado_por, creado_rol)
  select location_id, proveedor, llave, codigo_comercial, detalle_norm, unidad, producto_id, 2, creado_por, creado_rol from inv_linea_producto where location_id = 'p336v' and not vigente;
\\timing on
select inv_compras_sincronizar('p336v');
select inv_compras_sincronizar('p336v');
Q
done; done
for x in vol sin con; do db postgres -c "drop database if exists m336_$x"; done
