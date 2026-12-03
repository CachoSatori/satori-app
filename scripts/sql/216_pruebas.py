#!/usr/bin/env python3
"""
Arma y corre scripts/sql/216_pruebas.sql (reglas del cruce: «exacta» e inequívoca, la rival, competencia real, bordes de
D12, interruptor, un toque, refacturación con evidencia, clave mal leída, permisos, contrato, guarda y vuelta atrás) y la
medición con volumen de prod (P2, R39). Todo termina en ROLLBACK: no deja nada.

  python3 scripts/sql/216_pruebas.py --armar [--local] [--mutar X]      # imprime la batería armada (psql)
  python3 scripts/sql/216_pruebas.py --psql "<conexión>" [--local] [--mutar todas | X]   # corre y dice si muerde
  python3 scripts/sql/216_pruebas.py --lista                             # mutaciones y casos que tienen que caer
  python3 scripts/sql/216_pruebas.py --medir [--local] [--psql "<conexión>"]   # P2: UN bloque DO (sirve para el conector
                                                                         # de STAGING); el resultado sale como ERROR JSON y,
                                                                         # con --psql, se compara contra METAS
  python3 scripts/sql/216_pruebas.py --bateria212 [--local]              # la batería de la 212 con la 216 aplicada
                                                                         # encima (base HASTA=211)
  python3 scripts/sql/216_pruebas.py --bateria207 [--local] [--sin216]   # casos 01–42 de la 207 con 208…216 encima
                                                                         # (base HASTA=206); --sin216 = la línea de base

--local: suma scripts/sql/207_preludio_local.sql y 211_preludio_local.sql (esquema REAL de staging/prod, R38) para un
  Postgres 16 armado con `HASTA=215 PGHOST=/tmp PGPORT=5499 PGUSER=pgv bash scripts/sql/local_armar_base.sh <base>`.
Necesita la 212 y NO la 216. Staging (ref hwiatgic…) o local. Nunca contra PROD (ref yiczgdti…): para prod hay
scripts/sql/216_comparar.py (solo lectura, solo conteos).
"""
from __future__ import annotations
import hashlib, json, re, subprocess, sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from sql_compacto import compactar  # noqa: E402  (R37: respeta los cuerpos dollar-quoted)

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/216_fe_cruce_reglas_exacta.sql'
MIG212 = RAIZ / 'supabase/migrations/212_fe_nc_referencia.sql'
ROLLBACK = RAIZ / 'scripts/sql/216_rollback.sql'
PRELUDIO = RAIZ / 'scripts/sql/207_preludio_local.sql'
PRELUDIO_211 = RAIZ / 'scripts/sql/211_preludio_local.sql'
BATERIA = RAIZ / 'scripts/sql/216_pruebas.sql'

