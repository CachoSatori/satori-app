#!/usr/bin/env python3
"""
Arma scripts/sql/269_pruebas.sql (encuesta de ubicación) para correrlo en STAGING con el conector: pega el
cuerpo de la 269 y el de su rollback en los marcadores. No conecta a nada: imprime el SQL. Todo termina en ROLLBACK.

  python3 scripts/sql/269_pruebas.py > /tmp/269.sql      # casos + mutaciones + P2 + rollback; «269-OK» o «269-FALLAN»
"""
from __future__ import annotations
import re, sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/269_inv_encuesta_ubicacion.sql'
ROLLBACK = RAIZ / 'scripts/sql/269_rollback.sql'
BATERIA = RAIZ / 'scripts/sql/269_pruebas.sql'


def _sin_beg_com(txt: str) -> str:
    return '\n'.join(l for l in txt.splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


def _marcar(sql: str, marca: str, cuerpo: str) -> str:
    sql, n = re.subn(r'(?m)^ *-- ' + re.escape(marca) + r'.*$', lambda _: cuerpo, sql)
    if n != 1:
        sys.exit(f'269_pruebas.sql: falta el marcador «-- {marca}» (o está repetido)')
    return sql


def _compacto(txt: str) -> str:
    """Sin líneas de comentario ni sangría (el texto para el conector es más corto). Las anclas de las mutaciones se
    compactan igual, así que siguen encontrando su trozo."""
    return '\n'.join(l.strip() for l in txt.splitlines() if l.strip() and not l.strip().startswith('--'))


def rollback_bateria() -> str:
    return _compacto(_sin_beg_com(ROLLBACK.read_text()))


def armar() -> str:
    sql = _marcar(BATERIA.read_text(), '@@269@@', _sin_beg_com(MIG.read_text()))
    sql = _marcar(sql, '@@269R@@', rollback_bateria())
    return _compacto(sql)


if __name__ == '__main__':
    sys.stdout.write(armar())
