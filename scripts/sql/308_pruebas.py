#!/usr/bin/env python3
"""
Arma scripts/sql/308_pruebas.sql (proveedor «sin factura física») para correrlo en STAGING con el conector: pega el cuerpo de la
308 y el de su rollback en los marcadores. No conecta a nada: imprime el SQL. Todo termina en ROLLBACK.

  python3 scripts/sql/308_pruebas.py > /tmp/308.sql               # casos + mutaciones + P2 + vuelta atrás; «308-OK» o «308-FALLAN»
  python3 scripts/sql/308_pruebas.py --compacto > /tmp/308c.sql   # lo mismo, más corto para el conector (sql_compacto.py)
"""
from __future__ import annotations
import re, sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(RAIZ / 'scripts/sql'))
from sql_compacto import compactar  # noqa: E402

MIG = RAIZ / 'supabase/migrations/308_proveedor_sin_factura_fisica.sql'
ROLLBACK = RAIZ / 'scripts/sql/308_rollback.sql'
BATERIA = RAIZ / 'scripts/sql/308_pruebas.sql'
UNIR = RAIZ / 'scripts/sql/308_unir_proveedores.sql'


def _sin_beg_com(txt: str) -> str:
    return '\n'.join(l for l in txt.splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


def _marcar(sql: str, marca: str, cuerpo: str) -> str:
    sql, n = re.subn(r'(?m)^ *-- ' + re.escape(marca) + r'.*$', lambda _: cuerpo, sql)
    if n != 1:
        sys.exit(f'308_pruebas.sql: falta el marcador «-- {marca}» (o está repetido)')
    return sql


def armar(compacto: bool = False) -> str:
    mig = _sin_beg_com(MIG.read_text())
    if '$m308$' in mig:
        sys.exit('la 308 no puede contener $m308$ (se usa para meterla como texto)')
    # va una sola vez, como texto: se ejecuta al principio y otra vez después de la vuelta atrás (reaplicar)
    sql = _marcar(BATERIA.read_text(), '@@308@@', '$m308$\n' + (compactar(mig) if compacto else mig) + '\n$m308$')
    sql = _marcar(sql, '@@308R@@', _sin_beg_com(ROLLBACK.read_text()))
    sql = _marcar(sql, '@@UNIR@@', '$unirtxt$\n' + compactar(UNIR.read_text()) + '\n$unirtxt$')
    return compactar(sql) if compacto else sql


if __name__ == '__main__':
    sys.stdout.write(armar('--compacto' in sys.argv[1:]))
