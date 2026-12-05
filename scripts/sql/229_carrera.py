#!/usr/bin/env python3
"""
Carrera de la mig 229 (ítem 42) con sesiones de verdad: el lote y su deshacer contra la fusión (inv_producto_reasignar de la
228) y contra la 217 (pasar lo anterior a gasto y revertirlo). SOLO LOCAL: necesita tres conexiones a la vez y datos
confirmados (la Management API de staging da una consulta por llamada).

  PGHOST=… PGPORT=… PGUSER=… python3 scripts/sql/229_carrera.py <base-plantilla> [--mutar X | --mutar todas]

<base-plantilla>: Postgres 16 local CON la 224 y la 228 (#462) y SIN la 229 (`HASTA=224 … local_armar_base.sh <base>` + la
228). Cada escenario copia la plantilla a `<plantilla>_c229` (createdb -T), aplica la 229 (rota con --mutar) y datos
ficticios confirmados, y la tira al final. Nunca staging ni prod.

Orden común (228, alineado con la 217): llave «inv-regla:» → «inv-sync:<local>» → filas de artículos. En cada escenario T3
retiene inv-sync; B (la otra función) entra primero a la cola y A (el lote o su deshacer) después; T3 suelta. Con el orden
común A espera inv-sync SIN tener filas y no hay deadlock. Con el orden invertido (filas antes de inv-sync), A tiene la fila
que B va a escribir y B tiene inv-sync que A espera → deadlock (40P01). Cada sesión: begin … rollback.
  S1 lote [X → D, Y → O] contra la fusión O → D.
  S2 deshacer de un lote que creó N contra la fusión X → N.
  S3 lote hacia Q contra el REVERTIR de un pase de la 217 que dejó Q inactivo (la 217 reactiva Q con inv-sync tomado; al
     soltar, Q vuelve a inactivo y el lote frena con «Elegí un producto activo»: lo esperado, no un deadlock).
  S4 deshacer de un lote que creó N (línea del emisor E2) contra el PASAR lo anterior de la 217 de E2 (desactiva N).
  S5 (Grok 350) la fusión O → D confirma 1,5 s después de tomar la fila de O; mientras, «Activar» O (inv_producto_activo):
     tiene que esperar la fila y frenar (22023 «se pasó a otro»); O queda inactivo. Sin el FOR UPDATE, el chequeo no ve el
     pase (todavía sin confirmar), el UPDATE espera y después reactiva O con el pase vigente.
  S6 (Grok 351, en transacciones confirmadas de verdad: el reloj corre) lote que crea N6 → deshacer → «Activar» N6 →
     «Desactivar» N6 → re-aceptar con el nombre de N6: choca («Ya hay un producto»), N6 sigue inactivo.
  S7 (control de S6, confirmado de verdad) lote que crea N7 → deshacer → re-aceptar: SÍ lo reactiva (mismo id).
  S8 (DOS lotes, confirmado de verdad) lote 1 crea N8 → deshacer → lote 2 lo reactiva → deshacer → lote 3: SÍ lo reactiva
     (mira el lote deshecho MÁS NUEVO, que lo tiene en productos_reactivados).
"""
from __future__ import annotations
import os, subprocess, sys, time
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
MIG = (RAIZ / 'supabase/migrations/229_inv_catalogo_editar_lote.sql').read_text()
OWNER = '00000000-0000-4000-8229-0000000000c9'
LOC = 'prueba-229c'
O = '00000000-0000-4000-8229-0000000000a1'   # id menor
D = '00000000-0000-4000-8229-0000000000a2'
XA = '00000000-0000-4000-8229-0000000000a3'
JWT = f"select set_config('request.jwt.claims', '{{\"sub\":\"{OWNER}\",\"role\":\"authenticated\"}}', false);"

