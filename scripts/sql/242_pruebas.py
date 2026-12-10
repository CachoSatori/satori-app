#!/usr/bin/env python3
"""
Arma y corre scripts/sql/242_pruebas.sql (factor de UNA compra, «Es producto, está bien», FE sin receptor al P&L) y la
medición con volumen de prod ×3 (P2, R39). Todo termina en ROLLBACK: no queda nada.

  python3 scripts/sql/242_pruebas.py --armar [--local] [--extra] [--mutar X]     # imprime la batería armada
  python3 scripts/sql/242_pruebas.py --psql "<conexión>" [--local] [--mutar todas | X]   # corre (con --extra) y dice si muerde
  python3 scripts/sql/242_pruebas.py --staging                                    # batería compacta para el conector de STAGING (corta a 2 min:
                                                                                  # la medición va aparte, con --medir)
  MEDIR_X=1 python3 scripts/sql/242_pruebas.py --medir [--local] [--antes]       # P2: UN bloque (sirve para el conector de STAGING);
                                                                                  # --antes: sin la 242, para comparar; MEDIR_X=3: prod ×3
  python3 scripts/sql/242_pruebas.py --lista                                      # mutaciones y casos que tienen que caer

--local: suma 207_preludio_local.sql y 211_preludio_local.sql (esquema REAL de staging/prod, R38) para un Postgres 16
  armado con `HASTA=241 PGHOST=… PGPORT=… PGUSER=… bash scripts/sql/local_armar_base.sh <base>`.
--extra: suma los casos 90–93 (guarda md5 y vuelta atrás); llevan la migración y su vuelta atrás como texto (con --psql
  van siempre; en --staging no, por tamaño: se corren en local).
Necesita la 241 (o la 226 y la 217) y NO la 242. Staging (ref hwiatgic…) o local. Nunca contra PROD (ref yiczgdti…).
"""
from __future__ import annotations
import hashlib, json, re, subprocess, sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from sql_compacto import compactar  # noqa: E402  (R37: respeta los cuerpos dollar-quoted)

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/242_inv_factor_compra_servicio_revisado_fe_sin_receptor.sql'
ROLLBACK = RAIZ / 'scripts/sql/242_rollback.sql'
PRELUDIOS = [RAIZ / 'scripts/sql/207_preludio_local.sql', RAIZ / 'scripts/sql/211_preludio_local.sql']
BATERIA = RAIZ / 'scripts/sql/242_pruebas.sql'

