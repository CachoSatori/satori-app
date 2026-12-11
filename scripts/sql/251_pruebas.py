#!/usr/bin/env python3
"""
Arma scripts/sql/251_pruebas.sql (ubicar productos) para correrlo en STAGING con el conector: pega el cuerpo de la 251
y el de su rollback en los marcadores. No conecta a nada: imprime el SQL. Todo termina en ROLLBACK.

  python3 scripts/sql/251_pruebas.py > /tmp/251.sql     # casos + 19 mutaciones + P2 + rollback; «251-OK» o «251-FALLAN»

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


def armar() -> str:
    sql = BATERIA.read_text()
    sql = _marcar(sql, '@@251@@', _sin_beg_com(MIG.read_text()))
    return _marcar(sql, '@@251R@@', _sin_beg_com(ROLLBACK.read_text()))


if __name__ == '__main__':
    sys.stdout.write(armar())
