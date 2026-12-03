#!/usr/bin/env python3
"""
Arma y corre scripts/sql/217_pruebas.sql (gasto por proveedor, SPEC-bandeja-compras-ia pieza 4: los 21 renglones salen con
un toque, deshacer exacto, cada línea en UN lugar entre producto · regla · servicio · gasto, D5 con vista / solo owner /
deshacer exacto, permisos, guarda y vuelta atrás) y la medición con volumen de prod (P2, R39). Todo termina en ROLLBACK.

  python3 scripts/sql/217_pruebas.py --armar [--local] [--mutar X]      # imprime la batería armada (psql)
  python3 scripts/sql/217_pruebas.py --psql "<conexión>" [--local] [--mutar todas | X]   # corre y dice si muerde
  python3 scripts/sql/217_pruebas.py --lista                             # mutaciones, casos que tienen que caer y METAS
  python3 scripts/sql/217_pruebas.py --medir [--local] [--psql "<conexión>"]   # P2: UN bloque DO (sirve para el conector de
                                                                         # STAGING); el resultado sale como ERROR JSON y,
                                                                         # con --psql, se compara contra METAS

--local: suma scripts/sql/207_preludio_local.sql y 211_preludio_local.sql (esquema REAL de staging/prod, R38) para un
  Postgres 16 armado con `HASTA=215 PGHOST=/tmp PGPORT=5499 PGUSER=pgv bash scripts/sql/local_armar_base.sh <base>`.
Necesita la 214 (inv_cola) y la 212 (fe_gastos_por_cuenta) y NO la 217. Staging (ref hwiatgic…, ledger 215 al 2-dic) o
local. Nunca contra PROD (ref yiczgdti…).
"""
from __future__ import annotations
import hashlib, json, re, subprocess, sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from sql_compacto import compactar  # noqa: E402  (R37: respeta los cuerpos dollar-quoted)

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/217_fe_emisor_gasto.sql'
ROLLBACK = RAIZ / 'scripts/sql/217_rollback.sql'
PRELUDIO = RAIZ / 'scripts/sql/207_preludio_local.sql'
PRELUDIO_211 = RAIZ / 'scripts/sql/211_preludio_local.sql'
BATERIA = RAIZ / 'scripts/sql/217_pruebas.sql'

