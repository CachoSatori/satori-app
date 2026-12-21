#!/usr/bin/env python3
"""Arma scripts/sql/295_pruebas.sql con el cuerpo de la 295 y de su rollback. No conecta a nada: imprime el SQL."""
from pathlib import Path

R = Path(__file__).resolve().parents[2]


def cuerpo(ruta: str) -> str:
    return '\n'.join(l for l in (R / ruta).read_text().splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


sql = (R / 'scripts/sql/295_pruebas.sql').read_text()
for marca, ruta in (('\n-- @@295@@\n', 'supabase/migrations/295_conteo_owner_aprueba.sql'),
                    ('\n-- @@295R@@\n', 'scripts/sql/295_rollback.sql')):
    if sql.count(marca) != 1:
        raise SystemExit(f'falta el marcador {marca.strip()}')
    sql = sql.replace(marca, '\n' + cuerpo(ruta) + '\n')
print(sql)
