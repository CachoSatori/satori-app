#!/usr/bin/env python3
"""
Orden de candados de la 228 (menor 224-2) con sesiones de verdad. SOLO LOCAL (tres conexiones a la vez y datos
confirmados: la Management API de staging no lo da).

  PGHOST=… PGPORT=… PGUSER=… python3 scripts/sql/228_carrera.py <base-plantilla> [--mutar X | --mutar todas]

<base-plantilla>: Postgres 16 local armado con `HASTA=224 bash scripts/sql/local_armar_base.sh <base>` (CON la 224, SIN la
228). Cada corrida copia la plantilla a `<plantilla>_c228`, aplica la 228 (rota con --mutar), los datos de 224_carrera.py y
los de acá, y la tira al final. Nunca staging ni prod.

T3 tiene tomado inv-sync del local; las dos sesiones quedan esperando y T3 lo suelta (cola FIFO de Postgres).
  S1–S4 los de 224_carrera.py (reasignar / deshacer contra inv_linea_resolver), ahora con la 228: mismo resultado.
  S5 la 217 «pasar lo anterior» (llega primero) contra reasignar del artículo que ese pase deja inactivo: sin deadlock; el pase
     termina y reasignar frena con «no hay nada que pasar» (224-1). Con el orden viejo (fila del artículo antes de inv-sync):
     deadlock (40P01).
  S6 la 217 «pasar lo anterior» (llega primero) contra el DESHACER de una reasignación cuyo destino ese pase deja inactivo:
     sin deadlock; el pase termina y el deshacer frena («cambiaron después», fail closed de la 224). Orden viejo: deadlock.
  S7 (Grok 326) dos «Asociar igual» a la vez sobre la misma línea, artículo y aviso (T3 tiene el candado inv-asociar-igual:):
     queda UNA fila, uno dice «registrado» y el otro «ya_estaba». Con el candado después de la búsqueda: 2 filas.
"""
from __future__ import annotations
import importlib.util, subprocess, sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]


def _cargar(nombre: str, archivo: str):
    spec = importlib.util.spec_from_file_location(nombre, RAIZ / 'scripts/sql' / archivo)
    m = importlib.util.module_from_spec(spec)
    assert spec.loader
    spec.loader.exec_module(m)
    return m


c224 = _cargar('c224', '224_carrera.py')
p228 = _cargar('p228', '228_pruebas.py')
LOC, OWNER = c224.LOC, c224.OWNER
CED5, CED6, CED7 = '310100022809', '310100022810', '310100022811'
_LOCK_IGUAL = "  perform pg_advisory_xact_lock(hashtextextended('inv-asociar-igual:' || p_linea || '|' || p_producto, 228));\n"
_BUSCA_IGUAL = ("  if v_id is not null then\n    return jsonb_build_object('resultado', 'ya_estaba', 'id', v_id);\n  end if;\n")

# 224_carrera.py tiene sus mutaciones sobre la 224; acá, sobre la 228 (mismo texto que 228_pruebas.py)
MUTACIONES: dict[str, tuple[list[tuple[str, str]], set[str]]] = {
    'reasignar_orden_viejo': ([p228.MUT_ORDEN['reasignar_orden_viejo']], {'S5'}),
    'deshacer_orden_viejo': ([p228.MUT_ORDEN['deshacer_orden_viejo']], {'S6'}),
    'trigger_sin_sync': (p228.MUTACIONES['trigger_sin_sync'][0], {'S4'}),
    # el candado de «Asociar igual» después de la búsqueda: los dos buscan, no ven nada y los dos insertan
    'igual_candado_tarde': ([(_LOCK_IGUAL, ''), (_BUSCA_IGUAL, _BUSCA_IGUAL + _LOCK_IGUAL)], {'S7'}),
}

DATOS_228 = f"""
select pg_temp.prod(x) from unnest(array['X5', 'Y5', 'C6', 'D6']) x;
select pg_temp.regla('{CED5}', 'GAS5', 'X5'), pg_temp.regla('{CED6}', 'GAS6', 'C6');
select pg_temp.prod('IG');
select pg_temp.regla('{CED7}', 'IGU9', 'IG');
select pg_temp.fe(n, c, k) from (values (9, '{CED5}', 'GAS5'), (10, '{CED6}', 'GAS6'), (11, '{CED7}', 'IGU9')) v(n, c, k);
select public.inv_compras_sincronizar('{LOC}') is not null;
select public.inv_producto_reasignar({c224.pid_de('C6')}, {c224.pid_de('D6')}, true, 'previa 228', false) is not null;
select public.fe_emisor_gasto_confirmar('{LOC}', '{CED5}', 'limpieza', null) is not null;
select public.fe_emisor_gasto_confirmar('{LOC}', '{CED6}', 'limpieza', null) is not null;
"""


def decision(ced: str) -> str:
    return f"(select id from public.fe_emisor_gasto where vigente and location_id = '{LOC}' and cedula = '{ced}')"


