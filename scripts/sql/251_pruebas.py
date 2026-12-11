#!/usr/bin/env python3
"""
Arma scripts/sql/251_pruebas.sql (ubicar productos) para correrlo en STAGING con el conector: pega el cuerpo de la 251
y el de su rollback en los marcadores. No conecta a nada: imprime el SQL. Todo termina en ROLLBACK.

  python3 scripts/sql/251_pruebas.py > /tmp/251.sql     # casos + 19 mutaciones + P2 + rollback; «251-OK» o «251-FALLAN»
  python3 scripts/sql/251_pruebas.py --con-251-aplicada > /tmp/251.sql
      # para una base que YA tiene la 251 (staging): antepone el rollback de la 251 dentro de la MISMA transacción
      # descartable (la guarda de la 251 se para si ya existe). Termina en ROLLBACK: la 251 aplicada queda igual.
  python3 scripts/sql/251_pruebas.py --sobre-251-aplicada > /tmp/251.sql
      # prueba la 251 YA aplicada tal cual (no la reaplica) y saca los comentarios (texto más corto para el conector).
      # Solo si el md5 de las 8 funciones de la base = el del archivo (PASE-251 §3). Termina en ROLLBACK.

Las mutaciones viven en el .sql (tabla _m251): cada una reemplaza un trozo de una función de la 251 con
pg_get_functiondef, corre los casos en una subtransacción que se deshace y exige que caiga su caso.
"""
from __future__ import annotations
import re, sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/251_inv_ubicar_productos.sql'
ROLLBACK = RAIZ / 'scripts/sql/251_rollback.sql'
BATERIA = RAIZ / 'scripts/sql/251_pruebas.sql'


def _sin_beg_com(txt: str) -> str:
    return '\n'.join(l for l in txt.splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


def _marcar(sql: str, marca: str, cuerpo: str) -> str:
    sql, n = re.subn(r'(?m)^ *-- ' + re.escape(marca) + r'.*$', lambda _: cuerpo, sql)
    if n != 1:
        sys.exit(f'251_pruebas.sql: falta el marcador «-- {marca}» (o está repetido)')
    return sql


GUARDA_APLICADA = (
    "do $g$ begin if to_regprocedure('public.inv_ubicar_deshacer(uuid)') is null "
    "or to_regprocedure('public.inv_ubicar_buscar(text,text)') is null then "
    "raise exception '251_pruebas --sobre-251-aplicada: la 251 no está aplicada'; end if; end $g$;")


def armar(con_251_aplicada: bool = False, sobre_aplicada: bool = False) -> str:
    sql = BATERIA.read_text()
    if sobre_aplicada:
        sql = _marcar(sql, '@@251@@', GUARDA_APLICADA)
        sql = _marcar(sql, '@@251R@@', _sin_beg_com(ROLLBACK.read_text()))
        sql = '\n'.join(l for l in sql.splitlines() if not l.lstrip().startswith('--'))
        return re.sub(r'\n{2,}', '\n', sql) + '\n'
    previo = ''
    if con_251_aplicada:
        previo = ('-- --con-251-aplicada: rollback de la 251 ya aplicada, DENTRO de esta transacción (se deshace al final)\n'
                  + _sin_beg_com(ROLLBACK.read_text()) + '\n')
    sql = _marcar(sql, '@@251@@', previo + _sin_beg_com(MIG.read_text()))
    return _marcar(sql, '@@251R@@', _sin_beg_com(ROLLBACK.read_text()))


if __name__ == '__main__':
    args = sys.argv[1:]
    if any(a not in ('--con-251-aplicada', '--sobre-251-aplicada') for a in args) or len(args) > 1:
        sys.exit('uso: 251_pruebas.py [--con-251-aplicada | --sobre-251-aplicada]')
    sys.stdout.write(armar('--con-251-aplicada' in args, '--sobre-251-aplicada' in args))
