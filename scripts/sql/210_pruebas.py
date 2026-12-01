#!/usr/bin/env python3
"""
Arma scripts/sql/210_pruebas.sql (rendimiento de inv_compras_sincronizar): llena el marcador ESCENARIO (el mismo antes y después),
el de MIGRACION (la 210 como texto) y el de ROLLBACK (su vuelta atrás sin begin/commit). Sale UN bloque DO que termina con
`raise exception` cuyo texto es el JSON {"ok", "fallas", "ms_antes", "ms_despues", …}: el error deshace TODO.

  python3 scripts/sql/210_pruebas.py                 # imprime el SQL (para el conector o el SQL Editor de STAGING)
  python3 scripts/sql/210_pruebas.py --psql "<conn>" # lo corre con psql y muestra el JSON
  python3 scripts/sql/210_pruebas.py --medir         # versión corta para el conector de STAGING: misma semilla, solo
                                                     # e1–e3 antes y después + huella (sin los casos 05/06)

Necesita la 208 y la 209 y NO la 210. Staging (ref hwiatgic…) o local. Nunca contra PROD (ref yiczgdti…).
"""
from __future__ import annotations
import re, subprocess, sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from sql_compacto import compactar  # noqa: E402

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/210_inv_costos_rendimiento.sql'
ROLLBACK = RAIZ / 'scripts/sql/210_rollback.sql'
BATERIA = RAIZ / 'scripts/sql/210_pruebas.sql'

ESCENARIO = r'''
    declare
      t0 timestamptz; j jsonb := '{}'; ms jsonb := '{}'; x jsonb;
      v_prod text := 'Producto ficticio 210-';
    begin
      t0 := clock_timestamp(); x := public.inv_compras_sincronizar(null);   -- los dos locales
      ms := ms || jsonb_build_object('e1', round(extract(epoch from clock_timestamp() - t0) * 1000)); j := j || jsonb_build_object('e1', x);
      t0 := clock_timestamp(); x := public.inv_compras_sincronizar('santa-teresa');
      ms := ms || jsonb_build_object('e2', round(extract(epoch from clock_timestamp() - t0) * 1000)); j := j || jsonb_build_object('e2', x);
      t0 := clock_timestamp();
      x := public.inv_linea_resolver('santa-teresa', '3101999001', 'P40', '1234567890123', 'Artículo ficticio 1', 'Unid', 'producto',
             (select p.id from public.inv_productos p where p.location_id = 'santa-teresa' and p.nombre = v_prod || '38'), 1, null);
      ms := ms || jsonb_build_object('e3', round(extract(epoch from clock_timestamp() - t0) * 1000)); j := j || jsonb_build_object('e3', x);
      t0 := clock_timestamp();
      x := public.inv_linea_resolver('santa-teresa', '3101999001', 'P01', '1234567890123', 'Artículo ficticio 1', 'Unid', 'producto',
             (select p.id from public.inv_productos p where p.location_id = 'santa-teresa' and p.nombre = v_prod || '02'), 2, null);
      ms := ms || jsonb_build_object('e4', round(extract(epoch from clock_timestamp() - t0) * 1000)); j := j || jsonb_build_object('e4', x);
      t0 := clock_timestamp();
      x := public.inv_linea_resolver('santa-teresa', '3101999001', 'P02', '1234567890123', 'Artículo ficticio 1', 'Unid', 'cuenta',
             null, null, v_cuenta);
      ms := ms || jsonb_build_object('e5', round(extract(epoch from clock_timestamp() - t0) * 1000)); j := j || jsonb_build_object('e5', x);
      insert into public.fe_respuestas (clave, mensaje, fuente, huella)
      values ('Z210' || lpad('3', 46, '0'), 'rechazado', 'prueba-210', md5('r210') || md5('r210b'));
      t0 := clock_timestamp(); x := public.inv_compras_sincronizar('santa-teresa');
      ms := ms || jsonb_build_object('e6', round(extract(epoch from clock_timestamp() - t0) * 1000)); j := j || jsonb_build_object('e6', x);
      delete from public.fe_respuestas where clave = 'Z210' || lpad('3', 46, '0');
      t0 := clock_timestamp(); x := public.inv_compras_sincronizar('santa-teresa');
      ms := ms || jsonb_build_object('e7', round(extract(epoch from clock_timestamp() - t0) * 1000)); j := j || jsonb_build_object('e7', x);
      t0 := clock_timestamp();
      x := public.inv_linea_resolver('santa-teresa', '3101999001', 'P40', '1234567890123', 'Artículo ficticio 1', 'Unid', 'producto',
             (select p.id from public.inv_productos p where p.location_id = 'santa-teresa' and p.nombre = v_prod || '38'), 1, null);
      ms := ms || jsonb_build_object('e8', round(extract(epoch from clock_timestamp() - t0) * 1000)); j := j || jsonb_build_object('e8', x);
      t0 := clock_timestamp();
      x := public.inv_linea_resolver('prueba-210b', '3101999002', 'B04', '1234567890123', 'x', 'Unid', 'producto',
             (select p.id from public.inv_productos p where p.location_id = 'prueba-210b' and p.nombre = v_prod || 'B39'), 6, null);
      ms := ms || jsonb_build_object('e9', round(extract(epoch from clock_timestamp() - t0) * 1000)); j := j || jsonb_build_object('e9', x);
      -- avisos de precio (inv_avisos_precio), por rol y local; sin_ids saca los uuid (cambian en cada corrida)
      t0 := clock_timestamp(); x := public.inv_avisos_precio(null, 8);
      ms := ms || jsonb_build_object('a1', round(extract(epoch from clock_timestamp() - t0) * 1000)); j := j || jsonb_build_object('a1', pg_temp._sin_ids(x));
      j := j || jsonb_build_object('a2', pg_temp._sin_ids(public.inv_avisos_precio('santa-teresa', 8)), 'a3', pg_temp._sin_ids(public.inv_avisos_precio('prueba-210b', 5)));
      perform set_config('request.jwt.claims', json_build_object('sub', v_mgr_b, 'role', 'authenticated')::text, true);
      j := j || jsonb_build_object('a4', pg_temp._sin_ids(public.inv_avisos_precio(null, 8)));
      begin
        x := public.inv_avisos_precio('santa-teresa', 8); j := j || jsonb_build_object('a5', pg_temp._sin_ids(x));
      exception when others then j := j || jsonb_build_object('a5', sqlstate);
      end;
      perform set_config('request.jwt.claims', json_build_object('sub', v_mgr_a, 'role', 'authenticated')::text, true);
      j := j || jsonb_build_object('a6', pg_temp._sin_ids(public.inv_avisos_precio(null, 8)));
      begin
        x := public.inv_avisos_precio('prueba-210b', 8); j := j || jsonb_build_object('a7', pg_temp._sin_ids(x));
      exception when others then j := j || jsonb_build_object('a7', sqlstate);
      end;
      perform set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
      v_esc := jsonb_build_object('resp', j, 'ms', ms,
        'huella', (select md5(string_agg(t, E'\n' order by t)) from (
           select concat_ws('|', m.origen_linea, m.tipo, p.nombre, m.cantidad, m.costo_unitario, m.impuesto_unitario, m.moneda,
                            m.tipo_cambio, m.fecha, m.estado, m.motivo_estado, m.proveedor, m.proveedor_nombre, m.origen,
                            m.fe_numero_linea, m.factor_usado, m.cantidad_original, m.unidad_original, m.costo_crc,
                            (m.creado_por = v_owner), (m.estado_por is null),
                            regexp_replace(m.idem_key, ':r[0-9a-f-]+$', ''), rg.proveedor, rg.llave, rg.factor, rg.vigente) as t
             from public.inv_movimientos m join public.inv_productos p on p.id = m.producto_id
             left join public.inv_linea_producto rg on rg.id = m.regla_id
            where m.location_id in ('santa-teresa', 'prueba-210b')) z),
        'movs', (select jsonb_object_agg(e, n) from (select m.estado || coalesce(':' || m.motivo_estado, '') as e, count(*) as n
                   from public.inv_movimientos m where m.location_id in ('santa-teresa', 'prueba-210b') group by 1) y));
    end;
'''