# nombre → ([(texto, reemplazo)] sobre la migración, ids de casos que tienen que caer). Con cualquier mutación caen
# además 92, 92b y 93: la vuelta atrás exige el md5 de la 216 SIN mutar (es lo que tiene que pasar).
MUTACIONES: dict[str, tuple[list[tuple[str, str]], set[str]]] = {
    # §3.1 / D12: «exacta» por el margen del proveedor y no por ₡1
    'exacta_por_margen': ([("(abs(d2.total - f.esperado) <= case when f.moneda = 'CRC' then 1 else 0.01 end and abs(d2.f_rec - f.f_em) <= 3) as exacta",
                            "(abs(d2.total - f.esperado) <= f.margen and abs(d2.f_rec - f.f_em) <= 3) as exacta")], {'25'}),
    # D12: sin el tope de 3 días
    'exacta_sin_tope_dias': ([("(abs(d2.total - f.esperado) <= case when f.moneda = 'CRC' then 1 else 0.01 end and abs(d2.f_rec - f.f_em) <= 3) as exacta",
                               "(abs(d2.total - f.esperado) <= case when f.moneda = 'CRC' then 1 else 0.01 end and abs(d2.f_rec - f.f_em) <= 30) as exacta")], {'4'}),
    # D12 borde: «< 3 días» en vez de «≤ 3»
    'exacta_borde_estricto': ([("case when f.moneda = 'CRC' then 1 else 0.01 end and abs(d2.f_rec - f.f_em) <= 3) as exacta",
                                "case when f.moneda = 'CRC' then 1 else 0.01 end and abs(d2.f_rec - f.f_em) < 3) as exacta")], {'5'}),
    # §3.1: la recepción exacta de DOS facturas se le da a cualquiera
    'sin_mutuo_exacto': ([("      join exd on exd.document_id = c.document_id and exd.idx = c.idx and exd.n = 1\n", "")], {'2'}),
    # §3.1: la factura con DOS recepciones exactas se cruza igual
    'sin_unica_exacta': ([("      join exf on exf.cid = c.cid and exf.n = 1\n", "")], {'3'}),
    # la rival no suelta la recepción tomada
    'rival_no_libera': ([("     where not exists (select 1 from exa x where x.document_id = c.document_id and x.idx = c.idx and x.cid <> c.cid)\n",
                          "     where true\n")], {'1b', '5'}),
    # D2: sin «un toque» (se concilia sola aunque el interruptor esté apagado)
    'auto_siempre': ([("when j.x_cid is not null then case when v_auto then 'conciliada' else 'exacta_por_confirmar' end",
                       "when j.x_cid is not null then 'conciliada'")], {'1a', '1c', '1e', '5', 'P1'}),
    # el interruptor no se lee
    'interruptor_ignorado': ([("  v_auto  boolean := coalesce((select a.cruce_exacta_auto from public.fe_ajustes a limit 1), false);",
                               "  v_auto  boolean := false;")], {'7'}),
    # la exacta pierde su recepción (la pantalla no tendría qué confirmar)
    'exacta_sin_recepcion': ([("               when j.x_cid is not null then j.x_doc end as document_id,   -- 216",
                               "               end as document_id,   -- 216")], {'1a', '1c', '7'}),
    # §3.2: refacturación por margen (como antes)
    'refact_por_margen': ([("       and ((abs(coalesce(g.total, 0) - coalesce(f.total, 0)) <= case when f.moneda = 'CRC' then 1 else 0.01 end\n",
                            "       and ((abs(coalesce(g.total, 0) - coalesce(f.total, 0)) <= f.margen\n")], {'12'}),
    # §3.2: sin mirar las líneas
    'refact_sin_lineas': ([("     where rf0.por_ref or a.firma is not distinct from b.firma\n", "     where true\n")], {'11'}),
    # §3.2: sin la referencia (212)
    'refact_sin_referencia': ([("     where rf0.por_ref or a.firma is not distinct from b.firma\n",
                                "     where a.firma is not distinct from b.firma\n")], {'13'}),
    # §3.2: ventana de 7 días
    'refact_sin_ventana': ([("             and abs(g.f_em - f.f_em) <= 7)\n", "             and true)\n")], {'14'}),
    # §3.3: la clave de la foto sigue mandando aunque no sea de ninguna FE
    'clave_no_se_ignora': ([("           case when d1.clave in (select xc.clave from public.fe_comprobantes xc) then d1.clave end as clave_cruce",
                             "           d1.clave as clave_cruce")], {'20', '21', '24'}),
    # §3.3: sin «clave parecida»
    'sin_clave_parecida': ([("substr(d2.clave, i, 1) <> substr(f.clave, i, 1)) <= 6", "substr(d2.clave, i, 1) <> substr(f.clave, i, 1)) <= 0")],
                           {'21', '22'}),
    # §3.3: la de clave parecida no va primera
    'parecida_no_primera': ([("order by (cp.cid is not null) desc, c.dif,", "order by c.dif,")], {'22'}),
    # §3.3 sin proteger lo que ya cruzaba la regla 2: una foto de clave ignorada rompe una conciliada de hoy
    'ignoradas_rompen_auto': ([("      join dcn0 on dcn0.document_id = cand.document_id and dcn0.idx = cand.idx and dcn0.n = 1\n     where not cand.ign\n",
                                "      join dcn0 on dcn0.document_id = cand.document_id and dcn0.idx = cand.idx and dcn0.n = 1\n     where false\n")],
                              {'6b', '6c'}),
    # ronda 2 (D2): la foto de clave ignorada vuelve a cruzar SOLA por la regla 2 (sin toque)
    'ign_concilia_sola': ([("  auto as (select auto0.* from auto0),\n",
                            "  auto as (select auto0.* from auto0 union all select c.* from cand1 c\n"
                            "            where (select count(*) from cand1 x where x.cid = c.cid) = 1\n"
                            "              and (select count(*) from cand1 x where x.document_id = c.document_id and x.idx = c.idx) = 1),\n")],
                          {'20', 'CJ'}),
    # ronda 2: Caja muestra el estado nuevo en la foto antes del toque
    'caja_ve_exacta': ([("             'estado', case when r.estado_fe = 'exacta_por_confirmar' and r.clave is not null and r.clave_cruce is null then",
                         "             'estado', case when false then"),
                        ("                            when r.estado_fe = 'exacta_por_confirmar' then 'para_revisar'\n", "")],
                       {'1c', '20'}),
    'caja_une_exacta': ([("             'comprobante_id', case when r.estado_fe is distinct from 'exacta_por_confirmar' then r.cid end,",
                          "             'comprobante_id', r.cid,")], {'1c', '20', 'CJ'}),
    # ronda 2: la gemela de una refacturación cuenta como rival aparente
    'exacta_con_refact': ([("       and not exists (select 1 from refact rf where rf.id = c.cid)   -- ronda 2\n", "")], {'27'}),
    # ronda 2: «¿Reemplaza a…?» entra a la exacta
    'exacta_con_reemplazo': ([("       and not exists (select 1 from sx where sx.fid = c.cid)\n       and not exists (select 1 from refact",
                               "       and not exists (select 1 from refact")], {'28'}),
    # ronda 2: sin el filtro de local en la regla 2
    'cand_sin_local': ([("             and (d2.dl is null or d2.dl = f.el)\n", "")], {'29'}),
    # guarda
    'sin_guarda_md5': ([("    raise exception '216: public.fe_conciliacion no es la de la 212 (md5 distinto): se para sin tocar nada';",
                         "    null;")], {'91'}),
}

