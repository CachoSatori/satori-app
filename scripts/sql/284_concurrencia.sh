#!/usr/bin/env bash
# 284 · ronda 3 · dos aparatos a la vez (SOLO Postgres 16 local, nunca staging ni prod): el escáner registra el pedido
# abierto 555 (sesión A, se queda 3 s con la transacción abierta) y el aviso registra su factura en «R» (sesión B, 1 s
# después). Con el candado por local, B espera y ve el registro de A → «ya tiene» y queda 1 registro.
#   PGHOST=/tmp PGPORT=5498 PGUSER=pgv bash scripts/sql/284_concurrencia.sh
# Con --mutar vuelve el candado viejo (por ticket) y tiene que dar 2 registros (la prueba muerde).
set -euo pipefail
RAIZ=$(cd "$(dirname "$0")/../.." && pwd); DB=d284conc; T=$(mktemp -d)
HASTA=283 bash "$RAIZ/scripts/sql/local_armar_base.sh" $DB >/dev/null 2>&1
P="psql -X -d $DB -q -v ON_ERROR_STOP=1"
$P -f "$RAIZ/scripts/sql/284_preludio_local.sql" >/dev/null
$P -f "$RAIZ/supabase/migrations/284_pos_descuentos_sin_registrar.sql" >/dev/null
$P <<'SQL'
insert into public.locations (id, name) values ('p284c', 'Local C');
insert into public.club_config (location_id, nombre, club_activo) values ('p284c', 'Local C', true);
insert into auth.users (id, raw_user_meta_data) values ('00000000-0000-4000-8284-0000000000c7', '{"full_name":"Cajero C7"}'), ('00000000-0000-4000-8284-0000000000c8', '{"full_name":"Cajero C8"}');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8284-00000000000f","role":"authenticated"}', false);
update public.profiles set role = 'cajero', is_active = true where id in ('00000000-0000-4000-8284-0000000000c7', '00000000-0000-4000-8284-0000000000c8');
select set_config('request.jwt.claims', '', false);
insert into public.profile_locations (profile_id, location_id, principal) values ('00000000-0000-4000-8284-0000000000c7', 'p284c', true), ('00000000-0000-4000-8284-0000000000c8', 'p284c', true);
insert into public.employees (id, full_name, role, is_active, location_id) values ('00000000-0000-4000-8284-0000000000e7', 'E7', 'cocina', true, 'p284c'), ('00000000-0000-4000-8284-0000000000e8', 'E8', 'cocina', true, 'p284c');
insert into public.empleado_qr (employee_id, token) values ('00000000-0000-4000-8284-0000000000e7', repeat('c7', 16)), ('00000000-0000-4000-8284-0000000000e8', repeat('c8', 16));
insert into public.pos_ndf_cursor (local, last_poll_at) values ('p284c', now() + interval '1 hour');
with a as (select date_trunc('second', now()) - interval '30 minutes' t)
insert into public.pos_ndf_open (local, clave, id_pedido, mesa, area, updated_at, pedido_abierto_en) select 'p284c', 'pedido:c:555', '555', '3', 'S', t, t from a;
insert into public.pos_ndf_tickets (id, local, numero_factura, fecha_registra, estado, canal, registrado_por, con_servicio, area_factura, mesa_factura, descuento_crc, servicio_crc, iva_crc, total_crc, pax_alerta, numero_pedido, pedido_abierto_en)
select '00000000-0000-4000-8284-0000000005c5', 'p284c', '9284555', now() - interval '2 minutes', 'R', 'salon', 'cajero', true, 'S', '3', 3000, 700, 910, 8610, 'ok', '555', o.pedido_abierto_en
  from public.pos_ndf_open o where o.local = 'p284c';
SQL
if [ "${1:-}" = --mutar ]; then
  psql -X -d $DB -Atc "select pg_get_functiondef('public.pos_descuento_empleado_registrar(text,uuid,jsonb,text,uuid,text,uuid)'::regprocedure)" \
    | sed "s/hashtextextended('pos_descuento:' || p_location, 0)/hashtextextended('pos_descuento:' || coalesce(p_ticket::text, p_location), 0)/" > "$T/f.sql"
  echo ';' >> "$T/f.sql"; $P -f "$T/f.sql"
fi
cat > "$T/a.sql" <<'SQL'
begin;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8284-0000000000c7","role":"authenticated"}', true);
set local role authenticated;
select public.pos_descuento_empleado_registrar('p284c', null, '{"modo":"pedido","pedido":"555","clave":"pedido:c:555"}'::jsonb, repeat('c7',16), null, null, gen_random_uuid());
select pg_sleep(3);
commit;
SQL
cat > "$T/b.sql" <<'SQL'
select pg_sleep(1);
begin;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8284-0000000000c8","role":"authenticated"}', true);
set local role authenticated;
select public.pos_descuento_empleado_registrar('p284c', '00000000-0000-4000-8284-0000000005c5', null, repeat('c8',16), null, null, gen_random_uuid());
commit;
SQL
psql -X -d $DB -At -f "$T/a.sql" > "$T/a.out" 2>&1 & PA=$!
psql -X -d $DB -At -f "$T/b.sql" > "$T/b.out" 2>&1 || true
wait $PA || true
N=$(psql -X -d $DB -Atc "select count(*) from public.pos_descuento_usos where location_id = 'p284c'")
echo "registros=$N · B: $(grep -o 'Ese pedido ya tiene un descuento registrado' "$T/b.out" || echo 'registró')"
rm -rf -- "$T"; psql -X -d postgres -qc "drop database $DB"
