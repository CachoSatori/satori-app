#!/usr/bin/env python3
"""
Arma y corre scripts/sql/212_pruebas.sql (nota de crédito / débito por referencia: vínculo, efecto, costos, gastos,
saldo a favor, aviso de la Bandeja, permisos, fe_ingestar, guarda y vuelta atrás) y la medición con volumen de prod
(P2, R39). Todo termina en ROLLBACK: no deja nada.

  python3 scripts/sql/212_pruebas.py --armar [--local] [--mutar X]      # imprime la batería armada (psql)
  python3 scripts/sql/212_pruebas.py --psql "<conexión>" [--local] [--mutar todas | X]   # corre y dice si muerde
  python3 scripts/sql/212_pruebas.py --lista                             # mutaciones y casos que tienen que caer
  python3 scripts/sql/212_pruebas.py --medir [--psql "<conexión>"]       # P2: UN bloque DO (sirve para el conector de
                                                                         # STAGING); el resultado sale como ERROR JSON

--local: suma scripts/sql/207_preludio_local.sql y 211_preludio_local.sql (esquema REAL de staging/prod, R38) para un
  Postgres 16 armado con `HASTA=211 PGHOST=/tmp PGPORT=5499 PGUSER=pgv bash scripts/sql/local_armar_base.sh <base>`.
Necesita la 211 y NO la 212. Staging (ref hwiatgic…) o local. Nunca contra PROD (ref yiczgdti…).
"""
from __future__ import annotations
import json, re, subprocess, sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from sql_compacto import compactar  # noqa: E402  (R37: respeta los cuerpos dollar-quoted)

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/212_fe_nc_referencia.sql'
ROLLBACK = RAIZ / 'scripts/sql/212_rollback.sql'
PRELUDIO = RAIZ / 'scripts/sql/207_preludio_local.sql'
PRELUDIO_211 = RAIZ / 'scripts/sql/211_preludio_local.sql'
BATERIA = RAIZ / 'scripts/sql/212_pruebas.sql'
CASOS = RAIZ / 'src/shared/fe/refEfecto.casos.json'

# P2 (R39): metas de --medir que lee scripts/ci/bateria_pr.py con ast (sin ejecutar este archivo). Clave de antes_ms /
# despues_ms → techo absoluto en ms y, opcional, máximo × sobre el «antes». Las de SPEC-212 §8 y del prompt de staging del #423;
# manager, las del owner.
METAS = {
    'conciliacion_120': {'max_ms': 2000, 'max_x': 1.2}, 'conciliacion_400': {'max_ms': 3000},
    'inv_cola': {'max_ms': 3000, 'max_x': 1.2}, 'gastos_mes': {'max_ms': 1000}, 'gastos_mes_sin_nc': {'max_ms': 1000, 'max_x': 1.2},
    'sincronizar_1': {'max_ms': 3000}, 'sincronizar_2': {'max_ms': 1000},
    'nota_decidir': {'max_ms': 1000}, 'saldos_a_favor': {'max_ms': 1000},
    'manager_conciliacion_120': {'max_ms': 2000}, 'manager_inv_cola': {'max_ms': 3000},
}