# nombre → ([(texto, reemplazo)] sobre la migración, ids de casos que tienen que caer). Si la mutación toca inv_cola o
# fe_gastos_por_cuenta caen además 90b y 93 (la vuelta atrás exige el md5 de la 217 SIN mutar). El atajo de la NC en
# fe_gastos_por_cuenta (v_nc_sin, «217: ni emisor de gasto») no tiene mutación: solo evita llamar a _fe_notas, el resultado
# es el mismo con y sin él (es rendimiento, como el de la 212).
MUTACIONES: dict[str, tuple[list[tuple[str, str]], set[str]]] = {
    # la cola sigue ofreciendo las líneas del emisor de gasto (no salen con un toque)
    'cola_sin_gasto': ([("       and not (not lk.div63 and exists (select 1 from eg where eg.location_id = lk.loc and eg.cedula = lk.prov))\n", "")],
                       {'1b', '2b'}),
    # el gasto se lleva también la división 63 (la 211 la dejó una por una)
    'gasto_con_div63': ([("       and not (not lk.div63 and exists (select 1 from eg where", "       and not (true and exists (select 1 from eg where"),
                         ("                when not lin.div63 and eg.id is not null then 'gasto_emisor'   -- 217 (§3.4)",
                          "                when eg.id is not null then 'gasto_emisor'   -- 217 (§3.4)"),
                         ("                    case when not lin.div63 then eg.cuenta_pl end) as cuenta   -- 217",
                          "                    eg.cuenta_pl) as cuenta   -- 217")],
                        {'1b', '1e', '2b'}),
    # el gasto le gana a la regla de cuenta (doble decisión sobre la misma línea)
    'gasto_antes_que_regla': ([("           case when rp.id is not null then 'producto' when rc.id is not null then 'regla'\n                when lin.clase",
                                "           case when rp.id is not null then 'producto' when not lin.div63 and eg.id is not null then 'gasto_emisor' when rc.id is not null then 'regla'\n                when lin.clase")],
                              {'1e'}),
    # gastos: el origen dice gasto pero la cuenta no se toma (queda null = doble con sin_cuenta)
    'gasto_sin_cuenta': ([("                    case when not lin.div63 then eg.cuenta_pl end) as cuenta   -- 217", "                    null) as cuenta   -- 217")],
                         {'1e', '2a', '3b', '6d'}),
    # costo de ventas permitido como cuenta de gasto
    'acepta_costo_ventas': ([("c.activo and c.tipo <> 'costo_ventas')", "c.activo)")], {'4a'}),
    # el manager confirma
    'manager_confirma': ([("  if v_rol is null or v_rol not in ('owner', 'contador') then\n    raise exception 'Lo confirma el dueño o el contador'",
                           "  if v_rol is null or v_rol not in ('owner', 'contador', 'manager') then\n    raise exception 'Lo confirma el dueño o el contador'")],
                         {'5a'}),
    # el contador aplica D5
    'contador_aplica_d5': ([("  if p_aplicar and v_rol <> 'owner' then", "  if p_aplicar and v_rol not in ('owner', 'contador') then")], {'6b'}),
    # la vista de D5 aplica igual (no es solo vista)
    'vista_aplica': ([("  if not p_aplicar then\n    -- qué cambia en el P&L", "  if false then\n    -- qué cambia en el P&L")],
                     {'6a', '6c'}),
    # D5 no guarda el estado previo de las compras: deshacer las deja «vigente» (la «a confirmar» se pierde)
    'pase_sin_estado_previo': ([("       set estado = m ->> 'estado', motivo_estado = m ->> 'motivo_estado',", "       set estado = 'vigente', motivo_estado = 'volvio',")],
                               {'6f', '6g'}),
    # D5 deja inactivo también el artículo que comparte con otro proveedor
    'inactiva_compartido': ([("                      and not exists (select 1 from public.inv_linea_producto o where o.vigente and o.producto_id = p.id and not (o.id = any (v_reg)))\n", "")],
                            {'6a', '6c'}),
    # deshacer el pase pisa una llave reasociada en el medio
    'revertir_pisa': ([("     where r.id = v_r and not r.vigente and r.reemplazado_en = g.en\n       and not exists (select 1 from public.inv_linea_producto o where o.vigente and o.location_id = r.location_id\n                         and o.proveedor = r.proveedor and o.llave = r.llave)\n       and not exists (select 1 from public.fe_linea_cuenta o where o.vigente and o.location_id = r.location_id\n                         and o.proveedor = r.proveedor and o.llave = r.llave);",
                        "     where r.id = v_r and not r.vigente and r.reemplazado_en = g.en;")],
                      {'6h'}),
    # ronda 2 · guarda de la regla: deshacer pisa una llave reasociada a OTRO artículo
    'revertir_pisa_producto': ([("     where r.id = v_r and not r.vigente and r.reemplazado_en = g.en\n       and not exists (select 1 from public.inv_linea_producto o where o.vigente and o.location_id = r.location_id\n                         and o.proveedor = r.proveedor and o.llave = r.llave)\n",
                                 "     where r.id = v_r and not r.vigente and r.reemplazado_en = g.en\n")],
                               {'6l', '6m', '6n'}),
    # ronda 2 · guarda de la compra: vuelve aunque la línea ya tenga otra compra que cuenta
    'revertir_compra_doble': ([("       and not exists (select 1 from public.inv_movimientos o where o.origen_linea = x.origen_linea and o.estado <> 'reemplazado');",
                                "       and true;")],
                              {'6l', '6m', '6n'}),
    # ronda 2 · guarda del artículo: vuelve a activo aunque se haya tocado después del pase
    'revertir_producto_tocado': ([("     where x.id = (p ->> 'id')::uuid and not x.activo and x.actualizado_en = g.en;",
                                   "     where x.id = (p ->> 'id')::uuid and not x.activo;")],
                                 {'6n'}),
    # ronda 2 · D5 da de baja también la regla de la división 63
    'd5_con_div63': ([("  select coalesce(array_agg(r.id order by r.id) filter (where not (r.llave in (select llave from l63)",
                       "  select coalesce(array_agg(r.id order by r.id) filter (where true or not (r.llave in (select llave from l63)")],
                     {'6j', '6k'}),
    # ronda 2 · la vista no dice qué cuentas cambian
    'vista_sin_cuentas': ([("    return v_camb || jsonb_build_object('resultado', 'vista',", "    return jsonb_build_object('resultado', 'vista',")], {'6j'}),
    # deshacer la decisión no deshace el pase (quedan reglas dadas de baja sin decisión)
    'deshacer_sin_pase': ([("  if v_pase is not null then\n    v_pr := public._fe_emisor_gasto_pase_revertir(v_pase, v_nota);\n  end if;", "")],
                          {'6g'}),
    # confirmar cambia de cuenta sin dejar la anterior reemplazada
    'sin_reemplazo': ([("    update public.fe_emisor_gasto e set vigente = false, reemplazada_por = v_uid, reemplazada_en = now()\n     where e.vigente and e.location_id = p_local and e.cedula = v_ced;\n", "")],
                      {'3b', '3d'}),
    # guarda
    'sin_guarda_md5': ([("      raise exception '217: public.% no es la de la 214/212 (md5 distinto): se para sin tocar nada', o;", "      null;")], {'91', '92'}),
}

