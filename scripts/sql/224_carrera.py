#!/usr/bin/env python3
"""
Carrera de la mig 224 contra inv_linea_resolver (hallazgo 323), con sesiones de verdad. SOLO LOCAL: necesita tres
conexiones a la vez y datos confirmados, cosa que la Management API de staging no da (una consulta por llamada).

  PGHOST=… PGPORT=… PGUSER=… python3 scripts/sql/224_carrera.py <base-plantilla> [--mutar X | --mutar todas]

<base-plantilla>: Postgres 16 local armado con `HASTA=222 bash scripts/sql/local_armar_base.sh <base>` (SIN la 224). Cada
escenario copia la plantilla a una base nueva `<plantilla>_c224` (createdb -T), aplica la 224 (rota con --mutar) y datos
ficticios, y la tira al final. Nunca staging ni prod.

Escenarios (T3 tiene tomado inv-sync del local para forzar el orden; después lo suelta):
  S1 reasignar A → B mientras un resolver cambia una regla de A (BOLSA → B, factor 6): terminan los dos, sin deadlock;
     A sin reglas vigentes e inactivo; BOLSA queda → B × 6 (el resolver va después) y CAJA → B × 1.
  S2 deshacer mientras un resolver cambia una regla pasada: terminan los dos; el deshacer vuelve exacto y el resolver
     queda encima.
  S3 un resolver crea una regla NUEVA del origen (otra llave) antes del candado: reasignar se para con 40001 y no toca nada.
  S4 el resolver eligió el ORIGEN y pasó su chequeo de «activo» antes de que reasignar confirme: el trigger de la 224 lo
     hace esperar (FOR SHARE contra el FOR UPDATE de reasignar) y, al ver el origen inactivo, frena con el error de siempre
     del resolver (22023); el origen queda inactivo y SIN reglas vigentes. Antes de la ronda 3 (sin trigger) se reproducía.
"""
from __future__ import annotations
import os, subprocess, sys, time
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
MIG = (RAIZ / 'supabase/migrations/224_inv_producto_reasignar.sql').read_text()
OWNER = '00000000-0000-4000-8224-0000000000b1'
LOC = 'prueba-224c'

MUTACIONES: dict[str, tuple[list[tuple[str, str]], set[str]]] = {
    # reasignar sin los candados de las llaves (el orden viejo: inv-sync primero) → deadlock en S1
    'sin_lock_reglas': ([("      perform pg_advisory_xact_lock(hashtextextended(v_k, 208));\n    end loop;\n    perform 1 from public.inv_productos p where p.id in (p_origen, p_destino)",
                          "      null;\n    end loop;\n    perform 1 from public.inv_productos p where p.id in (p_origen, p_destino)")], {'S1'}),
    # deshacer sin los candados de las llaves → deadlock en S2
    'deshacer_sin_lock_reglas': ([("    perform pg_advisory_xact_lock(hashtextextended(v_k, 208));\n  end loop;\n  perform 1 from public.inv_productos p where p.id in (g.origen_id, g.destino_id)",
                                   "    null;\n  end loop;\n  perform 1 from public.inv_productos p where p.id in (g.origen_id, g.destino_id)")], {'S2'}),
    # sin el trigger: el límite S4 vuelve a reproducirse (regla vigente en el origen inactivo)
    'sin_trigger': ([("create trigger trg_inv_regla_a_activo_ins before insert on public.inv_linea_producto\n  for each row when (new.vigente) execute function public._inv_regla_a_activo();\n", "")],
                    {'S4'}),
    # reasignar sin el FOR UPDATE de los artículos: el trigger no tiene con qué esperar (S4 se reproduce o hay deadlock)
    'sin_for_update': ([("    perform 1 from public.inv_productos p where p.id in (p_origen, p_destino) order by p.id for update;\n", "")], {'S4'}),
    # sin la relectura que frena si apareció una llave sin candado
    'sin_relectura': ([("  if p_aplicar and exists (select 1 from public.inv_linea_producto r\n", "  if false and exists (select 1 from public.inv_linea_producto r\n")], {'S3'}),
}

