#!/usr/bin/env python3
"""Arma scripts/sql/337_pruebas.sql con el cuerpo de la 337 y de su rollback. No conecta a nada: imprime el SQL.
Uso: python3 scripts/sql/337_pruebas.py | psql -X -q -d <base local con los cuerpos de prod, la 332 y la 336>"""
from pathlib import Path

R = Path(__file__).resolve().parents[2]


def cuerpo(ruta: str) -> str:
    return '\n'.join(l for l in (R / ruta).read_text().splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


sql = (R / 'scripts/sql/337_pruebas.sql').read_text()
mig, vuelta = cuerpo('supabase/migrations/337_conteo_frecuencia_calculos.sql'), cuerpo('scripts/sql/337_rollback.sql')
guarda = mig[mig.index('do $guarda337$'):mig.index('end $guarda337$;')] + 'end $guarda337$;'   # sola, para probar que frena
for marca, texto in (('\n-- @@337@@\n', mig), ('\n-- @@337R@@\n', vuelta), ('\n-- @@337G@@\n', guarda)):
    if sql.count(marca) != 1:
        raise SystemExit(f'falta el marcador {marca.strip()}')
    sql = sql.replace(marca, '\n' + texto + '\n')
print(sql)
