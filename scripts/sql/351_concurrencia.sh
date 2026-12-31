#!/usr/bin/env bash
# 351 · dos conexiones a la vez, sobre una base LOCAL y descartable con la 351 (crea datos ficticios y no los borra). Nunca staging ni prod.
#   PGHOST=… PGPORT=… PGUSER=postgres bash scripts/sql/351_concurrencia.sh <base>
# Dos dueños cambian quién participa a la vez, con la misma versión: entra uno y el otro se entera.
set -euo pipefail
P="psql -X -qAt -v ON_ERROR_STOP=1 -d ${1:?base}"
OW=35100000-0000-4000-8000-000000000001; F=35100000-0000-4000-8000-00000000000a; E=35100000-0000-4000-8000-00000000000b; T=$(mktemp -d)
$P >/dev/null <<SQL
insert into public.locations (id, name) values ('c351', 'C') on conflict do nothing;
insert into auth.users (id, raw_user_meta_data) values ('$OW', '{"full_name": "Dueño Ficticio"}') on conflict do nothing;
update public.profiles set role = 'owner', is_active = true where id = '$OW';
insert into public.employees (id, full_name, role, location_id) values ('$E', 'PERSONA C351', 'salonero', 'c351') on conflict do nothing;
insert into public.per_fichas (id, location_id) values ('$F', 'c351') on conflict do nothing;
insert into public.per_ficha_empleados (empleado_id, ficha_id, location_id, principal) values ('$E', '$F', 'c351', true) on conflict do nothing;
insert into public.per_contratos (ficha_id, location_id, ingreso) select '$F', 'c351', '2026-01-01' where not exists (select 1 from public.per_contratos where ficha_id = '$F');
SQL
V=$($P -c "select public._per_servicio_version('c351')")
pedir() { # sí o no, espera
  $P <<SQL
select set_config('request.jwt.claims', '{"sub": "$OW", "role": "authenticated"}', false) \g /dev/null
begin;
set local role authenticated;
select 'entró' from public.per_servicio_participa_guardar('c351', $V, '2026-12-01', '[{"ficha": "$F", "participa": $1}]');
select pg_sleep($2) \g /dev/null
commit;
SQL
}
pedir true 1 >"$T/1" & sleep 0.3; pedir false 0 >"$T/2" 2>&1 || true; wait
echo "dos a la vez: $(cat "$T/1") / $(grep -o 'otra persona cambió la regla' "$T/2")"
[ "$(cat "$T/1")" = "entró" ] && grep -q 'otra persona cambió la regla' "$T/2"
[ "$($P -c "select count(*) - $V from public.per_servicio_participa where location_id = 'c351'")" = 1 ]
echo "351 concurrencia: OK"