# P2 (R39): metas que lee scripts/ci/bateria_pr.py con ast (sin ejecutar este archivo): techo absoluto (ms) y máximo × sobre
# el «antes» (la 212, MISMA semilla, rondas alternadas). El runner no juzga el × si el «antes» < 100 ms (su piso).
# conciliacion_local_120 es la llamada con la excepción P2 aceptada en la 212 (1,32× contra la 211).
METAS = {
    'conciliacion_local_120': {'max_ms': 2000, 'max_x': 1.2},
    'conciliacion_local_400': {'max_ms': 3000, 'max_x': 1.2},
    'conciliacion_todos_120': {'max_ms': 2000, 'max_x': 1.2},
    'manager_conciliacion_120': {'max_ms': 2000, 'max_x': 1.2},
    'inv_cola': {'max_ms': 3000, 'max_x': 1.2},
}


def md5_cuerpo(texto: str) -> str:
    m = re.search(r'create (?:or replace )?function public\.fe_conciliacion\([\s\S]*?as \$function\$([\s\S]*?)\$function\$;', texto)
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
    assert '$rb216$' not in rb
    return '$rb216$' + rb + '$rb216$'


def preludios(local: bool) -> str:
    return PRELUDIO.read_text() + '\n' + PRELUDIO_211.read_text() if local else '-- (sin preludio: staging)'


def armar(local: bool, mutar: str | None = None) -> str:
    s = BATERIA.read_text()
    mig = migracion(mutar)
    assert '$mig216$' not in mig
    s = s.replace('-- @@preludio@@', preludios(local))
    s = s.replace('-- @@216@@', mig)
    s = s.replace('@@216_texto@@', '$mig216$' + mig + '$mig216$')
    s = s.replace('@@216_rollback_texto@@', rollback_texto())
    s = s.replace('@@md5_216@@', md5_cuerpo(mig))
    assert not re.search(r'@@(preludio|216\w*|md5_216)@@', s)
    return s


