#!/usr/bin/env python3
"""Arma scripts/sql/330_pruebas.sql con el cuerpo de la 330 y de su rollback. No conecta a nada: imprime el SQL."""
from pathlib import Path

R = Path(__file__).resolve().parents[2]


def cuerpo(ruta: str) -> str:
    return '\n'.join(l for l in (R / ruta).read_text().splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


sql = (R / 'scripts/sql/330_pruebas.sql').read_text()
for marca, ruta in (('-- @@330@@\n', 'supabase/migrations/330_employees_por_local.sql'),
                    ('-- @@330R@@\n', 'scripts/sql/330_rollback.sql'),
                    ('-- @@330R2@@\n', 'scripts/sql/330_rollback.sql')):
    if sql.count(marca) != 1:
        raise SystemExit(f'falta el marcador {marca.strip()}')
    sql = sql.replace(marca, cuerpo(ruta) + '\n')
print(sql)
