#!/usr/bin/env python3
"""
Arma scripts/sql/285_pruebas.sql para correrlo en STAGING con el conector: pega la 285 y su rollback (sin begin/commit)
en los marcadores. No conecta a nada: imprime el SQL. Todo termina en ROLLBACK.

  python3 scripts/sql/285_pruebas.py > /tmp/285.sql      # casos + mutación + P2 + vuelta atrás; «285-OK» o «285-FALLAN»
"""
from __future__ import annotations
import re, sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/285_inv_conteo_catalogo_contenido.sql'
ROLLBACK = RAIZ / 'scripts/sql/285_rollback.sql'
BATERIA = RAIZ / 'scripts/sql/285_pruebas.sql'


def _sin_beg_com(txt: str) -> str:
    return '\n'.join(l for l in txt.splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


def _marcar(sql: str, marca: str, cuerpo: str) -> str:
    partes = re.split(r'(?m)^ *-- ' + re.escape(marca) + r'.*$', sql)
    if len(partes) != 2:
        sys.exit(f'285_pruebas.sql: falta el marcador «-- {marca}» (o está repetido)')
    return partes[0] + cuerpo + partes[1]


def armar() -> str:
    sql = _marcar(BATERIA.read_text(), '@@285@@', _sin_beg_com(MIG.read_text()))
    # dentro de una función plpgsql: el rollback entero va como EXECUTE (su guarda y el cuerpo de la 267, tal cual)
    rb = _sin_beg_com(ROLLBACK.read_text())
    rb = rb[rb.index('do $guarda285r$'):]   # sin el encabezado; los comentarios DENTRO del cuerpo cuentan para el md5
    bloques = [b.strip() for b in re.split(r'(?m)^(?=do \$guarda285r\$|create or replace function)', rb) if b.strip()]
    sql = _marcar(sql, '@@285R@@', '\n'.join(f'    execute $rb285$\n{b.rstrip().rstrip(";")}\n$rb285$;' for b in bloques))
    return sql


if __name__ == '__main__':
    sys.stdout.write(armar())
