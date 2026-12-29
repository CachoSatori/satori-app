#!/usr/bin/env python3
"""Arma scripts/sql/338_pruebas.sql con el cuerpo de la 338 y de su rollback. No conecta a nada: imprime el SQL.
Uso: python3 scripts/sql/338_pruebas.py | psql -X -q -d <base local con los cuerpos de prod, hasta la 337, con la 323>"""
from pathlib import Path

R = Path(__file__).resolve().parents[2]


def cuerpo(ruta: str) -> str:
    return '\n'.join(l for l in (R / ruta).read_text().splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


sql = (R / 'scripts/sql/338_pruebas.sql').read_text()
mig, vuelta = cuerpo('supabase/migrations/338_conteo_frecuencia_cierre.sql'), cuerpo('scripts/sql/338_rollback.sql')
guarda = mig[mig.index('do $guarda338$'):mig.index('end $guarda338$;')] + 'end $guarda338$;'   # sola, para probar que frena
for marca, texto in (('\n-- @@338@@\n', mig), ('\n-- @@338R@@\n', vuelta), ('\n-- @@338G@@\n', guarda)):
    if sql.count(marca) != 1:
        raise SystemExit(f'falta el marcador {marca.strip()}')
    sql = sql.replace(marca, '\n' + texto + '\n')
print(sql)
