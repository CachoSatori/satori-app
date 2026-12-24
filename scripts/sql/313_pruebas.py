#!/usr/bin/env python3
"""
313 · Casos a mano, guarda, red, permisos y vuelta atrás. SOLO Postgres LOCAL: clona una base que tenga hasta la 300 o más (sin la 313) y la borra al final.

  PGHOST=/tmp PGPORT=5499 PGUSER=postgres python3 scripts/sql/313_pruebas.py <base plantilla> [--mutaciones]

Termina en «313-OK · pasaron N de N» (sale 0). Lo que se compara al azar, función vieja contra nueva, está en 313_equivalencia.py.
"""
from __future__ import annotations
import os, subprocess, sys
from pathlib import Path

R = Path(__file__).resolve().parents[2]
if not (os.environ.get('PGHOST', '').startswith('/') or os.environ.get('PGHOST') in ('localhost', '127.0.0.1')):
    sys.exit('313_pruebas: solo una base LOCAL')
DB = f'p313_{os.getpid()}'
MIG = (R / 'supabase/migrations/313_fe_confirmar_rapido.sql').read_text()
ATRAS = (R / 'scripts/sql/313_rollback.sql').read_text()
RES: list[tuple[str, bool, str]] = []
CONF, PROV = 'public.fe_pago_exacta_confirmar(uuid)', 'public._fe_conciliacion_proveedores(text,uuid[])'
# nombre → (función, texto, reemplazo, casos que tienen que caer)
MUT = {
    'todos_los_locales': (CONF, '_fe_conciliacion_proveedores(v_m.location_id,', '_fe_conciliacion_proveedores(null,', {'L1'}),
    'sin_rol': (CONF, 'if v_rol is null then', 'if false then', {'P cajero', 'P owner_inactivo'}),
    'sin_local': (CONF, 'if not public._fe_puede_local(v_m.location_id) then', 'if false then', {'P manager_sin_local'}),
    'sin_red': (PROV, "is distinct from '9cbab6a75216ac3f92c81609b34e90fe'", 'is null', {'R1'}),
    'empates': (CONF, "and x.tipo = 'exacta'", '', {'E1'}),
    'lee_todo_al_confirmar': (CONF, 'public._fe_conciliacion_proveedores(v_m.location_id, array[v_m.supplier_id])', 'public.fe_conciliacion(v_m.location_id, 120)', {'V1'}),
    'sin_proveedor_por_emisor': (PROV, "    union\n    select ep.supplier_id from public.fe_emisor_proveedor ep where ep.activo and ep.cedula = any (v_ceds));", '    );', {'K06'}),
    'cedula_proveedor_sin_normalizar': (PROV, "regexp_replace(coalesce(s.cedula, ''), '\\D', '', 'g') = any (v_ceds)", 's.cedula = any (v_ceds)', {'K27'}),
    'dias_119': (PROV, '_fe_conciliacion_de(p_local, 120,', '_fe_conciliacion_de(p_local, 119,', {'K28'}),
}
CASOS = r"""
create table t313.ids (k text primary key, id uuid);
create function t313.id(p text) returns uuid language sql stable as $$ select id from t313.ids where k = p $$;
create function t313.prov(p text, n integer) returns void language plpgsql as $$ declare i uuid; begin
  perform set_config('satori.proveedor_231', 'si', true);
  insert into public.suppliers (name, cedula) values ('Proveedor de prueba 313-' || p, t313.ced(n)) returning id into i;
  insert into public.fe_emisor_proveedor (cedula, supplier_id, activo) values (t313.ced(n), i, true) on conflict (cedula) do update set supplier_id = excluded.supplier_id, activo = true;
  insert into t313.ids values (p, i); end $$;
create function t313.cuando(d integer) returns timestamptz language sql stable as $$ select ((now() at time zone 'America/Costa_Rica')::date - d + time '10:00') at time zone 'America/Costa_Rica' $$;
create function t313.fe(p text, n integer, e integer, d integer, t numeric, l text default 'e15-a') returns void language plpgsql as $$ declare i uuid; begin
  insert into public.fe_comprobantes (location_id, clave, tipo, version_xml, consecutivo, fecha_emision, emisor_cedula, emisor_nombre, moneda, total_comprobante, xml_path, xml_sha256, estado_parseo, fuente, recibido_en)
  values (l, t313.clave(n), 'factura', '4.4', lpad(n::text, 20, '0'), t313.cuando(d), t313.ced(e), 'Emisor de prueba', 'CRC', t, 'x/' || n, md5(p) || md5('b' || p), 'ok', 'prueba-313', t313.cuando(d)) returning id into i;
  insert into public.fe_lineas (comprobante_id, numero_linea, cabys, codigo_comercial, detalle, cantidad, unidad, precio_unitario, monto_total, subtotal, impuesto_neto, total_linea) values (i, 1, '2300000000000', 'C' || n, 'Renglón ' || n, 1, 'Unid', t, t, t, 0, t);
  insert into t313.ids values (p, i); end $$;
create function t313.pago(p text, s text, d integer, t numeric, l text default 'e15-a', e text default 'pendiente') returns void language plpgsql as $$ declare i uuid; begin
  insert into public.cash_movements (created_by, movement_type, amount_crc, description, status, location_id, created_at, supplier_id)
  values ((select id from t313.yo where rol = 'owner'), 'egreso_mercaderia', t, 'Prueba 313', e::public.movement_status, l, t313.cuando(d), t313.id(s)) returning id into i;
  insert into t313.ids values (p, i); end $$;
create function t313.foto(p text, m text, c integer, d integer, t numeric, p_clave text default null) returns void language sql as $$
  insert into public.documents (image_path, tipo, clave_fe, raw_json, estado, linked_movement_id, created_at)
  values (p, 'factura', p_clave, jsonb_build_object('moneda', 'CRC', 'total', t::text, 'proveedor_cedula', t313.ced(c)), case when m is null then 'nuevo' else 'procesado' end, t313.id(m), t313.cuando(d)) $$;
create function t313.conf(p text, u text default 'owner') returns text language plpgsql as $$ declare r text; begin
  perform t313.como(u); execute case when u = 'anon' then 'set local role anon' else 'set local role authenticated' end;
  begin r := public.fe_pago_exacta_confirmar(t313.id(p))::text; exception when others then r := sqlstate || ' ' || sqlerrm; end;
  reset role; return r; end $$;
create function t313.cual(p text) returns text language plpgsql as $$ declare r text := t313.conf(p); begin   -- qué factura le tocó al pago; si ninguna, el error
  return case when r like '{%' then (select k from t313.ids where id = (r::jsonb ->> 'comprobante')::uuid) else r end; end $$;
grant usage on schema t313 to public; grant select on all tables in schema t313 to public; grant execute on all functions in schema t313 to public;
update public.fe_ajustes set corte_historico = t313.cuando(60), cruce_exacta_auto = false;
select t313.prov('s1', 1), t313.prov('s2', 2), t313.prov('s3', 3);
select t313.pago('exacto', 's1', 5, 1000), t313.fe('f1', 1, 1, 5, 1000.4);
select t313.pago('gemelo_a', 's1', 9, 2000), t313.pago('gemelo_b', 's1', 9, 2000), t313.fe('f2', 2, 1, 9, 2000);
select t313.pago('rechazado', 's1', 5, 3000, 'e15-a', 'rechazado'), t313.fe('f3', 3, 1, 5, 3000);
select t313.pago('otro_prov', 's2', 5, 1000), t313.pago('sin_prov', null, 5, 1000), t313.pago('lejos', 's1', 20, 7000), t313.fe('f7', 7, 1, 5, 7000);
select t313.pago('otro_local', 's1', 5, 8000, 'e15-b'), t313.fe('f8', 8, 1, 5, 8000);
-- una foto suelta (sin local) calza con una factura en CADA local: mirando un local solo, esa factura queda libre para su pago
select t313.pago('dos_locales', 's3', 4, 9000), t313.fe('f9a', 9, 3, 4, 9000), t313.fe('f9b', 10, 3, 4, 9000, 'e15-b'), t313.foto('suelta', null, 3, 4, 9000);
"""
NO = '22023 Ese pago ya no tiene una factura electrónica exacta (ya se unió, cambió, hay otro pago igual o hay que revisarlo a mano)'
# Casos 06, 27 y 28 del verificador independiente: bordes que los datos al azar no tocan. nombre → (datos, pagos, a cada pago qué le toca)
# Los datos se arman sin triggers (estados que la app no deja crear), en una transacción que se descarta.
BORDES = {
    'K06 dos emisores con los mismos dígitos, de dos proveedores: la foto del pago del otro ya tomó esta factura': (r"""
        select t313.prov('k1', 61), t313.prov('k2', 62); update public.suppliers set cedula = null where id in (t313.id('k1'), t313.id('k2'));
        update public.fe_emisor_proveedor set cedula = t313.ced(60) || 'A' where supplier_id = t313.id('k1'); update public.fe_emisor_proveedor set cedula = t313.ced(60) where supplier_id = t313.id('k2');
        select t313.fe('kf', 60, 60, 5, 1000); update public.fe_comprobantes set emisor_cedula = t313.ced(60) || 'A' where id = t313.id('kf');
        select t313.pago('kp1', 'k1', 5, 1000), t313.pago('kp2', 'k2', 5, 1000), t313.foto('kfoto', 'kp2', 99, 5, 1000);""", ('kp1', 'kp2'), [NO, NO]),
    'K27 otro proveedor con la misma cédula más una letra, y su foto sin cédula: ya tomó esta factura': (r"""
        select t313.prov('k1', 61), t313.prov('k2', 62); delete from public.fe_emisor_proveedor where supplier_id = t313.id('k2'); update public.suppliers set cedula = t313.ced(61) || 'A' where id = t313.id('k2');
        select t313.fe('kf', 60, 61, 5, 1000), t313.pago('kp1', 'k1', 5, 1000), t313.pago('kp2', 'k2', 5, 1000), t313.foto('kfoto', 'kp2', 99, 5, 1000);
        update public.documents set raw_json = raw_json - 'proveedor_cedula' where image_path = 'kfoto';""", ('kp1', 'kp2'), [NO, NO]),
    'K28 borde de los 120 días: 120 sí, 121 no': (r"""
        update public.fe_ajustes set corte_historico = t313.cuando(200); select t313.prov('k1', 61);
        select t313.fe('kf120', 60, 61, 120, 1000), t313.fe('kf121', 61, 61, 121, 2000), t313.pago('kp1', 'k1', 120, 1000), t313.pago('kp2', 'k1', 121, 2000);""", ('kp1', 'kp2'), ['kf120', NO]),
}
CONFIRMA = "begin; {antes} select t313.conf('{p}', '{u}'); rollback;"