def armar(plantilla: str, mutar: str | None) -> str:
    base = f'{plantilla}_c228'
    subprocess.run(['psql', '-X', '-q', '-d', 'postgres', '-c', f'drop database if exists {base} with (force)', '-c',
                    f'create database {base} template {plantilla}'], check=True, capture_output=True)
    mig = p228.migracion(None, MUTACIONES[mutar][0] if mutar else [])
    r = subprocess.run(['psql', '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-d', base],
                       input='begin;\n' + mig + c224.DATOS + DATOS_228 + 'commit;\n', capture_output=True, text=True)
    if r.returncode:
        sys.exit('no se pudo armar: ' + r.stderr[-1500:])
    return base


def sin_deadlock(*salidas: str) -> bool:
    return not any('deadlock' in s for s in salidas)


def correr(plantilla: str, mutar: str | None) -> dict[str, bool]:
    res: dict[str, bool] = {}
    base = armar(plantilla, mutar)
    q, pid = c224.q, c224.pid_de
    try:
        # S1–S4: los de la 224 (mismos datos, mismas expectativas)
        o1, o2, ok = c224.escenario(base, f"select public.inv_producto_reasignar({pid('A')}, {pid('B')}, true, 'carrera', false)::text;",
                                    c224.resolver('BOLSA', '310100022402', 'B', 6))
        fin = q(base, f"""select (select count(*) from public.inv_linea_producto where vigente and producto_id = {pid('A')})
                          || '|' || (select activo from public.inv_productos where id = {pid('A')})""")
        res['S1'] = ok and 'ERROR' not in o1 + o2 and fin == '0|false'
        print(f"{'✓' if res['S1'] else '✗'} S1 reasignar + resolver en una llave del origen: {fin}"
              + ('' if res['S1'] else f"\n   t1: {o1.strip()[:300]}\n   t2: {o2.strip()[:300]}"))
        rid = q(base, f"select id from public.inv_producto_reasignacion where origen_id = {pid('C')} and vigente")
        o1, o2, ok = c224.escenario(base, f"select public.inv_producto_reasignacion_deshacer('{rid}', 'carrera')::text;",
                                    c224.resolver('BOLSA2', '310100022402', 'D', 6))
        fin = q(base, f"""select (select activo from public.inv_productos where id = {pid('C')})
                          || '|' || (select vigente from public.inv_producto_reasignacion where id = '{rid}')""")
        res['S2'] = ok and 'ERROR' not in o1 + o2 and fin == 'true|false'
        print(f"{'✓' if res['S2'] else '✗'} S2 deshacer + resolver en una llave pasada: {fin}"
              + ('' if res['S2'] else f"\n   t1: {o1.strip()[:300]}\n   t2: {o2.strip()[:300]}"))
        o1, o2, ok = c224.escenario(base, f"select public.inv_producto_reasignar({pid('E')}, {pid('F')}, true, 'carrera', false)::text;",
                                    c224.resolver('NUEVA3', '310100022401', 'E', 1), t2_primero=True)
        fin = q(base, f"""select (select activo from public.inv_productos where id = {pid('E')})
                          || '|' || (select count(*) from public.inv_producto_reasignacion where origen_id = {pid('E')})""")
        res['S3'] = ok and 'probá de nuevo' in o1 and 'ERROR' not in o2 and fin == 'true|0'
        print(f"{'✓' if res['S3'] else '✗'} S3 regla nueva del origen antes del candado: reasignar frena (40001): {fin}"
              + ('' if res['S3'] else f"\n   t1: {o1.strip()[:300]}\n   t2: {o2.strip()[:300]}"))
        o1, o2, ok = c224.escenario(base, f"select public.inv_producto_reasignar({pid('G')}, {pid('H')}, true, 'carrera', false)::text;",
                                    c224.resolver('NUEVA4', '310100022401', 'G', 1))
        fin = q(base, f"""select (select activo from public.inv_productos where id = {pid('G')})
                          || '|' || (select count(*) from public.inv_linea_producto where vigente and producto_id = {pid('G')})""")
        res['S4'] = ok and 'ERROR' not in o1 and 'Elegí un producto activo de este local' in o2 and sin_deadlock(o1, o2) and fin == 'false|0'
        print(f"{'✓' if res['S4'] else '✗'} S4 resolver que eligió el origen: frena con el error de siempre: {fin}"
              + ('' if res['S4'] else f"\n   t1: {o1.strip()[:300]}\n   t2: {o2.strip()[:300]}"))
        # S5: la 217 (primero) contra reasignar del artículo que el pase deja inactivo
        o1, o2, ok = c224.escenario(base, f"select public.inv_producto_reasignar({pid('X5')}, {pid('Y5')}, true, 'carrera', false)::text;",
                                    f"select public.fe_emisor_gasto_pasar_anterior({decision(CED5)}, true)::text;", t2_primero=True)
        fin = q(base, f"""select (select activo from public.inv_productos where id = {pid('X5')})
                          || '|' || (select count(*) from public.inv_linea_producto where vigente and producto_id = {pid('X5')})
                          || '|' || (select count(*) from public.inv_producto_reasignacion where origen_id = {pid('X5')})
                          || '|' || (select count(*) from public.fe_emisor_gasto_pase where vigente and cedula = '{CED5}')""")
        res['S5'] = ok and sin_deadlock(o1, o2) and 'ERROR' not in o2 and 'no hay nada que pasar' in o1 and fin == 'false|0|0|1'
        print(f"{'✓' if res['S5'] else '✗'} S5 pase de la 217 + reasignar: sin deadlock, reasignar frena (224-1): {fin}"
              + ('' if res['S5'] else f"\n   t1: {o1.strip()[:300]}\n   t2: {o2.strip()[:300]}"))
        # S6: la 217 (primero) contra el deshacer de C6 → D6
        rid6 = q(base, f"select id from public.inv_producto_reasignacion where origen_id = {pid('C6')} and vigente")
        o1, o2, ok = c224.escenario(base, f"select public.inv_producto_reasignacion_deshacer('{rid6}', 'carrera')::text;",
                                    f"select public.fe_emisor_gasto_pasar_anterior({decision(CED6)}, true)::text;", t2_primero=True)
        fin = q(base, f"""select (select activo from public.inv_productos where id = {pid('D6')})
                          || '|' || (select vigente from public.inv_producto_reasignacion where id = '{rid6}')
                          || '|' || (select count(*) from public.fe_emisor_gasto_pase where vigente and cedula = '{CED6}')""")
        res['S6'] = ok and sin_deadlock(o1, o2) and 'ERROR' not in o2 and 'cambiaron después' in o1 and fin == 'false|true|1'
        print(f"{'✓' if res['S6'] else '✗'} S6 pase de la 217 + deshacer: sin deadlock, el deshacer frena (fail closed): {fin}"
              + ('' if res['S6'] else f"\n   t1: {o1.strip()[:300]}\n   t2: {o2.strip()[:300]}"))
        # S7: dos «Asociar igual» a la vez (misma línea, artículo y aviso); T3 tiene el candado de esa línea y artículo
        linea = q(base, f"select 'fe:' || clave || ':1' from public.fe_comprobantes where location_id = '{LOC}' and emisor_cedula = '{CED7}'")
        prod = q(base, f"select {pid('IG')}")
        igual = f"select public.inv_asociar_igual_registrar('{linea}', '{prod}', 'nombre')::text;"
        viejo = c224.SYNC_LOCK
        c224.SYNC_LOCK = f"select pg_advisory_xact_lock(hashtextextended('inv-asociar-igual:{linea}|{prod}', 228));"
        try:
            o1, o2, ok = c224.escenario(base, igual, igual)
        finally:
            c224.SYNC_LOCK = viejo
        fin = q(base, f"""select count(*) from public.inv_producto_contenido_bitacora
                          where tipo = 'asociar_igual' and fe_linea = '{linea}' and producto_id = '{prod}'""")
        resultados = sorted(x for x in ('registrado', 'ya_estaba') for o in (o1, o2) if f'"resultado": "{x}"' in o)
        res['S7'] = ok and 'ERROR' not in o1 + o2 and fin == '1' and resultados == ['registrado', 'ya_estaba']
        print(f"{'✓' if res['S7'] else '✗'} S7 dos «Asociar igual» a la vez: filas = {fin}, resultados = {resultados}"
              + ('' if res['S7'] else f"\n   t1: {o1.strip()[:300]}\n   t2: {o2.strip()[:300]}"))
    finally:
        subprocess.run(['psql', '-X', '-q', '-d', 'postgres', '-c', f'drop database if exists {base} with (force)'], capture_output=True)
    return res


if __name__ == '__main__':
    a = sys.argv[1:]
    if not a or a[0].startswith('-'):
        sys.exit(__doc__)
    if any(x in ' '.join(a) for x in ('yiczgdti', 'hwiatgic', 'supabase.co')):
        sys.exit('228_carrera: solo local')
    plantilla = a[0]
    mutar = a[a.index('--mutar') + 1] if '--mutar' in a else None
    if mutar is None:
        r = correr(plantilla, None)
        sys.exit(0 if r and all(r.values()) else 1)
    malas = 0
    for nombre in (list(MUTACIONES) if mutar == 'todas' else [mutar]):
        print(f'── mutación {nombre}')
        r = correr(plantilla, nombre)
        caen = {k for k, v in r.items() if not v}
        faltan = MUTACIONES[nombre][1] - caen
        print(f"{'✓' if not faltan else '✗'} {nombre}: caen {sorted(caen)}" + (f' · NO cayeron {sorted(faltan)}' if faltan else ''))
        malas += bool(faltan)
    sys.exit(1 if malas else 0)