MUTACIONES: dict[str, tuple[list[tuple[str, str]], set[str]]] = {
    # el lote con el orden invertido (filas de los destinos ANTES de inv-sync) → deadlock con la fusión y con la 217
    'lote_orden_invertido': ([("  perform pg_advisory_xact_lock(hashtextextended('inv-sync:' || p_local, 208));\n  perform 1 from public.inv_productos x\n   where x.id in (select (e ->> 'producto_id')::uuid from jsonb_array_elements(p_items) e where e ->> 'destino' = 'producto')\n   order by x.id for share;\n",
                               "  perform 1 from public.inv_productos x\n   where x.id in (select (e ->> 'producto_id')::uuid from jsonb_array_elements(p_items) e where e ->> 'destino' = 'producto')\n   order by x.id for share;\n  perform pg_advisory_xact_lock(hashtextextended('inv-sync:' || p_local, 208));\n")],
                             {'S1', 'S3'}),
    # el deshacer con el orden invertido (el de la ronda 1: filas ANTES de inv-sync) → deadlock con la fusión y con la 217
    'deshacer_orden_invertido': ([("  perform pg_advisory_xact_lock(hashtextextended('inv-sync:' || g.location_id, 208));\n  -- los artículos que el lote creó",
                                   "  -- los artículos que el lote creó"),
                                  ("   order by p.id for update;\n  select * into g from public.inv_lote x where x.id = p_id for update;",
                                   "   order by p.id for update;\n  perform pg_advisory_xact_lock(hashtextextended('inv-sync:' || g.location_id, 208));\n  select * into g from public.inv_lote x where x.id = p_id for update;")],
                                 {'S2', 'S4'}),
    # Grok 350: inv_producto_activo sin tomar la fila antes de mirar el pase → reactiva un fusionado en carrera
    'activo_sin_for_update': ([("  perform 1 from public.inv_productos p where p.id = p_id for update;\n", "")], {'S5'}),
    # Grok 351: sin «la última baja es el deshacer» (actualizado_en = deshecho_en)
    # y si se compara con el reloj de pared (clock_timestamp) en vez de la transacción, el control S7 cae
    'reactiva_reloj_de_pared': ([("                         where u.deshecho_en = v_p.actualizado_en\n", "                         where u.deshecho_en = clock_timestamp()\n")], {'S7'}),
    # S8: mirar el lote deshecho más VIEJO, o solo productos_creados, bloquea el re-aceptar legítimo
    'v1_orden_asc': ([("                                        order by g.deshecho_en desc, g.id desc limit 1) u\n",
                       "                                        order by g.deshecho_en asc, g.id asc limit 1) u\n")], {'S8'}),
    'v2_sin_reactivados': ([("                                          and v_p.id = any (g.productos_creados || g.productos_reactivados)\n",
                             "                                          and v_p.id = any (g.productos_creados)\n")], {'S8'}),
    'reactiva_sin_ultima_baja': ([("                         where u.deshecho_en = v_p.actualizado_en\n", "                         where true\n")], {'S6'}),
}

E1 = '310100022991'   # emisor de la regla vieja de O
E2 = '310100022992'   # emisor de las líneas del lote
E3 = '310100022993'   # emisor de gasto de la 217 (S3: su regla va a Q)
Q = '00000000-0000-4000-8229-0000000000a4'

DATOS = f"""
insert into public.locations (id, name, is_active) values ('{LOC}', 'Local de prueba 229c', false) on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data) values ('{OWNER}', '{{"full_name":"Ficticio 229c"}}');
update public.profiles set role = 'owner', is_active = true where id = '{OWNER}';
update public.fe_ajustes set corte_historico = now() - interval '60 days';
insert into public.inv_productos (id, location_id, nombre, unidad, area, categoria, cuenta_pl, creado_por, creado_rol) values
  ('{O}', '{LOC}', 'Artículo de prueba 229c O', 'ud', 'cocina', 'alimentos', 'alimentos', '{OWNER}', 'owner'),
  ('{D}', '{LOC}', 'Artículo de prueba 229c D', 'ud', 'cocina', 'alimentos', 'alimentos', '{OWNER}', 'owner'),
  ('{XA}', '{LOC}', 'Artículo de prueba 229c X', 'ud', 'cocina', 'alimentos', 'alimentos', '{OWNER}', 'owner'),
  ('{Q}', '{LOC}', 'Artículo de prueba 229c Q', 'ud', 'cocina', 'alimentos', 'alimentos', '{OWNER}', 'owner');
do $d$
declare i uuid; n int := 0; c text;
begin
  foreach c in array array['OLD', 'X', 'Y', 'N', 'GQ'] loop
    n := n + 1;
    insert into public.fe_comprobantes (location_id, clave, tipo, version_xml, consecutivo, fecha_emision, emisor_cedula, emisor_nombre,
      moneda, tipo_cambio, total_venta_neta, total_impuesto, total_comprobante, xml_path, xml_sha256, estado_parseo, fuente, recibido_en)
    values ('{LOC}', '506051226310100022990' || lpad(n::text, 20, '0') || '100000229', 'factura', '4.4', lpad(n::text, 20, '0'),
      now() - interval '2 days', case c when 'OLD' then '{E1}' when 'GQ' then '{E3}' else '{E2}' end, 'Proveedor de prueba 229c', 'CRC', 1,
      100, 0, 100, 'c229/' || n || '.xml', md5('c229' || n) || md5('c229b' || n), 'ok', 'prueba-229c', now() - interval '2 days')
    returning id into i;
    insert into public.fe_lineas (comprobante_id, numero_linea, cabys, codigo_comercial, detalle, cantidad, unidad, unidad_comercial,
      precio_unitario, monto_total, subtotal, impuesto_neto, total_linea)
    values (i, 1, '2300000000000', c, 'Renglón de prueba 229c', 1, 'Unid', null, 100, 100, 100, 0, 100);
  end loop;
end $d$;
insert into public.inv_linea_producto (location_id, proveedor, llave, codigo_comercial, cabys, detalle_norm, unidad, producto_id, factor, creado_por, creado_rol)
values ('{LOC}', '{E1}', public._inv_llave('OLD', '2300000000000', 'x', 'unid'), 'OLD', '2300000000000', null, 'unid', '{O}', 1, '{OWNER}', 'owner'),
       ('{LOC}', '{E3}', public._inv_llave('GQ', '2300000000000', 'x', 'unid'), 'GQ', '2300000000000', null, 'unid', '{Q}', 1, '{OWNER}', 'owner');
"""