# nombre → ([(texto, reemplazo)] sobre la migración, ids de casos que tienen que caer)
MUTACIONES: dict[str, tuple[list[tuple[str, str]], set[str]]] = {
    # vínculo (§4.1)
    'sin_mismo_emisor': ([("                when f.ced <> ns.ced then 'otro_emisor'\n", "")], {'N8'}),
    'consecutivo_sin_unicidad': ([("                        and fc.el is not distinct from ns.el and fc.n = 1\n",
                                   "                        and fc.el is not distinct from ns.el\n")], {'N14'}),
    'sin_espera': ([("ns.f_em <= 15 then 'espera_factura'", "ns.f_em <= 0 then 'espera_factura'")], {'N6a', 'N6b'}),
    # efecto (§4.2)
    'monto_no_manda': ([("                when abs(lf.ftotal - s.snc + s.snd) <= lf.margen then 'anula'\n", "")],
                       {'N1', 'N10', 'N13', 'N14', 'N15'}),
    'sin_excede': ([("                when s.snc > lf.ftotal + lf.margen then 'excede'\n", "")], {'N11'}),
    'sin_calce_ignorado': ([("case when pre.efecto0 = 'devolucion' and pre.efecto_manual is null and coalesce(sc.sin, 0) > 0 then 'por_decidir'",
                             "case when false then 'por_decidir'")], {'N3b'}),
    'sustituye_sin_aviso': ([("               when j.sx_otra is not null then 'para_revisar'   -- 212 (D9)\n", "")], {'N19'}),
    # costos (D3, D4)
    'no_excluir_anuladas': ([("      if r.tipo <> 'nota_credito' and v_anul ? r.cid::text then",
                              "      if false and r.tipo <> 'nota_credito' and v_anul ? r.cid::text then")], {'N1', 'N10', 'N13'}),
    'nc_sin_efecto_a_stock': ([("        if v_tope is null then\n          continue;", "        if v_tope is null then\n          v_tope := r.cantidad;")],
                              {'N1', 'N5', 'N10'}),
    'sin_tope': ([("        if v_tope < r.cantidad then", "        if false then")], {'N20'}),
    'sin_volver': ([(" or m.motivo_estado like 'anulada_nc:%')   -- 212", ")   -- 212")], {'N12'}),
    # gastos (D6) y saldo a favor (§4.3)
    'gastos_sin_herencia': ([("     where res0.en_periodo and res0.origen = 'sin_cuenta' and res0.tipo = 'nota_credito'\n  ), agg",
                              "     where false\n  ), agg")], {'N4g'}),
    'saldo_ignora_descontado': ([("                   where n ->> 'tipo' = 'nota_credito' and not coalesce((n ->> 'descontado')::boolean, false)",
                                  "                   where n ->> 'tipo' = 'nota_credito'")], {'N17c'}),
    # permisos (D8, N18)
    'saltar_guarda_rol': ([("  if v_rol is null or v_rol not in ('owner', 'contador') then\n    raise exception 'Lo decide el dueño o el contador'",
                            "  if v_rol is null then\n    raise exception 'Lo decide el dueño o el contador'")], {'N18a'}),
    'deshacer_manager': ([("  if v_rol is null or v_rol not in ('owner', 'contador') then\n    raise exception 'Lo deshace el dueño o el contador'",
                           "  if v_rol is null then\n    raise exception 'Lo deshace el dueño o el contador'")], {'N18a'}),
    'rls_referencias_abierta': ([("         or ((select public.get_my_role()) = 'manager'\n             and exists (select 1 from public.fe_comprobantes c\n",
                                  "         or ((select public.get_my_role()) = 'manager'\n             or exists (select 1 from public.fe_comprobantes c\n")], {'N18b'}),
    'aviso_sin_local': ([("  if not found or v_f.el is null or not public.puede_ver_local(v_f.el) then", "  if not found then")], {'A1'}),
    # ronda 2: NC informativa (sin efecto) fuera de anula/excede y del esperado
    'informativa_suma': ([("\n                                             and coalesce(lf.efecto_manual, lf.clase) <> 'sin_efecto'), 0) as snc,",
                           "), 0) as snc,")], {'N28', 'N29', 'N31', 'A4'}),   # ronda 3: N27 sola ya no depende de la suma (sin_efecto va antes)
    'informativa_baja_esperado_cruce': ([("sum(case when efecto in ('sustituye', 'sin_efecto') then 0 when tipo = 'nota_credito'",
                                          "sum(case when efecto = 'sustituye' then 0 when tipo = 'nota_credito'")], {'N27b', 'N28'}),
    'informativa_baja_esperado_aviso': ([("'esperado', v_f.total + sum(case when x.efecto in ('sustituye', 'sin_efecto') then 0",
                                          "'esperado', v_f.total + sum(case when x.efecto = 'sustituye' then 0")], {'A3'}),
    'informativa_resta_historica': ([("sum(case when x.efecto in ('sustituye', 'sin_efecto') then 0 when x.nota_tipo = 'nota_credito' then -x.monto else x.monto end) as aj",
                                      "sum(case when x.efecto = 'sustituye' then 0 when x.nota_tipo = 'nota_credito' then -x.monto else x.monto end) as aj")], {'H27'}),
    # ronda 2: saldos a favor solo owner y contador (decisión del dueño)
    'saldos_manager': ([("  if v_rol is null or v_rol not in ('owner', 'contador') then\n    raise exception 'Los saldos a favor los ven el dueño y el contador'",
                         "  if v_rol is null then\n    raise exception 'Los saldos a favor los ven el dueño y el contador'")], {'N18e'}),
    'saldo_manager_conciliacion': ([("'saldo_a_favor', case when v_todos and coalesce(fe2.g_status", "'saldo_a_favor', case when coalesce(fe2.g_status")], {'N18f'}),
    # ronda 2 (P2): gastos llama a _fe_notas solo si hay NC sin cuenta; si se saltara siempre, D6 cae
    'gastos_salta_siempre': ([("     where v_nc_sin   -- 212 (P2)", "     where false   -- 212 (P2)")], {'N4g'}),
    # ronda 3: la informativa es sin_efecto ANTES de excede/anula (orden viejo → hereda el efecto de las otras notas)
    'informativa_hereda_efecto': ([("                when lf.clase = 'sin_efecto' then 'sin_efecto'\n                when s.snc > lf.ftotal + lf.margen then 'excede'\n",
                                    "                when s.snc > lf.ftotal + lf.margen then 'excede'\n"),
                                   ("                when lf.clase = 'ajuste_precio' then 'ajuste_precio'\n                else 'por_decidir' end as efecto0",
                                    "                when lf.clase = 'ajuste_precio' then 'ajuste_precio'\n                when lf.clase = 'sin_efecto' then 'sin_efecto'\n                else 'por_decidir' end as efecto0")],
                                  {'N29', 'N30', 'N31', 'A4'}),
    # ronda 3: la decisión a mano «sin efecto» (efecto_manual) manda sobre lo automático
    'ignora_efecto_manual': ([("                when lf.efecto_manual is not null then lf.efecto_manual\n", "")], {'N32'}),
    # guarda
    'sin_guarda_md5': ([("      raise exception '212: public.% no es la de la 201/211 (md5 distinto): se para sin tocar nada', o;", "      null;")], {'91'}),
}


