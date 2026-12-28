#!/usr/bin/env python3
"""Arma scripts/sql/324_pruebas.sql con el cuerpo de la 324 y de su rollback. No conecta a nada: imprime el SQL."""
from pathlib import Path

R = Path(__file__).resolve().parents[2]


def cuerpo(ruta: str) -> str:
    return '\n'.join(l for l in (R / ruta).read_text().splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


sql = (R / 'scripts/sql/324_pruebas.sql').read_text()
for marca, ruta in (('\n-- @@324@@\n', 'supabase/migrations/324_horarios_semana.sql'),
                    ('\n-- @@324R@@\n', 'scripts/sql/324_rollback.sql')):
    if sql.count(marca) != 1:
        raise SystemExit(f'falta el marcador {marca.strip()}')
    sql = sql.replace(marca, '\n' + cuerpo(ruta) + '\n')
# el freno de la vuelta atrás, tal cual está en el archivo, para probarlo aparte
freno = (R / 'scripts/sql/324_rollback.sql').read_text()
freno = freno[freno.index('do $r324$'):freno.index('end $r324$;') + len('end $r324$;')]
if sql.count('-- @@324F@@') != 1:
    raise SystemExit('falta el marcador @@324F@@')
print(sql.replace('-- @@324F@@', freno))