DATOS = f"""
insert into public.locations (id, name, is_active) values ('{LOC}', 'Local de prueba 224c', false) on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data) values ('{OWNER}', '{{"full_name":"Ficticio 224c"}}');
update public.profiles set role = 'owner', is_active = true where id = '{OWNER}';
update public.fe_ajustes set corte_historico = now() - interval '60 days';
create function pg_temp.prod(n text) returns uuid language sql as $$
  insert into public.inv_productos (location_id, nombre, unidad, area, categoria, cuenta_pl, creado_por, creado_rol)
  values ('{LOC}', 'Artículo de prueba 224c ' || n, 'ud', 'cocina', 'alimentos', 'alimentos', '{OWNER}', 'owner') returning id $$;
create function pg_temp.regla(ced text, cod text, prod text) returns void language sql as $$
  insert into public.inv_linea_producto (location_id, proveedor, llave, codigo_comercial, cabys, detalle_norm, unidad, producto_id, factor, creado_por, creado_rol)
  select '{LOC}', ced, public._inv_llave(cod, '2300000000000', 'x', 'unid'), cod, '2300000000000', null, 'unid', p.id, 1, '{OWNER}', 'owner'
    from public.inv_productos p where p.nombre = 'Artículo de prueba 224c ' || prod $$;
create function pg_temp.fe(n int, ced text, cod text) returns void language plpgsql as $$
declare i uuid;
begin
  insert into public.fe_comprobantes (location_id, clave, tipo, version_xml, consecutivo, fecha_emision, emisor_cedula, emisor_nombre, moneda,
                                      tipo_cambio, total_venta_neta, total_impuesto, total_comprobante, xml_path, xml_sha256, estado_parseo, fuente, recibido_en)
  values ('{LOC}', '506031226310100022400' || lpad(n::text, 20, '0') || '100000224', 'factura', '4.4', lpad(n::text, 20, '0'),
          now() - interval '10 days' + n * interval '1 hour', ced, 'Proveedor de prueba 224c', 'CRC', 1, 1000, 0, 1000,
          'prueba-224c/' || n || '.xml', md5('224c-' || n) || md5('224cb-' || n), 'ok', 'prueba-224c', now() - interval '10 days')
  returning id into i;
  insert into public.fe_lineas (comprobante_id, numero_linea, cabys, codigo_comercial, detalle, cantidad, unidad, unidad_comercial,
                                precio_unitario, monto_total, subtotal, impuesto_neto, total_linea)
  values (i, 1, '2300000000000', cod, 'Renglón de prueba 224c', 1, 'Unid', null, 1000, 1000, 1000, 0, 1000);
end $$;
select pg_temp.prod(x) from unnest(array['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']) x;
select pg_temp.regla('310100022401', 'CAJA', 'A'), pg_temp.regla('310100022402', 'BOLSA', 'A'),
       pg_temp.regla('310100022401', 'CAJA2', 'C'), pg_temp.regla('310100022402', 'BOLSA2', 'C'),
       pg_temp.regla('310100022401', 'CAJA3', 'E'), pg_temp.regla('310100022401', 'CAJA4', 'G');
select pg_temp.fe(n, c, k) from (values (1, '310100022401', 'CAJA'), (2, '310100022402', 'BOLSA'), (3, '310100022401', 'CAJA2'),
  (4, '310100022402', 'BOLSA2'), (5, '310100022401', 'CAJA3'), (6, '310100022401', 'NUEVA3'), (7, '310100022401', 'CAJA4'),
  (8, '310100022401', 'NUEVA4')) v(n, c, k);
select set_config('request.jwt.claims', '{{"sub":"{OWNER}","role":"authenticated"}}', false);
select public.inv_compras_sincronizar('{LOC}') is not null;
-- S2 parte de una reasignación C → D ya hecha
select public.inv_producto_reasignar((select id from public.inv_productos where nombre = 'Artículo de prueba 224c C'),
                                     (select id from public.inv_productos where nombre = 'Artículo de prueba 224c D'), true, 'previa', false) is not null;
"""


