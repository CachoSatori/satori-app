#!/usr/bin/env python3
"""
Arma scripts/sql/271_pruebas.sql (el reintento devuelve las «descartadas»; reloj absurdo = ilegible) para correrlo en STAGING con el conector:
pega el cuerpo de la 271 y el de su rollback en los marcadores. No conecta a nada: imprime el SQL. Todo termina en ROLLBACK.

  python3 scripts/sql/271_pruebas.py > /tmp/271.sql      # casos + mutaciones + P2 + vuelta atrás; «271-OK» o «271-FALLAN»
"""
from __future__ import annotations
import re, sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/271_inv_conteo_reintento_descartadas.sql'
ROLLBACK = RAIZ / 'scripts/sql/271_rollback.sql'
BATERIA = RAIZ / 'scripts/sql/271_pruebas.sql'


def _sin_beg_com(txt: str) -> str:
    return '\n'.join(l for l in txt.splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


def _marcar(sql: str, marca: str, cuerpo: str) -> str:
    sql, n = re.subn(r'(?m)^ *-- ' + re.escape(marca) + r'.*$', lambda _: cuerpo, sql)
    if n != 1:
        sys.exit(f'271_pruebas.sql: falta el marcador «-- {marca}» (o está repetido)')
    return sql


def _compacto(txt: str) -> str:
    return '\n'.join(l.strip() for l in txt.splitlines() if l.strip() and not l.strip().startswith('--'))


def armar() -> str:
    # la 271 va TAL CUAL (sin compactar): sus comentarios dentro de las funciones cuentan para el md5 que guarda el rollback
    sql = _marcar(BATERIA.read_text(), '@@271@@', '@@MIG271@@')
    # del rollback, en la batería va solo su GUARDA (dentro de una función de prueba, como EXECUTE); los cuerpos de antes
    # se restauran desde la base (_orig271). Que el .sql traiga el texto exacto lo prueba supabase/migraciones271.test.ts.
    rb = _sin_beg_com(ROLLBACK.read_text())
    guarda = rb[rb.index('do $guarda271r$'):rb.index('end $guarda271r$;') + len('end $guarda271r$;')]
    sql = _marcar(sql, '@@271R@@', 'execute $rb$\n' + _compacto(guarda) + '\n$rb$;')
    mig = '\n'.join(l for l in _sin_beg_com(MIG.read_text()).splitlines() if not l.startswith('--'))
    return _compacto(sql).replace('@@MIG271@@', mig)


if __name__ == '__main__':
    sys.stdout.write(armar())
