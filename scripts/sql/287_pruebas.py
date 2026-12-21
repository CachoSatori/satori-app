#!/usr/bin/env python3
"""
Arma scripts/sql/287_pruebas.sql para correrlo en STAGING con el conector: pega la 287 y su rollback (sin begin/commit)
en los marcadores. No conecta a nada: imprime el SQL. Todo termina en ROLLBACK.

  python3 scripts/sql/287_pruebas.py > /tmp/287.sql      # casos + mutación + P2 + vuelta atrás; «287-OK» o «287-FALLAN»
"""
from __future__ import annotations
import re, sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/287_inv_conteo_catalogo_contenido.sql'
ROLLBACK = RAIZ / 'scripts/sql/287_rollback.sql'
BATERIA = RAIZ / 'scripts/sql/287_pruebas.sql'


def _sin_beg_com(txt: str) -> str:
    return '\n'.join(l for l in txt.splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


def _marcar(sql: str, marca: str, cuerpo: str) -> str:
    partes = re.split(r'(?m)^ *-- ' + re.escape(marca) + r'.*$', sql)
    if len(partes) != 2:
        sys.exit(f'287_pruebas.sql: falta el marcador «-- {marca}» (o está repetido)')
    return partes[0] + cuerpo + partes[1]


def armar() -> str:
    sql = _marcar(BATERIA.read_text(), '@@287@@', _sin_beg_com(MIG.read_text()))
    # dentro de una función plpgsql: el rollback entero va como EXECUTE (su guarda y el cuerpo de la 267, tal cual)
    rb = _sin_beg_com(ROLLBACK.read_text())
    rb = rb[rb.index('do $guarda287r$'):]   # sin el encabezado; los comentarios DENTRO del cuerpo cuentan para el md5
    bloques = [b.strip() for b in re.split(r'(?m)^(?=do \$guarda287r\$|create or replace function)', rb) if b.strip()]
    sql = _marcar(sql, '@@287R@@', '\n'.join(f'    execute $rb287$\n{b.rstrip().rstrip(";")}\n$rb287$;' for b in bloques))
    return sql


if __name__ == '__main__':
    sys.stdout.write(armar())
