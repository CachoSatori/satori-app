#!/usr/bin/env python3
"""
Arma scripts/sql/312_pruebas.sql (un plato que lleva otros platos): pega el cuerpo de la 312 y el de su rollback en los
marcadores. No conecta a nada: imprime el SQL. Todo termina en un error que descarta la transacción. Nunca prod.

  python3 scripts/sql/312_pruebas.py > /tmp/312.sql      # rollback vacío + casos + mutaciones + P2 + rollback que se frena
  psql -X -d <base con la 307> -f /tmp/312.sql           # «312-OK …» o «312-FALLAN …»
"""
import re
import sys
from pathlib import Path

R = Path(__file__).resolve().parents[2]


def cuerpo(ruta: str) -> str:
    return '\n'.join(l for l in (R / ruta).read_text().splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


sql = (R / 'scripts/sql/312_pruebas.sql').read_text()
mig, vuelta = cuerpo('supabase/migrations/312_recetario_plato_en_plato.sql'), cuerpo('scripts/sql/312_rollback.sql')
for marca, texto, veces in (('312', mig, 2), ('312R', vuelta, 1)):
    sql, n = re.subn(rf'(?m)^-- @@{marca}@@$', lambda _: texto, sql)
    if n != veces:
        sys.exit(f'312_pruebas.sql: el marcador @@{marca}@@ está {n} veces (se esperaban {veces})')
# el freno de la vuelta atrás (su primer bloque) se corre aparte, con combos cargados
freno = re.search(r'do \$freno312\$.*?\$freno312\$;', vuelta, re.S)
if not freno or sql.count('@@FRENO@@') != 1:
    sys.exit('312_rollback.sql: falta el bloque «freno312» o el marcador @@FRENO@@')
print(sql.replace('@@FRENO@@', freno.group(0)))