def _cargar(nombre: str):
    import importlib.util
    spec = importlib.util.spec_from_file_location(nombre, str(RAIZ / f'scripts/sql/{nombre}.py'))
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


def bateria212(local: bool) -> str:
    """La batería de la 212 (102 casos) con la 216 aplicada justo después de la 212: base HASTA=211."""
    m = _cargar('212_pruebas')
    base = m.armar(local)
    orig = m.MIG.read_text()
    i = base.find(orig)
    assert i >= 0 and base.find('$mig212$') > i
    return base[:i] + orig + '\n' + MIG.read_text() + base[i + len(orig):]


def bateria207(local: bool, con216: bool) -> str:
    """
    Casos 01–42 de la 207 con 208, 209, 210, 211, 212, 214 (y la 216) aplicadas encima: base HASTA=206. Sin la sección J
    (vuelta atrás y guarda de la 207 misma, que no aplican con migraciones encima). El corte de la 209 se lleva al pasado
    (los datos de la 207 no saben de corte). La 215 no se aplica: toca la ficha de proveedores, no el cruce.
    """
    bat = (RAIZ / 'scripts/sql/207_pruebas.sql').read_text()
    bat = bat[:bat.index('-- ═══ J. Vuelta atrás')] + bat[bat.index('-- @@fin@@\n'):]
    mig = lambda n: next((RAIZ / 'supabase/migrations').glob(f'{n}_*.sql')).read_text() + '\n'
    encima = (mig('208') + mig('209') + "update public.fe_ajustes set corte_historico = timestamptz '2000-01-01 00:00-06';\n"
              + mig('210') + (PRELUDIO_211.read_text() + '\n' if local else '') + mig('211') + mig('212') + mig('214')
              + (mig('216') if con216 else ''))
    bat = bat.replace('-- @@preludio@@\n', (PRELUDIO.read_text() + '\n') if local else '')
    return bat.replace('-- @@207@@\n', mig('207') + encima)