def casos_sql() -> str:
    casos = json.loads(CASOS.read_text())['casos']
    q = lambda v: 'null' if v is None else "'" + v.replace("'", "''") + "'"
    return 'insert into _cr212 (id, version, codigo, esperado) values\n' + ',\n'.join(
        f"  ({q(c['id'])}, {q(c['version'])}, {q(c['codigo'])}, {q(c['esperado'])})" for c in casos) + ';'


def migracion(mutar: str | None) -> str:
    mig = MIG.read_text()
    if mutar:
        for viejo, nuevo in MUTACIONES[mutar][0]:
            if mig.count(viejo) != 1:
                sys.exit(f'mutación {mutar}: el texto calza {mig.count(viejo)} veces:\n{viejo}')
            mig = mig.replace(viejo, nuevo)
    return mig


def armar(local: bool, mutar: str | None = None) -> str:
    s = BATERIA.read_text()
    mig = migracion(mutar)
    rb = ROLLBACK.read_text()
    rb = re.sub(r'^begin;\n', '', rb, flags=re.M)
    rb = re.sub(r'^commit;\n', '', rb, flags=re.M)
    assert '$mig212$' not in mig
    s = s.replace('-- @@preludio@@', PRELUDIO.read_text() + '\n' + PRELUDIO_211.read_text() if local else '-- (sin preludio: staging)')
    s = s.replace('-- @@casos_ref@@', casos_sql())
    s = s.replace('-- @@212@@', mig)
    s = s.replace('@@212_texto@@', '$mig212$' + mig + '$mig212$')
    s = s.replace('-- @@212_rollback@@', rb)
    assert '@@212' not in s and '@@casos' not in s and '@@preludio' not in s
    return s


