#!/usr/bin/env bash
# 327 · dos conexiones a la vez, sobre una base LOCAL y descartable con la 327 (crea datos ficticios y no los borra). Nunca staging ni prod.
#   PGHOST=… PGPORT=… PGUSER=postgres bash scripts/sql/327_concurrencia.sh <base>
# 1) dos altas a la vez con el mismo documento: entra una y la otra avisa. 2) lo mismo con el teléfono. 3) dos cuentas a la vez: queda una por confirmar.
# 5) dos bajas pedidas a la vez: queda una. 6) uno confirma y otro rechaza: vale el primero.
# 4) dos tarifas a la vez sobre la misma versión: entra una y la otra dice que alguien la cambió.
set -euo pipefail
P="psql -X -qAt -v ON_ERROR_STOP=1 -d ${1:?base}"
OW=32700000-0000-4000-8000-000000000001; T=$(mktemp -d); S=$RANDOM$RANDOM
$P >/dev/null <<SQL
insert into public.locations (id, name) values ('c327', 'C') on conflict do nothing;
insert into auth.users (id, raw_user_meta_data) values ('$OW', '{"full_name": "Dueño Ficticio"}') on conflict do nothing;
update public.profiles set role = 'owner', is_active = true where id = '$OW';
SQL
pedir() { # sql, espera
  $P <<SQL
select set_config('request.jwt.claims', '{"sub": "$OW", "role": "authenticated"}', false) \g /dev/null
begin;
set local role authenticated;
$1;
select pg_sleep($2) \g /dev/null
commit;
SQL
}
alta() { echo "select coalesce(public.per_alta('c327', '$1', '$2', 'cocina', (now() at time zone 'America/Costa_Rica')::date, null, $3, $4)->'misma'->>'por', 'entró')"; }
u() { cat /proc/sys/kernel/random/uuid; }
A=$(u)
pedir "$(alta "$A" "Uno $S" null "'D-$S'")" 1 >"$T/1" & sleep 0.3; pedir "$(alta "$(u)" "Dos $S" null "'d $S'")" 0 >"$T/2"; wait
echo "mismo documento: $(cat "$T/1") / $(cat "$T/2")"; [ "$(cat "$T/1")/$(cat "$T/2")" = "entró/documento" ]
TEL="'8000$(printf %04d $((S % 10000)))'"
pedir "$(alta "$(u)" "Tres $S" "$TEL" null)" 1 >"$T/3" & sleep 0.3; pedir "$(alta "$(u)" "Cuatro $S" "$TEL" null)" 0 >"$T/4"; wait
echo "mismo teléfono: $(cat "$T/3") / $(cat "$T/4")"; [ "$(cat "$T/3")/$(cat "$T/4")" = "entró/telefono" ]
cta() { echo "select count(*) from jsonb_array_elements(public.per_banco_guardar('$A', 'c327', 'Banco Ficticio', '$1', 'Titular Ficticio')->'banco')"; }
pedir "$(cta 0000000001)" 1 >"$T/5" & sleep 0.3; pedir "$(cta 0000000002)" 0 >"$T/6"; wait
N=$($P -c "select string_agg(estado || ':' || right(cuenta, 1), ' ' order by cuenta) from public.per_banco where ficha_id = '$A'")
echo "dos cuentas a la vez: $N"; [ "$N" = "reemplazada:1 por_confirmar:2" ]
tar() { echo "select 'entró' from public.per_tarifa_guardar('$A', 'c327', $2, $1, null, (now() at time zone 'America/Costa_Rica')::date)"; }
V=$($P -c "select version from public.per_fichas where id = '$A'")
pedir "$(tar 1000 "$V")" 1 >"$T/7" & sleep 0.3; pedir "$(tar 2000 "$V")" 0 >"$T/8" 2>&1 || true; wait
echo "dos tarifas a la vez: $(cat "$T/7") / $(grep -o 'otra persona cambió esta ficha' "$T/8")"; [ "$(cat "$T/7")" = "entró" ] && grep -q 'otra persona cambió esta ficha' "$T/8"
MA=32700000-0000-4000-8000-000000000002
$P >/dev/null <<SQL
insert into auth.users (id, raw_user_meta_data) values ('$MA', '{"full_name": "Encargado Ficticio"}') on conflict do nothing;
update public.profiles set role = 'manager', is_active = true where id = '$MA';
insert into public.profile_locations (profile_id, location_id, principal) values ('$MA', 'c327', true) on conflict do nothing;
SQL
DUENO=$OW; OW=$MA
ped() { echo "select 'pedida' from public.per_baja_pedir('$A', 'c327', (now() at time zone 'America/Costa_Rica')::date, '$1')"; }
pedir "$(ped 'uno se va')" 1 >"$T/9" & sleep 0.3; pedir "$(ped 'dos se va')" 0 >"$T/10" 2>&1 || true; wait
echo "dos bajas pedidas a la vez: $(cat "$T/9") / $(grep -o 'ya hay una baja pedida' "$T/10")"; [ "$(cat "$T/9")" = "pedida" ] && grep -q 'ya hay una baja pedida' "$T/10"
OW=$DUENO; B=$($P -c "select id from public.per_bajas_pedidas where ficha_id = '$A' and estado = 'pedida'")
res() { echo "select 'resuelta' from public.per_baja_resolver('$A', 'c327', '$B', '$1', 'todavía no')"; }
pedir "$(res confirmar)" 1 >"$T/11" & sleep 0.3; pedir "$(res rechazar)" 0 >"$T/12" 2>&1 || true; wait
echo "uno confirma y otro rechaza: $(cat "$T/11") / $(grep -o 'ese pedido ya no está' "$T/12")"; [ "$(cat "$T/11")" = "resuelta" ] && grep -q 'ese pedido ya no está' "$T/12"
echo "327 concurrencia: OK"
