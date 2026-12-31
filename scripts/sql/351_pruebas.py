#!/usr/bin/env python3
"""Arma scripts/sql/351_pruebas.sql con el cuerpo de la 351 y de su rollback. No conecta a nada: imprime el SQL."""
from pathlib import Path

R = Path(__file__).resolve().parents[2]


def cuerpo(ruta: str) -> str:
    return '\n'.join(l for l in (R / ruta).read_text().splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


sql = (R / 'scripts/sql/351_pruebas.sql').read_text()
for marca, ruta in (('\n-- @@351@@\n', 'supabase/migrations/351_personal_diez_servicio.sql'),
                    ('\n-- @@351R@@\n', 'scripts/sql/351_rollback.sql')):
    if sql.count(marca) != 1:
        raise SystemExit(f'falta el marcador {marca.strip()}')
    sql = sql.replace(marca, '\n' + cuerpo(ruta) + '\n')
# el freno de la vuelta atrás, tal cual está en el archivo, para probarlo aparte
freno = (R / 'scripts/sql/351_rollback.sql').read_text()
freno = freno[freno.index('do $r351$'):freno.index('end $r351$;') + len('end $r351$;')]
if sql.count('-- @@351F@@') != 1:
    raise SystemExit('falta el marcador @@351F@@')
print(sql.replace('-- @@351F@@', freno))
