#!/usr/bin/env python3
"""
Arma scripts/sql/321_pruebas.sql (ningún plato se lleva a sí mismo): pega el cuerpo de la 321 y el de su rollback en los marcadores. No
conecta a nada: imprime el SQL. Todo termina en un error que descarta la transacción. Nunca prod.

  python3 scripts/sql/321_pruebas.py > /tmp/321.sql
  psql -X -d <base con la 309 y la 312, sin la 321> -f /tmp/321.sql      # «321-OK …» o «321-FALLAN …»
"""
import re
import sys
from pathlib import Path

R = Path(__file__).resolve().parents[2]


def cuerpo(ruta: str) -> str:
    return '\n'.join(l for l in (R / ruta).read_text().splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


sql = (R / 'scripts/sql/321_pruebas.sql').read_text()
for marca, ruta, veces in (('321', 'supabase/migrations/321_recetario_sin_ciclos.sql', 2), ('321R', 'scripts/sql/321_rollback.sql', 1)):
    texto = cuerpo(ruta)
    sql, n = re.subn(rf'(?m)^-- @@{marca}@@$', lambda _: texto, sql)
    if n != veces:
        sys.exit(f'321_pruebas.sql: el marcador @@{marca}@@ está {n} veces (se esperaban {veces})')
print(sql)
