#!/usr/bin/env python3
"""
Arma y corre scripts/sql/211_pruebas.sql (servicios, clasificador, fotos ↔ FE históricas, gastos por cuenta, M2 y
hallazgo 265) y la medición con volumen de prod (P2, R39). Todo termina en ROLLBACK: no deja nada.

  python3 scripts/sql/211_pruebas.py --armar [--local] [--mutar X]      # imprime la batería armada (psql)
  python3 scripts/sql/211_pruebas.py --psql "<conexión>" [--local] [--mutar todas | X]   # corre y dice si muerde
  python3 scripts/sql/211_pruebas.py --lista                             # mutaciones y casos que tienen que caer
  python3 scripts/sql/211_pruebas.py --medir [--psql "<conexión>"]       # P2: UN bloque DO (sirve para el conector de
                                                                         # STAGING); el resultado sale como ERROR JSON

--local: suma scripts/sql/207_preludio_local.sql y 211_preludio_local.sql (esquema REAL de staging/prod, R38) para un Postgres 16 armado con
  `HASTA=210 PGHOST=/tmp PGPORT=5499 PGUSER=pgv bash scripts/sql/local_armar_base.sh <base>`.
Necesita la 210 y NO la 211. Staging (ref hwiatgic…) o local. Nunca contra PROD (ref yiczgdti…).
"""
from __future__ import annotations
import json, re, subprocess, sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from sql_compacto import compactar  # noqa: E402  (R37: respeta los cuerpos dollar-quoted)

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/211_fe_servicios_clasificador.sql'
ROLLBACK = RAIZ / 'scripts/sql/211_rollback.sql'
PRELUDIO = RAIZ / 'scripts/sql/207_preludio_local.sql'
PRELUDIO_211 = RAIZ / 'scripts/sql/211_preludio_local.sql'   # ronda 4: movement_type TEXT (R38)
BATERIA = RAIZ / 'scripts/sql/211_pruebas.sql'
CASOS = RAIZ / 'src/shared/fe/clasificador.casos.json'

# P2 (R39): metas de --medir que lee scripts/ci/bateria_pr.py con ast (sin ejecutar este archivo). Clave de antes_ms /
# despues_ms → techo absoluto en ms y, opcional, máximo × sobre el «antes». Las de PASE-211 §P2; manager, las del owner.
METAS = {
    'sincronizar_1': {'max_ms': 3000}, 'sincronizar_2': {'max_ms': 1000},
    'conciliacion_120': {'max_ms': 2000, 'max_x': 1.2}, 'conciliacion_400': {'max_ms': 3000, 'max_x': 1.2},
    'inv_cola': {'max_ms': 3000, 'max_x': 1.2}, 'resolver': {'max_ms': 1000},
    'fe_servicios': {'max_ms': 1000}, 'gastos_mes': {'max_ms': 1000}, 'confirmar': {'max_ms': 1000},
    'pago_candidatos': {'max_ms': 1000}, 'pago_candidatos_todos': {'max_ms': 1000}, 'pago_decidir_no': {'max_ms': 1000},
    'manager_conciliacion_120': {'max_ms': 2000}, 'manager_inv_cola': {'max_ms': 3000},
}