def correr(conn: str, sql: str) -> tuple[dict[str, bool], str]:
    if 'yiczgdti' in conn:
        sys.exit('216_pruebas: nunca contra PROD')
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
# Prod (2-dic, solo lectura, agregados): ~1150 FE desde el 1-jun (238 desde el corte en la ventana de 120 días), 535
# recepciones vigentes en la ventana, 180 con una clave que no es de ninguna FE, ~2800 movimientos de Caja. La semilla
# es la de la 212 (1200 FE, 600 fotos, 2200 egresos, 60 notas) más lo que ejercita la 216: 1/3 de las fotos con clave mal
# leída, pares de total idéntico con las mismas líneas y referencias entre facturas.
MEDIR = r'''
do $med216$
declare
  v_owner uuid := '00000000-0000-4000-8216-00000000aa01';
  v_mgr   uuid := '00000000-0000-4000-8216-00000000aa02';
  v_antes jsonb;
  v_desp  jsonb;
  v_semilla jsonb;
  v_iguales boolean := true;
  x_a jsonb;
  x_d jsonb;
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
  execute $f$create function pg_temp._esc(own uuid, mgr uuid) returns jsonb language plpgsql as $b$
    declare j jsonb := '{}';
    begin
      perform set_config('request.jwt.claims', json_build_object('sub', own, 'role', 'authenticated')::text, true);
      perform public.fe_conciliacion('prueba-216a', 120);   -- calentar
      j := j || jsonb_build_object('conciliacion_local_120', pg_temp._ms($q$select public.fe_conciliacion('prueba-216a', 120)$q$, 3));
      j := j || jsonb_build_object('conciliacion_local_400', pg_temp._ms($q$select public.fe_conciliacion('prueba-216a', 400)$q$, 3));
      j := j || jsonb_build_object('conciliacion_todos_120', pg_temp._ms($q$select public.fe_conciliacion(null, 120)$q$, 3));
      j := j || jsonb_build_object('inv_cola', pg_temp._ms($q$select public.inv_cola('prueba-216a')$q$, 3));
      perform set_config('request.jwt.claims', json_build_object('sub', mgr, 'role', 'authenticated')::text, true);
      j := j || jsonb_build_object('manager_conciliacion_120', pg_temp._ms($q$select public.fe_conciliacion(null, 120)$q$, 3));
      perform set_config('request.jwt.claims', '', true);
      return j;
    end $b$$f$;
  execute $f$create function pg_temp._med(r jsonb) returns jsonb language sql as $b$
    select jsonb_object_agg(k, (select to_jsonb(percentile_disc(0.5) within group (order by u)) from (
             select (jsonb_array_elements(e -> k))::numeric as u from jsonb_array_elements(r) e) z))
      from jsonb_object_keys(r -> 0) k
  $b$$f$;
  -- estados por comprobante (para ver que la semilla ejercita la 216)
  execute $f$create function pg_temp._estados(own uuid) returns jsonb language plpgsql as $b$
    declare x jsonb;
    begin
      perform set_config('request.jwt.claims', json_build_object('sub', own, 'role', 'authenticated')::text, true);
      x := public.fe_conciliacion('prueba-216a', 120);
      perform set_config('request.jwt.claims', '', true);
      return (select jsonb_object_agg(e, n) from (select r ->> 'estado' as e, count(*) as n
                from jsonb_array_elements(x -> 'comprobantes') r group by 1) z);
    end $b$$f$;

  -- ── semilla ficticia ──────────────────────────────────────────────────────────────────────────────
  insert into public.locations (id, name, is_active) values ('prueba-216a', 'Local de prueba 216a', false),
    ('prueba-216b', 'Local de prueba 216b', false) on conflict (id) do nothing;
  insert into auth.users (id, raw_user_meta_data) values (v_owner, '{"full_name":"Ficticio 216 medir"}'), (v_mgr, '{"full_name":"Ficticio 216 medir B"}');
  update public.profiles set role = 'owner', is_active = true where id = v_owner;
  update public.profiles set role = 'manager', is_active = true where id = v_mgr;
  insert into public.profile_locations (profile_id, location_id) values (v_mgr, 'prueba-216b');
  -- corte = hace 60 días: 900 FE históricas antes, 300 después
  update public.fe_ajustes set corte_historico = (((now() at time zone 'America/Costa_Rica')::date - 60) + time '00:00') at time zone 'America/Costa_Rica';
  -- 1200 FE: n ≤ 300 de 20 emisores de servicios (1 línea), el resto de 30 de mercadería (6 líneas); 50 en el local b.
  -- 216: cada 10.ª de mercadería repite el total y las líneas de la anterior del mismo emisor (refacturación posible)
  create temp table _m216 on commit drop as
  select n,
         case when n <= 300 then 1 + n % 20 else 21 + n % 30 end as em,
         case when n % 24 = 0 then 'prueba-216b' else 'prueba-216a' end as loc,
         '9216' || lpad(n::text, 46, '0') as clave,
         case when n % 4 <> 0 then now() - interval '61 days' - (n % 180) * interval '1 day'
              else now() - interval '1 day' - (n % 58) * interval '1 day' end as fecha,
         (1000 + ((case when n > 300 and n % 10 = 0 then n - 30 else n end) * 37) % 9000)::numeric as total
    from generate_series(1, 1200) n;
  insert into public.fe_comprobantes (location_id, clave, tipo, consecutivo, moneda, tipo_cambio, xml_path, xml_sha256, estado_parseo, fuente,
                                      emisor_cedula, emisor_nombre, fecha_emision, total_comprobante, recibido_en)
  select m.loc, m.clave, 'factura', lpad(m.n::text, 20, '0'), 'CRC', 1, 'prueba-216/' || m.clave || '.xml', md5(m.clave) || md5(m.clave || 'b'), 'ok', 'prueba-216',
         '3101000216' || lpad(m.em::text, 2, '0'), 'Proveedor ficticio 216-' || m.em, m.fecha, m.total, m.fecha
    from _m216 m;
  insert into public.fe_lineas (comprobante_id, numero_linea, codigo_comercial, cabys, detalle, cantidad, unidad, subtotal, monto_total, impuesto_neto)
  select f.id, k,
         case when m.n <= 300 then 'S' || lpad((m.em)::text, 2, '0') else 'G' || lpad(((m.n + k) % 40)::text, 2, '0') end,
         case when m.n <= 300 then (case when m.em % 2 = 0 then '6921000000000' else '8410000000000' end) else '2300000000000' end,
         'Artículo ficticio ' || k, (1 + (m.n + k) % 4)::numeric,
         case when m.n <= 300 then (case when m.em % 2 = 0 then 'm³' else 'Sp' end) else 'Unid' end,
         round(m.total / case when m.n <= 300 then 1 else 6 end, 2), round(m.total / case when m.n <= 300 then 1 else 6 end, 2), 0
    from _m216 m join public.fe_comprobantes f on f.clave = m.clave
    cross join generate_series(1, case when m.n <= 300 then 1 else 6 end) k;
  -- 216: 40 referencias de factura a factura (código 04, no sustituye)
  insert into public.fe_referencias (comprobante_id, orden, tipo_doc, codigo, numero)
  select f.id, 1, '01', '04', g.clave
    from _m216 m join public.fe_comprobantes f on f.clave = m.clave
    join public.fe_comprobantes g on g.clave = '9216' || lpad((m.n - 30)::text, 46, '0')
   where m.n > 330 and m.n % 30 = 7;
  insert into public.inv_productos (location_id, nombre, unidad, area, categoria, cuenta_pl, creado_por, creado_rol)
  select 'prueba-216a', 'Producto ficticio 216-' || lpad(n::text, 3, '0'), 'ud', 'cocina', 'alimentos', 'alimentos', v_owner, 'owner'
    from generate_series(1, 101) n;
  insert into public.inv_linea_producto (location_id, proveedor, llave, codigo_comercial, cabys, unidad, producto_id, factor, creado_por, creado_rol)
  select 'prueba-216a', '3101000216' || lpad(e::text, 2, '0'), public._inv_llave('G' || lpad(g::text, 2, '0'), null, null, 'unid'),
         'G' || lpad(g::text, 2, '0'), '2300000000000', 'unid',
         (select p.id from public.inv_productos p where p.location_id = 'prueba-216a' and p.nombre = 'Producto ficticio 216-' || lpad((1 + (e * 40 + g) % 100)::text, 3, '0')),
         1, v_owner, 'owner'
    from generate_series(21, 23) e cross join generate_series(0, 39) g
   where (e - 21) * 40 + g < 100;
  -- 600 fotos vigentes (400 antes del corte): con cédula de un emisor; 1/3 con la clave de una FE, 1/3 con una clave mal
  -- leída (216: 50 dígitos que no son de ninguna FE, o basura)
  create temp table _f216 on commit drop as
  select n, 1 + (n * 7) % 1200 as fe_n,
         case when n <= 400 then now() - interval '61 days' - (n % 150) * interval '1 day' else now() - (n % 59) * interval '1 day' end as cuando
    from generate_series(1, 600) n;
  insert into public.cash_movements (created_by, movement_type, amount_crc, description, status, location_id)
  select v_owner, 'egreso_mercaderia', m.total, 'Prueba 216 medir ' || f.n, 'pendiente', m.loc
    from _f216 f join _m216 m on m.n = f.fe_n;
  insert into public.documents (image_path, sha256, clave_fe, tipo, raw_json, estado, linked_movement_id, created_at)
  select 'prueba-216/medir-' || f.n || '.jpg', md5('foto-216m-' || f.n),
         case when f.n % 3 = 0 then m.clave when f.n % 3 = 1 then case when f.n % 2 = 0 then overlay(m.clave placing '77' from 20) else 'ilegible-' || f.n end end,
         'factura',
         jsonb_build_object('tipo', 'factura', 'proveedor_cedula', '3101000216' || lpad(m.em::text, 2, '0'), 'moneda', 'CRC',
                            'total', m.total + (f.n % 5) * case when f.n % 7 = 0 then 0 else 10 end,
                            'clave_fe', case when f.n % 3 = 0 then m.clave when f.n % 3 = 1 then case when f.n % 2 = 0 then overlay(m.clave placing '77' from 20) else 'ilegible-' || f.n end end,
                            'items', jsonb_build_array(jsonb_build_object('descripcion', 'Insumo', 'cantidad', 1, 'total', m.total))),
         'procesado', cm.id, f.cuando
    from _f216 f join _m216 m on m.n = f.fe_n
    join public.cash_movements cm on cm.description = 'Prueba 216 medir ' || f.n;
  insert into public.cash_movements (created_by, movement_type, amount_crc, description, status, location_id, created_at)
  select v_owner, case when k % 3 = 0 then 'egreso_mercaderia' else 'egreso_operativo' end,
         (1000 + ((k % 300) * 37) % 9000)::numeric, 'Prueba 216 medir egreso ' || k, 'aprobado',
         case when k % 24 = 0 then 'prueba-216b' else 'prueba-216a' end, now() - (k % 200) * interval '1 day'
    from generate_series(1, 2200) k;
  -- 60 notas de crédito en 40 facturas de mercadería posteriores al corte (como la 212)
  create temp table _n216 on commit drop as
  select k, f.n as fn, f.clave as fclave, f.em, f.total
    from generate_series(1, 60) k
    join (select m.*, row_number() over (order by m.n) as r from _m216 m where m.n > 300 and m.n % 4 = 0 and m.loc = 'prueba-216a') f
      on f.r = case when k <= 40 then k else k - 20 end;
  insert into public.fe_comprobantes (location_id, clave, tipo, version_xml, consecutivo, moneda, tipo_cambio, xml_path, xml_sha256, estado_parseo, fuente,
                                      emisor_cedula, emisor_nombre, fecha_emision, total_comprobante, recibido_en, ref_tipo_doc, ref_clave, ref_codigo)
  select 'prueba-216a', '8216' || lpad(x.k::text, 46, '0'), 'nota_credito', '4.4', lpad((5000 + x.k)::text, 20, '0'), 'CRC', 1,
         'prueba-216/n' || x.k || '.xml', md5('n' || x.k) || md5('n' || x.k || 'b'), 'ok', 'prueba-216',
         '3101000216' || lpad(x.em::text, 2, '0'), 'Proveedor ficticio 216-' || x.em, now() - interval '1 day',
         case when x.k <= 20 then x.total when x.k <= 40 then round(x.total / 6, 2) else round(x.total / 10, 2) end, now(),
         '01', x.fclave, case when x.k <= 20 then '01' when x.k <= 40 then '06' else '02' end
    from _n216 x;
  insert into public.fe_referencias (comprobante_id, orden, tipo_doc, codigo, numero)
  select c.id, 1, '01', c.ref_codigo, c.ref_clave from public.fe_comprobantes c where c.fuente = 'prueba-216' and c.tipo = 'nota_credito'
  on conflict do nothing;
  insert into public.fe_emisor_servicio (location_id, cedula, es_servicio, pago, cuenta_pl, por, rol)
  select 'prueba-216a', '3101000216' || lpad(e::text, 2, '0'), e <= 18, case when e between 16 and 18 then 'caja' else 'banco' end,
         case when e <= 18 then 'servicios' end, v_owner, 'owner'
    from generate_series(1, 20) e where e <> 18;
  analyze public.fe_comprobantes; analyze public.fe_lineas; analyze public.documents; analyze public.cash_movements;
  analyze public.fe_referencias; analyze public.inv_linea_producto;
  v_semilla := jsonb_build_object(
    'fe', (select count(*) from public.fe_comprobantes where fuente = 'prueba-216'),
    'lineas', (select count(*) from public.fe_lineas l join public.fe_comprobantes c on c.id = l.comprobante_id where c.fuente = 'prueba-216'),
    'fotos', (select count(*) from public.documents where image_path like 'prueba-216/medir-%'),
    'egresos_sin_foto', (select count(*) from public.cash_movements where description like 'Prueba 216 medir egreso %'),
    'referencias_factura', (select count(*) from public.fe_referencias r join public.fe_comprobantes c on c.id = r.comprobante_id where c.fuente = 'prueba-216' and c.tipo = 'factura'));

  -- ── ANTES (212) y DESPUÉS (216) ALTERNADOS en 6 rondas (la caché no favorece a ninguno): 212 → 216 → vuelta atrás …
  x_a := pg_temp._estados(v_owner);
  v_antes := '[]'; v_desp := '[]';
  for i in 1..6 loop
    v_antes := v_antes || jsonb_build_array(pg_temp._esc(v_owner, v_mgr));
    execute @@216_texto@@;
    if i = 1 then x_d := pg_temp._estados(v_owner); end if;
    v_desp := v_desp || jsonb_build_array(pg_temp._esc(v_owner, v_mgr));
    execute @@216_rollback_texto@@;
  end loop;
  raise exception '%', jsonb_build_object('semilla', v_semilla, 'estados_antes', x_a, 'estados_despues', x_d,
    'antes_ms', pg_temp._med(v_antes), 'despues_ms', pg_temp._med(v_desp))::text;
end
$med216$;
'''