def psql(sql: str, db: str = DB, falla: bool = False) -> str:
    r = subprocess.run(['psql', '-X', '-At', '-q', '-v', 'ON_ERROR_STOP=1', '-d', db], input=sql, capture_output=True, text=True)
    if r.returncode and not falla:
        raise SystemExit(r.stderr[:3000])
    return (r.stderr if r.returncode else r.stdout).strip()


def borde(caso: str) -> list[str]:
    datos, pagos, _ = BORDES[caso]
    return psql(f"begin; set local session_replication_role = replica; {datos} set local session_replication_role = origin; "
                + ' '.join(f"select '» ' || t313.cual('{p}');" for p in pagos) + ' rollback;').split('» ')[1:]


def casos() -> list[tuple[str, bool, str]]:
    o: list[tuple[str, bool, str]] = []

    def ok(caso: str, cond: bool, det: str = '') -> None:
        o.append((caso, cond, det[:200]))

    def conf(p: str, u: str = 'owner', antes: str = '') -> str:
        return psql(CONFIRMA.format(p=p, u=u, antes=antes)).split('\n')[-1]
    no = NO
    h = "select md5(string_agg(m::text, '|' order by m.id)) from public.cash_movements m"
    antes = psql(h)
    r = conf('exacto')
    ok('C1 confirma: respuesta', '"resultado": "confirmado"' in r and '"suma": 1000.4' in r and '"diferencia": -0.4' in r, r)
    r = psql("begin; select t313.conf('exacto'); select origen || '/' || confirmado_rol || '/' || (confirmado_por = (select id from t313.yo where rol = 'owner')) || '/' || nota || '/' || (comprobante_id = t313.id('f1')) from public.fe_pago_grupos; select t313.conf('exacto'); rollback;").split('\n')
    ok('C1 fila escrita, y la segunda vez se frena', r[1:] == ['exacta_264/owner/true/Pareja exacta 1 a 1 (mig 264)/true', no], str(r[1:]))
    ok('E1 dos pagos iguales: ninguno', conf('gemelo_a') == no == conf('gemelo_b'))
    for p in ('rechazado', 'otro_prov', 'sin_prov', 'lejos', 'otro_local'):
        ok(f'N {p}: no tiene pareja', conf(p) == no, conf(p))
    ok('N pago que no existe', conf('no-esta') == '22023 fe_pago_exacta_confirmar: falta el pago', conf('no-esta'))
    r = conf('dos_locales')
    ok('L1 foto suelta que calza en dos locales: igual que mirando el suyo solo', r == VIEJA['dos_locales'], f"{r} · antes {VIEJA['dos_locales']}")
    for k, (_, _, espera) in BORDES.items():
        r = [x.strip() for x in borde(k)]
        ok(k, r == espera == VIEJA[k], f'{r} · antes {VIEJA[k]}')
    ok('P manager del local confirma', '"confirmado"' in conf('exacto', 'manager') and '"confirmado"' in conf('exacto', 'contador'))
    r = conf('exacto', 'manager_sin_local'); ok('P manager_sin_local', r == '42501 Ese pago no es de tu local', r)
    for u in ('cajero', 'owner_inactivo'):
        r = conf('exacto', u); ok(f'P {u}', r == '42501 Solo owner, contador y manager confirman el cruce de un pago', r)
    r = conf('exacto', 'anon'); ok('P anon', r == '42501 permission denied for function fe_pago_exacta_confirmar', r)
    # V · cuántas veces corre fe_conciliacion (el cruce entero)
    leer = "select coalesce((select calls from pg_stat_xact_user_functions where funcname = 'fe_conciliacion'), 0);"
    r = psql(f"set track_functions = 'all'; begin; select t313.conf('exacto'); {leer} rollback;").split('\n')
    ok('V1 confirmar no lee el cruce entero', r[-1] == '0', r[-1])
    # R · la red: si alguien cambia fe_conciliacion, se usa la nueva (entera), no la copia
    cambia = "do $x$ begin execute replace(pg_get_functiondef('public.fe_conciliacion(text,integer)'::regprocedure), '''factura_compra'') and h.estado', '''factura_compra'') and true and h.estado'); end $x$;"
    r = psql(f"set track_functions = 'all'; begin; {cambia} select t313.conf('exacto'); {leer} rollback;").split('\n')
    ok('R1 fe_conciliacion cambió: confirma igual, con la lectura completa', '"confirmado"' in r[-2] and r[-1] == '1', str(r))
    ok('I5 ningún pago cambió', antes == psql(h))
    ok('S _fe_conciliacion_de es fe_conciliacion más dos renglones', psql("""select count(*) || ' ' || count(*) filter (where l like '%-- 313') from (select unnest(string_to_array(prosrc, chr(10))) as l from pg_proc where proname = '_fe_conciliacion_de'
        except all select unnest(string_to_array(prosrc, chr(10))) from pg_proc where proname = 'fe_conciliacion') x""") == '2 2')
    return o


