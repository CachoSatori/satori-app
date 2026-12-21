#!/usr/bin/env python3
"""
Arma scripts/sql/298_pruebas.sql («esquema de vínculos» (Recetario PR 6)) para correrlo en STAGING con el conector: pega el
cuerpo de la 298 y el de su rollback en los marcadores. No conecta a nada: imprime el SQL. Todo termina en ROLLBACK.

  python3 scripts/sql/298_pruebas.py > /tmp/298.sql      # casos + mutaciones + P2 + rollback; «298-OK» o «298-FALLAN»
  python3 scripts/sql/298_pruebas.py --ya-aplicada       # igual, para una base que ya tiene la 298 (no la reaplica)
"""
from __future__ import annotations
import re, sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/298_recetario_esquema_vinculos.sql'
ROLLBACK = RAIZ / 'scripts/sql/298_rollback.sql'
BATERIA = RAIZ / 'scripts/sql/298_pruebas.sql'


def _sin_beg_com(txt: str) -> str:
    return '\n'.join(l for l in txt.splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


def _marcar(sql: str, marca: str, cuerpo: str) -> str:
    sql, n = re.subn(r'(?m)^ *-- ' + re.escape(marca) + r'.*$', lambda _: cuerpo, sql)
    if n != 1:
        sys.exit(f'298_pruebas.sql: falta el marcador «-- {marca}» (o está repetido)')
    return sql


def _compacto(txt: str) -> str:
    """Sin líneas de comentario ni sangría (el texto para el conector es más corto). Las anclas de las mutaciones se
    compactan igual (por eso un ancla no empieza con espacios), así que siguen encontrando su trozo."""
    return '\n'.join(l.strip() for l in txt.splitlines() if l.strip() and not l.strip().startswith('--'))


def armar() -> str:
    """La 298 y la batería van compactadas; el rollback va TAL CUAL (R1 compara el md5 de las tres funciones que vuelve a
    poner con el de la 229 y la 292, y compactar cambiaría su cuerpo)."""
    ya = '--ya-aplicada' in sys.argv          # staging que YA tiene la 298: no la vuelve a correr (el resto igual)
    sql = _marcar(BATERIA.read_text(), '@@298@@', '' if ya else _sin_beg_com(MIG.read_text()))
    sql = _marcar(sql, '@@298R@@', '__ROLLBACK_298__')
    sql = _compacto(sql)
    if sql.count('__ROLLBACK_298__') != 1:
        sys.exit('298_pruebas.sql: el lugar del rollback se perdió al compactar')
    return sql.replace('__ROLLBACK_298__', _sin_beg_com(ROLLBACK.read_text()))


if __name__ == '__main__':
    sys.stdout.write(armar())
