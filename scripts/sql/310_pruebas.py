#!/usr/bin/env python3
"""
Arma scripts/sql/310_pruebas.sql («Qué pedir»): pega la 310, su rollback y los 22 casos de 310_casos.json en los marcadores. No
conecta a nada: imprime el SQL. Todo termina descartado. Nunca prod.

  python3 scripts/sql/310_pruebas.py > /tmp/310.sql && psql -X -d <base local> -f /tmp/310.sql      # «310-OK» o «310-FALLAN»

Base local: scripts/sql/local_armar_base.sh (con PGOPTIONS='-c satori.m244_sin_local=0'); si a `suppliers` le falta `cedula`
(la 231 no corre en local), agregarla antes: alter table suppliers add column cedula text.
"""
from __future__ import annotations
import json, re, sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]


def _sin_beg_com(p: Path) -> str:
    return '\n'.join(l for l in p.read_text().splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


def armar() -> str:
    sql = (RAIZ / 'scripts/sql/310_pruebas.sql').read_text()
    for marca, cuerpo in (('@@310@@', RAIZ / 'supabase/migrations/310_que_pedir.sql'), ('@@310R@@', RAIZ / 'scripts/sql/310_rollback.sql')):
        sql, n = re.subn(r'(?m)^-- ' + marca + r'$', lambda _: _sin_beg_com(cuerpo), sql)
        if n != 1:
            sys.exit(f'310_pruebas.sql: falta el marcador «-- {marca}» (o está repetido)')
    casos = json.loads((RAIZ / 'scripts/sql/310_casos.json').read_text())['casos']
    return sql.replace('@@CASOS@@::', "'" + json.dumps(casos, ensure_ascii=False).replace("'", "''") + "'::")


if __name__ == '__main__':
    sys.stdout.write(armar())
