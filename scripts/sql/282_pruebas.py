#!/usr/bin/env python3
"""
Arma scripts/sql/282_pruebas.sql (llave por descripción cuando el código comercial es el CABYS) para correrlo en STAGING con el conector: pega el
cuerpo de la 282 y el de su rollback en los marcadores. No conecta a nada: imprime el SQL. Todo termina en ROLLBACK.

  python3 scripts/sql/282_pruebas.py > /tmp/282.sql      # casos + mutaciones + P2 + rollback; «282-OK» o «282-FALLAN»
"""
from __future__ import annotations
import re, sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/282_inv_llave_descripcion_cabys.sql'
ROLLBACK = RAIZ / 'scripts/sql/282_rollback.sql'
BATERIA = RAIZ / 'scripts/sql/282_pruebas.sql'


def _sin_beg_com(txt: str) -> str:
    return '\n'.join(l for l in txt.splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


def _marcar(sql: str, marca: str, cuerpo: str) -> str:
    sql, n = re.subn(r'(?m)^ *-- ' + re.escape(marca) + r'.*$', lambda _: cuerpo, sql)
    if n != 1:
        sys.exit(f'282_pruebas.sql: falta el marcador «-- {marca}» (o está repetido)')
    return sql


def _compacto(txt: str) -> str:
    """Sin líneas de comentario ni sangría (el texto para el conector es más corto). Las anclas de las mutaciones se
    compactan igual, así que siguen encontrando su trozo."""
    return '\n'.join(l.strip() for l in txt.splitlines() if l.strip() and not l.strip().startswith('--'))


def rollback_bateria() -> str:
    return _compacto(_sin_beg_com(ROLLBACK.read_text()))


def armar() -> str:
    sql = _marcar(BATERIA.read_text(), '@@282@@', _sin_beg_com(MIG.read_text()))
    sql = _marcar(sql, '@@282R@@', rollback_bateria())
    return _compacto(sql)


if __name__ == '__main__':
    sys.stdout.write(armar())
