#!/usr/bin/env python3
"""Arma scripts/sql/320_pruebas.sql con el cuerpo de la 320, el de su vuelta atrás y las dos guardas como funciones.
No conecta a nada: imprime el SQL (STAGING, termina en ROLLBACK). Uso: python3 scripts/sql/320_pruebas.py"""
import re
from pathlib import Path

R = Path(__file__).resolve().parents[2]


def cuerpo(ruta: str) -> str:
    return '\n'.join(l for l in (R / ruta).read_text(encoding='utf-8').splitlines() if l.strip() not in ('begin;', 'commit;'))


def guarda(sql: str, tag: str, nombre: str) -> str:
    m = re.search(rf'do (\${tag}\$.*?\${tag}\$);', sql, re.S)
    if not m:
        raise SystemExit(f'falta la guarda {tag}')
    return f'create function pg_temp.{nombre}() returns void language plpgsql as {m[1]};'


mig, rb = cuerpo('supabase/migrations/320_ventas_lecturas_rapidas.sql'), cuerpo('scripts/sql/320_rollback.sql')
sql = (R / 'scripts/sql/320_pruebas.sql').read_text(encoding='utf-8')
for marca, texto in (('\n-- @@320@@\n', mig), ('\n-- @@320R@@\n', rb),
                     ('\n-- @@320G@@\n', guarda(mig, 'guarda320', 'guarda_mig') + '\n' + guarda(rb, 'guarda320r', 'guarda_rb'))):
    if sql.count(marca) != 1:
        raise SystemExit(f'falta el marcador {marca.strip()}')
    sql = sql.replace(marca, '\n' + texto + '\n')
print(sql)
