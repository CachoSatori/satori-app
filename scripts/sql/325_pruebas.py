#!/usr/bin/env python3
"""Arma scripts/sql/325_pruebas.sql con el cuerpo de la 325 y de su rollback. No conecta a nada: imprime el SQL."""
from pathlib import Path

R = Path(__file__).resolve().parents[2]


def cuerpo(ruta: str) -> str:
    return '\n'.join(l for l in (R / ruta).read_text().splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


sql = (R / 'scripts/sql/325_pruebas.sql').read_text()
for marca, ruta in (('\n-- @@325@@\n', 'supabase/migrations/325_propina_puesto_del_turno.sql'),
                    ('\n-- @@325R@@\n', 'scripts/sql/325_rollback.sql'),
                    ('\n-- @@325B@@\n', 'supabase/migrations/325_propina_puesto_del_turno.sql')):
    if sql.count(marca) != 1:
        raise SystemExit(f'falta el marcador {marca.strip()}')
    sql = sql.replace(marca, '\n' + cuerpo(ruta) + '\n')
print(sql)
