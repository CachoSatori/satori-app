#!/usr/bin/env python3
"""
Arma la batería de la 326 (cortesías y comida del personal) para una base local, o para STAGING con el conector. No conecta a nada: imprime el SQL.
Usa la siembra y los casos de la 322 (scripts/sql/322_pruebas.sql) CON la 326 puesta: así también se prueba que, sin nada anotado, «Debió
gastarse» da lo mismo que antes. Después van los casos y las mutaciones de 326_pruebas.sql. Todo termina en ROLLBACK.

  python3 scripts/sql/326_pruebas.py > /tmp/326.sql             # base con la 309, la 312 y la 321
  python3 scripts/sql/326_pruebas.py --ya-322 > /tmp/326.sql    # base que ya tiene la 322
"""
from __future__ import annotations
import re, sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
leer = lambda p: (RAIZ / p).read_text()


def _sin_beg_com(txt: str) -> str:
    return '\n'.join(l for l in txt.splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


def _marcar(sql: str, marca: str, cuerpo: str) -> str:
    sql, n = re.subn(r'(?m)^ *-- ' + re.escape(marca) + r'.*$', lambda _: cuerpo, sql)
    if n != 1:
        sys.exit(f'falta el marcador «-- {marca}» (o está repetido)')
    return sql


def _entre(txt: str, desde: str, hasta: str) -> str:
    i, j = txt.index(desde), txt.index(hasta)
    return txt[i:j]


def armar() -> str:
    b322 = leer('scripts/sql/322_pruebas.sql')
    casos = _entre(b322, 'begin;', '-- ── M. Mutaciones')
    # la siembra trae una cortesía genérica sin detalle: con la 326, el total de cortesías de la 322 ya no sale completo (A14)
    a14 = "k->'comida'->>'incompleto' = 'false'"
    if casos.count(a14) != 1:
        sys.exit('322_pruebas.sql: cambió el caso A14')
    casos = casos.replace(a14, "k->'comida'->>'incompleto' = 'true'")
    arnes = _entre(b322, 'create function pg_temp.fn(p text)', 'select pg_temp.mutar(null, null')
    p2 = _entre(b322, 'insert into public.locations (id, name) values (\'p322p\'', 'do $p2$')
    p2 = p2[:p2.rindex('do $p2$')] if 'do $p2$' in p2 else p2
    v322 = '' if '--ya-322' in sys.argv else _sin_beg_com(leer('supabase/migrations/322_recetario_debio_gastarse.sql'))
    # la 326 va con sus comentarios y su sangría: edita la 322 por texto exacto
    casos = _marcar(casos, '@@322@@', v322 + '\n' + _sin_beg_com(leer('supabase/migrations/326_cortesias_y_personal.sql')))
    sql = leer('scripts/sql/326_pruebas.sql')
    for marca, cuerpo in (('@@CASOS-322@@', casos), ('@@ARNES-322@@', arnes), ('@@P2-322@@', p2), ('@@326R@@', _sin_beg_com(leer('scripts/sql/326_rollback.sql')))):
        sql = _marcar(sql, marca, cuerpo)
    return sql


if __name__ == '__main__':
    sys.stdout.write(armar())
