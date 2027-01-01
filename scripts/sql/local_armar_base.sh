#!/usr/bin/env bash
# Arma una base Postgres 16 LOCAL nueva para las baterías SQL: shim de Supabase (local_shim_supabase.sql) + todas las
# migraciones del árbol, parcheando la deriva conocida (prod tiene objetos creados a mano antes del baseline).
# Solo pruebas locales: nunca staging ni prod. Las migraciones que no corren en Postgres local (pg_cron, MAINTAIN de
# PG17) se listan con «!!» y no frenan.
#
#   PGHOST=/tmp PGPORT=5499 PGUSER=pgv bash scripts/sql/local_armar_base.sh <base> [raiz-del-repo]
# LEDGER=1: además lleva el ledger (supabase_migrations.schema_migrations), que piden las guardas de la 282 en adelante, y
# ocho empleados ficticios antes de la 244. Sin LEDGER, la 306 y lo que depende de ella no se arma.
# HASTA=NNN: solo las migraciones con número ≤ NNN (p. ej. HASTA=200 para probar la 201 con su batería, que la aplica ella).
set -u
DB=${1:?nombre de la base}; RAIZ=${2:-$(cd "$(dirname "$0")/../.." && pwd)}
P="psql -X -d $DB -q -v ON_ERROR_STOP=1"
psql -X -d postgres -qc "drop database if exists $DB" -c "create database $DB" >/dev/null
$P -f "$RAIZ/scripts/sql/local_shim_supabase.sql" >/dev/null 2>&1
[ -n "${LEDGER:-}" ] && $P -c "create schema if not exists supabase_migrations; create table if not exists supabase_migrations.schema_migrations (version text primary key, statements text[], name text)" 2>/dev/null
for f in "$RAIZ"/supabase/migrations/*.sql; do
  b=$(basename "$f")
  n=${b%%_*}
  if [ -n "${HASTA:-}" ] && [ "$((10#$n))" -gt "$((10#$HASTA))" ]; then continue; fi
  case "$b" in
    038_*) $P -c "alter table public.cash_movements add column if not exists method text, add column if not exists caja_origen text" ;;
    069_*) $P -c "create policy cierre_write on public.cash_cierres_dia for all using (true); create policy inv_write_ri on public.recipe_ingredients for all using (true); create policy inv_write_recipes on public.recipes for all using (true);" 2>/dev/null ;;
    085_*) $P -c "create policy \"Solo owners crean/editan perfiles\" on public.profiles for all using (true);" 2>/dev/null ;;
    244_*) [ -n "${LEDGER:-}" ] && $P -c "insert into public.employees (full_name, role, is_active) select 'Ficticio ' || g, 'barman', true from generate_series(1, 8) g" ;;
  esac
  out=$($P -f "$f" 2>&1 | grep -E "ERROR" | head -2)
  [ -n "$out" ] && echo "!! $b: $out"
  [ -n "${LEDGER:-}" ] && $P -c "insert into supabase_migrations.schema_migrations (version, name) values ('$n', '$b') on conflict do nothing"
done
echo "armada $DB"
