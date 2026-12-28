#!/usr/bin/env bash
# 324 · dos conexiones a la vez, sobre una base LOCAL y descartable con la 324 (crea datos ficticios y no los borra). Nunca staging ni prod.
#   PGHOST=… PGPORT=… PGUSER=postgres bash scripts/sql/324_concurrencia.sh <base>
# 1) dos locales ponen a la misma persona a la misma hora: entra uno solo. 2) dos aparatos cambian la misma celda: uno entra, el otro choca.
set -euo pipefail
P="psql -X -qAt -v ON_ERROR_STOP=1 -d ${1:?base}"
OW=32500000-0000-4000-8000-000000000001; EM=32500000-0000-4000-8000-000000000002; T=$(mktemp -d)
$P >/dev/null <<SQL
insert into public.locations (id, name) values ('c324a', 'A'), ('c324b', 'B') on conflict do nothing;
insert into auth.users (id, raw_user_meta_data) values ('$OW', '{"full_name": "Dueño Ficticio"}') on conflict do nothing;
update public.profiles set role = 'owner', is_active = true where id = '$OW';
insert into public.employees (id, full_name, role, is_active, location_id) values ('$EM', 'Persona Ficticia', 'salonero', true, 'c324a') on conflict do nothing;
select set_config('request.jwt.claims', '{"sub": "$OW", "role": "authenticated"}', false);
select public.hor_preparar('c324a'), public.hor_preparar('c324b');
select public.hor_empleado_puestos_guardar('c324b', '$EM', array[(select id from public.hor_puestos where location_id = 'c324b' and nombre = 'Salón')]);
insert into public.hor_semanas (location_id, lunes, temporada) select l, date_trunc('week', public._hor_hoy())::date + 14, 'alta' from unnest(array['c324a', 'c324b']) l on conflict do nothing;
delete from public.hor_turnos where semana_id in (select id from public.hor_semanas where location_id like 'c324%');
SQL
poner() { # local, turno, base, espera
  $P <<SQL
select set_config('request.jwt.claims', '{"sub": "$OW", "role": "authenticated"}', false) \g /dev/null
begin;
select r->>'estado' || coalesce(':' || (r->>'por'), '') from jsonb_array_elements(public.hor_editar('$1', date_trunc('week', public._hor_hoy())::date + 14, jsonb_build_array(jsonb_build_object('op', gen_random_uuid(), 'turno', '$2', 'base', $3::int,
  'accion', 'guardar', 'dia', date_trunc('week', public._hor_hoy())::date + 14, 'puesto_id', (select id from public.hor_puestos where location_id = '$1' and nombre = 'Salón'), 'entrada', '$5', 'salida', '22:00', 'empleado_id', '$EM')))->'resultados') r;
select pg_sleep($4) \g /dev/null
commit;
SQL
}
A=$(cat /proc/sys/kernel/random/uuid); B=$(cat /proc/sys/kernel/random/uuid)
poner c324a "$A" null 1 16:00 >"$T/1" & sleep 0.3; poner c324b "$B" null 0 17:00 >"$T/2"; wait
echo "misma persona, dos locales: $(cat "$T/1") / $(cat "$T/2")"; [ "$(cat "$T/1")/$(cat "$T/2")" = "ok/frena:se_pisa" ]
poner c324a "$A" 1 1 15:00 >"$T/3" & sleep 0.3; poner c324a "$A" 1 0 14:00 >"$T/4"; wait
echo "misma celda, dos aparatos: $(cat "$T/3") / $(cat "$T/4")"; [ "$(cat "$T/3")/$(cat "$T/4")" = "ok/choque" ]
echo "324 concurrencia: OK"
