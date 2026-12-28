#!/usr/bin/env python3
"""
Arma scripts/sql/329_pruebas.sql (ninguna ficha publicada sin lo que lleva): pega el cuerpo de la 329 y el de su rollback en los marcadores. No
conecta a nada: imprime el SQL. Todo termina en un error que descarta la transacción. Nunca prod.

  python3 scripts/sql/329_pruebas.py > /tmp/329.sql
  psql -X -d <base con la 321, sin la 329> -f /tmp/329.sql      # «329-OK …» o «329-FALLAN …»
"""
import re
import sys
from pathlib import Path

R = Path(__file__).resolve().parents[2]


def cuerpo(ruta: str) -> str:
    return '\n'.join(l for l in (R / ruta).read_text().splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


sql = (R / 'scripts/sql/329_pruebas.sql').read_text()
for marca, ruta, veces in (('329', 'supabase/migrations/329_recetario_sin_incompletos.sql', 2), ('329R', 'scripts/sql/329_rollback.sql', 1)):
    texto = cuerpo(ruta)
    sql, n = re.subn(rf'(?m)^-- @@{marca}@@$', lambda _: texto, sql)
    if n != veces:
        sys.exit(f'329_pruebas.sql: el marcador @@{marca}@@ está {n} veces (se esperaban {veces})')
print(sql)