# nombre → ([(texto, reemplazo)] sobre la migración, ids de casos que tienen que caer)
MUTACIONES: dict[str, tuple[list[tuple[str, str]], set[str]]] = {
    # §6.1: clasificador
    'unidad_minusculas': ([("           when regexp_replace(coalesce(p_unidad, ''), '^[ \\t\\r\\n]+|[ \\t\\r\\n]+$', '', 'g')\n"
                            "                in ('Sp', 'Spe', 'St', 'Os', 'Al', 'Alc', 'Cm', 'I', 'h', 'd', 'min', 's') then 'servicio_unidad'",
                            "           when lower(regexp_replace(coalesce(p_unidad, ''), '^[ \\t\\r\\n]+|[ \\t\\r\\n]+$', '', 'g'))\n"
                            "                in ('sp', 'spe', 'st', 'os', 'al', 'alc', 'cm', 'i', 'h', 'd', 'min', 's') then 'servicio_unidad'")],
                          {'C4', 'C10a', 'C10b', 'C10c', 'C10d', 'C10e'}),
    'unidad_primero': ([("  select case\n           when regexp_replace(coalesce(p_cabys, ''), '[ \\t\\r\\n]', '', 'g') ~ '^[5-9][0-9]{12}$' then 'servicio_cabys'",
                         "  select case\n           when regexp_replace(coalesce(p_unidad, ''), '^[ \\t\\r\\n]+|[ \\t\\r\\n]+$', '', 'g')\n"
                         "                not in ('Sp', 'Spe', 'St', 'Os', 'Al', 'Alc', 'Cm', 'I', 'h', 'd', 'min', 's') then null\n"
                         "           when regexp_replace(coalesce(p_cabys, ''), '[ \\t\\r\\n]', '', 'g') ~ '^[5-9][0-9]{12}$' then 'servicio_cabys'")],
                       {'C1', 'C3'}),
    'sin_17_18': ([("'^1[78][0-9]{11}$'", "'^1[x][0-9]{11}$'")], {'C6', 'C7'}),
    'sin_min_s': ([("'Cm', 'I', 'h', 'd', 'min', 's') then 'servicio_unidad'", "'Cm', 'I', 'h', 'd') then 'servicio_unidad'")], {'C11a', 'C11b'}),
    # §6.2: servicios sin recepción
    'manager_confirma': ([("  if v_rol is null or v_rol not in ('owner', 'contador') then\n    raise exception 'Lo confirma el dueño o el contador'",
                           "  if v_rol is null then\n    raise exception 'Lo confirma el dueño o el contador'")], {'S11'}),
    'decision_sin_local': ([("      left join esv ev on ev.location_id = f.el and ev.cedula = f.emisor_cedula             -- 211",
                             "      left join esv ev on ev.cedula = f.emisor_cedula             -- 211")], {'S13'}),
    'no_exige_todas': ([("bool_and(public.fe_clase_linea(l.cabys, l.unidad) is not null) as todas\n      from public.fe_lineas l",
                         "bool_or(public.fe_clase_linea(l.cabys, l.unidad) is not null) as todas\n      from public.fe_lineas l")], {'S6'}),
    'servicio_antes_del_cruce': ([("          case when f.base is not null then f.base\n",
                                   "          case when f.base is not null then f.base\n"
                                   "               when j.s_todas and j.es_servicio is null then 'servicio_por_confirmar'\n")], {'S7'}),
    'caja_como_banco': ([("               when j.s_todas and j.es_servicio and j.es_pago = 'banco' then 'servicio_sin_recepcion'",
                          "               when j.s_todas and j.es_servicio then 'servicio_sin_recepcion'")], {'S8'}),
    'deshacer_sin_nota': ([("  if v_nota is null or length(v_nota) < 3 or length(v_nota) > 500 then\n    raise exception 'Escribí por qué se deshace",
                            "  if false then\n    raise exception 'Escribí por qué se deshace")], {'S10'}),
    'div63_en_bloque_cola': ([("       and not (lk.clase is not null and not lk.div63\n", "       and not (lk.clase is not null\n")], {'D5'}),
    'gastos_sin_emisor': ([("when lin.clase is not null and not lin.div63 and es.id is not null then 'emisor' else 'sin_cuenta' end",
                            "else 'sin_cuenta' end")], {'S14', 'S14b', 'S15'}),
    # §6.3: fotos ↔ FE históricas
    'ventana_30': ([("       and abs(r.f_rec - h.f_em) <= 7\n", "       and abs(r.f_rec - h.f_em) <= 30\n")], {'H3'}),
    'hist_sin_local': ([("       and (r.dl is null or r.dl = h.el)\n       and abs(r.f_rec - h.f_em) <= 7\n",
                         "       and abs(r.f_rec - h.f_em) <= 7\n")], {'H4'}),
    'no_reemplaza_foto': ([("from fotos f where f.id = m.id and not f.cruzada and f.historica and m.estado <> 'reemplazado' returning 1",
                            "from fotos f where f.id = m.id and false returning 1")], {'H6'}),
    'sin_anterior_al_corte': ([("                            when r.created_at < v_corte then 'anterior_al_corte'    -- 211 (D7): sin pareja y anterior al corte\n", "")],
                              {'H8'}),
    'hist_rechazadas': ([("       and not exists (select 1 from public.fe_respuestas x where x.clave = h.clave and x.mensaje = 'rechazado')\n  ),\n  hn as (",
                          "  ),\n  hn as (")], {'H10'}),
    # M2 y hallazgo 265
    'sin_m2': ([("           and c.fecha_emision is not null   -- 211 (M2)", "           -- sin M2")], {'M2', '265', 'H6', 'H11', 'H7'}),
    'sin_265': ([("      if v_cost <= 0 then\n        v_cero := v_cero + 1;\n        continue;\n      end if;\n", "")], {'M2', '265', 'H6', 'H11', 'H7'}),
    # ronda 2 · hallazgo 1: permisos que muerden
    'deshacer_manager': ([("  if v_rol is null or v_rol not in ('owner', 'contador') then\n    raise exception 'Lo deshace el dueño o el contador'",
                           "  if v_rol is null then\n    raise exception 'Lo deshace el dueño o el contador'")], {'P1'}),
    'gastos_sin_filtro_local': ([("     where c.location_id = any (v_locs) and (p_local is null or c.location_id = p_local)\n       and c.fecha_emision is not null",
                                  "     where (p_local is null or c.location_id = p_local)\n       and c.fecha_emision is not null")], {'P2'}),
    'servicios_sin_filtro_local': ([("       and c.location_id = any (v_locs) and (p_local is null or c.location_id = p_local)\n  ), fac as (",
                                     "       and (p_local is null or c.location_id = p_local)\n  ), fac as (")], {'P3', 'S11'}),
    # ronda 2 · hallazgo 3: «¿Es este el pago?»
    'cand_por_confirmar': ([("     where c ->> 'estado' = 'servicio_sin_recepcion' and c ->> 'pago_via' = 'banco'",
                             "     where c ->> 'estado' in ('servicio_sin_recepcion', 'servicio_por_confirmar') and coalesce(c ->> 'pago_via', 'banco') = 'banco'")], {'V1'}),
    'cand_con_foto': ([("       and not exists (select 1 from public.documents d where d.linked_movement_id = m.id)\n", "")], {'V2'}),
    'cand_sin_ventana': ([("             and eg.f between fac.f_em - 7 and fac.f_em + 30\n", "")], {'V2'}),
    'cand_margen_x10': ([("<= fac.margen\n", "<= fac.margen * 10\n")], {'V2'}),
    'cand_otro_local': ([("      join eg on eg.loc = fac.loc\n             and", "      join eg on true\n             and"),
                         ("       and m.location_id in (select fac.loc from fac)\n", "")], {'V2'}),
    'cand_sin_tipo': ([("     where m.movement_type::text in ('egreso_mercaderia', 'egreso_operativo') and m.status is distinct from 'rechazado'",
                        "     where true")], {'V2'}),
    'cand_ya_unido': ([("       and not exists (select 1 from public.fe_pago_grupos g where g.vigente and g.cash_movement_id = m.id)\n  ), par as (",
                        "  ), par as (")], {'V6', 'V6b'}),
    'cand_sin_descartes': ([("       and not exists (select 1 from public.fe_servicio_pago_descartes x where x.comprobante_id = fac.id and x.cash_movement_id = eg.id)\n", "")],
                           {'V5'}),
    'decidir_manager': ([("  if v_rol is null or v_rol not in ('owner', 'contador') then\n    raise exception 'Lo decide el dueño o el contador'",
                          "  if v_rol is null then\n    raise exception 'Lo decide el dueño o el contador'")], {'V3'}),
    'decidir_sin_revalidar': ([("  if not exists (select 1 from jsonb_array_elements(public.fe_servicio_pago_candidatos(v_loc, null) -> 'facturas') f",
                                "  if false and exists (select 1 from jsonb_array_elements(public.fe_servicio_pago_candidatos(v_loc, null) -> 'facturas') f")], {'V6b'}),
    # ronda 3: deshacer un «Sí» y proveedor distinto
    'deshacer_pago_manager': ([("    raise exception 'Un pago unido lo deshace el dueño o el contador' using errcode = '42501';\n  end if;\n  if v_nota is null or length(v_nota) < 3 or length(v_nota) > 500 then\n    raise exception 'Escribí por qué no era este pago",
                                "    null;\n  end if;\n  if v_nota is null or length(v_nota) < 3 or length(v_nota) > 500 then\n    raise exception 'Escribí por qué no era este pago")], {'V8'}),
    'guarda_207_abierta': ([("  if old.origen = 'candidato_211' and old.vigente and not new.vigente and auth.uid() is not null",
                             "  if false and old.origen = 'candidato_211' and old.vigente and not new.vigente and auth.uid() is not null")], {'V8'}),
    'sin_origen_al_unir': ([("v_uid, v_rol, coalesce(v_nota, 'Servicio pagado por Caja (mig 211)'), 'candidato_211');",
                             "v_uid, v_rol, coalesce(v_nota, 'Servicio pagado por Caja (mig 211)'), null);")], {'V8', 'V8b'}),
    'deshacer_pago_sin_nota': ([("  if v_nota is null or length(v_nota) < 3 or length(v_nota) > 500 then\n    raise exception 'Escribí por qué no era este pago",
                                 "  if false then\n    raise exception 'Escribí por qué no era este pago")], {'V8'}),
    'prov_distinto_nunca': ([("           (eg.supplier_id is not null and fac.sup_emisor is not null and eg.supplier_id <> fac.sup_emisor) as prov_distinto,",
                              "           false as prov_distinto,")], {'V9'}),
    # ronda 2 · hallazgo 4: fotos ↔ FE histórica 1 a 1
    'hist_n_a_1': ([("    select distinct on (hm0.hid) hm0.document_id, hm0.idx, hm0.hid\n", "    select hm0.document_id, hm0.idx, hm0.hid\n")], {'H12'}),
    'hist_la_peor': ([("     order by hm0.hid, hm0.regla, hm0.dist, hm0.dif,", "     order by hm0.hid, hm0.regla, hm0.dist desc, hm0.dif,")], {'H12'}),
    # ronda 4 (1-dic, caso 58 en staging): manager SIN local → nada en lo nuevo de la 211 (no cae en santa-teresa, hallazgo 242)
    'r4_helper_como_242': ([("           when 'manager' then p_local is not null\n"
                             "                and exists (select 1 from public.profile_locations pl where pl.profile_id = auth.uid() and pl.location_id = p_local)",
                             "           when 'manager' then p_local is not null and public.puede_ver_local(p_local)")],
                           {'P2', 'P3', 'P4', 'V3'}),
    'r4_gastos_mis_locales': ([("  v_locs text[] := array(select l.id from public.locations l where public._fe211_puede_local(l.id));   -- ronda 4\n  v_res  jsonb;",
                                "  v_locs text[] := array(select l.id from public.locations l where public._fe_puede_local(l.id));\n  v_res  jsonb;")], {'P2'}),
    'r4_servicios_mis_locales': ([("  v_locs  text[] := array(select l.id from public.locations l where public._fe211_puede_local(l.id));   -- ronda 4\n  v_srv",
                                   "  v_locs  text[] := array(select l.id from public.locations l where public._fe_puede_local(l.id));\n  v_srv")], {'P3'}),
    'r4_cand_sin_filtro': ([("       and c ->> 'location_id' = any (v_locs)   -- ronda 4\n", "")], {'V3'}),
    'r4_rls_puede_ver_local': ([("public._fe211_puede_local(location_id)));   -- ronda 4: sin local, nada\nrevoke all on table public.fe_emisor_servicio",
                                 "public.puede_ver_local(location_id)));\nrevoke all on table public.fe_emisor_servicio"),
                                ("public._fe211_puede_local(location_id)));   -- ronda 4: sin local, nada\nrevoke all on table public.fe_servicio_pago_descartes",
                                 "public.puede_ver_local(location_id)));\nrevoke all on table public.fe_servicio_pago_descartes")], {'P4'}),
    # guarda
    'sin_guarda_md5': ([("      raise exception '211: public.% no es la de la 209/210 (md5 distinto): se para sin tocar nada', o;",
                         "      null;")], {'91'}),
}