# nombre → ([(texto, reemplazo)] sobre la migración, prefijos de casos que tienen que caer)
MUTACIONES: dict[str, tuple[list[tuple[str, str]], set[str]]] = {
    # 1 · la sincronización ignora el factor de esa compra (vuelve a la regla)
    'sync_sin_factor_compra': ([("             coalesce(fc.factor, rg.factor) as factor, fc.id as fc_id",
                                 "             rg.factor as factor, fc.id as fc_id")], {'A3', 'A9'}),
    # 1 · la compra con factor propio no entra vigente (sigue la guarda de 3×)
    'sync_sin_vigente': ([("      v_est := case when r.fc_id is not null then 'vigente'\n                    when v_ult",
                           "      v_est := case when v_ult")], {'A9'}),
    # (ronda 2: «sync_sin_regla» salió: con el trigger que da de baja el factor al cambiar la regla, sacar «regla_id = rg.id»
    #  del join ya no cambia nada; la protección la prueba «regla_sin_baja». El join queda como segunda defensa.)
    # 1 · sin la guarda de local (el manager de otro local corrige)
    'factor_sin_local': ([("  if not public._fe_puede_local(v_m.location_id) then\n    raise exception 'Esa compra es de otro local' using errcode = '42501';\n  end if;\n  if v_m.estado",
                           "  if v_m.estado")], {'A1'}),
    # 1 · deja poner el mismo factor de la regla
    'factor_mismo': ([("  if p_factor = v_rg.factor then\n", "  if false then\n")], {'A2'}),
    # 1 · corrige una compra que ya cuenta (no «a confirmar»)
    'factor_cualquier_estado': ([("  if v_m.estado is distinct from 'a_confirmar' or v_m.origen",
                                  "  if v_m.origen")], {'A2', 'A8'}),
    # 2 · la lista no saca la regla revisada
    'cola_no_filtra': ([("              where not exists (select 1 from public.inv_servicio_producto_revisado v where v.vigente and v.regla_id = r.id)), '[]'::jsonb),",
                         "              where true), '[]'::jsonb),")], {'B3'}),
    # 2 · el manager también decide
    'revisar_manager': ([("  if v_rol is null or v_rol not in ('owner', 'contador') then\n    raise exception 'Lo deciden el owner o el contador'",
                          "  if v_rol is null then\n    raise exception 'Lo deciden el owner o el contador'")], {'B1'}),
    # 3 · la vista no mira el motivo
    'vista_sin_motivo': ([(" or (s.id is not null and public._fe_sin_receptor_motivo_ok(c.motivo)))", " or s.id is not null)")], {'C5'}),
    # 3 · la vista no mira que el receptor sea null (afloja «receptor distinto»)
    'vista_con_receptor': ([("   and c.estado_parseo = 'receptor_distinto' and c.receptor_cedula is null and c.location_id is null\n",
                             "   and c.estado_parseo = 'receptor_distinto' and c.location_id is null\n")], {'C5'}),
    # 3 · el contador también acepta
    'aceptar_contador': ([("  if v_uid is null or v_rol is distinct from 'owner' then\n    raise exception 'Lo acepta solo el dueño (owner)'",
                           "  if v_uid is null or v_rol not in ('owner', 'contador') then\n    raise exception 'Lo acepta solo el dueño (owner)'")], {'C2'}),
    # 3 · quitar no baja la decisión de gasto que creó
    'quitar_sin_gasto': ([("   where g.id = v_d.gasto_id and g.vigente and g.cuenta_pl = v_d.cuenta_pl;",
                           "   where false;")], {'C13'}),
    # ronda 2 · la regla deja de estar vigente y el factor de esa compra queda vigente (huérfano)
    'regla_sin_baja': ([("  update public.inv_factor_compra f set vigente = false, baja_en = now(), motivo_baja = 'la regla cambió'\n   where f.vigente and f.regla_id = new.id;",
                         "  null;")], {'A12'}),
    # ronda 2 · aceptar pisa una decisión de gasto ajena con otra cuenta
    'aceptar_pisa_ajena': ([("  if found and v_g.cuenta_pl <> v_cta and v_g.id is distinct from v_prev.gasto_id then",
                             "  if false then")], {'C15'}),
    # ronda 2 · el conteo de aceptar mira solo el motivo (cuenta rechazados)
    'conteo_con_rechazados': ([("  select count(v.id), count(*) - count(v.id)\n    into v_ok, v_fuera\n    from public.fe_comprobantes c\n    left join public.fe_comprobantes_pl v on v.id = c.id",
                                "  select count(*) filter (where public._fe_sin_receptor_motivo_ok(c.motivo)), count(*) filter (where not public._fe_sin_receptor_motivo_ok(c.motivo))\n    into v_ok, v_fuera\n    from public.fe_comprobantes c")], {'C4'}),
    # 3 · quitar baja también la decisión de gasto que ya estaba
    'quitar_ajeno': ([("  values (p_local, v_ced, v_cta, v_creo, v_nota, v_uid, v_rol)", "  values (p_local, v_ced, v_cta, v_gasto, v_nota, v_uid, v_rol)")],
                     {'C14'}),
}

VUELTA_COMPRA = r'''
-- ronda 2: factor puntual vigente (fb, local b, A13) → vuelta atrás → sincronizar con la 226 → la compra vuelve con la regla
select pg_temp.guardar('vb_sync', pg_temp.sync('prueba-242b'));
select pg_temp.ok('92b vuelta atrás + sincronizar: la compra con factor propio vuelve «a confirmar» con el factor de la regla (50), una sola',
  (pg_temp.mov('fb')).estado = 'a_confirmar' and (pg_temp.mov('fb')).factor_usado = 50 and (pg_temp.mov('fb')).id = pg_temp.id('mb')
  and (select count(*) from public.inv_movimientos m where m.fe_comprobante_id = pg_temp.id('fb') and m.estado <> 'reemplazado') = 1
  and not exists (select 1 from public.inv_factor_compra f where f.vigente)
  and (select m.estado = 'reemplazado' and m.motivo_estado = 'vuelta_atras_242' from public.inv_movimientos m
        where m.fe_comprobante_id = pg_temp.id('fb') and m.idem_key like '%:p%'),
  coalesce((pg_temp.mov('fb')).estado || ' f=' || (pg_temp.mov('fb')).factor_usado, 'sin movimiento') || ' · ' || coalesce(pg_temp.r('vb_sync'), ''));
'''