def medir(local: bool) -> str:
    mig = MIG.read_text()
    assert '$mig216$' not in mig
    sql = compactar(MEDIR.replace('@@216_texto@@', '$mig216$' + mig + '$mig216$').replace('@@216_rollback_texto@@', rollback_texto()))
    # --local (runner del CI, R38): los preludios del esquema real van antes del bloque DO, en la misma transacción
    return (preludios(True) + '\n' if local else '') + sql


# Ruido de la medición: entre la meta y la meta + RUIDO el veredicto es «≈» (empate); solo ✗ hace fallar la corrida.
RUIDO = 0.05


def contra_metas(r: dict) -> list[str]:
    out = []
    for k, m in METAS.items():
        a, d = r['antes_ms'].get(k), r['despues_ms'].get(k)
        if a is None or d is None:
            out.append(f'✗ {k}: sin medición')
            continue
        ratio = d / a if a else float('inf')
        tope = m.get('max_x') or float('inf')
        abs_ok = d < m['max_ms']
        if a < 100:   # piso del runner: a esta escala el ruido domina el ×
            marca = '✓' if abs_ok else '✗'
        else:
            marca = '✓' if abs_ok and ratio <= tope else '≈' if abs_ok and ratio <= tope + RUIDO else '✗'
        out.append(f"{marca} {k}: {a} → {d} ms (×{ratio:.2f}, meta < {m['max_ms']} ms y ≤ ×{tope:.2f}"
                   + ('; × no se juzga: antes < 100 ms' if a < 100 else '') + ')')
    return out


if __name__ == '__main__':
    a = sys.argv[1:]
    local = '--local' in a
    conn = a[a.index('--psql') + 1] if '--psql' in a else None
    if conn and 'yiczgdti' in conn:
        sys.exit('216_pruebas: nunca contra PROD')
    if '--lista' in a:
        for k, (_, caen) in MUTACIONES.items():
            print(f'{k}: caen {", ".join(sorted(caen))}')
        print('METAS (P2): ' + ', '.join(f"{k} < {v['max_ms']:g} ms y ≤ ×{v['max_x']:.2f}" for k, v in METAS.items()))
        sys.exit(0)
    if '--bateria212' in a:
        print(bateria212(local))
        sys.exit(0)
    if '--bateria207' in a:
        print(bateria207(local, '--sin216' not in a))
        sys.exit(0)
    if '--medir' in a:
        sql = medir(local)
        if not conn:
            print(sql)
            sys.exit(0)
        r = subprocess.run(['psql', conn, '-X', '-q'], input='begin;\n' + sql + '\nrollback;\n', text=True, capture_output=True)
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
