#!/usr/bin/env python3
"""
Arma scripts/sql/309_pruebas.sql (Recetario PR 9, costo por plato) para correrlo en STAGING con el conector: pega el
cuerpo de la 309 y el de su rollback en los marcadores. No conecta a nada: imprime el SQL. Todo termina en ROLLBACK.

  python3 scripts/sql/309_pruebas.py > /tmp/309.sql      # casos + mutaciones + P2 + rollback; «309-OK» o «309-FALLAN»
  python3 scripts/sql/309_pruebas.py --ya-aplicada       # igual, para una base que ya tiene la 309 (no la reaplica)
"""
from __future__ import annotations
import re, sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/309_recetario_costo_por_plato.sql'
ROLLBACK = RAIZ / 'scripts/sql/309_rollback.sql'
BATERIA = RAIZ / 'scripts/sql/309_pruebas.sql'


def _sin_beg_com(txt: str) -> str:
    return '\n'.join(l for l in txt.splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


def _marcar(sql: str, marca: str, cuerpo: str) -> str:
    sql, n = re.subn(r'(?m)^ *-- ' + re.escape(marca) + r'.*$', lambda _: cuerpo, sql)
    if n != 1:
        sys.exit(f'309_pruebas.sql: falta el marcador «-- {marca}» (o está repetido)')
    return sql


def _compacto(txt: str) -> str:
    """Sin líneas de comentario ni sangría (el texto para el conector es más corto). Las anclas de las mutaciones se
    compactan igual (por eso un ancla no empieza con espacios), así que siguen encontrando su trozo."""
    return '\n'.join(l.strip() for l in txt.splitlines() if l.strip() and not l.strip().startswith('--'))


def armar() -> str:
    ya = '--ya-aplicada' in sys.argv          # base que YA tiene la 309: no la vuelve a correr (el resto igual)
    sql = _marcar(BATERIA.read_text(), '@@309@@', '' if ya else _sin_beg_com(MIG.read_text()))
    return _compacto(_marcar(sql, '@@309R@@', _sin_beg_com(ROLLBACK.read_text())))


if __name__ == '__main__':
    sys.stdout.write(armar())