EXTRA = r"""
-- ══ 90–93: guarda (R13) y vuelta atrás ════════════════════════════════════════════════════════════════════════════
do $g90$
begin
  begin
    execute @@242_texto@@;
    insert into _r242 (caso, ok, detalle) values ('90 reaplicar sobre la 242 se para (las funciones ya existen)', false, 'corrió igual');
  exception when others then
    insert into _r242 (caso, ok, detalle) values ('90 reaplicar sobre la 242 se para (las funciones ya existen)',
                                                  sqlerrm like '242: las funciones de la 242 ya existen%', sqlerrm);
  end;
end
$g90$;
do $g92$
begin
  execute @@242_rollback_texto@@;
  insert into _r242 (caso, ok, detalle) values ('92 la vuelta atrás deja los cuerpos y la vista de antes (md5) y conserva las tablas',
    (select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc where oid = 'public.inv_compras_sincronizar(text)'::regprocedure) = '11af9493ba403fb82827ecf2b8d15c76'
    and (select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc where oid = 'public.inv_cola(text)'::regprocedure) = '38e6c4317d9a7d788547e7d9f9b48262'
    and md5(pg_get_viewdef('public.fe_comprobantes_pl'::regclass)) = '73661de5ca35c8d79c9a98eeaeb07f7b'
    and to_regprocedure('public.fe_sin_receptor()') is null and to_regclass('public.fe_emisor_sin_receptor') is not null
    and to_regclass('public.inv_factor_compra') is not null, null);
exception when others then
  insert into _r242 (caso, ok, detalle) values ('92 la vuelta atrás deja los cuerpos y la vista de antes (md5) y conserva las tablas', false, sqlerrm);
end
$g92$;
@@vuelta_compra@@
do $g91$
begin
  begin
    execute replace(pg_get_functiondef('public.inv_cola(text)'::regprocedure), 'v_conc jsonb;', 'v_conc jsonb; v_otra int;');
    execute @@242_texto@@;
    insert into _r242 (caso, ok, detalle) values ('91 la guarda md5 frena si el cuerpo vivo de inv_cola es otra versión', false, 'corrió igual');
  exception when others then
    insert into _r242 (caso, ok, detalle) values ('91 la guarda md5 frena si el cuerpo vivo de inv_cola es otra versión',
                                                  sqlerrm like '242: public.inv_cola no es la de la 226/217%', sqlerrm);
  end;
end
$g91$;
do $g93$
begin
  execute @@242_texto@@;
  insert into _r242 (caso, ok, detalle) values ('93 reaplicar después de la vuelta atrás corre (reusa las tablas) y deja los cuerpos de la 242',
    (select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc where oid = 'public.inv_compras_sincronizar(text)'::regprocedure) = '@@md5_sync@@'
    and (select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc where oid = 'public.inv_cola(text)'::regprocedure) = '@@md5_cola@@'
    and (select count(*) from public.inv_factor_compra f where f.location_id in ('prueba-242a', 'prueba-242b')) = 3, null);
exception when others then
  insert into _r242 (caso, ok, detalle) values ('93 reaplicar después de la vuelta atrás corre (reusa las tablas) y deja los cuerpos de la 242', false, sqlerrm);
end
$g93$;
"""


def md5_cuerpo(sql: str, fn: str) -> str:
    m = re.search(r'function public\.' + fn + r'\([\s\S]*?as \$function\$([\s\S]*?)\$function\$;', sql)
    return hashlib.md5(re.sub(r'\s', '', m.group(1)).encode()).hexdigest()


def dolar(texto: str, tag: str) -> str:
    assert f'${tag}$' not in texto
    return f'${tag}${texto}${tag}$'


def mutada(nombre: str | None) -> str:
    sql = MIG.read_text()
    if nombre:
        for a, b in MUTACIONES[nombre][0]:
            if sql.count(a) != 1:
                sys.exit(f'242_pruebas: el ancla de «{nombre}» aparece {sql.count(a)} veces')
            sql = sql.replace(a, b)
    return sql


