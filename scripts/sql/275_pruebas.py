#!/usr/bin/env python3
"""
Arma scripts/sql/275_pruebas.sql (proveedor con varias cuentas de receptor) para correrlo en STAGING con el conector: pega el
cuerpo de la 275 y el de su rollback en los marcadores. No conecta a nada: imprime el SQL. Todo termina en ROLLBACK.

  python3 scripts/sql/275_pruebas.py > /tmp/275.sql      # casos + mutaciones + P2 + rollback; «275-OK» o «275-FALLAN»
"""
from __future__ import annotations
import re, sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/275_fe_cuenta_receptor.sql'
ROLLBACK = RAIZ / 'scripts/sql/275_rollback.sql'
BATERIA = RAIZ / 'scripts/sql/275_pruebas.sql'


def _sin_beg_com(txt: str) -> str:
    return '\n'.join(l for l in txt.splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


def _marcar(sql: str, marca: str, cuerpo: str) -> str:
    sql, n = re.subn(r'(?m)^ *-- ' + re.escape(marca) + r'.*$', lambda _: cuerpo, sql)
    if n != 1:
        sys.exit(f'275_pruebas.sql: falta el marcador «-- {marca}» (o está repetido)')
    return sql


def _compacto(txt: str, dejar: str | None = None) -> str:
    """Sin líneas de comentario ni sangría (el texto para el conector es más corto). Las anclas de las mutaciones se
    compactan igual, así que siguen encontrando su trozo."""
    return '\n'.join(l.strip() for l in txt.splitlines()
                     if l.strip() and (not l.strip().startswith('--') or (dejar is not None and dejar in l)))


def rollback_bateria() -> str:
    # Sin sangrías tocadas: la huella de la 275 y R1 comparan el md5 de los cuerpos (fe_ingestar y el trigger de la 272)
    return _sin_col0(_sin_beg_com(ROLLBACK.read_text()))


def _sin_col0(txt: str) -> str:
    """Solo saca las líneas de comentario en la columna 0 (fuera de los cuerpos): los cuerpos quedan byte a byte."""
    return '\n'.join(l for l in txt.splitlines() if not l.startswith('--'))


def armar() -> str:
    sql = _marcar(_compacto(BATERIA.read_text(), dejar='@@275'), '@@275@@', _sin_col0(_sin_beg_com(MIG.read_text())))
    sql = _marcar(sql, '@@275R@@', rollback_bateria())
    return sql   # la batería compactada; migración y rollback sin tocar sus cuerpos


if __name__ == '__main__':
    sys.stdout.write(armar())
