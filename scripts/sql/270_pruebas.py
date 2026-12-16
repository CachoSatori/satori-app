#!/usr/bin/env python3
"""
Arma scripts/sql/270_pruebas.sql («Lugares y orden» en Satori Conteo) para correrlo en STAGING con el conector: pega el
cuerpo de la 270 y el de su rollback en los marcadores. No conecta a nada: imprime el SQL. Todo termina en ROLLBACK.

  python3 scripts/sql/270_pruebas.py > /tmp/270.sql      # casos + mutaciones + P2 + rollback; «270-OK» o «270-FALLAN»

El rollback va TAL CUAL (sin compactar): devuelve tres funciones a su texto exacto y la batería compara el md5.
"""
from __future__ import annotations
import re, sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/270_inv_lugares_aparato.sql'
ROLLBACK = RAIZ / 'scripts/sql/270_rollback.sql'
BATERIA = RAIZ / 'scripts/sql/270_pruebas.sql'
FICHA_R = 'select 1 /*@@ROLLBACK270@@*/;'


def _sin_beg_com(txt: str) -> str:
    return '\n'.join(l for l in txt.splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


def _marcar(sql: str, marca: str, cuerpo: str) -> str:
    sql, n = re.subn(r'(?m)^ *-- ' + re.escape(marca) + r'.*$', lambda _: cuerpo, sql)
    if n != 1:
        sys.exit(f'270_pruebas.sql: falta el marcador «-- {marca}» (o está repetido)')
    return sql


def _compacto(txt: str) -> str:
    """Sin líneas de comentario ni sangría (el texto para el conector es más corto). Las anclas de las mutaciones son
    de una sola línea, así que siguen encontrando su trozo."""
    return '\n'.join(l.strip() for l in txt.splitlines() if l.strip() and not l.strip().startswith('--'))


def armar() -> str:
    sql = _marcar(BATERIA.read_text(), '@@270@@', _sin_beg_com(MIG.read_text()))
    sql = _marcar(sql, '@@270R@@', FICHA_R)
    sql = _compacto(sql)
    if sql.count(FICHA_R) != 1:
        sys.exit('270_pruebas: la ficha del rollback no quedó una sola vez')
    return sql.replace(FICHA_R, _sin_beg_com(ROLLBACK.read_text()))


if __name__ == '__main__':
    sys.stdout.write(armar())