def armar(local: bool, extra: bool | str, mutar: str | None) -> str:
    b = BATERIA.read_text()
    pre = '\n'.join(p.read_text() for p in PRELUDIOS) if local else ''
    b = b.replace('-- @@preludio@@', pre).replace('-- @@242@@', mutada(mutar))
    if extra == 'staging':
        e = (EXTRA_STAGING.replace('@@242_rollback_texto@@',
             dolar(ROLLBACK.read_text().replace('begin;\n', '', 1).replace('\ncommit;\n', '\n'), 'r242'))
             .replace('@@vuelta_compra@@', VUELTA_COMPRA))
        b = b.replace('-- @@extra@@', e)
    elif extra:
        mig = MIG.read_text()
        e = (EXTRA.replace('@@242_texto@@', dolar(mig, 'm242')).replace('@@242_rollback_texto@@',
             dolar(ROLLBACK.read_text().replace('begin;\n', '', 1).replace('\ncommit;\n', '\n'), 'r242'))
             .replace('@@md5_sync@@', md5_cuerpo(mig, 'inv_compras_sincronizar')).replace('@@md5_cola@@', md5_cuerpo(mig, 'inv_cola'))
             .replace('@@vuelta_compra@@', VUELTA_COMPRA))
        b = b.replace('-- @@extra@@', e)
    return b


EXTRA_STAGING = r"""
-- ══ 92: vuelta atrás (solo la ronda 2 en staging: sin los casos de reaplicar, por tamaño) ══════════════════════════
do $g92$
begin
  execute @@242_rollback_texto@@;
  insert into _r242 (caso, ok, detalle) values ('92 la vuelta atrás corre y deja los cuerpos de 226/217 y la vista de 207 (md5)',
    (select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc where oid = 'public.inv_compras_sincronizar(text)'::regprocedure) = '11af9493ba403fb82827ecf2b8d15c76'
    and (select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc where oid = 'public.inv_cola(text)'::regprocedure) = '38e6c4317d9a7d788547e7d9f9b48262'
    and md5(pg_get_viewdef('public.fe_comprobantes_pl'::regclass)) = '73661de5ca35c8d79c9a98eeaeb07f7b', null);
exception when others then
  insert into _r242 (caso, ok, detalle) values ('92 la vuelta atrás corre y deja los cuerpos de 226/217 y la vista de 207 (md5)', false, sqlerrm);
end
$g92$;
@@vuelta_compra@@
"""


def correr(conn: str, sql: str) -> tuple[list[tuple[str, str, str]], str]:
    r = subprocess.run(['psql', conn, '-X', '-q', '-A', '-F', '\t', '-t'], input=sql, text=True, capture_output=True)
    filas = [tuple(x.split('\t')) for x in r.stdout.splitlines() if x.count('\t') >= 2]
    res = next((x for x in r.stdout.splitlines() if x.startswith('RESUMEN')), 'SIN RESUMEN: ' + r.stderr[-600:])
    return [(f[0], f[1], f[2]) for f in filas if len(f) >= 3], res


# ── P2: medición con el volumen de prod (9-dic: 1267 comprobantes, 6067 líneas, 5584 movimientos, 457 reglas, 56 emisores) ──
# ×1 y no ×3: el conector de STAGING corta a los 2 min y la primera sincronización de ×3 (18 000 compras de una vez, algo que en
# prod no pasa: las compras ya están) no entraba. Local (Postgres 16) se mide también ×3 con MEDIR_X=3.
METAS = {'inv_cola': 3000, 'sincronizar': 8000, 'factor_compra': 8000, 'gastos_por_cuenta_400d': 3000, 'fe_sin_receptor': 1000,
         'servicio_revisar': 500, 'aceptar': 1000}