# P2: después / antes sobre la MISMA semilla (inv_cola y fe_gastos_por_cuenta) y ms absolutos (funciones nuevas)
METAS_RATIO: dict[str, float] = {
    'inv_cola': 1.10,            # owner, todos los locales
    'inv_cola_local': 1.10,      # owner, un local
    'gastos_400d': 1.10,         # fe_gastos_por_cuenta, un local, 400 días
}
METAS_MS: dict[str, float] = {
    'confirmar': 300.0,          # emisor con ~200 facturas
    'deshacer': 50.0,
    'pasar_vista': 300.0,
    'pasar_aplicar': 600.0,
    'pase_deshacer': 600.0,
}
METAS = {**{k: f'≤ ×{v:.2f}' for k, v in METAS_RATIO.items()}, **{k: f'≤ {v:.0f} ms' for k, v in METAS_MS.items()}}


def md5_cuerpo(texto: str, fn: str) -> str:
    m = re.search(r'create (?:or replace )?function public\.' + fn + r'\([\s\S]*?as \$function\$([\s\S]*?)\$function\$;', texto)
    assert m
    return hashlib.md5(re.sub(r'\s', '', m.group(1)).encode()).hexdigest()


def migracion(mutar: str | None) -> str:
    mig = MIG.read_text()
    if mutar:
        for viejo, nuevo in MUTACIONES[mutar][0]:
            if mig.count(viejo) != 1:
                sys.exit(f'mutación {mutar}: el texto calza {mig.count(viejo)} veces:\n{viejo}')
            mig = mig.replace(viejo, nuevo)
    return mig


def rollback_texto() -> str:
    rb = ROLLBACK.read_text()
    rb = re.sub(r'^begin;\n', '', rb, flags=re.M)
    rb = re.sub(r'^commit;\n', '', rb, flags=re.M)
    assert '$rb217$' not in rb
    return '$rb217$' + rb + '$rb217$'


