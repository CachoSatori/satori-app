#!/usr/bin/env python3
"""Arma scripts/sql/316_pruebas.sql con la 316 y su rollback. No conecta a nada: imprime el SQL.
Con «medir», arma 316_medir.sql (P2)."""
import sys
from pathlib import Path

R = Path(__file__).resolve().parents[2]


def cuerpo(ruta: str) -> str:
    return '\n'.join(l for l in (R / ruta).read_text().splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


medir = sys.argv[1:] == ['medir']
sql = (R / f"scripts/sql/316_{'medir' if medir else 'pruebas'}.sql").read_text()
for marca, ruta in (('\n-- @@316@@\n', 'supabase/migrations/316_merma_anotar.sql'), ('\n-- @@316R@@\n', 'scripts/sql/316_rollback.sql')):
    if sql.count(marca) != 1 and not (medir and '316R' in marca):
        raise SystemExit(f'falta el marcador {marca.strip()}')
    sql = sql.replace(marca, '\n' + cuerpo(ruta) + '\n')
print(sql)
