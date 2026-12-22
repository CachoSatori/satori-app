#!/usr/bin/env bash
# 306 · sesiones simultáneas (SOLO Postgres 16 local). Necesita una base con la 306 aplicada y un owner (284_preludio_local).
#   PGHOST=… PGPORT=… PGUSER=postgres bash scripts/sql/306_concurrencia.sh <base plantilla con la 306>
# Cada caso lanza 8 sesiones a la vez, 5 vueltas, y cuenta lo que quedó. Con --sin-candado saca el candado por visita y el
# índice: tiene que dar más de un registro (la prueba muerde).
set -euo pipefail
T=${1:?base plantilla}; DB=d306conc; D=$(mktemp -d); trap 'rm -rf -- "$D"' EXIT
psql -Xq -d postgres -c "drop database if exists $DB" -c "create database $DB template $T"
P="psql -Xq -d $DB -v ON_ERROR_STOP=1"
$P >/dev/null <<'SQL'
insert into public.locations (id, name) values ('p306c', 'Local C');
insert into public.club_config (location_id, nombre, club_activo) values ('p306c', 'Local C', true);
insert into public.club_promociones (location_id, nombre, para, estado, porcentaje, cortesias) values ('p306c', 'LC', '{socio}', 'vigente', 15, 0);
insert into auth.users (id, raw_user_meta_data) select ('00000000-0000-4000-8306-0000000001c' || n)::uuid, '{"full_name":"Cajero C"}' from generate_series(1, 2) n;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8284-00000000000f","role":"authenticated"}', false);
update public.profiles set role = 'cajero', is_active = true where id::text like '00000000-0000-4000-8306-0000000001c%';
select set_config('request.jwt.claims', '', false);
insert into public.profile_locations (profile_id, location_id, principal) select id, 'p306c', true from public.profiles where id::text like '00000000-0000-4000-8306-0000000001c%';
insert into public.club_miembros (id, location_id, tipo, nombre) select ('00000000-0000-4000-8306-0000000002' || lpad(n::text, 2, '0'))::uuid, 'p306c', 'socio', 'Socio ' || n from generate_series(1, 80) n;
update public.club_miembro_roles set estado = 'pendiente', alta_por = 'autoalta', mayor_edad_en = now() where miembro_id::text like '00000000-0000-4000-8306-0000000002%';
insert into public.pos_ndf_tickets (id, local, numero_factura, fecha_registra, estado, canal, registrado_por, con_servicio, area_factura, mesa_factura, descuento_crc, servicio_crc, iva_crc, total_crc, pax_alerta)
select ('00000000-0000-4000-8306-0000000003' || lpad(n::text, 2, '0'))::uuid, 'p306c', (93060000 + n)::text, now() - interval '5 minutes', case when n % 2 = 0 then 'R' else 'C' end, 'salon', 'cajero', true, 'S', 'M' || n, 1500, 850, 1105, 10455, 'ok' from generate_series(1, 30) n;
SQL
if [ "${2:-}" = --sin-candado ]; then
  $P -c "drop index public.club_visitas_socio_ticket_uk" >/dev/null
  for f in "club_socio_visita_base(uuid,jsonb,uuid,text)" "club_socio_asignar_factura(text,uuid,uuid,uuid)"; do
    { psql -XAtq -d $DB -c "select pg_get_functiondef('public.$f'::regprocedure)" | sed -E "s/perform pg_advisory_xact_lock\(hashtextextended\('(club_visita|pos_descuento|club_socio_visita|club_op):.*$/null;/"; echo ';'; } > "$D/f.sql"; $P -f "$D/f.sql" >/dev/null
  done
