#!/usr/bin/env python3
"""
Arma scripts/sql/293_pruebas.sql («esquema de vínculos» (Recetario PR 6)) para correrlo en STAGING con el conector: pega el
cuerpo de la 293 y el de su rollback en los marcadores. No conecta a nada: imprime el SQL. Todo termina en ROLLBACK.

  python3 scripts/sql/293_pruebas.py > /tmp/293.sql      # casos + mutaciones + P2 + rollback; «293-OK» o «293-FALLAN»
  python3 scripts/sql/293_pruebas.py --ya-aplicada       # igual, para una base que ya tiene la 293 (no la reaplica)
"""
from __future__ import annotations
import re, sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/293_recetario_esquema_vinculos.sql'
ROLLBACK = RAIZ / 'scripts/sql/293_rollback.sql'
BATERIA = RAIZ / 'scripts/sql/293_pruebas.sql'


def _sin_beg_com(txt: str) -> str:
    return '\n'.join(l for l in txt.splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


def _marcar(sql: str, marca: str, cuerpo: str) -> str:
    sql, n = re.subn(r'(?m)^ *-- ' + re.escape(marca) + r'.*$', lambda _: cuerpo, sql)
    if n != 1:
        sys.exit(f'293_pruebas.sql: falta el marcador «-- {marca}» (o está repetido)')
    return sql


def _compacto(txt: str) -> str:
    """Sin líneas de comentario ni sangría (el texto para el conector es más corto). Las anclas de las mutaciones se
    compactan igual (por eso un ancla no empieza con espacios), así que siguen encontrando su trozo."""
    return '\n'.join(l.strip() for l in txt.splitlines() if l.strip() and not l.strip().startswith('--'))


def armar() -> str:
    """La 293 y la batería van compactadas; el rollback va TAL CUAL (R1 compara el md5 de las tres funciones que vuelve a
    poner con el de la 229 y la 292, y compactar cambiaría su cuerpo)."""
    ya = '--ya-aplicada' in sys.argv          # staging que YA tiene la 293: no la vuelve a correr (el resto igual)
    sql = _marcar(BATERIA.read_text(), '@@293@@', '' if ya else _sin_beg_com(MIG.read_text()))
    sql = _marcar(sql, '@@293R@@', '__ROLLBACK_293__')
    sql = _compacto(sql)
    if sql.count('__ROLLBACK_293__') != 1:
        sys.exit('293_pruebas.sql: el lugar del rollback se perdió al compactar')
    return sql.replace('__ROLLBACK_293__', _sin_beg_com(ROLLBACK.read_text()))


if __name__ == '__main__':
    sys.stdout.write(armar())