def correr(conn: str, sql: str) -> tuple[dict[str, bool], str]:
    if 'yiczgdti' in conn:
        sys.exit('212_pruebas: nunca contra PROD')
    r = subprocess.run(['psql', conn, '-X', '-q', '-At', '-F', '\t', '-v', 'ON_ERROR_STOP=1'], input=sql, text=True,
                       capture_output=True)
    res: dict[str, bool] = {}
    for linea in r.stdout.splitlines():
        p = linea.split('\t')
        if len(p) >= 3 and p[0].isdigit() and p[1].strip() in ('ok', 'FALLA'):
            nombre = p[2]
            clave = nombre.split(' ')[1] if nombre.startswith('C ') else nombre.split(' ')[0]
            res[clave] = res.get(clave, True) and p[1].strip() == 'ok'
    return res, r.stdout + r.stderr


# ═════════════════════════════ P2: medición con volumen de prod ═════════════════════════════
MEDIR = r'''
do $med212$
declare
  v_owner uuid := '00000000-0000-4000-8212-00000000aa01';
  v_mgr   uuid := '00000000-0000-4000-8212-00000000aa02';
  v_res   jsonb := '{}';
  v_antes jsonb;
  v_desp  jsonb;
  v_semilla jsonb;
begin
  execute $f$create function pg_temp._ms(q text, n int) returns numeric language plpgsql as $b$
    declare t0 timestamptz; v numeric[] := '{}'; x jsonb;
    begin
      for i in 1..n loop
        t0 := clock_timestamp(); execute q into x;
        v := v || round((extract(epoch from clock_timestamp() - t0) * 1000)::numeric, 1);
      end loop;
      return (select percentile_disc(0.5) within group (order by u) from unnest(v) u);
    end $b$$f$;
  execute $f$create function pg_temp._esc(own uuid, mgr uuid, fase text) returns jsonb language plpgsql as $b$
    declare j jsonb := '{}'; nuevo boolean := to_regprocedure('public._fe_notas(text,date)') is not null; x jsonb; v_n uuid;
    begin
      perform set_config('request.jwt.claims', json_build_object('sub', own, 'role', 'authenticated')::text, true);
      j := j || jsonb_build_object('sincronizar_1', pg_temp._ms($q$select public.inv_compras_sincronizar('prueba-212a')$q$, 1));
      j := j || jsonb_build_object('sincronizar_2', pg_temp._ms($q$select public.inv_compras_sincronizar('prueba-212a')$q$, 3));
      j := j || jsonb_build_object('conciliacion_120', pg_temp._ms($q$select public.fe_conciliacion('prueba-212a', 120)$q$, 3));
      j := j || jsonb_build_object('conciliacion_400', pg_temp._ms($q$select public.fe_conciliacion('prueba-212a', 400)$q$, 3));
      j := j || jsonb_build_object('inv_cola', pg_temp._ms($q$select public.inv_cola('prueba-212a')$q$, 3));
      j := j || jsonb_build_object('gastos_mes', pg_temp._ms(format('select public.fe_gastos_por_cuenta(%L, %L, %L)',
                   'prueba-212a', (now() at time zone 'America/Costa_Rica')::date - 30, (now() at time zone 'America/Costa_Rica')::date), 3));
      -- ronda 2 (P2): mes SIN notas de crédito (las 60 notas son de ayer): ahí la 212 no llama a _fe_notas
      j := j || jsonb_build_object('gastos_mes_sin_nc', pg_temp._ms(format('select public.fe_gastos_por_cuenta(%L, %L, %L)',
                   'prueba-212a', (now() at time zone 'America/Costa_Rica')::date - 59, (now() at time zone 'America/Costa_Rica')::date - 30), 3));
      if nuevo then
        j := j || jsonb_build_object('fe_notas', pg_temp._ms($q$select count(*)::text::jsonb from public._fe_notas(null, null)$q$, 3));
        j := j || jsonb_build_object('saldos_a_favor', pg_temp._ms($q$select public.fe_saldos_a_favor('prueba-212a')$q$, 3));
        select x2.nota_id into v_n from public._fe_notas(null, null) x2 where x2.vinculo = 'unida' order by x2.nota_id limit 1;
        j := j || jsonb_build_object('nota_decidir', pg_temp._ms(format('select public.fe_nota_decidir(%L, ''efecto'', null, ''ajuste_precio'', ''Medición P2'', false)', v_n), 1));
        j := j || jsonb_build_object('aviso_bandeja', pg_temp._ms($q$select public.fe_factura_notas_aviso((select c.clave from public.fe_comprobantes c where c.fuente = 'prueba-212' and c.tipo = 'factura' and c.id in (select x3.factura_id from public._fe_notas(null, null) x3) limit 1))$q$, 3));
        x := public.fe_conciliacion('prueba-212a', 400);
        j := j || jsonb_build_object('estados_comprobantes', (select jsonb_object_agg(e, n) from (select r ->> 'estado' as e, count(*) as n
                     from jsonb_array_elements(x -> 'comprobantes') r group by 1) z),
                                     'efectos', (select jsonb_object_agg(e, n) from (select coalesce(x4.vinculo || '/' || x4.efecto, x4.vinculo) as e, count(*) as n
                     from public._fe_notas(null, null) x4 group by 1) z));
      end if;
      perform set_config('request.jwt.claims', json_build_object('sub', mgr, 'role', 'authenticated')::text, true);
      j := j || jsonb_build_object('manager_conciliacion_120', pg_temp._ms($q$select public.fe_conciliacion(null, 120)$q$, 3));
      j := j || jsonb_build_object('manager_inv_cola', pg_temp._ms($q$select public.inv_cola(null)$q$, 3));
      perform set_config('request.jwt.claims', '', true);
      return j;
    end $b$$f$;

  -- ── semilla ficticia (volumen de §7) ──────────────────────────────────────────────────────────────
  insert into public.locations (id, name, is_active) values ('prueba-212a', 'Local de prueba 212a', false),
    ('prueba-212b', 'Local de prueba 212b', false) on conflict (id) do nothing;
  insert into auth.users (id, raw_user_meta_data) values (v_owner, '{"full_name":"Ficticio 212 medir"}'), (v_mgr, '{"full_name":"Ficticio 212 medir B"}');
  update public.profiles set role = 'owner', is_active = true where id = v_owner;
  update public.profiles set role = 'manager', is_active = true where id = v_mgr;
  insert into public.profile_locations (profile_id, location_id) values (v_mgr, 'prueba-212b');
  -- corte = hace 60 días: 900 FE históricas antes, 300 después
  update public.fe_ajustes set corte_historico = (((now() at time zone 'America/Costa_Rica')::date - 60) + time '00:00') at time zone 'America/Costa_Rica';
  insert into public.inv_productos (location_id, nombre, unidad, area, categoria, cuenta_pl, creado_por, creado_rol)
  select 'prueba-212a', 'Producto ficticio 212-' || lpad(n::text, 3, '0'), 'ud', 'cocina', 'alimentos', 'alimentos', v_owner, 'owner'
    from generate_series(1, 101) n;
  -- 1200 FE: n ≤ 300 de 20 emisores de servicios (1 línea), el resto de 30 de mercadería (6 líneas); 50 en el local b
  create temp table _m212 on commit drop as
  select n,
         case when n <= 300 then 1 + n % 20 else 21 + n % 30 end as em,
         case when n % 24 = 0 then 'prueba-212b' else 'prueba-212a' end as loc,
         '9212' || lpad(n::text, 46, '0') as clave,
         -- n impares antes del corte (900 en total), el resto después
         case when n % 4 <> 0 then now() - interval '61 days' - (n % 180) * interval '1 day'
              else now() - interval '1 day' - (n % 58) * interval '1 day' end as fecha,
         (1000 + (n * 37) % 9000)::numeric as total
    from generate_series(1, 1200) n;
  insert into public.fe_comprobantes (location_id, clave, tipo, consecutivo, moneda, tipo_cambio, xml_path, xml_sha256, estado_parseo, fuente,
                                      emisor_cedula, emisor_nombre, fecha_emision, total_comprobante, recibido_en)
  select m.loc, m.clave, 'factura', lpad(m.n::text, 20, '0'), 'CRC', 1, 'prueba-212/' || m.clave || '.xml', md5(m.clave) || md5(m.clave || 'b'), 'ok', 'prueba-212',
         '3101000212' || lpad(m.em::text, 2, '0'), 'Proveedor ficticio 212-' || m.em, m.fecha, m.total, m.fecha
    from _m212 m;
  insert into public.fe_lineas (comprobante_id, numero_linea, codigo_comercial, cabys, detalle, cantidad, unidad, subtotal, monto_total, impuesto_neto)
  select f.id, k,
         case when m.n <= 300 then 'S' || lpad((m.em)::text, 2, '0') else 'G' || lpad(((m.n + k) % 40)::text, 2, '0') end,
         case when m.n <= 300 then (case when m.em % 2 = 0 then '6921000000000' else '8410000000000' end) else '2300000000000' end,
         'Artículo ficticio ' || k, (1 + (m.n + k) % 4)::numeric,
         case when m.n <= 300 then (case when m.em % 2 = 0 then 'm³' else 'Sp' end) else 'Unid' end,
         round(m.total / case when m.n <= 300 then 1 else 6 end, 2), round(m.total / case when m.n <= 300 then 1 else 6 end, 2), 0
    from _m212 m join public.fe_comprobantes f on f.clave = m.clave
    cross join generate_series(1, case when m.n <= 300 then 1 else 6 end) k;
  -- 110 reglas: 100 a producto (G00..G39 de 3 emisores de mercadería, menos 20) y 10 a cuenta
  insert into public.inv_linea_producto (location_id, proveedor, llave, codigo_comercial, cabys, unidad, producto_id, factor, creado_por, creado_rol)
  select 'prueba-212a', '3101000212' || lpad(e::text, 2, '0'), public._inv_llave('G' || lpad(g::text, 2, '0'), null, null, 'unid'),
         'G' || lpad(g::text, 2, '0'), '2300000000000', 'unid',
         (select p.id from public.inv_productos p where p.location_id = 'prueba-212a' and p.nombre = 'Producto ficticio 212-' || lpad((1 + (e * 40 + g) % 100)::text, 3, '0')),
         1, v_owner, 'owner'
    from generate_series(21, 23) e cross join generate_series(0, 39) g
   where (e - 21) * 40 + g < 100;
  insert into public.fe_linea_cuenta (location_id, proveedor, llave, codigo_comercial, cabys, unidad, cuenta_pl, creado_por, creado_rol)
  select 'prueba-212a', '3101000212' || lpad(e::text, 2, '0'), public._inv_llave('G' || lpad(g::text, 2, '0'), null, null, 'unid'),
         'G' || lpad(g::text, 2, '0'), '2300000000000', 'unid', 'descartables', v_owner, 'owner'
    from generate_series(24, 24) e cross join generate_series(0, 9) g;
  -- 600 fotos vigentes (400 antes del corte): con cédula de un emisor, 1/3 con la clave de una FE
  create temp table _f212 on commit drop as
  select n, 1 + (n * 7) % 1200 as fe_n,
         case when n <= 400 then now() - interval '61 days' - (n % 150) * interval '1 day' else now() - (n % 59) * interval '1 day' end as cuando
    from generate_series(1, 600) n;
  insert into public.cash_movements (created_by, movement_type, amount_crc, description, status, location_id)
  select v_owner, 'egreso_mercaderia', m.total, 'Prueba 212 medir ' || f.n, 'pendiente', m.loc
    from _f212 f join _m212 m on m.n = f.fe_n;
  insert into public.documents (image_path, sha256, clave_fe, tipo, raw_json, estado, linked_movement_id, created_at)
  select 'prueba-212/medir-' || f.n || '.jpg', md5('foto-212m-' || f.n), case when f.n % 3 = 0 then m.clave end, 'factura',
         jsonb_build_object('tipo', 'factura', 'proveedor_cedula', '3101000212' || lpad(m.em::text, 2, '0'), 'moneda', 'CRC',
                            'total', m.total + (f.n % 5) * 10, 'clave_fe', case when f.n % 3 = 0 then m.clave end,
                            'items', jsonb_build_array(jsonb_build_object('descripcion', 'Insumo', 'cantidad', 1, 'total', m.total))),
         'procesado', cm.id, f.cuando
    from _f212 f join _m212 m on m.n = f.fe_n
    join public.cash_movements cm on cm.description = 'Prueba 212 medir ' || f.n;
  -- ronda 2: 2200 egresos de Caja SIN foto (prod 1-dic: ~2800 movimientos, 620 egresos sin foto): montos de las FE de
  -- servicio (muchos candidatos posibles) y fechas en los últimos 200 días
  insert into public.cash_movements (created_by, movement_type, amount_crc, description, status, location_id, created_at)
  select v_owner, case when k % 3 = 0 then 'egreso_mercaderia' else 'egreso_operativo' end,   -- TEXT (R38)
         (1000 + ((k % 300) * 37) % 9000)::numeric, 'Prueba 212 medir egreso ' || k, 'aprobado',
         case when k % 24 = 0 then 'prueba-212b' else 'prueba-212a' end, now() - (k % 200) * interval '1 day'
    from generate_series(1, 2200) k;
  -- 212: 60 notas ficticias en 40 facturas de mercadería posteriores al corte (local a): 20 anulan del todo (01), 20
  -- devuelven una línea que calza (06), 20 son ajuste de precio del 10 % (02), con ref_* como las deja el lector de hoy
  create temp table _n212 on commit drop as
  select k, f.n as fn, f.clave as fclave, f.em, f.total
    from generate_series(1, 60) k
    join (select m.*, row_number() over (order by m.n) as r from _m212 m where m.n > 300 and m.n % 4 = 0 and m.loc = 'prueba-212a') f
      on f.r = case when k <= 40 then k else k - 20 end;
  insert into public.fe_comprobantes (location_id, clave, tipo, version_xml, consecutivo, moneda, tipo_cambio, xml_path, xml_sha256, estado_parseo, fuente,
                                      emisor_cedula, emisor_nombre, fecha_emision, total_comprobante, recibido_en, ref_tipo_doc, ref_clave, ref_codigo)
  select 'prueba-212a', '8212' || lpad(x.k::text, 46, '0'), 'nota_credito', '4.4', lpad((5000 + x.k)::text, 20, '0'), 'CRC', 1,
         'prueba-212/n' || x.k || '.xml', md5('n' || x.k) || md5('n' || x.k || 'b'), 'ok', 'prueba-212',
         '3101000212' || lpad(x.em::text, 2, '0'), 'Proveedor ficticio 212-' || x.em, now() - interval '1 day', 
         case when x.k <= 20 then x.total when x.k <= 40 then round(x.total / 6, 2) else round(x.total / 10, 2) end, now(),
         '01', x.fclave, case when x.k <= 20 then '01' when x.k <= 40 then '06' else '02' end
    from _n212 x;
  insert into public.fe_lineas (comprobante_id, numero_linea, codigo_comercial, cabys, detalle, cantidad, unidad, subtotal, monto_total, impuesto_neto)
  select c.id, 1, case when x.k <= 40 then l.codigo_comercial else 'AJUSTE' end, '2300000000000', 'Artículo ficticio', 1, 'Unid',
         c.total_comprobante, c.total_comprobante, 0
    from _n212 x join public.fe_comprobantes c on c.clave = '8212' || lpad(x.k::text, 46, '0')
    join public.fe_comprobantes f on f.clave = x.fclave join public.fe_lineas l on l.comprobante_id = f.id and l.numero_linea = 1;
  -- decisiones de la 211 (ya aplicada): 15 por banco, 3 por Caja, 2 «no»
  insert into public.fe_emisor_servicio (location_id, cedula, es_servicio, pago, cuenta_pl, por, rol)
  select 'prueba-212a', '3101000212' || lpad(e::text, 2, '0'), e <= 18, case when e between 16 and 18 then 'caja' else 'banco' end,
         case when e <= 18 then 'servicios' end, v_owner, 'owner'
    from generate_series(1, 20) e where e <> 18;
  analyze public.fe_comprobantes; analyze public.fe_lineas; analyze public.documents; analyze public.cash_movements;
  analyze public.inv_linea_producto; analyze public.fe_linea_cuenta;
  v_semilla := jsonb_build_object(
    'fe', (select count(*) from public.fe_comprobantes where fuente = 'prueba-212'),
    'lineas', (select count(*) from public.fe_lineas l join public.fe_comprobantes c on c.id = l.comprobante_id where c.fuente = 'prueba-212'),
    'historicas', (select count(*) from public.fe_comprobantes where fuente = 'prueba-212' and fecha_emision < public.fe_corte_historico()),
    'fotos', (select count(*) from public.documents where image_path like 'prueba-212/medir-%'),
    'egresos_sin_foto', (select count(*) from public.cash_movements where description like 'Prueba 212 medir egreso %'),
    'fotos_antes_del_corte', (select count(*) from public.documents where image_path like 'prueba-212/medir-%' and created_at < public.fe_corte_historico()),
    'notas', (select count(*) from _n212), 'reglas', (select count(*) from public.inv_linea_producto where creado_por = v_owner) + (select count(*) from public.fe_linea_cuenta where creado_por = v_owner));

  -- ── ANTES (cuerpos de la 211) ─────────────────────────────────────────────────────────────────
  begin
    v_antes := pg_temp._esc(v_owner, v_mgr, 'antes');
    raise exception using errcode = 'P0212', message = 'deshacer';
  exception when sqlstate 'P0212' then null;
  end;
  -- ── la 212 (backfill de las 60 notas incluido) ──
  execute @@212_texto@@;
  -- ── DESPUÉS ──
  v_desp := pg_temp._esc(v_owner, v_mgr, 'despues');
  raise exception '%', jsonb_build_object('semilla', v_semilla, 'antes_ms', v_antes, 'despues_ms', v_desp)::text;
end
$med212$;
'''


