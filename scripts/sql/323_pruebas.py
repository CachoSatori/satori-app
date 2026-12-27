#!/usr/bin/env python3
"""Arma scripts/sql/323_pruebas.sql con la 323 y su rollback. No conecta a nada: imprime el SQL.
Con «medir», arma 323_medir.sql (P2)."""
import re
import sys
from pathlib import Path

R = Path(__file__).resolve().parents[2]


def cuerpo(ruta: str) -> str:
    return '\n'.join(l for l in (R / ruta).read_text().splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


medir = sys.argv[1:] == ['medir']
sql = (R / f"scripts/sql/323_{'medir' if medir else 'pruebas'}.sql").read_text()
for marca, ruta in (('\n-- @@323@@\n', 'supabase/migrations/323_reconteo_a_ciegas.sql'), ('\n-- @@323R@@\n', 'scripts/sql/323_rollback.sql'),
                    ('\n-- @@323B@@\n', 'supabase/migrations/323_reconteo_a_ciegas.sql')):   # B: otra vez, después de la vuelta atrás
    if sql.count(marca) != 1 and not (medir and '@@323@@' not in marca):
        raise SystemExit(f'falta el marcador {marca.strip()}')
    sql = sql.replace(marca, '\n' + cuerpo(ruta) + '\n')
sql = sql.replace('-- @@323G@@', re.search(r'do \$guarda323\$.*?end \$guarda323\$;', cuerpo('supabase/migrations/323_reconteo_a_ciegas.sql'), re.S)[0])   # la guarda sola
print(sql)