def casos_sql() -> str:
    casos = json.loads(CASOS.read_text())['casos']
    q = lambda v: 'null' if v is None else "'" + v.replace("'", "''").replace('\t', "' || chr(9) || '") + "'"
    return 'insert into _cc211 (id, cabys, unidad, esperado) values\n' + ',\n'.join(
        f"  ({q(c['id'])}, {q(c['cabys'])}, {q(c['unidad'])}, {q(c['esperado'])})" for c in casos) + ';'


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
    assert '$mig211$' not in mig
    s = s.replace('-- @@preludio@@', PRELUDIO.read_text() + '\n' + PRELUDIO_211.read_text() if local else '-- (sin preludio: staging)')
    s = s.replace('-- @@casos_clasificador@@', casos_sql())
    s = s.replace('-- @@211@@', mig)
    s = s.replace('@@211_texto@@', '$mig211$' + mig + '$mig211$')
    s = s.replace('-- @@211_rollback@@', rb)
    assert '@@211' not in s and '@@casos' not in s and '@@preludio' not in s
    return s


def correr(conn: str, sql: str) -> tuple[dict[str, bool], str]:
    if 'yiczgdti' in conn:
        sys.exit('211_pruebas: nunca contra PROD')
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
do $med211$
declare
  v_owner uuid := '00000000-0000-4000-8211-00000000aa01';
  v_mgr   uuid := '00000000-0000-4000-8211-00000000aa02';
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
    declare j jsonb := '{}'; nuevo boolean := to_regprocedure('public.fe_servicios(text)') is not null; x jsonb;
    begin
      perform set_config('request.jwt.claims', json_build_object('sub', own, 'role', 'authenticated')::text, true);
      j := j || jsonb_build_object('sincronizar_1', pg_temp._ms($q$select public.inv_compras_sincronizar('prueba-211a')$q$, 1));
      j := j || jsonb_build_object('sincronizar_2', pg_temp._ms($q$select public.inv_compras_sincronizar('prueba-211a')$q$, 3));
      j := j || jsonb_build_object('conciliacion_120', pg_temp._ms($q$select public.fe_conciliacion('prueba-211a', 120)$q$, 5));
      j := j || jsonb_build_object('conciliacion_400', pg_temp._ms($q$select public.fe_conciliacion('prueba-211a', 400)$q$, 5));
      j := j || jsonb_build_object('inv_cola', pg_temp._ms($q$select public.inv_cola('prueba-211a')$q$, 5));
      j := j || jsonb_build_object('resolver', pg_temp._ms($q$select public.inv_linea_resolver('prueba-211a', '310100021125', 'G25', '2300000000000', 'x', 'Unid', 'producto', (select p.id from public.inv_productos p where p.location_id = 'prueba-211a' and p.nombre = 'Producto ficticio 211-001'), 1, null)$q$, 1));
      if nuevo then
        j := j || jsonb_build_object('fe_servicios', pg_temp._ms($q$select public.fe_servicios('prueba-211a')$q$, 3));
        j := j || jsonb_build_object('gastos_mes', pg_temp._ms(format('select public.fe_gastos_por_cuenta(%L, %L, %L)',
                     'prueba-211a', (now() at time zone 'America/Costa_Rica')::date - 30, (now() at time zone 'America/Costa_Rica')::date), 3));
        j := j || jsonb_build_object('confirmar', pg_temp._ms($q$select public.fe_emisor_servicio_confirmar('prueba-211a', '310100021118', true, 'banco', 'servicios', null)$q$, 1));
        -- ronda 2: «¿Es este el pago?» (sobre ~2800 movimientos de Caja, 2200 egresos sin foto)
        j := j || jsonb_build_object('pago_candidatos', pg_temp._ms($q$select public.fe_servicio_pago_candidatos('prueba-211a')$q$, 5));
        j := j || jsonb_build_object('pago_candidatos_todos', pg_temp._ms($q$select public.fe_servicio_pago_candidatos(null)$q$, 5));
        x := public.fe_servicio_pago_candidatos('prueba-211a');
        j := j || jsonb_build_object('pago_candidatos_facturas', jsonb_array_length(x -> 'facturas'),
                                     'pago_candidatos_egresos', (select count(*) from jsonb_array_elements(x -> 'facturas') f, jsonb_array_elements(f -> 'candidatos') k));
        if jsonb_array_length(x -> 'facturas') > 0 then
          j := j || jsonb_build_object('pago_decidir_no', pg_temp._ms(format('select public.fe_servicio_pago_decidir(%L, %L, false)',
                       x #>> '{facturas,0,id}', x #>> '{facturas,0,candidatos,0,movimiento}'), 1));
        end if;
        x := public.fe_conciliacion('prueba-211a', 400);
        j := j || jsonb_build_object('estados_recepciones', (select jsonb_object_agg(e, n) from (select r ->> 'estado' as e, count(*) as n
                     from jsonb_array_elements(x -> 'recepciones') r group by 1) z),
                                     'estados_comprobantes', (select jsonb_object_agg(e, n) from (select r ->> 'estado' as e, count(*) as n
                     from jsonb_array_elements(x -> 'comprobantes') r group by 1) z));
      end if;
      perform set_config('request.jwt.claims', json_build_object('sub', mgr, 'role', 'authenticated')::text, true);
      j := j || jsonb_build_object('manager_conciliacion_120', pg_temp._ms($q$select public.fe_conciliacion(null, 120)$q$, 3));
      j := j || jsonb_build_object('manager_inv_cola', pg_temp._ms($q$select public.inv_cola(null)$q$, 3));
      perform set_config('request.jwt.claims', '', true);
      return j;
    end $b$$f$;

  -- ── semilla ficticia (volumen de §7) ──────────────────────────────────────────────────────────────
  insert into public.locations (id, name, is_active) values ('prueba-211a', 'Local de prueba 211a', false),
    ('prueba-211b', 'Local de prueba 211b', false) on conflict (id) do nothing;
  insert into auth.users (id, raw_user_meta_data) values (v_owner, '{"full_name":"Ficticio 211 medir"}'), (v_mgr, '{"full_name":"Ficticio 211 medir B"}');
  update public.profiles set role = 'owner', is_active = true where id = v_owner;
  update public.profiles set role = 'manager', is_active = true where id = v_mgr;
  insert into public.profile_locations (profile_id, location_id) values (v_mgr, 'prueba-211b');
  -- corte = hace 60 días: 900 FE históricas antes, 300 después
  update public.fe_ajustes set corte_historico = (((now() at time zone 'America/Costa_Rica')::date - 60) + time '00:00') at time zone 'America/Costa_Rica';
  insert into public.inv_productos (location_id, nombre, unidad, area, categoria, cuenta_pl, creado_por, creado_rol)
  select 'prueba-211a', 'Producto ficticio 211-' || lpad(n::text, 3, '0'), 'ud', 'cocina', 'alimentos', 'alimentos', v_owner, 'owner'
    from generate_series(1, 101) n;
  -- 1200 FE: n ≤ 300 de 20 emisores de servicios (1 línea), el resto de 30 de mercadería (6 líneas); 50 en el local b
  create temp table _m211 on commit drop as
  select n,
         case when n <= 300 then 1 + n % 20 else 21 + n % 30 end as em,
         case when n % 24 = 0 then 'prueba-211b' else 'prueba-211a' end as loc,
         'Z211' || lpad(n::text, 46, '0') as clave,
         -- n impares antes del corte (900 en total), el resto después
         case when n % 4 <> 0 then now() - interval '61 days' - (n % 180) * interval '1 day'
              else now() - interval '1 day' - (n % 58) * interval '1 day' end as fecha,
         (1000 + (n * 37) % 9000)::numeric as total
    from generate_series(1, 1200) n;
  insert into public.fe_comprobantes (location_id, clave, tipo, consecutivo, moneda, tipo_cambio, xml_path, xml_sha256, estado_parseo, fuente,
                                      emisor_cedula, emisor_nombre, fecha_emision, total_comprobante, recibido_en)
  select m.loc, m.clave, 'factura', lpad(m.n::text, 20, '0'), 'CRC', 1, 'prueba-211/' || m.clave || '.xml', md5(m.clave) || md5(m.clave || 'b'), 'ok', 'prueba-211',
         '3101000211' || lpad(m.em::text, 2, '0'), 'Proveedor ficticio 211-' || m.em, m.fecha, m.total, m.fecha
    from _m211 m;
  insert into public.fe_lineas (comprobante_id, numero_linea, codigo_comercial, cabys, detalle, cantidad, unidad, subtotal, monto_total, impuesto_neto)
  select f.id, k,
         case when m.n <= 300 then 'S' || lpad((m.em)::text, 2, '0') else 'G' || lpad(((m.n + k) % 40)::text, 2, '0') end,
         case when m.n <= 300 then (case when m.em % 2 = 0 then '6921000000000' else '8410000000000' end) else '2300000000000' end,
         'Artículo ficticio ' || k, (1 + (m.n + k) % 4)::numeric,
         case when m.n <= 300 then (case when m.em % 2 = 0 then 'm³' else 'Sp' end) else 'Unid' end,
         round(m.total / case when m.n <= 300 then 1 else 6 end, 2), round(m.total / case when m.n <= 300 then 1 else 6 end, 2), 0
    from _m211 m join public.fe_comprobantes f on f.clave = m.clave
    cross join generate_series(1, case when m.n <= 300 then 1 else 6 end) k;
  -- 110 reglas: 100 a producto (G00..G39 de 3 emisores de mercadería, menos 20) y 10 a cuenta
  insert into public.inv_linea_producto (location_id, proveedor, llave, codigo_comercial, cabys, unidad, producto_id, factor, creado_por, creado_rol)
  select 'prueba-211a', '3101000211' || lpad(e::text, 2, '0'), public._inv_llave('G' || lpad(g::text, 2, '0'), null, null, 'unid'),
         'G' || lpad(g::text, 2, '0'), '2300000000000', 'unid',
         (select p.id from public.inv_productos p where p.location_id = 'prueba-211a' and p.nombre = 'Producto ficticio 211-' || lpad((1 + (e * 40 + g) % 100)::text, 3, '0')),
         1, v_owner, 'owner'
    from generate_series(21, 23) e cross join generate_series(0, 39) g
   where (e - 21) * 40 + g < 100;
  insert into public.fe_linea_cuenta (location_id, proveedor, llave, codigo_comercial, cabys, unidad, cuenta_pl, creado_por, creado_rol)
  select 'prueba-211a', '3101000211' || lpad(e::text, 2, '0'), public._inv_llave('G' || lpad(g::text, 2, '0'), null, null, 'unid'),
         'G' || lpad(g::text, 2, '0'), '2300000000000', 'unid', 'descartables', v_owner, 'owner'
    from generate_series(24, 24) e cross join generate_series(0, 9) g;
  -- 600 fotos vigentes (400 antes del corte): con cédula de un emisor, 1/3 con la clave de una FE
  create temp table _f211 on commit drop as
  select n, 1 + (n * 7) % 1200 as fe_n,
         case when n <= 400 then now() - interval '61 days' - (n % 150) * interval '1 day' else now() - (n % 59) * interval '1 day' end as cuando
    from generate_series(1, 600) n;
  insert into public.cash_movements (created_by, movement_type, amount_crc, description, status, location_id)
  select v_owner, 'egreso_mercaderia', m.total, 'Prueba 211 medir ' || f.n, 'pendiente', m.loc
    from _f211 f join _m211 m on m.n = f.fe_n;
  insert into public.documents (image_path, sha256, clave_fe, tipo, raw_json, estado, linked_movement_id, created_at)
  select 'prueba-211/medir-' || f.n || '.jpg', md5('foto-211m-' || f.n), case when f.n % 3 = 0 then m.clave end, 'factura',
         jsonb_build_object('tipo', 'factura', 'proveedor_cedula', '3101000211' || lpad(m.em::text, 2, '0'), 'moneda', 'CRC',
                            'total', m.total + (f.n % 5) * 10, 'clave_fe', case when f.n % 3 = 0 then m.clave end,
                            'items', jsonb_build_array(jsonb_build_object('descripcion', 'Insumo', 'cantidad', 1, 'total', m.total))),
         'procesado', cm.id, f.cuando
    from _f211 f join _m211 m on m.n = f.fe_n
    join public.cash_movements cm on cm.description = 'Prueba 211 medir ' || f.n;
  -- ronda 2: 2200 egresos de Caja SIN foto (prod 1-dic: ~2800 movimientos, 620 egresos sin foto): montos de las FE de
  -- servicio (muchos candidatos posibles) y fechas en los últimos 200 días
  insert into public.cash_movements (created_by, movement_type, amount_crc, description, status, location_id, created_at)
  select v_owner, case when k % 3 = 0 then 'egreso_mercaderia' else 'egreso_operativo' end,   -- TEXT (R38)
         (1000 + ((k % 300) * 37) % 9000)::numeric, 'Prueba 211 medir egreso ' || k, 'aprobado',
         case when k % 24 = 0 then 'prueba-211b' else 'prueba-211a' end, now() - (k % 200) * interval '1 day'
    from generate_series(1, 2200) k;
  analyze public.fe_comprobantes; analyze public.fe_lineas; analyze public.documents; analyze public.cash_movements;
  analyze public.inv_linea_producto; analyze public.fe_linea_cuenta;
  v_semilla := jsonb_build_object(
    'fe', (select count(*) from public.fe_comprobantes where fuente = 'prueba-211'),
    'lineas', (select count(*) from public.fe_lineas l join public.fe_comprobantes c on c.id = l.comprobante_id where c.fuente = 'prueba-211'),
    'historicas', (select count(*) from public.fe_comprobantes where fuente = 'prueba-211' and fecha_emision < public.fe_corte_historico()),
    'fotos', (select count(*) from public.documents where image_path like 'prueba-211/medir-%'),
    'egresos_sin_foto', (select count(*) from public.cash_movements where description like 'Prueba 211 medir egreso %'),
    'fotos_antes_del_corte', (select count(*) from public.documents where image_path like 'prueba-211/medir-%' and created_at < public.fe_corte_historico()),
    'reglas', (select count(*) from public.inv_linea_producto where creado_por = v_owner) + (select count(*) from public.fe_linea_cuenta where creado_por = v_owner));

  -- ── ANTES (cuerpos de la 209/210) ─────────────────────────────────────────────────────────────────
  begin
    v_antes := pg_temp._esc(v_owner, v_mgr, 'antes');
    raise exception using errcode = 'P0211', message = 'deshacer';
  exception when sqlstate 'P0211' then null;
  end;
  -- ── la 211 ──
  execute @@211_texto@@;
  -- decisiones: 15 por banco, 3 por Caja, 2 «no» (tabla chica y SIN estadísticas: el peor caso, R39)
  insert into public.fe_emisor_servicio (location_id, cedula, es_servicio, pago, cuenta_pl, por, rol)
  select 'prueba-211a', '3101000211' || lpad(e::text, 2, '0'), e <= 18, case when e between 16 and 18 then 'caja' else 'banco' end,
         case when e <= 18 then 'servicios' end, v_owner, 'owner'
    from generate_series(1, 20) e where e <> 18;
  -- ── DESPUÉS ──
  v_desp := pg_temp._esc(v_owner, v_mgr, 'despues');
  raise exception '%', jsonb_build_object('semilla', v_semilla, 'antes_ms', v_antes, 'despues_ms', v_desp,
    'estadisticas_fe_emisor_servicio', (select count(*) from pg_stats where schemaname = 'public' and tablename = 'fe_emisor_servicio'))::text;
end
$med211$;
'''


def medir() -> str:
    mig = MIG.read_text()
    assert '$mig211$' not in mig
    return compactar(MEDIR.replace('@@211_texto@@', '$mig211$' + mig + '$mig211$'))


if __name__ == '__main__':
    a = sys.argv[1:]
    local = '--local' in a
    conn = a[a.index('--psql') + 1] if '--psql' in a else None
    if conn and 'yiczgdti' in conn:
        sys.exit('211_pruebas: nunca contra PROD')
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