def item(cod: str, destino: str, prod: str | None = None, nuevo: str | None = None) -> str:
    base = (f'"linea":1,"proveedor":"{E2}","codigo":"{cod}","cabys":"2300000000000","detalle":"Renglón de prueba 229c",'
            f'"unidad":"Unid","destino":"{destino}","factor":1')
    if prod:
        base += f',"producto_id":"{prod}"'
    if nuevo:
        base += f',"nuevo":{{"nombre":"{nuevo}","unidad":"ud","area":"cocina","categoria":"alimentos","cuenta":"alimentos"}}'
    return '{' + base + '}'


def psql(base: str, sql: str) -> subprocess.CompletedProcess:
    return subprocess.run(['psql', '-X', '-q', '-At', '-d', base, '-v', 'ON_ERROR_STOP=1'], input=sql, text=True, capture_output=True)


def sesion(base: str) -> subprocess.Popen:
    return subprocess.Popen(['psql', '-X', '-q', '-At', '-d', base], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                            stderr=subprocess.STDOUT, text=True)


def unico(base: str, sql: str) -> str:
    r = psql(base, f'begin;\n{JWT}\n{sql}\ncommit;\n')
    out = [x for x in r.stdout.strip().splitlines() if x and not x.startswith('{"sub"')]
    if r.returncode or not out:
        sys.exit(f'preparación: {sql[:120]}…\n{r.stdout}{r.stderr}')
    return out[-1]


# escenario → (preparación confirmada → (sql de B, sql de A), qué tiene que decir A, qué tiene que decir B)
def preparar(base: str, esc: str) -> tuple[str, str, str, str]:
    if esc == 'S1':
        return (f"select public.inv_producto_reasignar('{O}', '{D}', true, 'prueba 229c', null) ->> 'resultado';",
                f"select public.inv_lote_aceptar('{LOC}', '[{item('X', 'producto', D)},{item('Y', 'producto', O)}]'::jsonb, gen_random_uuid()) ->> 'resultado';",
                'aceptado', 'reasignado')
    if esc in ('S2', 'S4'):
        lote = unico(base, f"select public.inv_lote_aceptar('{LOC}', '[{item('N', 'nuevo', nuevo='Nuevo de prueba 229c')}]'::jsonb, gen_random_uuid()) ->> 'id';")
        n = psql(base, "select id from public.inv_productos where nombre = 'Nuevo de prueba 229c';").stdout.strip()
        a = f"select public.inv_lote_deshacer('{lote}', 'prueba 229c') ->> 'resultado';"
        if esc == 'S2':
            return (f"select public.inv_producto_reasignar('{XA}', '{n}', true, 'prueba 229c', null) ->> 'resultado';", a, 'deshecho', 'reasignado')
        dec = unico(base, f"select public.fe_emisor_gasto_confirmar('{LOC}', '{E2}', 'servicios', 'prueba 229c') ->> 'id';")
        return (f"select public.fe_emisor_gasto_pasar_anterior('{dec}', true) ->> 'resultado';", a, 'deshecho', 'pasado')
    # S3: la 217 pasó lo anterior de E3 (Q quedó inactivo); B lo revierte mientras A manda un lote hacia Q
    dec = unico(base, f"select public.fe_emisor_gasto_confirmar('{LOC}', '{E3}', 'servicios', 'prueba 229c') ->> 'id';")
    pase = unico(base, f"select public.fe_emisor_gasto_pasar_anterior('{dec}', true) ->> 'pase';")
    return (f"select public.fe_emisor_gasto_pase_deshacer('{pase}', 'prueba 229c') ->> 'resultado';",
            f"select public.inv_lote_aceptar('{LOC}', '[{item('X', 'producto', Q)}]'::jsonb, gen_random_uuid()) ->> 'resultado';",
            'producto activo', 'deshecho')