def armar(local: bool, mutar: str | None = None) -> str:
    s = BATERIA.read_text()
    mig = migracion(mutar)
    assert '$mig217$' not in mig
    s = s.replace('-- @@preludio@@', PRELUDIO.read_text() + '\n' + PRELUDIO_211.read_text() if local else '-- (sin preludio: staging)')
    s = s.replace('-- @@217@@', mig)
    s = s.replace('@@217_texto@@', '$mig217$' + mig + '$mig217$')
    s = s.replace('@@217_rollback_texto@@', rollback_texto())
    s = s.replace('@@md5_cola@@', md5_cuerpo(mig, 'inv_cola')).replace('@@md5_gastos@@', md5_cuerpo(mig, 'fe_gastos_por_cuenta'))
    assert not re.search(r'@@(preludio|217\w*|md5_\w+)@@', s)
    return s


def correr(conn: str, sql: str) -> tuple[dict[str, bool], str]:
    if 'yiczgdti' in conn:
        sys.exit('217_pruebas: nunca contra PROD')
    r = subprocess.run(['psql', conn, '-X', '-q', '-At', '-F', '\t', '-v', 'ON_ERROR_STOP=1'], input=sql, text=True,
                       capture_output=True)
    res: dict[str, bool] = {}
    for linea in r.stdout.splitlines():
        p = linea.split('\t')
        if len(p) >= 3 and p[0].isdigit() and p[1].strip() in ('ok', 'FALLA'):
            clave = p[2].split(' ')[0]
            res[clave] = res.get(clave, True) and p[1].strip() == 'ok'
    return res, r.stdout + r.stderr