MEDIR = r"""
do $med242$
declare
  v_owner uuid := '00000000-0000-4000-8242-00000000aa01';
  v_res jsonb := '{}';
  t0 timestamptz;
  x jsonb;
  v_m uuid;
  v_r uuid;
  v_n int;
  v_hoy date := (now() at time zone 'America/Costa_Rica')::date;
  v_corte0 timestamptz := (select a.corte_historico from public.fe_ajustes a limit 1);
begin
  insert into public.locations (id, name, is_active) values ('prueba-242m', 'Local de prueba 242 medir', false) on conflict (id) do nothing;
  insert into auth.users (id, raw_user_meta_data) values (v_owner, '{"full_name":"Ficticio 242 medir"}');
  update public.profiles set role = 'owner', is_active = true where id = v_owner;
  insert into public.pl_cuentas (id, nombre, tipo, activo, orden) values ('prueba242_gasto', 'Gasto ficticio 242', 'gasto_operativo', true, 999)
    on conflict (id) do nothing;
  update public.fe_ajustes set corte_historico = ((v_hoy - 200)::timestamp at time zone 'America/Costa_Rica');
  -- @@N_FE@@ FE en 360 días de @@N_EM@@ emisores, ≈ 4,75 líneas por FE; cada emisor trae siempre los mismos 5 códigos
  insert into public.inv_productos (location_id, nombre, unidad, area, categoria, cuenta_pl, creado_por, creado_rol)
  select 'prueba-242m', 'Articulo ficticio 242-' || g, 'ud', 'cocina', 'alimentos',
         (select c.id from public.pl_cuentas c where c.tipo = 'costo_ventas' and c.activo order by c.orden limit 1), v_owner, 'owner'
    from generate_series(1, 1400) g;
  create temp table _p on commit drop as select row_number() over (order by p.nombre) as g, p.id from public.inv_productos p where p.location_id = 'prueba-242m';
  insert into public.fe_comprobantes (location_id, clave, tipo, version_xml, consecutivo, fecha_emision, emisor_cedula, emisor_nombre, receptor_cedula,
                                      moneda, tipo_cambio, total_venta_neta, total_impuesto, total_comprobante, xml_path, xml_sha256, estado_parseo, fuente, recibido_en)
  select 'prueba-242m', 'M242' || lpad(n::text, 46, '0'), 'factura', '4.4', lpad(n::text, 20, '0'),
         ((v_hoy - 360 + n * 360 / @@N_FE@@)::timestamp at time zone 'America/Costa_Rica') + interval '10 hours',
         '31012420' || lpad((1 + n % @@N_EM@@)::text, 4, '0'), 'Proveedor ficticio 242-' || (1 + n % @@N_EM@@), '3101999242', 'CRC', 1, 10000, 0, 10000,
         'prueba-242m/' || n || '.xml', md5('m242-' || n) || md5('m242b-' || n), 'ok', 'prueba-242m',
         ((v_hoy - 360 + n * 360 / @@N_FE@@)::timestamp at time zone 'America/Costa_Rica') + interval '10 hours'
    from generate_series(1, @@N_FE@@) n;
  insert into public.fe_lineas (comprobante_id, numero_linea, cabys, codigo_comercial, detalle, cantidad, unidad, precio_unitario, monto_total, subtotal, impuesto_neto, total_linea)
  select c.id, k, case when k = 5 then '7130000000000' else '2300000000000' end, 'C' || (((c.consecutivo::int % @@N_EM@@) * 5 + k) % 1400 + 1), 'Renglon ficticio',
         2, 'Unid', 1000 + k, 2000 + 2 * k, 2000 + 2 * k, 0, 2000 + 2 * k
    from public.fe_comprobantes c cross join generate_series(1, 5) k
   where c.fuente = 'prueba-242m' and (k < 5 or c.consecutivo::int % 4 <> 0);
  -- reglas: código Cn → artículo n, factor 6 (×1: 280 reglas y ≈ 6000 compras, como prod; ×3: 840 y ≈ 18 000)
  insert into public.inv_linea_producto (location_id, proveedor, llave, codigo_comercial, cabys, unidad, producto_id, factor, creado_por, creado_rol)
  select distinct on (c.emisor_cedula, l.codigo_comercial) 'prueba-242m', c.emisor_cedula,
         public._inv_llave(l.codigo_comercial, l.cabys, l.detalle, public._inv_unidad(l.unidad, l.unidad_comercial)), l.codigo_comercial, l.cabys,
         public._inv_unidad(l.unidad, l.unidad_comercial), p.id, 6, v_owner, 'owner'
    from public.fe_comprobantes c join public.fe_lineas l on l.comprobante_id = c.id
    join _p p on 'C' || p.g = l.codigo_comercial
   where c.fuente = 'prueba-242m'
   order by c.emisor_cedula, l.codigo_comercial
   limit 1400;
  -- 18 tiquetes sin receptor de un emisor (USD), como el caso real
  insert into public.fe_comprobantes (location_id, clave, tipo, version_xml, consecutivo, fecha_emision, emisor_cedula, emisor_nombre, receptor_cedula,
                                      moneda, tipo_cambio, total_venta_neta, total_impuesto, total_comprobante, xml_path, xml_sha256, estado_parseo, motivo, fuente, recibido_en)
  select null, 'S242' || lpad(n::text, 46, '0'), 'tiquete', '4.4', lpad(n::text, 20, '0'), ((v_hoy - 180 + n * 9)::timestamp at time zone 'America/Costa_Rica'),
         '310124209999', 'Aseguradora ficticia 242', null, 'USD', 500, 100, 0, 100, 'prueba-242m/s' || n || '.xml', md5('s242-' || n) || md5('s242b-' || n),
         'receptor_distinto', 'emisor no conocido (cédula sin cargar en emisores conocidos) · sin cédula del receptor', 'prueba-242m',
         ((v_hoy - 180 + n * 9)::timestamp at time zone 'America/Costa_Rica')
    from generate_series(1, 18) n;
  insert into public.fe_lineas (comprobante_id, numero_linea, cabys, codigo_comercial, detalle, cantidad, unidad, precio_unitario, monto_total, subtotal, impuesto_neto, total_linea)
  select c.id, 1, '7130000000000', 'POL', 'Poliza ficticia', 1, 'Sp', 100, 100, 100, 0, 100 from public.fe_comprobantes c where c.clave like 'S242%';
  analyze public.fe_comprobantes; analyze public.fe_lineas; analyze public.inv_linea_producto; analyze public.inv_productos;
  perform set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  -- 1 · sincronizar el local entero (la que llama «Factor solo para esta compra»)
  t0 := clock_timestamp(); x := public.inv_compras_sincronizar('prueba-242m');
  v_res := v_res || jsonb_build_object('sincronizar', round(extract(epoch from clock_timestamp() - t0) * 1000), 'insertados', x -> 'insertados');
  analyze public.inv_movimientos;
  t0 := clock_timestamp(); x := public.inv_compras_sincronizar('prueba-242m');
  v_res := v_res || jsonb_build_object('sincronizar_2', round(extract(epoch from clock_timestamp() - t0) * 1000));
  select count(*) into v_n from public.inv_movimientos m where m.location_id = 'prueba-242m';
  v_res := v_res || jsonb_build_object('movimientos', v_n, 'lineas', (select count(*) from public.fe_lineas l join public.fe_comprobantes c on c.id = l.comprobante_id where c.fuente = 'prueba-242m'),
                                       'reglas', (select count(*) from public.inv_linea_producto r where r.location_id = 'prueba-242m' and r.vigente));
  -- --antes (sin la 242): solo lo que ya existía
  if to_regprocedure('public.inv_movimiento_factor_compra(uuid,numeric,text)') is null then
    t0 := clock_timestamp(); x := public.inv_cola('prueba-242m');
    v_res := v_res || jsonb_build_object('inv_cola', round(extract(epoch from clock_timestamp() - t0) * 1000));
    t0 := clock_timestamp(); x := public.fe_gastos_por_cuenta('prueba-242m', v_hoy - 399, v_hoy);
    v_res := v_res || jsonb_build_object('gastos_por_cuenta_400d', round(extract(epoch from clock_timestamp() - t0) * 1000));
    raise exception '%', (v_res || '{"version": "antes"}')::text;
  end if;
  -- una compra «a confirmar» (forzada): factor solo para ella
  select m.id into v_m from public.inv_movimientos m where m.location_id = 'prueba-242m' and m.estado = 'vigente' and m.origen = 'fe' order by m.fecha desc limit 1;
  update public.inv_movimientos set estado = 'a_confirmar' where id = v_m;
  t0 := clock_timestamp(); x := public.inv_movimiento_factor_compra(v_m, 12, 'medición');
  v_res := v_res || jsonb_build_object('factor_compra', round(extract(epoch from clock_timestamp() - t0) * 1000), 'factor_compra_r', x ->> 'resultado');
  t0 := clock_timestamp(); x := public.inv_cola('prueba-242m');
  v_res := v_res || jsonb_build_object('inv_cola', round(extract(epoch from clock_timestamp() - t0) * 1000),
                                       'servicios_producto', jsonb_array_length(x -> 'servicios_producto'), 'grupos', jsonb_array_length(x -> 'grupos'));
  select (x -> 'servicios_producto' -> 0 ->> 'regla_id')::uuid into v_r;
  t0 := clock_timestamp(); x := public.inv_servicio_producto_revisar(v_r, null);
  v_res := v_res || jsonb_build_object('servicio_revisar', round(extract(epoch from clock_timestamp() - t0) * 1000));
  t0 := clock_timestamp(); x := public.fe_sin_receptor();
  v_res := v_res || jsonb_build_object('fe_sin_receptor', round(extract(epoch from clock_timestamp() - t0) * 1000));
  t0 := clock_timestamp(); x := public.fe_sin_receptor_aceptar('prueba-242m', '310124209999', 'prueba242_gasto', 'medición');
  v_res := v_res || jsonb_build_object('aceptar', round(extract(epoch from clock_timestamp() - t0) * 1000), 'aceptados', x -> 'comprobantes');
  t0 := clock_timestamp(); x := public.fe_gastos_por_cuenta('prueba-242m', v_hoy - 399, v_hoy);
  v_res := v_res || jsonb_build_object('gastos_por_cuenta_400d', round(extract(epoch from clock_timestamp() - t0) * 1000),
                                       'gasto_prueba', (select y -> 'monto_crc' from jsonb_array_elements(x -> 'cuentas') y where y ->> 'cuenta' = 'prueba242_gasto'));
  t0 := clock_timestamp(); x := public.inv_cola('prueba-242m');
  v_res := v_res || jsonb_build_object('inv_cola_2', round(extract(epoch from clock_timestamp() - t0) * 1000));
  update public.fe_ajustes set corte_historico = v_corte0;   -- --staging: la batería sigue con su corte
  perform set_config('request.jwt.claims', '', true);
  raise exception '%', v_res::text;
end
$med242$;
"""


