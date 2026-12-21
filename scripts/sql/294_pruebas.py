#!/usr/bin/env python3
"""Arma scripts/sql/294_pruebas.sql con el cuerpo de la 294 y de su rollback. No conecta a nada: imprime el SQL."""
from pathlib import Path

R = Path(__file__).resolve().parents[2]


def cuerpo(ruta: str) -> str:
    return '\n'.join(l for l in (R / ruta).read_text().splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


sql = (R / 'scripts/sql/294_pruebas.sql').read_text()
for marca, ruta in (('\n-- @@294@@\n', 'supabase/migrations/294_triggers_sin_execute.sql'),
                    ('\n-- @@294R@@\n', 'scripts/sql/294_rollback.sql')):
    if sql.count(marca) != 1:
        raise SystemExit(f'falta el marcador {marca.strip()}')
    sql = sql.replace(marca, '\n' + cuerpo(ruta) + '\n')
print(sql)