# ═════════════════════════════ P2: medición con volumen de prod ═════════════════════════════
# Prod (2-dic, solo lectura, conteos): 1217 FE, 5825 líneas, 435 reglas a producto vigentes (un emisor con 129),
# 4768 movimientos, 8 emisores de servicios. La semilla es la de la 214 (~1200 FE, ~5200 líneas, ~460 reglas, 300 fotos,
# 600 egresos) + los movimientos que arma inv_compras_sincronizar + un emisor de gasto con 25 reglas a artículo.
MEDIR = r"""
do $med217$
declare
  v_owner uuid := '00000000-0000-4000-8217-00000000aa01';
  v_mgr   uuid := '00000000-0000-4000-8217-00000000aa02';
  v_antes jsonb := '[]';
  v_desp  jsonb := '[]';
  v_ops   jsonb := '[]';
  v_semilla jsonb;
  v_ced   text := '310100021721';
  v_dec   uuid;
  v_pase  uuid;
  t0      timestamptz;
  o       jsonb;
  x       jsonb;
begin
  execute $f$create function pg_temp._ms(q text, n int) returns numeric[] language plpgsql as $b$
    declare t0 timestamptz; v numeric[] := '{}'; x jsonb;
    begin
      for i in 1..n loop
        t0 := clock_timestamp(); execute q into x;
        v := v || round((extract(epoch from clock_timestamp() - t0) * 1000)::numeric, 1);
      end loop;
      return v;
    end $b$$f$;
  execute $f$create function pg_temp._esc() returns jsonb language plpgsql as $b$
    declare j jsonb := '{}';
    begin
      perform public.inv_cola(null);   -- calentar
      j := j || jsonb_build_object('inv_cola', pg_temp._ms($q$select public.inv_cola(null)$q$, 3));
      j := j || jsonb_build_object('inv_cola_local', pg_temp._ms($q$select public.inv_cola('prueba-217a')$q$, 3));
      j := j || jsonb_build_object('gastos_400d', pg_temp._ms(format($q$select public.fe_gastos_por_cuenta('prueba-217a', %L, %L)$q$,
                                     (now() at time zone 'America/Costa_Rica')::date - 400, (now() at time zone 'America/Costa_Rica')::date), 3));
      return j;
    end $b$$f$;
  execute $f$create function pg_temp._med(r jsonb) returns jsonb language sql as $b$
    select jsonb_object_agg(k, (select to_jsonb(percentile_disc(0.5) within group (order by u)) from (
                     select v::numeric as u from jsonb_array_elements(r) e
                      cross join lateral jsonb_array_elements(case jsonb_typeof(e -> k) when 'array' then e -> k else jsonb_build_array(e -> k) end) v) z))
      from jsonb_object_keys(r -> 0) k
  $b$$f$;

@@semilla@@
  perform set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  perform public.inv_compras_sincronizar('prueba-217a');
  analyze public.inv_movimientos;
  v_semilla := v_semilla || jsonb_build_object('movimientos', (select count(*) from public.inv_movimientos where location_id = 'prueba-217a'),
    'reglas_emisor_gasto', (select count(*) from public.inv_linea_producto where vigente and location_id = 'prueba-217a' and proveedor = v_ced),
    'facturas_emisor_gasto', (select count(*) from public.fe_comprobantes where emisor_cedula = v_ced));

  -- ── ANTES (214/212) y DESPUÉS (217) ALTERNADOS en 3 rondas: … → 217 → operaciones → vuelta atrás
  for i in 1..3 loop
    v_antes := v_antes || jsonb_build_array(pg_temp._esc());
    execute @@217_texto@@;
    o := '{}';
    t0 := clock_timestamp(); x := public.fe_emisor_gasto_confirmar('prueba-217a', v_ced, 'mantenimiento');
    o := o || jsonb_build_object('confirmar', round((extract(epoch from clock_timestamp() - t0) * 1000)::numeric, 1));
    v_dec := (x ->> 'id')::uuid;
    v_desp := v_desp || jsonb_build_array(pg_temp._esc());
    t0 := clock_timestamp(); x := public.fe_emisor_gasto_pasar_anterior(v_dec);
    o := o || jsonb_build_object('pasar_vista', round((extract(epoch from clock_timestamp() - t0) * 1000)::numeric, 1), 'vista', x);
    t0 := clock_timestamp(); x := public.fe_emisor_gasto_pasar_anterior(v_dec, true);
    o := o || jsonb_build_object('pasar_aplicar', round((extract(epoch from clock_timestamp() - t0) * 1000)::numeric, 1));
    v_pase := (x ->> 'pase')::uuid;
    t0 := clock_timestamp(); x := public.fe_emisor_gasto_pase_deshacer(v_pase, 'medición P2');
    o := o || jsonb_build_object('pase_deshacer', round((extract(epoch from clock_timestamp() - t0) * 1000)::numeric, 1));
    t0 := clock_timestamp(); x := public.fe_emisor_gasto_deshacer(v_dec, 'medición P2');
    o := o || jsonb_build_object('deshacer', round((extract(epoch from clock_timestamp() - t0) * 1000)::numeric, 1));
    v_ops := v_ops || jsonb_build_array(o);
    execute @@217_rollback_texto@@;
  end loop;
  raise exception '%', jsonb_build_object('semilla', v_semilla, 'antes_ms', pg_temp._med(v_antes), 'despues_ms', pg_temp._med(v_desp),
    'operaciones_ms', pg_temp._med((select jsonb_agg(e - 'vista') from jsonb_array_elements(v_ops) e)),
    'vista_d5', v_ops -> 0 -> 'vista')::text;
end
$med217$;
"""


