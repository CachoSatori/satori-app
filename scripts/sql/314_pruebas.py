#!/usr/bin/env python3
"""Arma scripts/sql/314_pruebas.sql con la 314, su rollback y los conteos anonimizados. No conecta a nada: imprime el SQL.
Con «medir», arma 314_medir.sql (P2)."""
import sys
from pathlib import Path

R = Path(__file__).resolve().parents[2]


def cuerpo(ruta: str) -> str:
    return '\n'.join(l for l in (R / ruta).read_text().splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


MARCAS = {'\n-- @@314@@\n': cuerpo('supabase/migrations/314_conteo_dudas.sql'),
          '\n-- @@314R@@\n': cuerpo('scripts/sql/314_rollback.sql'),
          '\n-- @@314D@@\n': cuerpo('scripts/sql/314_datos.sql').replace('@@JSON@@', (R / 'scripts/sql/314_datos.json').read_text())}
medir = sys.argv[1:] == ['medir']
sql = (R / f"scripts/sql/314_{'medir' if medir else 'pruebas'}.sql").read_text()
for marca, texto in MARCAS.items():
    if sql.count(marca) != 1 and not (medir and '314@@' not in marca):
        raise SystemExit(f'falta el marcador {marca.strip()}')
    sql = sql.replace(marca, '\n' + texto + '\n')
print(sql)
