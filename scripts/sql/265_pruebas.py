#!/usr/bin/env python3
"""
Arma scripts/sql/265_pruebas.sql (agregar producto desde el aparato) para correrlo en STAGING con el conector: pega el
cuerpo de la 265 y el de su rollback en los marcadores. No conecta a nada: imprime el SQL. Todo termina en ROLLBACK.

  python3 scripts/sql/265_pruebas.py > /tmp/265.sql      # casos + mutaciones + P2 + rollback; «265-OK» o «265-FALLAN»
"""
from __future__ import annotations
import re, sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/265_inv_conteo_agregar_aparato.sql'
ROLLBACK = RAIZ / 'scripts/sql/265_rollback.sql'
BATERIA = RAIZ / 'scripts/sql/265_pruebas.sql'


def _sin_beg_com(txt: str) -> str:
    return '\n'.join(l for l in txt.splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


def _marcar(sql: str, marca: str, cuerpo: str) -> str:
    sql, n = re.subn(r'(?m)^ *-- ' + re.escape(marca) + r'.*$', lambda _: cuerpo, sql)
    if n != 1:
        sys.exit(f'265_pruebas.sql: falta el marcador «-- {marca}» (o está repetido)')
    return sql


def _compacto(txt: str) -> str:
    """Sin líneas de comentario ni sangría (el texto para el conector es más corto). Las anclas de las mutaciones se
    compactan igual, así que siguen encontrando su trozo."""
    return '\n'.join(l.strip() for l in txt.splitlines() if l.strip() and not l.strip().startswith('--'))


# En la batería, el rollback vuelve las dos funciones de la 251 con su definición LEÍDA DE LA BASE antes de aplicar la
# 265 (tabla _orig265): así el texto para el conector es más corto. Que el .sql del rollback traiga el texto EXACTO de
# la 251 lo prueba supabase/migraciones265.test.ts.
ORIG = """create temp table _orig265 on commit drop as
select p.oid::regprocedure::text as fn, pg_get_functiondef(p.oid) as def from pg_proc p
 where p.oid in ('public.inv_ubicar_pendientes(text,text)'::regprocedure, 'public.inv_ubicar(text,text,uuid,text,uuid,uuid)'::regprocedure);"""


def rollback_bateria() -> str:
    rb = _sin_beg_com(ROLLBACK.read_text())
    i = rb.index('-- inv_ubicar_pendientes y inv_ubicar tal cual la 251')
    j = rb.index("delete from public.inv_ubicar_propuestas where fuente = 'aparato';")
    restaurar = "do $o$ declare d text; begin for d in select def from _orig265 loop execute d; end loop; end $o$;"
    return _compacto(rb[:i]) + '\n' + restaurar + '\n' + _compacto(rb[j:])


def armar() -> str:
    sql = _marcar(BATERIA.read_text(), '@@265@@', ORIG + '\n' + _sin_beg_com(MIG.read_text()))
    sql = _marcar(sql, '@@265R@@', rollback_bateria())
    return _compacto(sql)


if __name__ == '__main__':
    sys.stdout.write(armar())
