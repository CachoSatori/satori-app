#!/usr/bin/env python3
"""Arma scripts/sql/304_pruebas.sql con el cuerpo de la 304, el de su rollback y la guarda del rollback como función.
No conecta a nada: imprime el SQL. Uso: python3 scripts/sql/304_pruebas.py | psql -X -q -d <base local con la 302>"""
import re
from pathlib import Path

R = Path(__file__).resolve().parents[2]


def cuerpo(ruta: str) -> str:
    return '\n'.join(l for l in (R / ruta).read_text().splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


mig, rb = cuerpo('supabase/migrations/304_producto_dos_areas.sql'), cuerpo('scripts/sql/304_rollback.sql')
guarda = re.search(r'do (\$guarda304r\$.*?\$guarda304r\$);', rb, re.S)
if not guarda:
    raise SystemExit('falta la guarda del rollback')
sql = (R / 'scripts/sql/304_pruebas.sql').read_text()
for marca, texto in (('\n-- @@304@@\n', mig), ('\n-- @@304R@@\n', rb),
                     ('\n-- @@304G@@\n', f'create function pg_temp.guarda_rb() returns void language plpgsql as {guarda[1]};')):
    if sql.count(marca) != 1:
        raise SystemExit(f'falta el marcador {marca.strip()}')
    sql = sql.replace(marca, '\n' + texto + '\n')
print(sql)
