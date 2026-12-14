#!/usr/bin/env python3
"""
Arma scripts/sql/267_pruebas.sql (un parcial nuevo fusiona con el vigente) para correrlo en STAGING con el conector:
pega el cuerpo de la 267 y el de su rollback en los marcadores. No conecta a nada: imprime el SQL. Todo termina en ROLLBACK.

  python3 scripts/sql/267_pruebas.py > /tmp/267.sql      # casos + mutaciones + P2 + vuelta atrás; «267-OK» o «267-FALLAN»
"""
from __future__ import annotations
import re, sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/267_inv_conteo_parcial_fusiona.sql'
ROLLBACK = RAIZ / 'scripts/sql/267_rollback.sql'
BATERIA = RAIZ / 'scripts/sql/267_pruebas.sql'


def _sin_beg_com(txt: str) -> str:
    return '\n'.join(l for l in txt.splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


def _marcar(sql: str, marca: str, cuerpo: str) -> str:
    sql, n = re.subn(r'(?m)^ *-- ' + re.escape(marca) + r'.*$', lambda _: cuerpo, sql)
    if n != 1:
        sys.exit(f'267_pruebas.sql: falta el marcador «-- {marca}» (o está repetido)')
    return sql


def _compacto(txt: str) -> str:
    return '\n'.join(l.strip() for l in txt.splitlines() if l.strip() and not l.strip().startswith('--'))


def armar() -> str:
    # la 267 va TAL CUAL (sin compactar): sus comentarios dentro de las funciones cuentan para el md5 que guarda el rollback
    sql = _marcar(BATERIA.read_text(), '@@267@@', '@@MIG267@@')
    # del rollback, en la batería va solo su GUARDA (dentro de una función de prueba, como EXECUTE); los cuerpos de antes
    # se restauran desde la base (_orig267). Que el .sql traiga el texto exacto lo prueba supabase/migraciones267.test.ts.
    rb = _sin_beg_com(ROLLBACK.read_text())
    guarda = rb[rb.index('do $guarda267r$'):rb.index('end $guarda267r$;') + len('end $guarda267r$;')]
    sql = _marcar(sql, '@@267R@@', 'execute $rb$\n' + _compacto(guarda) + '\n$rb$;')
    mig = '\n'.join(l for l in _sin_beg_com(MIG.read_text()).splitlines() if not l.startswith('--'))
    return _compacto(sql).replace('@@MIG267@@', mig)


if __name__ == '__main__':
    sys.stdout.write(armar())
