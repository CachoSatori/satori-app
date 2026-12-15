#!/usr/bin/env bash
# Corre la batería de la 268 en un Postgres LOCAL (nunca staging ni prod): base nueva + shim de pg_cron (schedule,
# unschedule, alter_job, cron.job), pg_net, Vault y el ledger. Arma 268_pruebas.sql llenando los marcadores y la corre.
# Con MUTAR=1 corre además las mutaciones de la migración: cada una tiene que hacer caer la batería.
#
#   PGHOST=/tmp PGPORT=5499 MUTAR=1 bash scripts/sql/268_pruebas.sh
set -euo pipefail
RAIZ=$(cd "$(dirname "$0")/../.." && pwd)
DB=${DB:-t268}
MIG="$RAIZ/supabase/migrations/268_cron_quincenas_reales.sql"

shim() { cat <<'SQL'
create schema cron;
create table cron.job (jobid bigserial primary key, schedule text not null, command text not null,
  nodename text default 'localhost', nodeport int default 5432, database text default current_database(),
  username text default current_user, active boolean default true, jobname text unique);
create function cron.schedule(job_name text, schedule text, command text) returns bigint language plpgsql as $f$
declare v bigint;
begin  -- como pg_cron 1.6: con el mismo nombre, actualiza
  insert into cron.job (jobname, schedule, command) values (job_name, schedule, command)
  on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command, active = true
  returning jobid into v;
  return v;
end $f$;
create function cron.unschedule(job_name text) returns boolean language plpgsql as $f$
begin
  delete from cron.job where jobname = job_name;
  if not found then raise exception 'could not find valid entry for job ''%''', job_name; end if;
  return true;
end $f$;
create function cron.alter_job(job_id bigint, schedule text default null, command text default null,
  database text default null, username text default null, active boolean default null) returns void language plpgsql as $f$
begin  -- como pg_cron 1.6: cambia solo lo que no es null
  update cron.job j set schedule = coalesce(alter_job.schedule, j.schedule), command = coalesce(alter_job.command, j.command),
    active = coalesce(alter_job.active, j.active) where j.jobid = job_id;
  if not found then raise exception 'Job % does not exist or permission denied', job_id; end if;
end $f$;
create schema net;
create table public._llamadas (n serial, url text, body jsonb, headers jsonb, timeout_milliseconds int);
create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}',
  timeout_milliseconds int default 5000) returns bigint language sql as $f$
  insert into public._llamadas (url, body, headers, timeout_milliseconds) values (url, body, headers, timeout_milliseconds) returning n::bigint;
$f$;
create schema vault;
create view vault.decrypted_secrets as select 'service_role_key'::text as name, 'valor-ficticio-de-prueba'::text as decrypted_secret;
create schema supabase_migrations;
create table supabase_migrations.schema_migrations (version text primary key, name text, statements text[]);
SQL
}

armar() {  # $1 = cuerpo de la migración (posiblemente mutado)
  python3 - "$1" "$RAIZ" <<'PY2'
import sys, re
cuerpo, raiz = sys.argv[1], sys.argv[2]
sin_tx = lambda t: re.sub(r'^\s*(begin|commit);\s*$', '', t, flags=re.M)
cuerpo = sin_tx(cuerpo)
local = cuerpo.replace("extname = 'pg_cron'", "extname = 'plpgsql'")
assert local != cuerpo, 'ANCLA: no encontré el chequeo de extensión'
rb = sin_tx(open(f'{raiz}/scripts/sql/268_rollback.sql').read())
t = open(f'{raiz}/scripts/sql/268_pruebas.sql').read()
for m in ('-- @@268@@', '-- @@268ORIG@@', '-- @@268R@@'):
    assert m in t, m
# El comando ficticio del job 4 (URL de ejemplo) tiene otro md5 que el de prod: se sustituye en guarda, rollback y pruebas.
import hashlib
cmd = re.search(r"select cron\.schedule\('satori-quincenal-report', '0 8 15 \* \*',\s*\$c\$(.*?)\$c\$\);", t, re.S).group(1)
md5 = hashlib.md5(cmd.encode()).hexdigest()
PROD = '122fa7131bc0c51dacf00c18dca8dedf'
assert PROD in cuerpo and PROD in rb, 'ANCLA: md5 de prod en la 268 y su rollback'
cuerpo, local, rb = cuerpo.replace(PROD, md5), local.replace(PROD, md5), rb.replace(PROD, md5)
t = t.replace('@@MD5PRUEBA@@', md5)
t = t.replace('-- @@268ORIG@@', cuerpo).replace('-- @@268@@', local).replace('-- @@268R@@', rb)
print(t)
PY2
}

correr() {  # $1 = cuerpo; devuelve el código de psql
  psql -X -d postgres -qc "drop database if exists $DB" -c "create database $DB" >/dev/null
  shim | psql -X -d "$DB" -q -v ON_ERROR_STOP=1 >/dev/null
  armar "$1" | psql -X -d "$DB" -q -v ON_ERROR_STOP=1 2>&1
}

ORIG=$(cat "$MIG")
echo "== batería"
correr "$ORIG" | grep -E "RESUMEN|FALLA|ERROR" || true
correr "$ORIG" >/dev/null 2>&1 || { echo "BATERÍA CAÍDA"; exit 1; }

if [ "${MUTAR:-0}" = 1 ]; then
  echo "== mutaciones (cada una tiene que caer)"
  mal=0
  while IFS='|' read -r nombre de a; do
    [ -z "$nombre" ] && continue
    mut=$(python3 -c 'import sys; c,d,a=sys.argv[1:]; assert c.count(d)==1, d; print(c.replace(d,a))' "$ORIG" "$de" "$a")
    if correr "$mut" >/dev/null 2>&1; then echo "  NO CAYÓ: $nombre"; mal=1
    else echo "  cae: $nombre ($(correr "$mut" 2>&1 | grep -c 'FALLA ') casos)"; fi
  done <<'MUTS'
horario 07:00 UTC|c_nuevo   constant text := '0 8 1,16 * *'|c_nuevo   constant text := '0 7 1,16 * *'
solo el día 16|c_nuevo   constant text := '0 8 1,16 * *'|c_nuevo   constant text := '0 8 16 * *'
sin guarda de md5|  if r.h <> c_md5 then|  if false then
sin guarda de apagado|  if not r.active then|  if false then
sin guarda de horario|  if r.schedule <> c_viejo then|  if false then
reescribe el comando|perform cron.alter_job(job_id := r.jobid, schedule := c_nuevo);|perform cron.alter_job(job_id := r.jobid, schedule := c_nuevo, command := 'select 1');
crea el job si falta|    raise notice '268: no existe el job % en esta base (staging o preview), no se cambia nada', c_nombre;|    perform cron.schedule(c_nombre, c_nuevo, 'select 1');
MUTS
  [ $mal = 0 ] || exit 1
fi
psql -X -d postgres -qc "drop database if exists $DB" >/dev/null
echo "OK"