ESCENARIOS = ('S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8')


def s5(base: str) -> tuple[bool, str]:
    b = sesion(base)
    b.stdin.write(f"begin;\n{JWT}\nselect public.inv_producto_reasignar('{O}', '{D}', true, 'prueba 229c', null) ->> 'resultado';\n"
                  "select pg_sleep(1.5);\ncommit;\n")
    b.stdin.close()
    time.sleep(0.5)
    a = sesion(base)
    a.stdin.write(f"begin;\n{JWT}\nselect public.inv_producto_activo('{O}', true) ->> 'resultado';\ncommit;\n")
    a.stdin.close()
    oa = a.communicate(timeout=60)[0]
    ob = b.communicate(timeout=60)[0]
    fin = psql(base, f"select activo || '|' || (select count(*) from public.inv_producto_reasignacion r where r.origen_id = '{O}' and r.vigente) "
                     f"from public.inv_productos where id = '{O}';").stdout.strip()
    bien = 'reasignado' in ob and 'se pasó a otro' in oa and fin == 'false|1'
    return bien, ('A: ' + oa.replace(JWT, '').strip() + ' | B: ' + ob.strip() + ' | O activo|pases: ' + fin).replace('\n', ' ')[:500]


def s8(base: str) -> tuple[bool, str]:
    nuevo = 'Nuevo 351 S8'
    it = item('N', 'nuevo', nuevo=nuevo)
    for i in range(2):
        # el 2.º lote ya es un re-aceptar: si una mutación lo frena, el escenario cae (no corta la corrida)
        r = psql(base, f"begin;\n{JWT}\nselect public.inv_lote_aceptar('{LOC}', '[{it}]'::jsonb, gen_random_uuid()) ->> 'id';\ncommit;\n")
        lote = r.stdout.strip().splitlines()[-1] if r.returncode == 0 and r.stdout.strip() else ''
        if len(lote) != 36:
            return False, (f'lote {i + 1}: ' + (r.stdout + r.stderr).replace(JWT, '').strip()).replace('\n', ' ')[:500]
        unico(base, f"select public.inv_lote_deshacer('{lote}', 'prueba 351') ->> 'resultado';")
    r = psql(base, f"begin;\n{JWT}\nselect public.inv_lote_aceptar('{LOC}', '[{it}]'::jsonb, gen_random_uuid()) ->> 'reactivados';\ncommit;\n")
    fin = psql(base, f"select activo || '|' || count(*) over () from public.inv_productos where nombre = '{nuevo}';").stdout.strip()
    out = (r.stdout + r.stderr).replace(JWT, '').strip()
    return out.endswith('1') and fin == 'true|1', ('3.er lote: ' + out + ' | N8 activo|n: ' + fin).replace('\n', ' ')[:500]


def s6(base: str, a_mano: bool = True) -> tuple[bool, str]:
    nuevo = "Nuevo 351 S6" if a_mano else "Nuevo 351 S7"
    lote = unico(base, f"select public.inv_lote_aceptar('{LOC}', '[{item('N', 'nuevo', nuevo=nuevo)}]'::jsonb, gen_random_uuid()) ->> 'id';")
    unico(base, f"select public.inv_lote_deshacer('{lote}', 'prueba 351') ->> 'resultado';")
    n = psql(base, f"select id from public.inv_productos where nombre = '{nuevo}';").stdout.strip()
    if a_mano:
        unico(base, f"select public.inv_producto_activo('{n}', true) ->> 'resultado';")
        unico(base, f"select public.inv_producto_activo('{n}', false) ->> 'resultado';")
    else:
        r = psql(base, f"begin;\n{JWT}\nselect public.inv_lote_aceptar('{LOC}', '[{item('N', 'nuevo', nuevo=nuevo)}]'::jsonb, gen_random_uuid()) ->> 'reactivados';\ncommit;\n")
        fin = psql(base, f"select activo || '|' || (select count(*) from public.inv_productos where nombre = '{nuevo}') from public.inv_productos where id = '{n}';").stdout.strip()
        return r.stdout.strip().endswith('1') and fin == 'true|1', ('re-aceptar: ' + (r.stdout + r.stderr).replace(JWT, '').strip() + ' | N7 activo|n: ' + fin).replace('\n', ' ')[:500]
    r = psql(base, f"begin;\n{JWT}\nselect public.inv_lote_aceptar('{LOC}', '[{item('N', 'nuevo', nuevo=nuevo)}]'::jsonb, gen_random_uuid()) ->> 'resultado';\ncommit;\n")
    out = (r.stdout + r.stderr).replace(JWT, '')
    fin = psql(base, f"select activo from public.inv_productos where id = '{n}';").stdout.strip()
    bien = 'Ya hay un producto' in out and fin == 'f'
    return bien, ('re-aceptar: ' + out.strip() + ' | N6 activo: ' + fin).replace('\n', ' ')[:500]