VIEJA: dict[str, str | list[str]] = {}


def main() -> int:
    a = [x for x in sys.argv[1:] if not x.startswith('--')]
    psql(f'create database {DB} template {a[0]};', 'postgres')
    try:
        psql((R / 'scripts/sql/313_siembra.sql').read_text() + CASOS)
        VIEJA['dos_locales'] = psql(CONFIRMA.format(p='dos_locales', u='owner', antes='')).split('\n')[-1]
        VIEJA.update({k: [x.strip() for x in borde(k)] for k in BORDES})
        foto = """select string_agg(x, '|' order by x) from (select p.oid::regprocedure::text || md5(pg_get_functiondef(p.oid)) || coalesce(p.proacl::text, '') || coalesce(obj_description(p.oid), '') as x from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f') z"""
        antes = psql(foto)
        for w in ('fe_conciliacion(text,integer)', '_fe_pago_exactas(text,jsonb)', 'fe_pago_exacta_confirmar(uuid)'):
            d = psql(f"select pg_get_functiondef('public.{w}'::regprocedure)")
            i = d.index('$function$') + 10
            psql(d[:i] + '/* otra */' + d[i:])
            r = psql(MIG, falla=True); RES.append((f'G guarda: {w}', f'313: public.{w} no es la esperada' in r and 'se para sin tocar nada' in r, r[:150]))
            psql(d)
        d = psql("select pg_get_functiondef('public.fe_conciliacion(text,integer)'::regprocedure)")
        psql(d.replace('with\n', 'with \n', 1)); r = psql(MIG, falla=True); RES.append(('G guarda: otros espacios', 'tiene otros espacios' in r, r[:150])); psql(d)
        psql("insert into supabase_migrations.schema_migrations (version, name) values ('313', 'x')"); r = psql(MIG, falla=True)
        RES.append(('G guarda: ledger', '313: ya está en el ledger' in r, r[:150])); psql("delete from supabase_migrations.schema_migrations where version = '313'")
        RES.append(('G nada quedó tocado', antes == psql(foto), ''))
        psql(MIG); r = psql(MIG, falla=True); RES.append(('G dos veces: para', 'se para sin tocar nada' in r, r[:150]))
        RES.extend(casos())
        if '--mutaciones' in sys.argv:
            for n, (fn, viejo, nuevo, caen) in MUT.items():
                d = psql(f"select pg_get_functiondef('{fn}'::regprocedure)")
                assert d.count(viejo) >= 1, n
                psql(d.replace(viejo, nuevo)); malos = {c for c, k, _ in casos() if not k}; psql(d)
                RES.append((f'M {n} → caen {len(malos)}', all(any(m.startswith(x) for m in malos) for x in caen), ', '.join(sorted(malos))))
        psql(ATRAS); RES.append(('Z vuelta atrás: funciones, permisos y comentarios como antes', antes == psql(foto), ''))
        psql(MIG); RES.append(('Z volver a aplicar', '"confirmado"' in psql(CONFIRMA.format(p='exacto', u='owner', antes='')), ''))
    finally:
        psql(f'drop database if exists {DB};', 'postgres')
    for c, k, d in RES:
        print(('ok    ' if k else 'FALLA ') + c + (f' · {d}' if d and (not k or c.startswith('M ')) else ''))
    bien = sum(k for _, k, _ in RES)
    print(f"313-{'OK' if bien == len(RES) else 'MAL'} · pasaron {bien} de {len(RES)}")
    return 0 if bien == len(RES) else 1


if __name__ == '__main__':
    sys.exit(main())