fi
s() { printf '00000000-0000-4000-8306-0000000002%02d' "$1"; }; t() { printf '00000000-0000-4000-8306-0000000003%02d' "$1"; }
corre() { # archivo de una sentencia por línea: todas a la vez
  local i=0; while IFS= read -r q; do i=$((i + 1))
    printf "begin;\nselect set_config('request.jwt.claims', '{\"sub\":\"00000000-0000-4000-8306-0000000001c%s\",\"role\":\"authenticated\"}', true);\nset local role authenticated;\nselect pg_sleep(greatest(0, %s - extract(epoch from clock_timestamp())));\n%s;\nselect pg_sleep(0.05);\ncommit;\n" $((i % 2 + 1)) "$2" "$q" > "$D/q$i.sql"
    psql -XAtq -d $DB -f "$D/q$i.sql" >> "$D/sal" 2>&1 &
  done < "$1"; wait; }
asig() { echo "select public.club_socio_asignar_factura('p306c', '$1', '$2', $3)"; }
qr() { echo "select public.club_socio_visita('$1', '{\"modo\":\"factura\",\"numero_factura\":\"$2\"}', $3, 'p306c')"; }
mal=0; ver() { echo "$1: $2 (esperado $3)"; [ "$2" = "$3" ] || mal=1; }
: > "$D/sal"
for v in 1 2 3 4 5; do
  H=$(( $(date +%s) + 1 )); : > "$D/l"
  for i in 1 2 3 4 5 6 7 8; do asig "$(t $v)" "$(s $((v * 8 - 8 + i)))" "gen_random_uuid()" >> "$D/l"; done; corre "$D/l" $H            # A: una factura, 8 socios
  H=$(( $(date +%s) + 1 )); : > "$D/l"
  for i in 1 2 3 4 5 6 7 8; do asig "$(t $((10 + v)))" "$(s $((40 + v)))" "'00000000-0000-4000-8306-00000000040$v'" >> "$D/l"; done; corre "$D/l" $H   # B: doble toque, misma operación
  H=$(( $(date +%s) + 1 )); : > "$D/l"
  for i in 1 2 3 4; do asig "$(t $((15 + v)))" "$(s $((50 + v)))" "gen_random_uuid()" >> "$D/l"; qr "$(s $((60 + v)))" "$((93060015 + v))" "gen_random_uuid()" >> "$D/l"; done; corre "$D/l" $H   # C: QR en una caja y aviso en la otra
  H=$(( $(date +%s) + 1 )); : > "$D/l"
  for i in 1 2 3 4 5 6 7 8; do qr "$(s $((65 + v)))" "$((93060020 + v))" "gen_random_uuid()" >> "$D/l"; done; corre "$D/l" $H              # D: el mismo pendiente, 8 lecturas
done
q() { psql -XAtq -d $DB -c "$1"; }
con="from public.club_visitas_socio where location_id = 'p306c' and estado_beneficio = 'aplica' and ltrim(pos_ref->>'numero_factura', '0')::int - 93060000"
ver "A · una factura, 8 socios: con beneficio" "$(q "select count(*) $con between 1 and 5")" 5
ver "A · altas activadas (solo la que quedó)" "$(q "select count(*) from public.club_miembro_roles where estado = 'activo' and right(miembro_id::text, 2)::int between 1 and 40 and miembro_id::text like '%0000000002__'")" 5
ver "B · misma operación 8 veces" "$(q "select count(*) $con between 11 and 15")" 5
ver "C · QR y aviso a la vez: con beneficio" "$(q "select count(*) $con between 16 and 20")" 5
ver "D · mismo socio, 8 lecturas" "$(q "select count(*) $con between 21 and 25")" 5
ver "D · activado una sola vez" "$(q "select count(*) from public.club_auditoria where accion = 'socio_activado_uso' and right(objeto_id::text, 2)::int between 66 and 70")" 5
ver "trabas entre sesiones (deadlock)" "$(grep -ci deadlock "$D/sal" || true)" 0
grep -h ERROR "$D/sal" | sed 's/.*ERROR: *//' | sort | uniq -c
psql -Xq -d postgres -c "drop database $DB"
exit $mal