def p(base: str) -> list[str]:
    return ['psql', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=0', '-d', base]


def pid_de(n: str) -> str:
    return f"(select id from public.inv_productos where nombre = 'Artículo de prueba 224c {n}')"


CLAIMS = f"""select set_config('request.jwt.claims', '{{"sub":"{OWNER}","role":"authenticated"}}', true);"""
SYNC_LOCK = f"select pg_advisory_xact_lock(hashtextextended('inv-sync:{LOC}', 208));"


def resolver(cod: str, ced: str, prod: str, factor: int) -> str:
    return (f"select public.inv_linea_resolver('{LOC}', '{ced}', '{cod}', '2300000000000', 'x', 'Unid', 'producto', {pid_de(prod)}, "
            f"{factor}, null)::text;")


class Sesion:
    def __init__(self, base: str, nombre: str):
        self.nombre = nombre
        self.p = subprocess.Popen(p(base) + ['-f', '-'], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                  text=True, env={**os.environ, 'PGAPPNAME': f'c224_{nombre}'})

    def manda(self, sql: str) -> None:
        assert self.p.stdin
        self.p.stdin.write(sql + '\n')
        self.p.stdin.flush()

    def fin(self) -> str:
        out, _ = self.p.communicate(timeout=60)
        return out


def esperando(base: str, nombre: str, segundos: float = 10) -> bool:
    t = time.time()
    while time.time() - t < segundos:
        r = subprocess.run(p(base) + ['-c', f"select count(*) from pg_stat_activity where application_name = 'c224_{nombre}' "
                                            "and wait_event_type = 'Lock'"], capture_output=True, text=True)
        if r.stdout.strip() == '1':
            return True
        time.sleep(0.1)
    return False


def q(base: str, sql: str) -> str:
    return subprocess.run(p(base) + ['-c', sql], capture_output=True, text=True).stdout.strip()


def armar(plantilla: str, mutar: str | None) -> str:
    base = f'{plantilla}_c224'
    subprocess.run(['psql', '-X', '-q', '-d', 'postgres', '-c', f'drop database if exists {base}', '-c',
                    f'create database {base} template {plantilla}'], check=True, capture_output=True)
    mig = MIG
    for viejo, nuevo in (MUTACIONES[mutar][0] if mutar else []):
        assert mig.count(viejo) == 1, f'mutación {mutar}: calza {mig.count(viejo)}'
        mig = mig.replace(viejo, nuevo)
    r = subprocess.run(['psql', '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-d', base], input='begin;\n' + mig + DATOS + 'commit;\n',
                       capture_output=True, text=True)
    if r.returncode:
        sys.exit('no se pudo armar: ' + r.stderr[-1500:])
    return base


def escenario(base: str, t1_sql: str, t2_sql: str, t2_primero: bool = False) -> tuple[str, str, bool]:
    t3 = Sesion(base, 't3'); t3.manda('begin;'); t3.manda(SYNC_LOCK); time.sleep(0.3)
    primero, segundo = ('t2', 't1') if t2_primero else ('t1', 't2')
    s = {}
    for n in (primero, segundo):
        s[n] = Sesion(base, n)
        s[n].manda('begin;'); s[n].manda(CLAIMS); s[n].manda(t1_sql if n == 't1' else t2_sql); s[n].manda('commit;')
        if not esperando(base, n):
            return 'no llegó a esperar', '', False
    t3.manda('commit;'); t3.fin()
    return s['t1'].fin(), s['t2'].fin(), True


def correr(plantilla: str, mutar: str | None) -> dict[str, bool]:
    res: dict[str, bool] = {}
    base = armar(plantilla, mutar)
    try:
        # S1
        o1, o2, ok = escenario(base, f"select public.inv_producto_reasignar({pid_de('A')}, {pid_de('B')}, true, 'carrera', false)::text;",
                               resolver('BOLSA', '310100022402', 'B', 6))
        fin = q(base, f"""select (select count(*) from public.inv_linea_producto where vigente and producto_id = {pid_de('A')})
                          || '|' || (select activo from public.inv_productos where id = {pid_de('A')})
                          || '|' || (select string_agg(codigo_comercial || '→' || (select right(nombre, 1) from public.inv_productos x where x.id = r.producto_id)
                                                       || '×' || factor::int, ',' order by codigo_comercial)
                                       from public.inv_linea_producto r where r.vigente and r.codigo_comercial in ('CAJA', 'BOLSA'))""")
        res['S1'] = ok and 'ERROR' not in o1 + o2 and fin == '0|false|BOLSA→B×6,CAJA→B×1'
        print(f"{'✓' if res['S1'] else '✗'} S1 reasignar + resolver en una llave del origen: {fin}"
              + ('' if res['S1'] else f"\n   t1: {o1.strip()[:300]}\n   t2: {o2.strip()[:300]}"))
        # S2
        rid = q(base, f"select id from public.inv_producto_reasignacion where origen_id = {pid_de('C')} and vigente")
        o1, o2, ok = escenario(base, f"select public.inv_producto_reasignacion_deshacer('{rid}', 'carrera')::text;",
                               resolver('BOLSA2', '310100022402', 'D', 6))
        fin = q(base, f"""select (select activo from public.inv_productos where id = {pid_de('C')})
                          || '|' || (select string_agg(codigo_comercial || '→' || (select right(nombre, 1) from public.inv_productos x where x.id = r.producto_id)
                                                       || '×' || factor::int, ',' order by codigo_comercial)
                                       from public.inv_linea_producto r where r.vigente and r.codigo_comercial in ('CAJA2', 'BOLSA2'))
                          || '|' || (select vigente from public.inv_producto_reasignacion where id = '{rid}')""")
        res['S2'] = ok and 'ERROR' not in o1 + o2 and fin == 'true|BOLSA2→D×6,CAJA2→C×1|false'
        print(f"{'✓' if res['S2'] else '✗'} S2 deshacer + resolver en una llave pasada: {fin}"
              + ('' if res['S2'] else f"\n   t1: {o1.strip()[:300]}\n   t2: {o2.strip()[:300]}"))
        # S3
        o1, o2, ok = escenario(base, f"select public.inv_producto_reasignar({pid_de('E')}, {pid_de('F')}, true, 'carrera', false)::text;",
                               resolver('NUEVA3', '310100022401', 'E', 1), t2_primero=True)
        fin = q(base, f"""select (select activo from public.inv_productos where id = {pid_de('E')})
                          || '|' || (select count(*) from public.inv_linea_producto where vigente and producto_id = {pid_de('E')})
                          || '|' || (select count(*) from public.inv_producto_reasignacion where origen_id = {pid_de('E')})""")
        res['S3'] = ok and 'ERROR' in o1 and 'probá de nuevo' in o1 and 'ERROR' not in o2 and fin == 'true|2|0'
        print(f"{'✓' if res['S3'] else '✗'} S3 regla nueva del origen antes del candado: reasignar frena (40001): {fin}"
              + ('' if res['S3'] else f"\n   t1: {o1.strip()[:300]}\n   t2: {o2.strip()[:300]}"))
        # S4 (informativo)
        o1, o2, ok = escenario(base, f"select public.inv_producto_reasignar({pid_de('G')}, {pid_de('H')}, true, 'carrera', false)::text;",
                               resolver('NUEVA4', '310100022401', 'G', 1))
        fin = q(base, f"""select (select activo from public.inv_productos where id = {pid_de('G')})
                          || '|' || (select count(*) from public.inv_linea_producto where vigente and producto_id = {pid_de('G')})""")
        res['S4'] = ok and 'ERROR' not in o1 and 'Elegí un producto activo de este local' in o2 and fin == 'false|0'
        print(f"{'✓' if res['S4'] else '✗'} S4 resolver que eligió el origen antes del candado: frena con el error de siempre; "
              f"activo|reglas vigentes del origen = {fin}"
              + ('' if res['S4'] else f"\n   t1: {o1.strip()[:300]}\n   t2: {o2.strip()[:300]}"))
    finally:
        subprocess.run(['psql', '-X', '-q', '-d', 'postgres', '-c', f'drop database if exists {base} with (force)'], capture_output=True)
    return res


if __name__ == '__main__':
    a = sys.argv[1:]
    if not a or a[0].startswith('-'):
        sys.exit(__doc__)
    if any(x in ' '.join(a) for x in ('yiczgdti', 'hwiatgic', 'supabase.co')):
        sys.exit('224_carrera: solo local')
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