def medir_sql(x: int) -> str:
    return MEDIR.replace('@@N_FE@@', str(1300 * x)).replace('@@N_EM@@', str(56 * x))


def medir(local: bool, antes: bool = False) -> str:
    import os
    pre = 'begin;\n' + ('\n'.join(p.read_text() for p in PRELUDIOS) + '\n' if local else '') + ('' if antes else MIG.read_text() + '\n')
    return pre + compactar(medir_sql(int(os.environ.get('MEDIR_X', '1')))) + '\nrollback;\n'


if __name__ == '__main__':
    a = sys.argv[1:]
    local = '--local' in a
    conn = a[a.index('--psql') + 1] if '--psql' in a else None
    mutar = a[a.index('--mutar') + 1] if '--mutar' in a else None
    if conn and 'yiczgdti' in conn:
        sys.exit('242_pruebas: nunca contra PROD')
    if '--lista' in a:
        for k, (_, caen) in MUTACIONES.items():
            print(f'{k}: caen {", ".join(sorted(caen))}')
        print('METAS (P2, ms): ' + json.dumps(METAS))
        sys.exit(0)
    if '--medir' in a:
        print(medir(local, '--antes' in a))
        sys.exit(0)
    if '--staging' in a:
        # batería + medición (P2) en UNA transacción descartada: la medición deja su JSON en x.med242 en vez de cortar
        print(compactar(armar(False, 'staging', None)))
        sys.exit(0)
    if '--armar' in a or not conn:
        print(armar(local, '--extra' in a, mutar if mutar != 'todas' else None))
        sys.exit(0)
    if mutar is None:
        filas, res = correr(conn, armar(local, True, None))
        for f in filas:
            print('\t'.join(f))
        print(res)
        sys.exit(0 if 'TODO OK' in res else 1)
    malas = []
    for nombre in (MUTACIONES if mutar == 'todas' else [mutar]):
        filas, res = correr(conn, armar(local, False, nombre))
        caidos = {f[2].split(' ')[0] for f in filas if f[1].strip() == 'FALLA'}
        esperados = MUTACIONES[nombre][1]
        bien = bool(caidos) and esperados <= caidos
        print(f"{'✓' if bien else '✗'} {nombre}: caen {', '.join(sorted(caidos)) or 'NINGUNO'} (esperados {', '.join(sorted(esperados))}) · {res}")
        if not bien:
            malas.append(nombre)
    sys.exit(1 if malas else 0)