def armar() -> str:
    s = BATERIA.read_text()
    mig = MIG.read_text()
    rb = ROLLBACK.read_text()
    rb = re.sub(r'^begin;\n', '', rb, flags=re.M)
    rb = re.sub(r'^commit;\n', '', rb, flags=re.M)
    for tag in ('$mig210$', '$rb210$'):
        assert tag not in mig and tag not in rb
    s = s.replace('@@ESCENARIO@@', ESCENARIO.strip('\n'))
    s = s.replace('@@MIGRACION@@', '$mig210$' + mig + '$mig210$')
    s = s.replace('@@ROLLBACK@@', '$rb210$' + rb + '$rb210$')
    assert '@@' not in s
    return s


def medir() -> str:
    """Corta: e1–e3 (sincronizar inicial, de nuevo y resolver con 33 reglas del proveedor) + avisos (a1–a7) antes y después."""
    s = armar()
    corte = s.index("      t0 := clock_timestamp();\n      x := public.inv_linea_resolver('santa-teresa', '3101999001', 'P01'")
    fin = s.index("      -- avisos de precio (inv_avisos_precio), por rol y local")
    s = s.replace(s[corte:fin], '')
    a = s.index('  -- 05: la guarda frena una segunda corrida')
    b = s.index('  -- ── DESPUÉS')
    s = s[:a] + s[b:]
    a = s.index('  -- 06: vuelta atrás')
    b = s.index("  raise exception '%', jsonb_build_object('ok'")
    s = s[:a] + s[b:]
    s = s.replace("and (v_despues #>> '{resp,e4,reemplazados}')::int > 0", '')
    s = s.replace("and (v_despues #>> '{resp,e7,revividos}')::int > 0", '')
    s = s.replace("and v_despues #>> '{resp,e5,resultado}' = 'cuenta' and v_despues #>> '{resp,e8,resultado}' = 'ya_estaba'", '')
    return compactar(s)  # R37: no toca lo de adentro de los cuerpos dollar-quoted


if __name__ == '__main__':
    sql = medir() if '--medir' in sys.argv else armar()
    if len(sys.argv) > 2 and sys.argv[1] == '--psql':
        if 'yiczgdti' in sys.argv[2]:
            sys.exit('210_pruebas: nunca contra PROD')
        r = subprocess.run(['psql', sys.argv[2], '-v', 'ON_ERROR_STOP=1', '-q'], input=sql, text=True, capture_output=True)
        print(r.stderr or r.stdout)
    else:
        print(sql)