SEMILLA = r'''
  -- ── semilla ficticia ──────────────────────────────────────────────────────────────────────────────
  insert into public.locations (id, name, is_active) values ('prueba-217a', 'Local de prueba 217a', false),
    ('prueba-217b', 'Local de prueba 217b', false) on conflict (id) do nothing;
  insert into auth.users (id, raw_user_meta_data) values (v_owner, '{"full_name":"Ficticio 217 medir"}'), (v_mgr, '{"full_name":"Ficticio 217 medir B"}');
  update public.profiles set role = 'owner', is_active = true where id = v_owner;
  update public.profiles set role = 'manager', is_active = true where id = v_mgr;
  insert into public.profile_locations (profile_id, location_id) values (v_mgr, 'prueba-217b');
  -- corte = hace 30 días: 900 FE antes, 300 después (prod: corte 1-nov, FE desde el 1-jun)
  update public.fe_ajustes set corte_historico = (((now() at time zone 'America/Costa_Rica')::date - 30) + time '00:00') at time zone 'America/Costa_Rica';
  insert into public.inv_productos (location_id, nombre, unidad, area, categoria, cuenta_pl, creado_por, creado_rol)
  select 'prueba-217a', 'Producto ficticio 217-' || lpad(n::text, 3, '0'), 'ud', 'cocina', 'alimentos', 'alimentos', v_owner, 'owner'
    from generate_series(1, 390) n;
  -- 1200 FE: n ≤ 200 de 20 emisores de servicios (1 línea), el resto de 30 de mercadería (5 líneas, 25 códigos por
  -- emisor → ~750 llaves); 1 de cada 24 en el local b
  create temp table _m217 on commit drop as
  select n,
         case when n <= 200 then 1 + n % 20 else 21 + n % 30 end as em,
         case when n % 24 = 0 then 'prueba-217b' else 'prueba-217a' end as loc,
         '9217' || lpad(n::text, 46, '0') as clave,
         case when n % 4 <> 0 then now() - interval '31 days' - (n % 150) * interval '1 day'
              else now() - interval '1 day' - (n % 28) * interval '1 day' end as fecha,
         (1000 + (n * 37) % 9000)::numeric as total
    from generate_series(1, 1200) n;
  insert into public.fe_comprobantes (location_id, clave, tipo, consecutivo, moneda, tipo_cambio, xml_path, xml_sha256, estado_parseo, fuente,
                                      emisor_cedula, emisor_nombre, fecha_emision, total_comprobante, recibido_en)
  select m.loc, m.clave, case when m.n % 50 = 7 then 'nota_credito' else 'factura' end, lpad(m.n::text, 20, '0'), 'CRC', 1,
         'prueba-217/' || m.clave || '.xml', md5(m.clave) || md5(m.clave || 'b'), 'ok', 'prueba-217',
         '3101000217' || lpad(m.em::text, 2, '0'), 'Proveedor ficticio 217-' || m.em, m.fecha, m.total, m.fecha
    from _m217 m;
  insert into public.fe_lineas (comprobante_id, numero_linea, codigo_comercial, cabys, detalle, cantidad, unidad, subtotal, monto_total, impuesto_neto)
  select f.id, k,
         case when m.n <= 200 then 'S' || lpad(m.em::text, 2, '0') else 'G' || lpad(((m.n * 7 + k * 13) % 25)::text, 2, '0') end,
         case when m.n <= 200 then (case when m.em % 2 = 0 then '6921000000000' else '8410000000000' end) else '2300000000000' end,
         'Artículo ficticio ' || k, (1 + (m.n + k) % 4)::numeric,
         case when m.n <= 200 then (case when m.em % 2 = 0 then 'm³' else 'Sp' end) else 'Unid' end,
         round(m.total / case when m.n <= 200 then 1 else 5 end, 2), round(m.total / case when m.n <= 200 then 1 else 5 end, 2), 0
    from _m217 m join public.fe_comprobantes f on f.clave = m.clave
    cross join generate_series(1, case when m.n <= 200 then 1 else 5 end) k;
  -- ~430 reglas a producto y ~30 a cuenta (local a): la mitad de las llaves de mercadería queda sin asociar
  insert into public.inv_linea_producto (location_id, proveedor, llave, codigo_comercial, cabys, unidad, producto_id, factor, creado_por, creado_rol)
  select 'prueba-217a', '3101000217' || lpad(e::text, 2, '0'), public._inv_llave('G' || lpad(g::text, 2, '0'), null, null, 'unid'),
         'G' || lpad(g::text, 2, '0'), '2300000000000', 'unid',
         (select p.id from public.inv_productos p where p.location_id = 'prueba-217a' and p.nombre = 'Producto ficticio 217-' || lpad((1 + (e * 25 + g) % 390)::text, 3, '0')),
         1, v_owner, 'owner'
    from generate_series(21, 50) e cross join generate_series(0, 24) g
   where (e + g) % 7 < 4;
  insert into public.fe_linea_cuenta (location_id, proveedor, llave, codigo_comercial, cabys, unidad, cuenta_pl, creado_por, creado_rol)
  select 'prueba-217a', '3101000217' || lpad(e::text, 2, '0'), public._inv_llave('G' || lpad(g::text, 2, '0'), null, null, 'unid'),
         'G' || lpad(g::text, 2, '0'), '2300000000000', 'unid', 'descartables', v_owner, 'owner'
    from generate_series(21, 50) e cross join generate_series(0, 24) g
   where (e + g) % 25 = 4;
  -- 300 fotos (200 antes del corte) y 600 egresos de Caja sin foto, como en la 212 (fe_conciliacion va adentro de inv_cola)
  create temp table _f217 on commit drop as
  select n, 1 + (n * 7) % 1200 as fe_n,
         case when n <= 200 then now() - interval '31 days' - (n % 120) * interval '1 day' else now() - (n % 29) * interval '1 day' end as cuando
    from generate_series(1, 300) n;
  insert into public.cash_movements (created_by, movement_type, amount_crc, description, status, location_id)
  select v_owner, 'egreso_mercaderia', m.total, 'Prueba 217 medir ' || f.n, 'pendiente', m.loc
    from _f217 f join _m217 m on m.n = f.fe_n;
  insert into public.documents (image_path, sha256, clave_fe, tipo, raw_json, estado, linked_movement_id, created_at)
  select 'prueba-217/medir-' || f.n || '.jpg', md5('foto-217m-' || f.n), case when f.n % 3 = 0 then m.clave end, 'factura',
         jsonb_build_object('tipo', 'factura', 'proveedor_cedula', '3101000217' || lpad(m.em::text, 2, '0'), 'moneda', 'CRC',
                            'total', m.total + (f.n % 5) * 10, 'clave_fe', case when f.n % 3 = 0 then m.clave end,
                            'items', jsonb_build_array(jsonb_build_object('descripcion', 'Insumo', 'cantidad', 1, 'total', m.total))),
         'procesado', cm.id, f.cuando
    from _f217 f join _m217 m on m.n = f.fe_n
    join public.cash_movements cm on cm.description = 'Prueba 217 medir ' || f.n;
  insert into public.cash_movements (created_by, movement_type, amount_crc, description, status, location_id, created_at)
  select v_owner, case when k % 3 = 0 then 'egreso_mercaderia' else 'egreso_operativo' end,
         (1000 + ((k % 300) * 37) % 9000)::numeric, 'Prueba 217 medir egreso ' || k, 'aprobado',
         case when k % 24 = 0 then 'prueba-217b' else 'prueba-217a' end, now() - (k % 200) * interval '1 day'
    from generate_series(1, 600) k;
  insert into public.fe_emisor_servicio (location_id, cedula, es_servicio, pago, cuenta_pl, por, rol)
  select 'prueba-217a', '3101000217' || lpad(e::text, 2, '0'), true, 'banco', 'servicios', v_owner, 'owner'
    from generate_series(1, 20) e;
  analyze public.fe_comprobantes; analyze public.fe_lineas; analyze public.documents; analyze public.cash_movements;
  analyze public.inv_linea_producto; analyze public.fe_linea_cuenta;
  v_semilla := jsonb_build_object(
    'fe', (select count(*) from public.fe_comprobantes where fuente = 'prueba-217'),
    'lineas', (select count(*) from public.fe_lineas l join public.fe_comprobantes c on c.id = l.comprobante_id where c.fuente = 'prueba-217'),
    'historicas', (select count(*) from public.fe_comprobantes where fuente = 'prueba-217' and fecha_emision < public.fe_corte_historico()),
    'reglas', (select count(*) from public.inv_linea_producto where creado_por = v_owner) + (select count(*) from public.fe_linea_cuenta where creado_por = v_owner));

'''


