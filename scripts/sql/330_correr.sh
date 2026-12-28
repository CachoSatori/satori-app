#!/usr/bin/env bash
# Arma una base Postgres 16 LOCAL con las migraciones reales hasta la 327, la deja como prod en employees (330_preludio_local.sql) y corre la
# batería de la 330 en una transacción descartada. Nunca staging ni prod. El rol PGUSER tiene que llamarse postgres (lo piden la 090 y la 233).
#   PGHOST=<carpeta del socket> PGPORT=<puerto> PGUSER=postgres bash scripts/sql/330_correr.sh <base>
set -euo pipefail
DB=${1:?nombre de la base}; RAIZ=$(cd "$(dirname "$0")/../.." && pwd)
case "${PGHOST:-}" in /*) ;; *) echo "Solo un Postgres local por socket (PGHOST=/carpeta)" >&2; exit 2 ;; esac
HASTA=327 PGOPTIONS='-c satori.m244_sin_local=0' bash "$RAIZ/scripts/sql/local_armar_base.sh" "$DB" 2>/dev/null | grep -E '^!! (24[34]|252|324|327)|^armada' || true
P="psql -X -q -v ON_ERROR_STOP=1 -d $DB"
$P -f "$RAIZ/scripts/sql/330_preludio_local.sql" 2>/dev/null
$P -f "$RAIZ/supabase/migrations/192_propinas_cada_uno_lo_suyo.sql"
sal=$(python3 "$RAIZ/scripts/sql/330_pruebas.py" | psql -X -q -v ON_ERROR_STOP=1 -d "$DB" 2>&1 >/dev/null || true)
printf '%s\n' "$sal" | grep -v '^NOTICE' | cut -c1-900
grep -q '330-OK' <<<"$sal"
