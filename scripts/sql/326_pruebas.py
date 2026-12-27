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


SABIDO = """create function pg_temp.sabido() returns boolean language plpgsql as $f$ begin      -- no hubo comida ningún día, y la genérica no gasta: no queda nada sin decir
  insert into public.inv_consumo_fuera_venta (id, location_id, area, dia, motivo, cantidad, unidad, anotada_en, momento, perfil_id)
  select gen_random_uuid(), 'p322a', 'cocina', pg_temp.h() - d, 'sin_comida', 0, 'nada', now(), now(), pg_temp.k('OW') from generate_series(0, 60) d;
  insert into public.pos_productos (local, codigo, nombre, familia, visto_desde, visto_hasta) values ('p322a', 'CORT', 'CORTESIA FICTICIA', 17, pg_temp.h() - 60, pg_temp.h()) on conflict do nothing;
  insert into public.inv_receta_lotes (id, location_id, tipo, hecho_por) values ('00000000-0000-4000-8326-0000000000aa', 'p322a', 'venta', pg_temp.k('OW'));
  insert into public.inv_receta_pos (location_id, pos_codigo, destino, vigente_desde, lote_id, creado_por) values ('p322a', 'CORT', 'no_gasta', pg_temp.h() - 60, '00000000-0000-4000-8326-0000000000aa', pg_temp.k('OW'));
  return true; end $f$;
"""


def armar() -> str:
    b322 = leer('scripts/sql/322_pruebas.sql')
    casos = _entre(b322, 'begin;', '-- ── M. Mutaciones')
    # la siembra trae una cortesía genérica sin detalle: con la 326, el total de cortesías de la 322 ya no sale completo (A14)
    a14 = "k->'comida'->>'incompleto' = 'false'"
    if casos.count(a14) != 1:
        sys.exit('322_pruebas.sql: cambió el caso A14')
    casos = casos.replace(a14, "k->'comida'->>'incompleto' = 'true'")
    # con la 326, la comida sin anotar y la genérica sin detalle también hacen «parcial»: donde la 322 espera un dato firme, se dice todo antes
    casos = casos.replace("select pg_temp.r('A00 ", SABIDO + "select pg_temp.r('A00 ", 1)
    for f in ('e03', 'e10'):
        viejo = f"pg_temp.sin_rastro('pg_temp.{f}()')"
        if casos.count(viejo) != 1:
            sys.exit(f'322_pruebas.sql: cambió el caso {f}')
        casos = casos.replace(viejo, f"pg_temp.sin_rastro('pg_temp.sabido() and pg_temp.{f}()')")
    a13 = re.search(r"(select pg_temp\.r\('A13 [^']*', )(.*?)\) from \(select pg_temp\.cp\('cocina'\)->'teorico' as t\) z;", casos)
    if not a13:
        sys.exit('322_pruebas.sql: cambió el caso A13')
    casos = casos.replace(a13.group(0), "create function pg_temp.a13() returns boolean language plpgsql as $f$ begin perform pg_temp.sabido(); return (select " + a13.group(2)
                          + " from (select pg_temp.cp('cocina')->'teorico' as t) z); end $f$;\n" + a13.group(1) + "pg_temp.sin_rastro('pg_temp.a13()'));")
    arnes = _entre(b322, 'create function pg_temp.fn(p text)', 'select pg_temp.mutar(null, null')
    p2 = _entre(b322, 'insert into public.locations (id, name) values (\'p322p\'', 'do $p2$')
    p2 = p2[:p2.rindex('do $p2$')] if 'do $p2$' in p2 else p2
    v322 = '' if '--ya-322' in sys.argv else _sin_beg_com(leer('supabase/migrations/322_recetario_debio_gastarse.sql'))
    # la 326 va con sus comentarios y su sangría: edita la 322 por texto exacto
    casos = _marcar(casos, '@@322@@', v322 + '\n' + _sin_beg_com(leer('supabase/migrations/326_cortesias_y_personal.sql')))
    sql = leer('scripts/sql/326_pruebas.sql')
    rb = leer('scripts/sql/326_rollback.sql')
    guarda = re.search(r'do \$antes326\$.*?end \$antes326\$;', rb, re.S).group(0)      # la guarda sola, para probar que frena
    for marca, cuerpo in (('@@GUARDA-R@@', 'create function pg_temp.guarda_r() returns text language sql as $gr$ select $gt$' + guarda + '$gt$ $gr$;'), ('@@CASOS-322@@', casos), ('@@ARNES-322@@', arnes), ('@@P2-322@@', p2), ('@@326R@@', _sin_beg_com(leer('scripts/sql/326_rollback.sql')))):
        sql = _marcar(sql, marca, cuerpo)
    return sql


if __name__ == '__main__':
    sys.stdout.write(armar())