def medir() -> str:
    mig = MIG.read_text()
    assert '$mig212$' not in mig
    return compactar(MEDIR.replace('@@212_texto@@', '$mig212$' + mig + '$mig212$'))


if __name__ == '__main__':
    a = sys.argv[1:]
    local = '--local' in a
    conn = a[a.index('--psql') + 1] if '--psql' in a else None
    if conn and 'yiczgdti' in conn:
        sys.exit('212_pruebas: nunca contra PROD')
    if '--lista' in a:
        for k, (_, caen) in MUTACIONES.items():
            print(f'{k}: caen {", ".join(sorted(caen))}')
        sys.exit(0)
    if '--medir' in a:
        # --local (runner del CI, R38): los preludios del esquema real van antes del bloque DO, en la misma transacción
        sql = (PRELUDIO.read_text() + '\n' + PRELUDIO_211.read_text() + '\n' if local else '') + medir()
        if not conn:
            print(sql)
            sys.exit(0)
        r = subprocess.run(['psql', conn, '-X', '-q'], input=sql, text=True, capture_output=True)
        m = re.search(r'ERROR:\s+(\{.*\})', r.stderr)
        print(json.dumps(json.loads(m.group(1)), indent=1, ensure_ascii=False) if m else r.stderr + r.stdout)
        sys.exit(0)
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
        esperadas = MUTACIONES[nombre][1]
        faltan = esperadas - caen
        if not res:
            print(f'✗ {nombre}: la batería no corrió\n{salida[-1500:]}')
            malas += 1
        elif faltan:
            print(f'✗ {nombre}: NO cayeron {sorted(faltan)} (cayeron {sorted(caen)})')
            malas += 1
        else:
            print(f'✓ {nombre}: caen {len(caen)} ({", ".join(sorted(caen))})')
    sys.exit(1 if malas else 0)
