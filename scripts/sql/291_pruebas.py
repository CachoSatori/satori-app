#!/usr/bin/env python3
"""
Arma scripts/sql/291_pruebas.sql («Consumo real por producto») para correrlo en STAGING con el conector: pega el cuerpo
de la 291 y el de su rollback en los marcadores. No conecta a nada: imprime el SQL. Todo termina en ROLLBACK.

  python3 scripts/sql/291_pruebas.py > /tmp/291.sql             # casos + mutaciones + P2 + rollback; «291-OK» o «291-FALLAN»
  python3 scripts/sql/291_pruebas.py --aplicada > /tmp/291.sql  # la 291 ya está en esa base: no la aplica ni corre el rollback
                                                                # (R1 se da por cumplido y lo dice)
"""
from __future__ import annotations
import re, sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(RAIZ / 'scripts/sql'))
from sql_compacto import compactar  # noqa: E402

MIG = RAIZ / 'supabase/migrations/291_inv_consumo_real.sql'
ROLLBACK = RAIZ / 'scripts/sql/291_rollback.sql'
BATERIA = RAIZ / 'scripts/sql/291_pruebas.sql'


def _sin_beg_com(txt: str) -> str:
    return '\n'.join(l for l in txt.splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


def _marcar(sql: str, marca: str, cuerpo: str) -> str:
    sql, n = re.subn(r'(?m)^ *-- ' + re.escape(marca) + r'.*$', lambda _: cuerpo, sql)
    if n != 1:
        sys.exit(f'291_pruebas.sql: falta el marcador «-- {marca}» (o está repetido)')
    return sql


def armar(aplicada: bool = False) -> str:
    sql = BATERIA.read_text()
    if aplicada:
        sql = _marcar(sql, '@@291@@', "do $ya$ begin if to_regprocedure('public.inv_consumo_real(text,text,date,date)') is null "
                                      "then raise exception '291: --aplicada pero la función no está'; end if; end $ya$;")
        sql = _marcar(sql, '@@291R@@', '')
        sql = sql.replace("select pg_temp.r('R1 rollback: inv_consumo_real ya no existe e inv_stock sigue',\n"
                          "  to_regprocedure('public.inv_consumo_real(text,text,date,date)') is null and "
                          "to_regprocedure('public.inv_stock(text,text,date)') is not null);",
                          "select pg_temp.r('R1 rollback: no corre (--aplicada)', true);")
    else:
        sql = _marcar(sql, '@@291@@', _sin_beg_com(MIG.read_text()))
        sql = _marcar(sql, '@@291R@@', _sin_beg_com(ROLLBACK.read_text()))
    return compactar(sql)


if __name__ == '__main__':
    sys.stdout.write(armar('--aplicada' in sys.argv[1:]))