def medir(local: bool = False) -> str:
    mig = MIG.read_text()
    assert '$mig217$' not in mig
    # local: preludios (R38) en la misma transacción; el DO termina en ERROR → la transacción se descarta
    pre = 'begin;\n' + PRELUDIO.read_text() + '\n' + PRELUDIO_211.read_text() + '\n' if local else ''
    return pre + compactar(MEDIR.replace('@@semilla@@', SEMILLA).replace('@@217_texto@@', '$mig217$' + mig + '$mig217$')
                     .replace('@@217_rollback_texto@@', rollback_texto()))


# Ruido de la medición (A/A local de la 214: ×0,91 a ×1,02). Entre la meta y la meta + RUIDO el veredicto es «≈».
RUIDO = 0.05


def contra_metas(r: dict) -> list[str]:
    out = []
    for k, tope in METAS_RATIO.items():
        a, d = r['antes_ms'][k], r['despues_ms'][k]
        ratio = d / a if a else float('inf')
        marca = '✓' if ratio <= tope else '≈' if ratio <= tope + RUIDO else '✗'
        out.append(f"{marca} {k}: {a} → {d} ms (×{ratio:.2f}, meta ≤ ×{tope:.2f})")
    for k, tope in METAS_MS.items():
        v = r['operaciones_ms'][k]
        out.append(f"{'✓' if v <= tope else '✗'} {k}: {v} ms (meta ≤ {tope:.0f} ms)")
    return out


