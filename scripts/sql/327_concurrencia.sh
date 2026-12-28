#!/usr/bin/env bash
# 327 · dos conexiones a la vez, sobre una base LOCAL y descartable con la 327 (crea datos ficticios y no los borra). Nunca staging ni prod.
#   PGHOST=… PGPORT=… PGUSER=postgres bash scripts/sql/327_concurrencia.sh <base>
# 1) dos altas a la vez con el mismo documento: entra una y la otra avisa. 2) lo mismo con el teléfono. 3) dos cuentas a la vez: queda una por confirmar.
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
alta() { echo "select coalesce(public.per_alta('c327', '$1', '$2', 'cocina', current_date, null, $3, $4)->'misma'->>'por', 'entró')"; }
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
echo "327 concurrencia: OK"