def correr(plantilla: str, mutar: str | None) -> dict[str, tuple[bool, str]]:
    mig = MIG
    if mutar:
        for viejo, nuevo in MUTACIONES[mutar][0]:
            assert mig.count(viejo) == 1, (mutar, mig.count(viejo), viejo[:80])
            mig = mig.replace(viejo, nuevo)
    base = f'{plantilla}_c229'
    res: dict[str, tuple[bool, str]] = {}
    for esc in ESCENARIOS:
        subprocess.run(['dropdb', '--if-exists', base], capture_output=True)
        r = subprocess.run(['createdb', '-T', plantilla, base], capture_output=True, text=True)
        if r.returncode:
            sys.exit(r.stderr)
        r = psql(base, 'begin;\n' + mig + '\n' + DATOS + '\ncommit;\n')
        if r.returncode:
            sys.exit(f'{esc}: no se armó la base:\n{r.stderr[-1500:]}')
        if esc in ('S5', 'S6', 'S7', 'S8'):
            res[esc] = s5(base) if esc == 'S5' else s8(base) if esc == 'S8' else s6(base, esc == 'S6')
            subprocess.run(['dropdb', '--if-exists', base], capture_output=True)
            continue
        sql_b, sql_a, espera_a, espera_b = preparar(base, esc)
        t3 = sesion(base)
        t3.stdin.write(f"begin;\nselect pg_advisory_xact_lock(hashtextextended('inv-sync:{LOC}', 208));\nselect pg_sleep(2);\nrollback;\n")
        t3.stdin.close()
        time.sleep(0.3)
        b = sesion(base)
        b.stdin.write(f"begin;\n{JWT}\n{sql_b}\nrollback;\n")
        b.stdin.close()
        time.sleep(0.5)
        a = sesion(base)
        a.stdin.write(f"begin;\n{JWT}\n{sql_a}\nrollback;\n")
        a.stdin.close()
        t3.wait(timeout=60)
        oa = a.communicate(timeout=60)[0]
        ob = b.communicate(timeout=60)[0]
        dead = 'deadlock detected' in oa or 'deadlock detected' in ob
        bien = not dead and espera_a in oa and espera_b in ob
        res[esc] = (bien, ('A: ' + oa.replace(JWT, '').strip() + ' | B: ' + ob.strip()).replace('\n', ' ')[:500])
        subprocess.run(['dropdb', '--if-exists', base], capture_output=True)
    return res


if __name__ == '__main__':
    a = sys.argv[1:]
    if not a or a[0].startswith('-'):
        sys.exit(__doc__)
    plantilla = a[0]
    if any(x in os.environ.get('PGHOST', '') + plantilla for x in ('yiczgdti', 'hwiatgic', 'supabase')):
        sys.exit('229_carrera: solo local')
    mutar = a[a.index('--mutar') + 1] if '--mutar' in a else None
    if mutar is None:
        r = correr(plantilla, None)
        for k, (ok, t) in r.items():
            print(f"{'✓' if ok else '✗'} {k}: {t}")
        sys.exit(0 if all(ok for ok, _ in r.values()) else 1)
    malas = 0
    for nombre in (list(MUTACIONES) if mutar == 'todas' else [mutar]):
        r = correr(plantilla, nombre)
        caen = {k for k, (ok, _) in r.items() if not ok}
        faltan = MUTACIONES[nombre][1] - caen
        print(f"{'✗' if faltan else '✓'} {nombre}: caen {sorted(caen)}" + (f' (NO cayeron {sorted(faltan)})' if faltan else ''))
        for k in sorted(caen):
            print(f'    {k}: {r[k][1][:300]}')
        malas += bool(faltan)
    sys.exit(1 if malas else 0)
