#!/usr/bin/env python3
"""Arma la batería de la 339: las ayudas de 338_pruebas.sql + 339_pruebas.sql + el cuerpo de la 339 y de su rollback. No conecta a nada: imprime el SQL.
Uso: python3 scripts/sql/339_pruebas.py | psql -X -q -d <base local con los cuerpos de prod, hasta la 338, con la 323>
Con --muestras: deja en la salida (psql -At) las listas y los cierres que usa src/modules/inventario/conteo/tocaLogica.test.ts (muestras339.json)."""
import sys
from pathlib import Path

R = Path(__file__).resolve().parents[2]


def leer(ruta: str) -> str:
    return (R / ruta).read_text()


def cuerpo(ruta: str) -> str:
    return '\n'.join(l for l in leer(ruta).splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


def cambiar(s: str, de: str, a: str) -> str:
    if s.count(de) != 1:
        raise SystemExit(f'no está una sola vez: {de.strip()[:60]}')
    return s.replace(de, a)


# las ayudas (armar un local ficticio, mandar, pedir reconteo, ver el cierre) son las de la 338
ayudas = leer('scripts/sql/338_pruebas.sql')
ayudas = ayudas[ayudas.index('begin;\n'):ayudas.index('-- ── Sin filas: una secuencia entera')]
# la fecha de conteo: la de verdad desde t338.f en adelante (la 338 usaba cada día como fecha), y «hoy» se puede fijar con t339.hoy
ayudas = cambiar(ayudas, "select greatest(nullif(current_setting('t338.f', true), '')::date, p_dia) $x$;",
                 "select greatest(nullif(current_setting('t338.f', true), '')::date, p_dia - (extract(isodow from p_dia)::int - 1), date_trunc('month', p_dia)::date) $x$;\n"
                 "create or replace function public._inv_hoy_cr() returns date language sql stable set search_path = public, pg_temp as $x$\n"
                 "  select coalesce(nullif(current_setting('t339.hoy', true), '')::date, (now() at time zone 'America/Costa_Rica')::date) $x$;")
sql = ayudas + leer('scripts/sql/339_pruebas.sql')
if '--muestras' in sys.argv:
    sql = sql[:sql.index('do $c$ declare s text;')] + leer('scripts/sql/339_muestras.sql') + '\n-- @@339R@@\n\n-- @@339G@@\n'
mig = cuerpo('supabase/migrations/339_conteo_frecuencia_tablet.sql')
guarda = mig[mig.index('do $guarda339$'):mig.index('end $guarda339$;')] + 'end $guarda339$;'
for marca, texto in (('\n-- @@339@@\n', mig), ('\n-- @@339R@@\n', cuerpo('scripts/sql/339_rollback.sql')), ('\n-- @@339G@@\n', guarda)):
    sql = cambiar(sql, marca, '\n' + texto + '\n')
print(sql)