if __name__ == '__main__':
    a = sys.argv[1:]
    local = '--local' in a
    conn = a[a.index('--psql') + 1] if '--psql' in a else None
    if conn and 'yiczgdti' in conn:
        sys.exit('217_pruebas: nunca contra PROD')
    if '--lista' in a:
        for k, (_, caen) in MUTACIONES.items():
            print(f'{k}: caen {", ".join(sorted(caen))}')
        print('METAS (P2): ' + ', '.join(f'{k} {v}' for k, v in METAS.items()))
        sys.exit(0)
    if '--medir' in a:
        sql = medir(local)
        if not conn:
            print(sql)
            sys.exit(0)
        r = subprocess.run(['psql', conn, '-X', '-q'], input=sql, text=True, capture_output=True)
        m = re.search(r'ERROR:\s+(\{.*\})', r.stderr)
        if not m:
            print(r.stderr + r.stdout)
            sys.exit(1)
        res = json.loads(m.group(1))
        print(json.dumps(res, indent=1, ensure_ascii=False))
        lineas = contra_metas(res)
        print('\n'.join(lineas))
        sys.exit(1 if any(x.startswith('✗') for x in lineas) else 0)
    mutar = a[a.index('--mutar') + 1] if '--mutar' in a else None
    if '--armar' in a:
        print(armar(local, None if mutar == 'todas' else mutar))
        sys.exit(0)
    if not conn:
        sys.exit(__doc__)
    if mutar is None:
        res, salida = correr(conn, armar(local))
        print(salida)
        sys.exit(0 if res and all(res.values()) else 1)
    nombres = list(MUTACIONES) if mutar == 'todas' else [mutar]
    malas = 0
    for nombre in nombres:
        res, salida = correr(conn, armar(local, nombre))
        caen = {k for k, v in res.items() if not v}
        faltan = MUTACIONES[nombre][1] - caen
        if not res:
            print(f'✗ {nombre}: la batería no corrió\n{salida[-1500:]}')
            malas += 1
        elif faltan:
            print(f'✗ {nombre}: NO cayeron {sorted(faltan)} (cayeron {sorted(caen)})')
            malas += 1
        else:
            print(f'✓ {nombre}: caen {len(caen)} ({", ".join(sorted(caen))})')
    sys.exit(1 if malas else 0)
