#!/usr/bin/env python3
"""
Saldos a favor v2, PR 1 (mig 234: `_fe_saldo_base` y `fe_saldos`, solo lectura). Arma y corre scripts/sql/234_pruebas.sql
(casos fijos + secuencias al azar contra un ORÁCULO independiente) y la medición P2. Todo termina en ROLLBACK o en un ERROR
a propósito: no queda nada (salvo la siembra persistente de la P2 en staging, que se limpia con su propio paso).

  python3 scripts/sql/234_pruebas.py --armar [--local] [--mutar X] [--semilla N --pasos M]   # imprime la batería (psql)
  python3 scripts/sql/234_pruebas.py --psql "<conexión>" [--local] [--mutar todas | X] [--semilla N --pasos M]
  python3 scripts/sql/234_pruebas.py --bloque-staging [--semilla N --pasos M]    # UN bloque para el conector (staging):
                                                                                 # termina en ERROR con el JSON
  python3 scripts/sql/234_pruebas.py --medir [--local] [--psql "<conexión>"]     # P2 local, UNA transacción descartada
  python3 scripts/sql/234_pruebas.py --p2-staging sembrar|medir|limpiar          # P2 en staging partida (§8 del PASE)
  python3 scripts/sql/234_pruebas.py --lista                                     # mutaciones y casos que tienen que caer

ORÁCULO: el script lleva su propio modelo de los hechos (facturas, pagos, fotos, grupos, notas, decisiones, clasificación,
créditos de Caja) y calcula la base A MANO en Python, sin SQL compartido con la migración. Lanza secuencias de eventos
mezclados (editar, borrar, rechazar y cambiar de moneda, local o proveedor el pago; NC y ND que llegan; descontar, mover y
excluir notas; reclasificar; desvincular la foto; descartar el cruce; agrupar; aplicar y revertir créditos) y después de
CADA paso exige que la base de cada factura y si es medible sean las del oráculo. Semilla fija (por defecto 234).

--local: suma los preludios 207 y 211 (esquema REAL de staging/prod, R38) para un Postgres 16 armado con
  `PGHOST=… PGPORT=… PGUSER=… bash scripts/sql/local_armar_base.sh <base>` + la 230. Staging (ref hwiatgic…) o local.
  Nunca contra PROD (ref yiczgdti…).
"""
from __future__ import annotations
import json, random, re, subprocess, sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from sql_compacto import compactar  # noqa: E402  (R37: respeta los cuerpos dollar-quoted)

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/234_fe_saldo_base.sql'
ROLLBACK = RAIZ / 'scripts/sql/234_rollback.sql'
PRELUDIO = RAIZ / 'scripts/sql/207_preludio_local.sql'
PRELUDIO_211 = RAIZ / 'scripts/sql/211_preludio_local.sql'
BATERIA = RAIZ / 'scripts/sql/234_pruebas.sql'
SEMILLA, PASOS = 234, 1440

# nombre → ([(texto, reemplazo)] sobre la migración, casos que tienen que caer). «O1» = el oráculo.
MUTACIONES: dict[str, tuple[list[tuple[str, str]], set[str]]] = {
    # ── las del diseño §7 que tocan el PR 1 ──
    # sacar la ND de la cuenta
    'sin_nd': ([("(mo.pmonto - mo.aplicado) - (mo.total - mo.nc + mo.nd))) else 0 end", "(mo.pmonto - mo.aplicado) - (mo.total - mo.nc))) else 0 end")], {'01', '04', '19', 'O1'}),
    # no restar los créditos del pagado y dejar medir un pago con crédito (D-4)
    'credito_no_resta': ([("                when pg.aplicado <> 0 then 'pago_con_credito'\n", ""),
                          ("then least(mo.pmonto - mo.aplicado, greatest(0, (mo.pmonto - mo.aplicado)",
                           "then least(mo.pmonto - 0, greatest(0, (mo.pmonto - 0)")], {'16', 'W11'}),
    # D-4: un pago hecho en parte con crédito se mide (restando lo aplicado)
    'credito_se_mide': ([("                when pg.aplicado <> 0 then 'pago_con_credito'\n", "")], {'16', 'W11'}),
    # ignorar la moneda
    'sin_moneda': ([("                when pg.moneda is distinct from 'CRC' or pg.pmoneda is distinct from pg.moneda then 'moneda'\n", "")],
                   {'05', 'O1'}),
    # ignorar la moneda del PAGO (solo mira la de la factura)
    'moneda_solo_factura': ([("pg.moneda is distinct from 'CRC' or pg.pmoneda is distinct from pg.moneda then 'moneda'",
                              "pg.moneda is distinct from 'CRC' then 'moneda'")], {'05', 'O1'}),
    # «no medible» deja pasar (se calcula igual)
    'no_medible_pasa': ([("         case when mo.motivo is null\n", "         case when true\n")],
                        {'05', '08', '09', '10', '11', '12', '13', '16', '18', '25', '27', 'O1'}),
    # ── las propias del PR 1 ──
    'sin_pago_no_aprobado': ([("                when pg.pestado is distinct from 'aprobado' then 'pago_no_aprobado'\n", "")], {'08', 'O1'}),
    # (el oráculo no la ve: una factura excluida también tiene clase ≠ normal y cae como «reclasificada»; la cubre el 09)
    'sin_excluida': ([("                when pg.estado in ('excluida', 'rechazada_hacienda') then 'excluida'\n", "")], {'09'}),
    'sin_reclasificada': ([("                when pg.clase <> 'normal' then 'reclasificada'\n", "")], {'09'}),
    'sin_estado': ([("                when pg.estado not in ('conciliada', 'anulada_nc') then 'cruce_sin_confirmar'\n", "")],
                   {'11'}),
    'sin_proveedor': ([("                when pg.sup is null or pg.psup is distinct from pg.sup then 'otro_proveedor'\n", "")], {'08', '18'}),
    'sin_otro_local': ([("                when pg.ploc is distinct from pg.el then 'otro_local'\n", "")], {'10', 'O1'}),
    'sin_compartido': ([("                when pg.n_fact <> 1 then 'pago_compartido'\n", "")], {'12', 'O1'}),
    # el pago se mide solo con las facturas del cruce (una foto con dos facturas no cuenta)
    'compartido_solo_cruce': ([("greatest(coalesce(nm.n, 0), coalesce(dc.n, 0) + coalesce(gr.n, 0), coalesce(hf.n, 0)) as n_fact",
                                "coalesce(nm.n, 0) as n_fact")], {'12', '25'}),
    'sin_por_decidir': ([("                when pg.sin_decidir then 'nota_por_decidir'\n", "")], {'13'}),
    'sin_nota_suelta': ([("                when pg.suelta then 'nota_sin_unir'\n", "")], {'07', '09', '13', 'O1'}),
    'nc_descontada_cuenta': ([("nt.ntipo = 'nota_credito' and not nt.descontado and nt.nrec >= v_corte",
                               "nt.ntipo = 'nota_credito' and nt.nrec >= v_corte")], {'14'}),
    'nc_antes_corte': ([("nt.ntipo = 'nota_credito' and not nt.descontado and nt.nrec >= v_corte",
                         "nt.ntipo = 'nota_credito' and not nt.descontado")], {'14'}),
    'nc_sin_efecto_cuenta': ([("and nt.efecto in ('anula', 'devolucion', 'ajuste_precio')), 0) as nc",
                               "and nt.efecto in ('anula', 'devolucion', 'ajuste_precio', 'sin_efecto')), 0) as nc")], {'14'}),
    'base_negativa': ([("then least(mo.pmonto - mo.aplicado, greatest(0, (mo.pmonto - mo.aplicado) - (mo.total - mo.nc + mo.nd))) else 0 end",
                        "then (mo.pmonto - mo.aplicado) - (mo.total - mo.nc + mo.nd) else 0 end")],
                      {'03', '27', 'O1'}),
    'lista_sin_filtro': ([("     where b.base > 0 or (b.motivo is not null and b.bruto > 0)), '[]'::jsonb));",
                           "     ), '[]'::jsonb));")], {'03', '25'}),
    'leer_sin_rol': ([("    raise exception 'Los saldos a favor los ven el dueño y el contador' using errcode = '42501';", "    null;")], {'20'}),
    'internas_abiertas': ([("revoke all on function public._fe_saldo_base(text) from public, anon, authenticated;\n",
                            "grant execute on function public._fe_saldo_base(text) to authenticated;\n")], {'22'}),
    'volatil': ([("returns jsonb\nlanguage plpgsql\nstable\nsecurity definer", "returns jsonb\nlanguage plpgsql\nvolatile\nsecurity definer")],
                {'23'}),
    'sin_local_lectura': ([("  v_conc := public.fe_conciliacion(p_local, v_dias);", "  v_conc := public.fe_conciliacion(null, v_dias);")], {'10'}),
    'sin_guarda_existe': ([("    raise exception '234: algo de la 234 ya existe (¿corrió dos veces?): se para sin tocar nada';", "    null;")],
                          {'90'}),
    'sin_guarda_md5': ([("    raise exception '234: public.fe_conciliacion no es la de la 216 (md5 distinto): se para sin tocar nada';", "    null;")],
                       {'91'}),
    # ── ronda 1 del verificador (#470): la base nunca supera lo pagado ──
    # sin la regla «notas que superan la factura» (el techo la tapa: la base no pasa lo pagado, pero ya no es «a mano»)
    'sin_notas_superan': ([("                when pg.total - pg.nc + pg.nd < 0 then 'notas_superan_factura'\n", "")], {'28'}),
    # sin la regla ni el techo (la 234 de la cabeza d5e4bb1f)
    'sin_regla_ni_techo': ([("                when pg.total - pg.nc + pg.nd < 0 then 'notas_superan_factura'\n", ""),
                            ("then least(mo.pmonto - mo.aplicado, greatest(0, (mo.pmonto - mo.aplicado) - (mo.total - mo.nc + mo.nd))) else 0 end",
                             "then greatest(0, (mo.pmonto - mo.aplicado) - (mo.total - mo.nc + mo.nd)) else 0 end")],
                           {'28'}),
    # las del verificador (mut_ver.py)
    'nd_descontada_no_cuenta': ([("coalesce(sum(nt.nmonto) filter (where nt.ntipo = 'nota_debito'), 0) as nd",
                                  "coalesce(sum(nt.nmonto) filter (where nt.ntipo = 'nota_debito' and not nt.descontado), 0) as nd")], {'V14'}),
    'ap_cuenta_revertidas': ([("in (select movs.mov from movs) and not a.reversed", "in (select movs.mov from movs)")], {'16', 'W11'}),
    'dc_sin_array': ([("sum(greatest(1, case when jsonb_typeof(d.raw_json -> 'documentos') = 'array'\n                                then jsonb_array_length(d.raw_json -> 'documentos') else 1 end)) as n",
                       "count(*) as n")], {'12', '25'}),
    'gr_sin_vigente': ([("select g.cash_movement_id as mov, count(*) as n\n      from public.fe_pago_grupos g where g.vigente and",
                         "select g.cash_movement_id as mov, count(*) as n\n      from public.fe_pago_grupos g where"),
                        ("              from public.fe_pago_grupos g where g.vigente and g.cash_movement_id",
                         "              from public.fe_pago_grupos g where g.cash_movement_id")], {'12'}),
    'suelta_sin_consecutivo': ([("      from fx join public.fe_referencias r on r.clave_ref is null and r.consecutivo_ref = fx.consecutivo",
                                 "      from fx join public.fe_referencias r on false")], {'V15'}),
    'suelta_sin_decisiones': ([("      from public.fe_nota_decisiones d where d.vigente and d.factura_id in (select fc.fid from fc)",
                                "      from public.fe_nota_decisiones d where false")], {'V16'}),
    'nfact_sin_otras_fotos': ([("greatest(coalesce(nm.n, 0), coalesce(dc.n, 0) + coalesce(gr.n, 0), coalesce(hf.n, 0)) as n_fact",
                                "greatest(coalesce(nm.n, 0), coalesce(gr.n, 0), coalesce(hf.n, 0)) as n_fact")], {'12', '25', 'R09'}),
    'estado_para_revisar_vale': ([("not in ('conciliada', 'anulada_nc') then",
                                   "not in ('conciliada', 'anulada_nc', 'para_revisar') then")], {'11'}),
    'pendiente_vale': ([("when pg.pestado is distinct from 'aprobado' then", "when pg.pestado not in ('aprobado', 'pendiente') then")], {'08', 'O1'}),
    'saldos_manager': ([("v_rol not in ('owner', 'contador')", "v_rol not in ('owner', 'contador', 'manager')")], {'20'}),
    'nc_cuenta_excede': ([("and nt.efecto in ('anula', 'devolucion', 'ajuste_precio')), 0) as nc",
                           "and nt.efecto in ('anula', 'devolucion', 'ajuste_precio', 'excede')), 0) as nc")], {'31'}),
    # ↑ (ronda 4, H5) no es equivalente: la base queda 0, pero «nc» y «bruto» de la lectura cambian (W19 → caso 31).
    'sin_decidir_sin_excede': ([("bool_or(nt.efecto in ('por_decidir', 'excede', 'sustituye'))", "bool_or(nt.efecto in ('por_decidir', 'sustituye'))")],
                               {'V18'}),
    # ── ronda 2 del verificador: NC repartida ──
    'sin_repartida': ([("                when pg.repartida then 'nc_repartida'\n", "")], {'29', '30', '34'}),
    'repartida_solo_unida': ([("    select r.comprobante_id as nid\n      from public.fe_referencias r where r.comprobante_id in (select nt.nid from nt)\n     group by 1 having count(distinct coalesce(r.clave_ref, r.consecutivo_ref, btrim(r.numero))) > 1\n    union\n", "")],
                             {'30'}),
    # ── ronda 4 del verificador (#470): H1–H4 y las suyas (mut_r3.py) ──
    'sin_hechos': ([(", coalesce(hf.n, 0)) as n_fact", ") as n_fact")], {'32'}),
    'sin_nd_sin_unir': ([("                when pg.nota_emisor_sin_unir then 'nota_sin_unir_emisor'\n", "")], {'32', 'W02', 'W03', 'O1'}),
    'nd_historica_bloquea': ([("       and coalesce(c ->> 'nc_vinculo', '') <> 'historica'   -- unida a una factura anterior al corte: es de esa\n", "")], {'33'}),
    # (ronda 6: deja de ser equivalente: un crédito nacido del pago con fecha anterior —caso 42— solo lo ve el origen)
    'sin_credito_previo': ([("when pg.credito_previo or pg.credito_desde_pago then", "when pg.credito_desde_pago then")], {'42'}),
    'sin_nota_otra_moneda': ([("                when pg.nota_otra_moneda then 'nota_otra_moneda'\n", "")], {'32', 'W10', 'O1'}),
    # EQUIVALENTES (set(): tienen que NO caer), con su porqué:
    #   sin_techo: red de seguridad; con «notas_superan_factura» la cuenta ya no puede pasar lo pagado.
    #   ploc_null_pasa / pmoneda_null_pasa: cash_movements.location_id y currency son NOT NULL (local, staging y prod); y
    #   del lado de la factura, una FE sin local nunca queda «ok»: siempre es «receptor distinto» (CHECK de fe_comprobantes:
    #   location_id null ⇔ estado_parseo = 'receptor_distinto') → el cruce la deja «para revisar» y no llega a este punto (Y13).
    #   repartida_sin_unida_varias: una nota solo se une a varias facturas si tiene varias referencias (lo ve la otra rama).
    #   nmov_ignora: lo que el cruce cuenta por pago ya lo cuentan las fotos (dc) y los hechos (hf).
    #   n_fact_mayor_1: con pago, n_fact ≥ 1 (el cruce cuenta la factura misma).
    'sin_techo': ([("then least(mo.pmonto - mo.aplicado, greatest(0, (mo.pmonto - mo.aplicado) - (mo.total - mo.nc + mo.nd))) else 0 end",
                    "then greatest(0, (mo.pmonto - mo.aplicado) - (mo.total - mo.nc + mo.nd)) else 0 end")], set()),
    'repartida_sin_unida_varias': ([("    union\n    select nt.nid from nt group by 1 having count(distinct nt.fid) > 1\n", "\n")], set()),
    'suelta_sin_clave': ([("      from fx join public.fe_referencias r on r.clave_ref = fx.clave\n", "      from fx join public.fe_referencias r on false\n")], {'07', '09', '13', 'V09', 'W06', 'O1'}),
    'pmoneda_null_pasa': ([("or pg.pmoneda is distinct from pg.moneda then 'moneda'", "or pg.pmoneda <> pg.moneda then 'moneda'")], set()),
    'ploc_null_pasa': ([("when pg.ploc is distinct from pg.el then 'otro_local'", "when pg.ploc <> pg.el then 'otro_local'")], set()),
    'sup_null_pasa': ([("when pg.sup is null or pg.psup is distinct from pg.sup then 'otro_proveedor'", "when pg.psup <> pg.sup then 'otro_proveedor'")], {'18'}),
    'sin_sustituye': ([("bool_or(nt.efecto in ('por_decidir', 'excede', 'sustituye'))", "bool_or(nt.efecto in ('por_decidir', 'excede'))")], {'W17'}),
    'repartida_umbral_2': ([("btrim(r.numero))) > 1", "btrim(r.numero))) > 2")], {'30'}),
    'suelta_solo_nc': ([("n.tipo in ('nota_credito', 'nota_debito')\n", "n.tipo in ('nota_credito')\n")], {'09', 'V09', 'V15', 'V16', 'W06', 'O1'}),
    'nd_resta': ([("(mo.pmonto - mo.aplicado) - (mo.total - mo.nc + mo.nd))) else 0 end", "(mo.pmonto - mo.aplicado) - (mo.total - mo.nc - mo.nd))) else 0 end")], {'01', '04', '09', '10', '19', 'V14', 'V16', 'W06', 'O1'}),
    'nmov_ignora': ([("greatest(coalesce(nm.n, 0), coalesce(dc.n, 0) + coalesce(gr.n, 0), coalesce(hf.n, 0)) as n_fact",
                      "greatest(coalesce(dc.n, 0) + coalesce(gr.n, 0), coalesce(hf.n, 0)) as n_fact")], set()),
    'ventana_7': ([("  v_conc := public.fe_conciliacion(p_local, v_dias);", "  v_conc := public.fe_conciliacion(p_local, 7);")], {'O1'}),
    'solo_owner': ([("v_rol not in ('owner', 'contador')", "v_rol not in ('owner')")], {'20', '26'}),
    'n_fact_mayor_1': ([("when pg.n_fact <> 1 then 'pago_compartido'", "when pg.n_fact > 1 then 'pago_compartido'")], set()),
    # ── ronda 5: lista blanca (una por condición nueva) y las vivas del verificador ──
    'sin_tipo_pago': ([("                when pg.ptipo is distinct from 'egreso_mercaderia' then 'no_es_pago_mercaderia'\n", "")], {'38', '50'}),
    'sin_credito_desde_pago': ([("when pg.credito_previo or pg.credito_desde_pago then", "when pg.credito_previo then")], {'Y02', '16', 'W11', '38'}),
    'credito_antes_cuenta': ([("coalesce(crd.ultimo >= v_corte, false) as credito_desde_pago",
                              "crd.sup is not null as credito_desde_pago")], {'40'}),
    'cp_solo_sobrepago': ([("from public.supplier_credits s where s.source_movement_id in", "from public.supplier_credits s where s.origin = 'sobrepago' and s.source_movement_id in"),
                           ("when pg.credito_previo or pg.credito_desde_pago then", "when pg.credito_previo then")], {'Y11'}),
    'sin_ingreso': ([("                when pg.ingreso_proveedor then 'ingreso_proveedor'\n", "")], {'39'}),
    'ingreso_sin_local': ([("left join ing on ing.sup = fc.sup and ing.el = fc.el", "left join ing on ing.sup = fc.sup and ing.el is not null")], {'39'}),
    'sin_otra_foto': ([("                when pg.otra_foto then 'foto_en_otro_pago'\n", "")], {'38'}),
    'sin_nc_anula': ([("                when pg.estado = 'anulada_nc' or pg.anula then 'nc_anula'\n", "")], {'17', '38'}),
    'nota_emisor_solo_nd': ([("     where c ->> 'tipo' in ('nota_credito', 'nota_debito') and c ->> 'factura_id' is null",
                              "     where c ->> 'tipo' = 'nota_debito' and c ->> 'factura_id' is null")], {'41'}),
    'r4_rep_sin_numero': ([("count(distinct coalesce(r.clave_ref, r.consecutivo_ref, btrim(r.numero))) > 1",
                            "count(distinct coalesce(r.clave_ref, r.consecutivo_ref)) > 1")], {'34'}),
    'r4_ventana_30': ([("  v_dias := least(400, greatest(7, v_hoy - (v_corte at time zone 'America/Costa_Rica')::date + 1));",
                        "  v_dias := 30;")], {'35'}),
    'r4_ndsu_sin_local': ([("ndsu.ced = fc.ced and ndsu.el is not distinct from fc.el", "ndsu.ced = fc.ced")], {'36'}),
    'r4_apunta_sin_emisor': ([("     where regexp_replace(coalesce(n.emisor_cedula, ''), '\\D', '', 'g') = fx.ced\n", "     where true\n")], {'37'}),
    # ── ronda 6 ──
    'acepta_montos_distintos': ([("when pg.estado not in ('conciliada', 'anulada_nc') then 'cruce_sin_confirmar'",
                                  "when pg.estado not in ('conciliada', 'montos_distintos', 'anulada_nc') then 'cruce_sin_confirmar'")], {'43', '45', 'R12'}),
    'sin_total_nulo': ([("                when pg.total_nulo_x then 'total_nulo'\n", "")], {'45', '48', 'Z04'}),
    'sin_fecha_dudosa': ([("                when pg.fecha_dudosa then 'fecha_dudosa'\n", "")], {'44', '45'}),
    # ronda 7: volver a comparar desde least(pago, emisión) (la ronda 6) → la FE emitida después del pago se escapa
    'credito_desde_least': ([("crd.ultimo >= v_corte", "crd.ultimo >= least(m.created_at, fc.fem)")], {'R01', 'R02', 'R03', 'R04', 'Z10'}),
    'credito_sin_least': ([("crd.ultimo >= v_corte", "crd.ultimo >= m.created_at")], {'46', 'R01', 'R02', 'R03', 'R04', 'Z10'}),
    'sin_otro_emisor': ([("                when pg.nota_otro_emisor then 'nota_otro_emisor'\n", "")], {'47'}),
    'z_cred_estricto': ([("crd.ultimo >= v_corte", "crd.ultimo > v_corte")], {'52'}),
    'z_ing_estricto': ([("i.movement_type = 'ingreso' and i.created_at >= v_corte", "i.movement_type = 'ingreso' and i.created_at > v_corte")], {'Z07'}),
    'z_fotf_sin_array': ([("    union\n    select fx.fid, d.linked_movement_id\n      from public.documents d\n     cross join lateral jsonb_array_elements(d.raw_json -> 'documentos') x(v)\n      join fx on fx.clave = btrim(x.v ->> 'clave_fe')\n     where jsonb_typeof(d.raw_json -> 'documentos') = 'array'\n", "\n")], {'Z19'}),
    'z_fotf_sin_elegir': ([("    union\n    select x.comprobante_id, d.linked_movement_id\n      from public.fe_cruces x join public.documents d on d.id = x.document_id\n     where x.vigente and x.decision = 'elegir' and x.comprobante_id in (select fx.fid from fx)\n", "\n")], {'51'}),
    'z_otra_foto_solo_varias': ([("coalesce(fo.movs > 1 or (fo.movs = 1 and fo.uno is distinct from fc.mov), false)", "coalesce(fo.movs > 1, false)")], {'38'}),
    'z_crd_solo_sobrepago': ([("from public.supplier_credits s where s.supplier_id in (select fc.sup from fc) group by 1",
                               "from public.supplier_credits s where s.origin = 'sobrepago' and s.supplier_id in (select fc.sup from fc) group by 1")], {'16', 'W11', 'Z11'}),
    'z_ndsu_solo_nc': ([("     where c ->> 'tipo' in ('nota_credito', 'nota_debito') and c ->> 'factura_id' is null",
                         "     where c ->> 'tipo' = 'nota_credito' and c ->> 'factura_id' is null")], {'32', 'W02', 'W03'}),
    # EQUIVALENTES (ronda 6): una NC «anula» siempre deja la factura «anulada_nc» en el cruce (o excluida antes);
    # los grupos ya los cuentan dc + gr.
    'z_anula_solo_estado': ([("when pg.estado = 'anulada_nc' or pg.anula then 'nc_anula'", "when pg.estado = 'anulada_nc' then 'nc_anula'")], set()),
    'z_ntm_nunca': ([("bool_or(n.moneda is distinct from fc.moneda) as otra_moneda", "false as otra_moneda")], {'32', 'W10'}),
    'z_hf_sin_grupos': ([("            union\n            select g.cash_movement_id, g.comprobante_id\n              from public.fe_pago_grupos g where g.vigente and g.cash_movement_id in (select movs.mov from movs)) z", ") z")], set()),
    'z_ptipo_egreso': ([("when pg.ptipo is distinct from 'egreso_mercaderia' then", "when pg.ptipo not like 'egreso%' then")], {'50'}),
    'z_ing_sin_tipo_local': ([("left join ing on ing.sup = fc.sup and ing.el = fc.el", "left join ing on ing.sup = fc.sup and ing.el = fc.el and false")], {'39', 'Z07'}),
    # ── ronda 7 ──
    'sin_desproporcionado': ([("                when pg.pmonto > (pg.total - pg.nc + pg.nd) * 1.2 then 'pago_desproporcionado'\n", "")], {'53', '54', 'O1'}),
    'desproporcion_estricta': ([("when pg.pmonto > (pg.total - pg.nc + pg.nd) * 1.2 then", "when pg.pmonto >= (pg.total - pg.nc + pg.nd) * 1.2 then")], {'54'}),
    # ── ronda 8 (verificador ronda 7: hallazgos 1, 2 y 6) ──
    'r8_sin_hermana': ([("                when pg.hermana_sin_pago then 'factura_hermana_sin_pago'\n", "")], {'V7-06', 'P01', 'P04', 'P07'}),
    'r8_hermana_menos_dias': ([("abs(h.fed - a.fed) <= 7", "abs(h.fed - a.fed) < 7")], {'P01'}),
    'r8_hermana_mas_dias': ([("abs(h.fed - a.fed) <= 7", "abs(h.fed - a.fed) <= 8")], {'P02'}),
    'r8_hermana_sin_local': ([("h.ced = a.ced and h.el is not distinct from a.el and", "h.ced = a.ced and")], {'P03'}),
    'r8_hermana_sin_emisor': ([("h.ced = a.ced and h.el is not distinct from a.el and", "h.el is not distinct from a.el and")], {'P03'}),
    'r8_hermana_con_pago': ([("     where fc.mov is null or m.amount_crc is null\n", "     where true\n")], {'P04'}),
    'r8_sin_antes_corte': ([("                when pg.pago_antes_corte then 'pago_antes_del_corte'\n", "")], {'V7-01', 'V7-02', 'V7-03', 'P06'}),
    'r8_corte_inclusivo': ([("m.created_at < v_corte as pago_antes_corte", "m.created_at <= v_corte as pago_antes_corte")], {'P05'}),
    'r8_base_redondea': ([("then least(mo.pmonto - mo.aplicado, greatest(0, (mo.pmonto - mo.aplicado) - (mo.total - mo.nc + mo.nd))) else 0 end",
                          "then least(mo.pmonto - mo.aplicado, greatest(0, ceil((mo.pmonto - mo.aplicado) - (mo.total - mo.nc + mo.nd)))) else 0 end")], {'V7-18'}),
}
# NO aplican al PR 1 (van en el PR 2, con el control al aplicar): «comparar solo con el tope», «sin tope por proveedor»,
# «sin llave», «sin FOR SHARE», «calcular antes del candado», «permitir des-revertir».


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
    assert '$rb234t$' not in rb
    return '$rb234t$' + rb + '$rb234t$'


# ═════════════════════════════ ORÁCULO ═════════════════════════════
EFECTO_CODIGO = {'01': 'anula', '02': 'ajuste_precio', '04': 'por_decidir', '06': 'devolucion', '08': 'sin_efecto', '10': 'debito'}
LOC_A, LOC_B = 'prueba-234a', 'prueba-234b'


class Oraculo:
    """Modelo de los hechos y la base calculada a mano (diseño §1), sin mirar la migración."""

    def __init__(self, semilla: int, pre: str = 'o', base_n: int = 500):
        self.r = random.Random(semilla)
        self.pre = pre
        self.sql: list[str] = []
        self.f: dict[str, dict] = {}       # factura → total, emisor, sup, moneda, clase, descartada, grupo (mov)
        self.mov: dict[str, dict] = {}     # pago → vivo, monto, estado, moneda, sup, loc
        self.foto: dict[str, dict] = {}    # foto → factura, mov (None = desvinculada o pago borrado)
        self.nota: dict[str, dict] = {}    # nota → tipo, ref, monto, codigo, excluida, dec (None | 'desc' | ('unir', f) | ('efecto', e))
        self.margen: dict[str, int] = {}   # proveedor → % de margen configurado en el local a (proveedor_compras_config)
        self.cprev: dict[str, dict] = {}   # crédito de Caja nacido de un pago (source_movement_id) → mov, sup (H3)
        self.ingresos: dict[str, dict] = {}  # ingreso de Caja con proveedor → sup, loc (ronda 5)
        self.cviejo: dict[str, dict] = {}  # crédito de Caja con fecha ANTERIOR a la emisión → mov (o None), sup (ronda 6)
        self.cred: dict[str, dict] = {}    # crédito → mov, revertido
        self.n = 0
        self.eventos: dict[str, int] = {}
        self.base_n = base_n
        for i in range(1, 8):
            emisor = 1 if i <= 4 else 2
            moneda = 'USD' if i == 7 else 'CRC'
            total = self.r.randrange(50, 200) * 100 if moneda == 'CRC' else self.r.randrange(20, 80)
            k, n, d = f'{pre}f{i}', base_n + i, f'{pre}d{i}'
            # ronda 8: emitidas en días 1, 9 y 17 desde el corte (a 8 días: no son hermanas entre sí; f1 y f4 sí, el mismo día)
            dia = (1, 9, 17)[(i - 1) % 3]
            self.f[k] = dict(n=n, total=total, emisor=emisor, sup=f's{emisor}', moneda=moneda, clase='normal',
                             descartada=False, grupo=None, dia=dia)
            self.sql.append(f"select pg_temp.fe('{k}', {n}, {emisor}, '{LOC_A}', pg_temp.tt({dia}), {total}, moneda => '{moneda}');")
            self._pagar(k, total + self.r.randrange(-20, 30) * 100 if moneda == 'CRC' else total + self.r.randrange(-3, 6))
            self.sql.append(f"select pg_temp.foto('{d}', '{self.f[k]['mov']}', {n}, {emisor}, {total});")
            self.foto[d] = dict(fact=k, mov=self.f[k]['mov'], total=total)

    # ── utilidades ──
    def _nuevo(self, p: str) -> str:
        self.n += 1
        return f'{self.pre}{p}{self.n}'

    def _pagar(self, f: str, monto) -> str:
        m = self._nuevo('om')
        fa = self.f[f]
        self.mov[m] = dict(vivo=True, monto=monto, estado='aprobado', moneda=fa['moneda'], sup=fa['sup'], loc=LOC_A,
                           tipo='egreso_mercaderia')
        self.sql.append(f"select pg_temp.pago('{m}', '{fa['sup']}', '{LOC_A}', {monto}, pg_temp.tt(3));")
        if fa['moneda'] != 'CRC':
            self.sql.append(f"update public.cash_movements set currency = '{fa['moneda']}' where id = pg_temp.id('{m}');")
        fa['mov'] = m
        return m

    def _movs_vivos(self) -> list[str]:
        return [m for m, x in self.mov.items() if x['vivo']]

    # ── la cuenta a mano ──
    def _el(self, f: str) -> str:
        return LOC_B if self.f[f]['clase'] == 'otro_local' else LOC_A

    def _unidas(self, n: str) -> set[str]:
        """Facturas a las que _fe_notas une la nota (vacío = sin unir)."""
        x = self.nota[n]
        if x['excluida']:
            return set()
        if isinstance(x['dec'], tuple) and x['dec'][0] == 'unir':
            return {x['dec'][1]}
        refs = [r for r in (x['ref'], x.get('ref2')) if r is not None]
        # automática por la clave: mismo emisor y moneda (siempre), mismo local efectivo (la nota es del local a)
        ok = [r for r in refs if self._el(r) == LOC_A]
        if len(ok) == 1:
            return {ok[0]}
        if len(ok) == 2:
            # «anula» repartida (_fe_notas): todas las referencias «anula» y la nota suma lo que ellas (±1 %, mín. 100)
            suma = sum(self._tot(r) for r in ok)
            if x['codigo'] == '01' and x['tipo'] == 'nc' and abs(suma - self._mon(x)) <= max(abs(self._mon(x)) / 100, 100):
                return set(ok)
        return set()

    def _unida(self, n: str) -> str | None:
        u = self._unidas(n)
        return next(iter(sorted(u))) if u else None

    def _notas_de(self, f: str) -> list[dict]:
        fa = self.f[f]
        ls = [dict(self.nota[n], id=n) for n in self.nota if f in self._unidas(n)]
        pct = self.margen.get(fa['sup'], 1) if self._el(f) == LOC_A else 1
        m = max(abs(self._tot(f)) * pct / 100, 100 if fa['moneda'] == 'CRC' else 1)
        for x in ls:
            d = x['dec']
            x['manual'] = ('ajuste_precio' if d[0] == 'unir' else d[1]) if isinstance(d, tuple) else None
            x['clase'] = EFECTO_CODIGO[x['codigo']]
        snc = sum(self._mon(x) for x in ls if x['tipo'] == 'nc' and x['clase'] != 'sustituye' and (x['manual'] or x['clase']) != 'sin_efecto')
        snd = sum(self._mon(x) for x in ls if x['tipo'] == 'nd')
        for x in ls:
            if x['tipo'] == 'nd':
                e = 'debito'
            elif x['manual']:
                e = x['manual']
            elif x['clase'] == 'sin_efecto':
                e = 'sin_efecto'
            elif snc > self._tot(f) + m:
                e = 'excede'
            elif abs(self._tot(f) - snc + snd) <= m:
                e = 'anula'
            elif x['clase'] in ('anula', 'devolucion'):
                e = 'devolucion'
            elif x['clase'] == 'ajuste_precio':
                e = 'ajuste_precio'
            else:
                e = 'por_decidir'
            x['efecto'] = e
        return ls

    def _pago(self, f: str) -> tuple[str | None, str | None, str]:
        """(mov, estado, estado del cruce) que el cruce le da a la factura."""
        fa = self.f[f]
        ls = self._notas_de(f)
        if fa['clase'] == 'personal':
            base_c = 'excluida'
        elif any(x['efecto'] == 'anula' for x in ls):
            base_c = 'anulada_nc'
        elif any(x['efecto'] == 'excede' for x in ls):
            base_c = 'para_revisar'
        else:
            base_c = None
        fotos = [d for d, x in self.foto.items() if x['fact'] == f and x['mov'] is not None]
        el = fa.get('elegida')
        if el is not None:   # ronda 4: elegida a mano (fe_cruces «elegir») sobre la foto de OTRA factura
            viva = self.foto[el]['mov'] is not None
            estado = base_c or (('conciliada' if self._calza(f, ls, self.foto[el]['total']) else 'montos_distintos') if viva else 'para_revisar')
            mv = self.foto[el]['mov'] if viva else None
            d_mov = mv if mv and self.mov[mv]['estado'] != 'rechazado' else None
            g = fa['grupo'] if fa['grupo'] and self.mov[fa['grupo']]['vivo'] else None
            mov = g or d_mov
            return mov, (self.mov[mov]['estado'] if mov else None), estado
        if base_c:
            estado = base_c
        elif fa['descartada']:
            estado = 'descartada'
        elif len(fotos) > 1:
            estado = 'para_revisar'
        elif len(fotos) == 1:
            estado = 'conciliada' if self._calza(f, ls, self.foto[fotos[0]]['total']) else 'montos_distintos'
        else:
            estado = 'espera'
        d_mov = None
        if not fa['descartada'] and len(fotos) == 1:
            mv = self.foto[fotos[0]]['mov']
            if self.mov[mv]['estado'] != 'rechazado':
                d_mov = mv
        g = fa['grupo'] if fa['grupo'] and self.mov[fa['grupo']]['vivo'] else None
        mov = g or d_mov
        return mov, (self.mov[mov]['estado'] if mov else None), estado

    def _tot(self, f: str):
        """Total de la factura como lo ve el cruce (NULL → 0)."""
        return 0 if self.f[f].get('total_nulo') else self.f[f]['total']

    @staticmethod
    def _mon(x: dict):
        return 0 if x.get('nulo') else x['monto']

    def _calza(self, f: str, ls: list[dict], d_total) -> bool:
        """Ronda 6: la foto calza con lo esperado (factura − NC + ND, sin «sustituye» ni «sin efecto») dentro del margen."""
        fa = self.f[f]
        pct = self.margen.get(fa['sup'], 1) if self._el(f) == LOC_A else 1
        margen = max(abs(self._tot(f)) * pct / 100, 100 if fa['moneda'] == 'CRC' else 1)
        esperado = self._tot(f) + sum((-self._mon(x) if x['tipo'] == 'nc' else self._mon(x)) for x in ls
                                      if x['efecto'] not in ('sustituye', 'sin_efecto'))
        return abs(d_total - esperado) <= margen

    def _repartidas(self) -> set[str]:
        """Facturas que nombra (o a las que está unida) una nota con DOS referencias: a mano, sin prorratear (ronda 2)."""
        out = set()
        for n, x in self.nota.items():
            if x.get('ref2'):
                out |= {x['ref'], x['ref2']}
                out |= self._unidas(n)
        return out

    def esperado(self) -> dict[str, str]:
        pagos = {f: self._pago(f) for f in self.f}
        rep = self._repartidas()
        # ronda 4 (H2): ND sin unir (no excluida) bloquea las facturas de su emisor en su local (el a)
        # ronda 5: también las NC (toda nota del emisor sin unir)
        nd_su = {x['emisor'] for n, x in self.nota.items() if not x['excluida'] and not self._unidas(n)}
        # ronda 5: créditos de Caja del proveedor (todos nacen después de los pagos de la secuencia) e ingresos
        # ronda 7: cualquier crédito de Caja del proveedor desde el corte (también los «viejos»: tt(1) es posterior al corte)
        con_credito = ({c['sup'] for c in self.cred.values()} | {c['sup'] for c in self.cprev.values()}
                       | {c['sup'] for c in self.cviejo.values()})
        con_ingreso = {(y['sup'], y['loc']) for y in self.ingresos.values()}
        # ronda 8 (hallazgo 1): facturas SIN pago propio por emisor, local y día de emisión (los días están a 0 u 8 de
        # distancia: hermana = mismo día)
        sin_pago = {}
        for g in self.f:
            if pagos[g][0] is None:
                sin_pago.setdefault((self.f[g]['emisor'], self._el(g), self.f[g]['dia']), set()).add(g)
        out = {}
        for f, fa in self.f.items():
            mov, pest, estado = pagos[f]
            ls = self._notas_de(f)
            medible = (mov is not None and pest == 'aprobado' and estado == 'conciliada' and fa['clase'] == 'normal'
                       and f not in rep)
            if medible:
                p = self.mov[mov]
                n_cruce = sum(1 for g in pagos.values() if g[0] == mov)
                n_fotos = sum(1 for x in self.foto.values() if x['mov'] == mov)
                n_grupos = sum(1 for g in self.f.values() if g['grupo'] == mov)
                # ronda 4 (H1): facturas que toma el pago desde los hechos (foto por clave, elegida a mano, grupo)
                n_hechos = len({x['fact'] for x in self.foto.values() if x['mov'] == mov}
                               | {g for g, y in self.f.items() if y.get('elegida') and self.foto[y['elegida']]['mov'] == mov}
                               | {g for g, y in self.f.items() if y['grupo'] == mov})
                aplicado = sum(1 for c in self.cred.values() if c['mov'] == mov and not c['revertido'])
                suelta = any(f in (x['ref'], x.get('ref2')) and f not in self._unidas(n) for n, x in self.nota.items()) or \
                    any(isinstance(x['dec'], tuple) and x['dec'][0] == 'unir' and x['dec'][1] == f and f not in self._unidas(n)
                        for n, x in self.nota.items())
                medible = (fa['moneda'] == 'CRC' and p['moneda'] == 'CRC' and p['sup'] == fa['sup'] and p['loc'] == self._el(f)
                           and max(n_cruce, n_fotos + n_grupos, n_hechos) == 1 and aplicado == 0
                           and p['tipo'] == 'egreso_mercaderia'                                   # ronda 5
                           and not fa.get('total_nulo') and not any(x.get('nulo') for x in ls)    # ronda 6: total nulo
                           and not p.get('futuro')                                                # ronda 6: fecha dudosa
                           and not any(x['emisor'] != fa['emisor'] for x in ls)                   # ronda 6: otro emisor
                           and mov not in {c['mov'] for c in self.cviejo.values()}                # ronda 6: origen viejo
                           and fa['sup'] not in con_credito                                       # ronda 5 (H3 ampliado)
                           and mov not in {c['mov'] for c in self.cprev.values()}                 # H3: nacido de ESTE pago
                           and (fa['sup'], self._el(f)) not in con_ingreso                        # ronda 5
                           and not any(x['mov'] not in (None, mov) for x in self.foto.values() if x['fact'] == f)   # ronda 5
                           and not (fa.get('elegida') and self.foto[fa['elegida']]['mov'] not in (None, mov))
                           and not any(x['efecto'] == 'anula' for x in ls)                        # ronda 5: nc_anula
                           and not any(x.get('moneda', fa['moneda']) != fa['moneda'] for x in ls)  # H4
                           and not (fa['emisor'] in nd_su and self._el(f) == LOC_A)               # H2
                           and not any(x['efecto'] in ('por_decidir', 'excede', 'sustituye') for x in ls) and not suelta)
            if medible:
                nc = sum(x['monto'] for x in ls if x['tipo'] == 'nc' and x['dec'] != 'desc'
                         and x['efecto'] in ('anula', 'devolucion', 'ajuste_precio'))
                nd = sum(x['monto'] for x in ls if x['tipo'] == 'nd')
                # las notas no pueden dejar la factura por debajo de 0: no se sabe cuánto se pagó de más → a mano (ronda 1)
                medible = fa['total'] - nc + nd >= 0
                # ronda 7: el pago no supera en más del 20 % lo esperado (en enteros: pago·5 ≤ esperado·6)
                medible = medible and self.mov[mov]['monto'] * 5 <= (fa['total'] - nc + nd) * 6
                # ronda 8: una hermana (mismo emisor y local, ±7 días) sin pago propio
                medible = medible and not (sin_pago.get((fa['emisor'], self._el(f), fa['dia']), set()) - {f})
            if medible:
                pagado = self.mov[mov]['monto']
                base = min(pagado, max(0, pagado - (fa['total'] - nc + nd)))
                assert base <= pagado
            else:
                base = 0
            out[f] = f"{base:g}|{1 if medible else 0}"   # «base|medible»
        # control por nota: lo que suman las bases de las facturas que cubre una nota repartida no pasa su monto
        for n, x in self.nota.items():
            if x.get('ref2'):
                assert sum(float(out[g].split('|')[0]) for g in {x['ref'], x['ref2']}) <= x['monto']
        return out

    # ── eventos ──
    def paso(self) -> str:
        r = self.r
        vivos = self._movs_vivos()
        ev = r.choice(['monto', 'monto', 'monto', 'borrar', 'pagar', 'pagar', 'estado', 'moneda', 'local', 'proveedor', 'nc', 'nc',
                       'nd', 'descontar', 'mover', 'excluir_nota', 'excluir_nota', 'reclasificar', 'desvincular', 'descartar',
                       'agrupar', 'credito', 'credito', 'limpiar', 'limpiar', 'limpiar', 'margen', 'nc2', 'elegir', 'elegir', 'nd_suelta',
                       'nd_usd', 'credito_previo', 'tipo', 'ingreso', 'total_nulo', 'nota_otro_emisor', 'reloj', 'credito_viejo'])
        f = r.choice(list(self.f))
        fa = self.f[f]
        q = self.sql
        if ev in ('monto', 'estado', 'moneda', 'local', 'proveedor', 'borrar', 'credito') and not vivos:
            ev = 'pagar'
        if ev == 'monto':
            m = r.choice(vivos)
            v = max(1, self.mov[m]['monto'] + r.choice([-1, 1]) * r.randrange(1, 40) * 100)
            self.mov[m]['monto'] = v
            q.append(f"update public.cash_movements set amount_crc = {v} where id = pg_temp.id('{m}');")
        elif ev == 'borrar':
            m = r.choice(vivos)
            self.mov[m]['vivo'] = False
            for x in self.foto.values():
                if x['mov'] == m:
                    x['mov'] = None
            for g in self.f.values():
                if g['grupo'] == m:
                    g['grupo'] = None
            for c in self.cred.values():
                if c['mov'] == m:
                    c['mov'] = None
            for c in self.cprev.values():   # source_movement_id → null (FK on delete set null); el crédito sigue
                if c['mov'] == m:
                    c['mov'] = None
            for c in self.cviejo.values():
                if c['mov'] == m:
                    c['mov'] = None
            q.append(f"delete from public.cash_movements where id = pg_temp.id('{m}');")
        elif ev == 'pagar':
            m = self._pagar(f, max(1, fa['total'] + (r.randrange(-20, 30) * 100 if fa['moneda'] == 'CRC' else r.randrange(-3, 6))))
            for d, x in self.foto.items():
                if x['fact'] == f:
                    x['mov'] = m
                    q.append(f"update public.documents set linked_movement_id = pg_temp.id('{m}') where id = pg_temp.id('{d}');")
        elif ev == 'limpiar':
            # devuelve UNA factura a un estado medible (sin tocar las otras): las secuencias no se quedan todas en 0
            if fa['clase'] != 'normal':
                fa['clase'] = 'normal'
                q.append(f"select pg_temp.clasif_deshacer('{f}');")
            if fa['descartada']:
                fa['descartada'] = False
                q.append(f"select pg_temp.descartar_deshacer('{f}');")
            if fa['grupo']:
                fa['grupo'] = None
                q.append(f"select pg_temp.desagrupar('{f}');")
            for g in self.f.values():
                if g['grupo'] and g['grupo'] == fa.get('mov'):
                    g['grupo'] = None
                    q.append(f"select pg_temp.desagrupar('{[k for k, y in self.f.items() if y is g][0]}');")
            for n, x in self.nota.items():
                if x.get('ref2') and f in (x['ref'], x['ref2']):
                    # la nota deja de nombrar la segunda factura (se borra su segunda referencia)
                    x['ref2'] = None
                    q.append(f"delete from public.fe_referencias where comprobante_id = pg_temp.id('{n}') and orden = 2;")
            for n, x in self.nota.items():
                if x['ref'] == f:
                    if x['excluida']:
                        x['excluida'] = False
                        q.append(f"select pg_temp.clasif_deshacer('{n}');")
                    if x['dec'] is not None:
                        x['dec'] = None
                        q.append(f"select pg_temp.nota_dec_deshacer('{n}');")
                    x['dec'] = ('efecto', 'ajuste_precio')   # «¿Qué corrige?» decidido a mano: ajuste de precio
                    q.append(f"select pg_temp.nota_dec('{n}', 'efecto', null, false, 'ajuste_precio');")
                elif isinstance(x['dec'], tuple) and x['dec'][0] == 'unir' and x['dec'][1] == f:
                    x['dec'] = None
                    q.append(f"select pg_temp.nota_dec_deshacer('{n}');")
            if fa.get('elegida'):
                fa['elegida'] = None
                q.append(f"select pg_temp.descartar_deshacer('{f}');")
            for g, y in self.f.items():   # nadie más toma la foto de f
                if y.get('elegida') and self.foto[y['elegida']]['fact'] == f:
                    y['elegida'] = None
                    q.append(f"select pg_temp.descartar_deshacer('{g}');")
            m = fa.get('mov')
            if not (m and self.mov[m]['vivo']) or any(y['mov'] == m and y['fact'] != f for y in self.foto.values()):
                m = self._pagar(f, max(1, fa['total'] + (r.randrange(-5, 30) * 100 if fa['moneda'] == 'CRC' else r.randrange(-1, 6))))
            p = self.mov[m]
            # ronda 5: fuera los créditos de Caja y los ingresos del proveedor (lista blanca)
            for c in [c for c, y in self.cred.items() if y['sup'] == fa['sup']]:
                del self.cred[c]
                q.append(f"select pg_temp.borrar_credito('{c}');")
            for c in [c for c, y in self.cprev.items() if y['sup'] == fa['sup'] or y['mov'] == m]:
                del self.cprev[c]
                q.append(f"select pg_temp.borrar_credito('{c}');")
            for c in [c for c, y in self.cviejo.items() if y['mov'] == m]:
                del self.cviejo[c]
                q.append(f"select pg_temp.borrar_credito('{c}');")
            if fa.get('total_nulo'):
                fa['total_nulo'] = False
                q.append(f"update public.fe_comprobantes set total_comprobante = {fa['total']} where id = pg_temp.id('{f}');")
            for n, x in self.nota.items():
                if x.get('nulo') and f in self._unidas(n):
                    x['nulo'] = False
                    q.append(f"update public.fe_comprobantes set total_comprobante = {x['monto']} where id = pg_temp.id('{n}');")
            if self.mov[m].get('futuro'):
                self.mov[m]['futuro'] = False
                q.append(f"update public.cash_movements set created_at = pg_temp.tt(3) where id = pg_temp.id('{m}');")
            for c in [c for c, y in self.ingresos.items() if y['sup'] == fa['sup']]:
                del self.ingresos[c]
                q.append(f"delete from public.cash_movements where id = pg_temp.id('{c}');")
            for c, y in self.cred.items():
                if y['mov'] == m and not y['revertido']:
                    y['revertido'] = True
                    q.append(f"update public.credit_applications set reversed = true where id = pg_temp.id('{c}');")
            p.update(estado='aprobado', moneda=fa['moneda'], loc=LOC_A, sup=fa['sup'], tipo='egreso_mercaderia')
            q.append(f"update public.cash_movements set status = 'aprobado', movement_type = 'egreso_mercaderia', currency = '{fa['moneda']}', location_id = '{LOC_A}', "
                     f"supplier_id = pg_temp.id('{fa['sup']}') where id = pg_temp.id('{m}');")
            for d, y in self.foto.items():
                if y['fact'] == f and y['mov'] != m:
                    y['mov'] = m
                    q.append(f"update public.documents set linked_movement_id = pg_temp.id('{m}') where id = pg_temp.id('{d}');")
            # al final: lo de arriba puede dejar una ND sin unir (p. ej. una en USD que estaba unida a f)
            for n, x in self.nota.items():   # ND del emisor que no quedaron unidas: se excluyen
                if x['emisor'] == fa['emisor'] and not x['excluida'] and not self._unidas(n):
                    x['excluida'] = True
                    q.append(f"select pg_temp.clasif('{n}', 'personal');")
        elif ev == 'estado':
            m = r.choice(vivos)
            v = r.choice(['aprobado', 'aprobado', 'pendiente', 'rechazado'])
            self.mov[m]['estado'] = v
            q.append(f"update public.cash_movements set status = '{v}' where id = pg_temp.id('{m}');")
        elif ev == 'moneda':
            m = r.choice(vivos)
            v = 'USD' if self.mov[m]['moneda'] == 'CRC' else 'CRC'
            self.mov[m]['moneda'] = v
            q.append(f"update public.cash_movements set currency = '{v}' where id = pg_temp.id('{m}');")
        elif ev == 'local':
            m = r.choice(vivos)
            v = LOC_B if self.mov[m]['loc'] == LOC_A else LOC_A
            self.mov[m]['loc'] = v
            q.append(f"update public.cash_movements set location_id = '{v}' where id = pg_temp.id('{m}');")
        elif ev == 'proveedor':
            m = r.choice(vivos)
            v = 's2' if self.mov[m]['sup'] == 's1' else 's1'
            self.mov[m]['sup'] = v
            q.append(f"update public.cash_movements set supplier_id = pg_temp.id('{v}') where id = pg_temp.id('{m}');")
        elif ev in ('nc', 'nd'):
            k = self._nuevo('on')
            codigo = r.choice(['02', '02', '02', '06', '06', '01', '04', '08']) if ev == 'nc' else '10'
            monto = r.randrange(3, 40) * 100 if fa['moneda'] == 'CRC' else r.randrange(1, 10)
            if ev == 'nc' and fa['moneda'] == 'CRC' and r.random() < 0.3:
                # NC grande: cerca del total o por encima (con un margen alto puede quedar «anula» y pasar la factura)
                monto = int(fa['total'] * r.choice([0.5, 0.9, 1.0, 1.01, 1.05, 1.15, 1.3]))
            if ev == 'nc' and codigo == '01':
                monto = fa['total'] + (r.choice([0, 0, 50, 100, int(fa['total'] * self.margen.get(fa['sup'], 1) / 100)])
                                       if fa['moneda'] == 'CRC' else 0)
            self.nota[k] = dict(tipo=ev, ref=f, monto=monto, codigo=codigo, excluida=False, dec=None, emisor=fa['emisor'])
            tipo = 'nota_credito' if ev == 'nc' else 'nota_debito'
            q.append(f"select pg_temp.fe('{k}', {self.base_n + 100 + self.n}, {fa['emisor']}, '{LOC_A}', pg_temp.tt(5), {monto}, '{tipo}', "
                     f"pg_temp.clave({fa['n']}), '{codigo}', '{fa['moneda']}');")
        elif ev in ('descontar', 'mover', 'excluir_nota'):
            if not self.nota:
                return self.paso()
            n = r.choice(list(self.nota))
            x = self.nota[n]
            if ev == 'excluir_nota':
                x['excluida'] = not x['excluida']
                q.append(f"select pg_temp.clasif('{n}', 'personal');" if x['excluida'] else f"select pg_temp.clasif_deshacer('{n}');")
            elif x['dec'] is not None:
                x['dec'] = None
                q.append(f"select pg_temp.nota_dec_deshacer('{n}');")
            elif ev == 'descontar' and x['tipo'] == 'nc' and r.random() < 0.4:
                # efecto puesto a mano (también sobre una que excede: «devolución»)
                e = r.choice(['devolucion', 'ajuste_precio', 'anula'])
                x['dec'] = ('efecto', e)
                q.append(f"select pg_temp.nota_dec('{n}', 'efecto', null, false, '{e}');")
            elif ev == 'descontar':
                x['dec'] = 'desc'
                q.append(f"select pg_temp.nota_dec('{n}', 'efecto', null, true);")
            else:
                emisor = x['emisor']
                otras = [g for g, y in self.f.items() if y['emisor'] == emisor and g != x['ref']]
                t = r.choice(otras)
                x['dec'] = ('unir', t)
                q.append(f"select pg_temp.nota_dec('{n}', 'unir', '{t}');")
        elif ev == 'nc2':
            # NC «anula» REPARTIDA entre dos facturas del mismo emisor (en colones): a veces calza con la suma (±1 %), a veces no
            otras = [g for g, y in self.f.items() if y['emisor'] == fa['emisor'] and g != f and y['moneda'] == 'CRC']
            if fa['moneda'] != 'CRC' or not otras:
                return self.paso()
            g = r.choice(otras)
            k = self._nuevo('on')
            suma = fa['total'] + self.f[g]['total']
            monto = int(suma * r.choice([1.0, 0.995, 0.999, 0.9, 1.2]))
            self.nota[k] = dict(tipo='nc', ref=f, ref2=g, monto=monto, codigo='01', excluida=False, dec=None, emisor=fa['emisor'])
            q.append(f"select pg_temp.fe('{k}', {self.base_n + 100 + self.n}, {fa['emisor']}, '{LOC_A}', pg_temp.tt(5), {monto}, 'nota_credito', "
                     f"pg_temp.clave({fa['n']}), '01', 'CRC');")
            q.append(f"insert into public.fe_referencias (comprobante_id, orden, tipo_doc, codigo, numero) "
                     f"values (pg_temp.id('{k}'), 2, '01', '01', pg_temp.clave({self.f[g]['n']}));")
        elif ev == 'elegir':
            # ronda 4 (H1): una factura «elige a mano» la foto de OTRA factura (las dos la toman); deshacer
            if fa.get('elegida'):
                fa['elegida'] = None
                q.append(f"select pg_temp.descartar_deshacer('{f}');")
            elif not fa['descartada']:
                tomadas = {y.get('elegida') for y in self.f.values()}
                libres = [d for d, x in self.foto.items() if x['fact'] != f and d not in tomadas]
                if libres:
                    d = r.choice(libres)
                    fa['elegida'] = d
                    q.append(f"select pg_temp.elegir('{f}', '{d}');")
        elif ev == 'nd_suelta':
            # ronda 4 (H2): ND del mismo emisor SIN referencia (no se une a ninguna factura)
            k = self._nuevo('on')
            monto = r.randrange(3, 30) * 100
            self.nota[k] = dict(tipo='nd', ref=None, monto=monto, codigo='10', excluida=False, dec=None, emisor=fa['emisor'])
            q.append(f"select pg_temp.fe('{k}', {self.base_n + 100 + self.n}, {fa['emisor']}, '{LOC_A}', pg_temp.tt(5), {monto}, 'nota_debito');")
        elif ev == 'nd_usd':
            # ronda 4 (H4): ND en dólares (sin referencia) unida a mano a una factura en colones del mismo emisor
            if fa['moneda'] != 'CRC':
                return self.paso()
            k = self._nuevo('on')
            self.nota[k] = dict(tipo='nd', ref=None, monto=r.randrange(1, 9), codigo='10', excluida=False, dec=('unir', f),
                                emisor=fa['emisor'], moneda='USD')
            q.append(f"select pg_temp.fe('{k}', {self.base_n + 100 + self.n}, {fa['emisor']}, '{LOC_A}', pg_temp.tt(5), "
                     f"{self.nota[k]['monto']}, 'nota_debito', moneda => 'USD');")
            q.append(f"select pg_temp.nota_dec('{k}', 'unir', '{f}');")
        elif ev == 'credito_previo':
            # ronda 4 (H3): crédito de Caja («sobrepago») nacido de un pago; deshacer = borrarlo (dato de prueba)
            m = fa.get('mov')
            if not (m and self.mov[m]['vivo']):
                return self.paso()
            ya = [c for c, y in self.cprev.items() if y['mov'] == m]
            if ya:
                del self.cprev[ya[0]]
                q.append(f"select pg_temp.borrar_credito('{ya[0]}');")
            else:
                c = self._nuevo('op')
                self.cprev[c] = dict(mov=m, sup=self.mov[m]['sup'])
                q.append(f"select pg_temp.credito_previo('{c}', '{self.mov[m]['sup']}', '{m}', {r.randrange(1, 20) * 100});")
        elif ev == 'tipo':
            # ronda 5: el movimiento deja de ser un egreso de mercadería (o vuelve)
            m = r.choice(vivos)
            v = 'egreso_operativo' if self.mov[m]['tipo'] == 'egreso_mercaderia' else 'egreso_mercaderia'
            self.mov[m]['tipo'] = v
            q.append(f"update public.cash_movements set movement_type = '{v}' where id = pg_temp.id('{m}');")
        elif ev == 'ingreso':
            # ronda 5: un ingreso de Caja con el proveedor (local a o b); deshacer = borrarlo
            ya = [c for c, y in self.ingresos.items() if y['sup'] == fa['sup']]
            if ya and r.random() < 0.5:
                del self.ingresos[ya[0]]
                q.append(f"delete from public.cash_movements where id = pg_temp.id('{ya[0]}');")
            else:
                c = self._nuevo('oi')
                loc = r.choice([LOC_A, LOC_B])
                self.ingresos[c] = dict(sup=fa['sup'], loc=loc)
                q.append(f"select pg_temp.pago('{c}', '{fa['sup']}', '{loc}', {r.randrange(1, 20) * 100}, pg_temp.tt(6));")
                q.append(f"update public.cash_movements set movement_type = 'ingreso' where id = pg_temp.id('{c}');")
        elif ev == 'total_nulo':
            # ronda 6: total NULL en la factura o en una nota (y volver)
            nn = [n for n, x in self.nota.items() if not x.get('ref2')]
            if nn and r.random() < 0.5:
                n = r.choice(nn)
                x = self.nota[n]
                x['nulo'] = not x.get('nulo')
                q.append(f"update public.fe_comprobantes set total_comprobante = {'null' if x['nulo'] else x['monto']} where id = pg_temp.id('{n}');")
            else:
                if any(x.get('ref2') and f in (x['ref'], x['ref2']) for x in self.nota.values()):
                    return self.paso()
                fa['total_nulo'] = not fa.get('total_nulo')
                q.append(f"update public.fe_comprobantes set total_comprobante = {'null' if fa['total_nulo'] else fa['total']} where id = pg_temp.id('{f}');")
        elif ev == 'nota_otro_emisor':
            # ronda 6: NC del OTRO emisor (sin referencia) unida a mano a la factura
            if fa['moneda'] != 'CRC':
                return self.paso()
            otro = 2 if fa['emisor'] == 1 else 1
            k = self._nuevo('on')
            monto = r.choice([50, 300, 1500])
            self.nota[k] = dict(tipo='nc', ref=None, monto=monto, codigo='02', excluida=False, dec=('unir', f), emisor=otro)
            q.append(f"select pg_temp.fe('{k}', {self.base_n + 100 + self.n}, {otro}, '{LOC_A}', pg_temp.tt(5), {monto}, 'nota_credito');")
            q.append(f"select pg_temp.nota_dec('{k}', 'unir', '{f}');")
        elif ev == 'reloj':
            # ronda 6: el pago con fecha futura (reloj del teléfono adelantado) y volver
            m = r.choice(vivos)
            self.mov[m]['futuro'] = not self.mov[m].get('futuro')
            q.append(f"update public.cash_movements set created_at = {'now() + interval ' + repr('1 day') if self.mov[m]['futuro'] else 'pg_temp.tt(3)'} "
                     f"where id = pg_temp.id('{m}');")
        elif ev == 'credito_viejo':
            # ronda 6: crédito de Caja del proveedor con fecha ANTERIOR a la emisión; a veces con origen un pago vivo
            ya = [c for c, y in self.cviejo.items() if y['sup'] == fa['sup']]
            if ya and r.random() < 0.5:
                del self.cviejo[ya[0]]
                q.append(f"select pg_temp.borrar_credito('{ya[0]}');")
            else:
                c = self._nuevo('ov')
                m = r.choice(vivos) if r.random() < 0.5 else None
                self.cviejo[c] = dict(mov=m, sup=fa['sup'])
                q.append(f"select pg_temp.credito_viejo('{c}', '{fa['sup']}', {repr(m) if m else 'null'});")
        elif ev == 'margen':
            sp = r.choice(['s1', 's2'])
            v = r.choice([1, 5, 10, 20])
            self.margen[sp] = v
            q.append(f"insert into public.proveedor_compras_config (supplier_id, location_id, margen_pct) values (pg_temp.id('{sp}'), "
                     f"'{LOC_A}', {v}) on conflict (supplier_id, location_id) do update set margen_pct = excluded.margen_pct;")
        elif ev == 'reclasificar':
            v = r.choice(['personal', 'otro_local', 'normal'])
            if fa['clase'] != 'normal' or v == 'normal':
                fa['clase'] = 'normal'
                q.append(f"select pg_temp.clasif_deshacer('{f}');")
            else:
                fa['clase'] = v
                q.append(f"select pg_temp.clasif('{f}', '{v}'{', ' + repr(LOC_B) if v == 'otro_local' else ''});")
        elif ev == 'desvincular':
            d = [d for d, x in self.foto.items() if x['fact'] == f][0]
            if self.foto[d]['mov'] is not None:
                self.foto[d]['mov'] = None
                q.append(f"update public.documents set linked_movement_id = null where id = pg_temp.id('{d}');")
            elif fa.get('mov') and self.mov[fa['mov']]['vivo']:
                self.foto[d]['mov'] = fa['mov']
                q.append(f"update public.documents set linked_movement_id = pg_temp.id('{fa['mov']}') where id = pg_temp.id('{d}');")
        elif ev == 'descartar':
            if fa.get('elegida'):   # una sola decisión vigente por factura (fe_cruces)
                return self.paso()
            fa['descartada'] = not fa['descartada']
            q.append(f"select pg_temp.descartar('{f}');" if fa['descartada'] else f"select pg_temp.descartar_deshacer('{f}');")
        elif ev == 'agrupar':
            if fa['grupo']:
                fa['grupo'] = None
                q.append(f"select pg_temp.desagrupar('{f}');")
            else:
                otros = [m for m in vivos if m != fa.get('mov')]
                if otros:
                    m = r.choice(otros)
                    fa['grupo'] = m
                    q.append(f"select pg_temp.agrupar('{f}', '{m}');")
        elif ev == 'credito':
            vivas = [c for c, x in self.cred.items() if not x['revertido'] and x['mov']]
            if vivas and r.random() < 0.7:
                c = r.choice(vivas)
                self.cred[c]['revertido'] = True
                q.append(f"update public.credit_applications set reversed = true where id = pg_temp.id('{c}');")
            else:
                m = r.choice(vivos)
                c = self._nuevo('oc')
                self.cred[c] = dict(mov=m, revertido=False, sup=self.mov[m]['sup'])
                q.append(f"select pg_temp.credito('{c}', '{self.mov[m]['sup']}', '{m}', {r.randrange(1, 20) * 100});")
        self.eventos[ev] = self.eventos.get(ev, 0) + 1
        return ev


ORACULO_SQL = r"""
-- ══════════════════════════════ ORÁCULO (secuencias al azar; semilla @@semilla@@, @@pasos@@ pasos) ══════════════════
-- esperado: «base:medible» de las facturas <pre>f1 … <pre>f7, separadas por coma (compacto: los bloques de staging < 95 KB)
create function pg_temp.chk(p integer, ev text, pre text, esperado text) returns void language plpgsql as $$
declare b jsonb; e text[] := string_to_array(esperado, ','); r text; x jsonb;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', (select owner_id from _c234), 'role', 'authenticated')::text, true);
  select coalesce(jsonb_object_agg(z.factura_id::text, jsonb_build_object('b', z.base, 'm', z.motivo, 'n', z.pagado_neto)), '{}')
    into b from public._fe_saldo_base(null) z;
  -- ronda 4 (H1, V13): cada 10 pasos, la base leyendo el local a = la base sin local (facturas del local a)
  if p % 10 = 0 then
    insert into _o234
    select p, ev, k.k, 'base(local a) = base(null)', coalesce(z.base::text, 'null') || ' vs ' || coalesce(b -> z.factura_id::text ->> 'b', 'null')
      from public._fe_saldo_base('prueba-234a') z join _id234 k on k.id = z.factura_id and k.k like pre || 'f%'
     where z.base is distinct from (b -> z.factura_id::text ->> 'b')::numeric;
  end if;
  perform set_config('request.jwt.claims', '', true);
  for i in 1 .. array_length(e, 1) loop
    x := b -> pg_temp.id(pre || 'f' || i)::text;
    r := case when x is null then 'AUSENTE'
              else trim_scale((x ->> 'b')::numeric)::text || ':' || case when x ->> 'm' is null then '1' else '0' end end;
    if r is distinct from e[i] then
      insert into _o234 values (p, ev, pre || 'f' || i, e[i], r);
    end if;
    -- control global (ronda 1 del verificador): ninguna base supera lo que de verdad se pagó
    if x is not null and (x ->> 'b')::numeric > greatest(0, coalesce((x ->> 'n')::numeric, 0)) then
      insert into _o234 values (p, ev, pre || 'f' || i, 'base <= pagado neto', (x ->> 'b') || ' > ' || coalesce(x ->> 'n', 'null'));
    end if;
  end loop;
  -- control por nota (ronda 2): lo que suman las bases de las facturas que nombra una NC con varias referencias (la que
  -- se puede repartir) nunca pasa el monto de la nota. (Una NC movida a mano a otra factura no cuenta: esa base trae
  -- también lo pagado de más por la factura misma.)
  insert into _o234
  select p, ev, k.k, 'Σ bases <= monto de la nota', sum(coalesce((b -> f.fid::text ->> 'b')::numeric, 0)) || ' > ' || n.total_comprobante
    from _id234 k
    join public.fe_comprobantes n on n.id = k.id and n.tipo = 'nota_credito'
    cross join lateral (select fc.id as fid from public.fe_referencias r join public.fe_comprobantes fc on fc.clave = r.clave_ref
                         where r.comprobante_id = n.id) f
   where k.k like pre || 'on%'
   group by k.k, n.total_comprobante
  having count(*) > 1 and sum(coalesce((b -> f.fid::text ->> 'b')::numeric, 0)) > n.total_comprobante;
end $$;
"""


SECUENCIAS = 12
# la base de pruebas arranca vacía (reltuples 0): sin estadísticas el planificador elige lazos anidados y cada paso tarda
# más que el anterior. Se analiza dentro de la transacción (ve sus propias filas) cada 40 pasos.
ANALIZAR = ('analyze public.fe_comprobantes, public.fe_referencias, public.fe_lineas, public.documents, public.cash_movements, '
            'public.fe_nota_decisiones, public.fe_clasificaciones, public.fe_cruces, public.fe_pago_grupos, '
            'public.credit_applications, public.supplier_credits;')


def _compacto(e: dict[str, str]) -> str:
    return ','.join(e[k].replace('|', ':') for k in sorted(e, key=lambda k: int(k.rsplit('f', 1)[1])))


def oraculo_sql(semilla: int, pasos: int, secuencias: int = SECUENCIAS) -> str:
    """`secuencias` secuencias independientes (semilla, semilla+1, …), cada una con sus 7 facturas; `pasos` en total."""
    sql: list[str] = []
    pos = med = tot = 0
    eventos: dict[str, int] = {}
    por = max(1, pasos // secuencias)
    paso = 0
    for s in range(secuencias):
        pre = f'o{semilla + s}_'
        o = Oraculo(semilla + s, pre=pre, base_n=2000 + 1000 * ((semilla + s) % 40))
        # el margen de los proveedores es de toda la base: cada secuencia arranca sin configuración
        sql.append("delete from public.proveedor_compras_config where supplier_id in (pg_temp.id('s1'), pg_temp.id('s2'));")
        # ronda 5 (lista blanca): un crédito de Caja o un ingreso del proveedor deja a mano sus facturas: cada secuencia arranca sin
        sql.append("delete from public.supplier_credits where supplier_id in (pg_temp.id('s1'), pg_temp.id('s2'));")
        sql.append("delete from public.cash_movements where movement_type = 'ingreso' and supplier_id in (pg_temp.id('s1'), pg_temp.id('s2'));")
        # ronda 4–5: una nota sin unir deja a mano todas las facturas de su emisor y local: las notas de las secuencias (y
        # casos) anteriores se excluyen para que cada secuencia arranque limpia
        # ronda 8: una factura sin pago deja a mano las de su emisor y local a ±7 días: las facturas de las secuencias (y
        # casos) anteriores se corren antes del corte (salen del cruce) para que cada secuencia arranque limpia
        sql.append("update public.fe_comprobantes set fecha_emision = pg_temp.t() - interval '60 days', recibido_en = pg_temp.t() - interval '60 days' "
                   "where fuente = 'prueba-234' and fecha_emision >= pg_temp.t() - interval '59 days';")
        sql.append("insert into public.fe_clasificaciones (comprobante_id, clase, location_origen, nota, por, rol) "
                   "select n.id, 'personal', n.location_id, 'aislamiento de la secuencia', c.owner_id, 'owner' "
                   "from public.fe_comprobantes n, _c234 c where n.tipo in ('nota_debito', 'nota_credito') and n.fuente = 'prueba-234' "
                   "and not exists (select 1 from public.fe_clasificaciones k where k.comprobante_id = n.id and k.vigente);")
        o.sql.append(f"select pg_temp.chk({paso}, 'inicio', '{pre}', '{_compacto(o.esperado())}');")
        for _ in range(por):
            paso += 1
            ev = o.paso()
            e = o.esperado()
            pos += sum(1 for v in e.values() if float(v.split('|')[0]) > 0)
            med += sum(1 for v in e.values() if v.endswith('|0'))
            tot += len(e)
            o.sql.append(f"select pg_temp.chk({paso}, '{ev}', '{pre}', '{_compacto(e)}');")
            if paso % 40 == 0:
                o.sql.append(ANALIZAR)
        sql += o.sql
        for k, v in o.eventos.items():
            eventos[k] = eventos.get(k, 0) + v
    cobertura = (f'semilla {semilla}, {secuencias} secuencias × {por} pasos; {tot} controles: base>0 {pos}, no medible {med}; '
                 f'eventos {json.dumps(eventos, sort_keys=True)}')
    fin = (f"select pg_temp.ok('O1 oráculo: después de CADA paso, base y medible = la cuenta a mano', not exists (select 1 from _o234), "
           f"coalesce((select 'paso ' || paso || ' (' || evento || ') ' || fact || ': esperado ' || esperado || ', real ' || real "
           f"|| ' · ' || (select count(*) from _o234) || ' diferencias' from _o234 order by paso limit 1), '{cobertura}'));")
    return (ORACULO_SQL.replace('@@semilla@@', str(semilla)).replace('@@pasos@@', str(pasos)) + ANALIZAR + '\n'
            + '\n'.join(sql) + '\n' + fin + '\n')


def armar(local: bool, mutar: str | None = None, semilla: int = SEMILLA, pasos: int = PASOS, parte: str = 'todo',
          secuencias: int = SECUENCIAS) -> str:
    """parte: «todo» · «casos» (fijos, verificador y permisos) · «casos5» (ronda 5) · «guardas» (90, 93) · «guardas2» (92, 93) · «guardas3» (91, 93) · «oraculo»."""
    s = BATERIA.read_text()
    i, j = s.index('-- ══════════════════════════════ CASOS FIJOS'), s.index('-- @@oraculo@@')
    k, f = s.index('-- ══════════════════════════════ Guardas y vuelta atrás'), s.index('\nselect n, case when ok')
    if parte == 'oraculo':
        s = s[:i] + s[j:k] + s[f:]
    elif parte in ('casos', 'casos5'):   # sin las guardas (van en su propio bloque: < 95 KB cada uno)
        y, z = s.index('-- ══════════ CASOS DEL VERIFICADOR, ronda 5'), s.index('-- 28 · (ronda 1)')
        p0 = s.index('-- ══════════════════════════════ Permisos, forma y solo lectura')
        # «casos»: todo menos la ronda 5 (Y01–Y13 y 34–41, con datos propios) · «casos5»: solo la ronda 5
        s = s[:y] + s[z:k] + s[f:] if parte == 'casos' else s[:i] + s[y:z] + s[f:]
    elif parte in ('guardas', 'guardas2', 'guardas3'):   # 90 · 92 · 91, cada uno en su bloque (llevan la migración como texto)
        s = s[:i] + s[k:]
        queda = {'guardas': 'c90', 'guardas2': 'c92', 'guardas3': 'c91'}[parte]
        for c in ('c92', 'c91', 'c90'):
            if c != queda:
                x0, x1 = s.index(f'do ${c}$'), s.index(f'${c}$;\n') + len(f'${c}$;\n')
                s = s[:x0] + s[x1:]
    mig = migracion(mutar)
    assert '$mig234$' not in mig
    s = s.replace('-- @@preludio@@', PRELUDIO.read_text() + '\n' + PRELUDIO_211.read_text() if local else '-- (sin preludio: staging)')
    s = s.replace('-- @@234@@', mig)
    s = s.replace('-- @@oraculo@@', oraculo_sql(semilla, pasos, secuencias) if pasos and parte != 'casos' else '-- (sin oráculo)')
    s = s.replace('@@234_texto@@', '$mig234$' + mig + '$mig234$')
    s = s.replace('@@234_rollback_texto@@', rollback_texto())
    assert not re.search(r'@@(preludio|234\w*|oraculo)@@', s)
    return s


# Para el conector de Supabase (staging): la cola de la batería se cambia por un ERROR con el resultado en JSON (la
# transacción nunca llega a commit). Sin begin/rollback sueltos: el conector corre el bloque entero en una transacción.
_COLA = re.compile(r"\nselect n, case when ok[\s\S]*\nrollback;\n?$")
_FIN = ("\ndo $fin234$ begin raise exception '234-RESULTADO %', (select jsonb_build_object('total', count(*), 'ok', count(*) filter (where ok),"
        " 'fallan', coalesce(jsonb_agg(split_part(caso, ' ', 1) || ': ' || left(coalesce(detalle, ''), 200)) filter (where not ok), '[]'::jsonb),"
        " 'oraculo', (select detalle from _r234 where caso like 'O1%')) from _r234)::text; end $fin234$;\n")


def para_staging(sql: str) -> str:
    sql = re.sub(r'^begin;\n', '', sql, count=1, flags=re.M)
    out, n = _COLA.subn(lambda _: _FIN, sql)
    assert n == 1, 'no encontré la cola de la batería'
    return compactar(out)


def correr(conn: str, sql: str) -> tuple[dict[str, bool], str]:
    if 'yiczgdti' in conn:
        sys.exit('234_pruebas: nunca contra PROD')
    # lo que imprimen los pasos va a /dev/null; solo la tabla final sale
    sql = sql.replace('\nbegin;\n', '\nbegin;\n\\o /dev/null\n', 1).replace('\nselect n, case when ok', '\n\\o\nselect n, case when ok', 1)
    r = subprocess.run(['psql', conn, '-X', '-q', '-At', '-F', '\t', '-v', 'ON_ERROR_STOP=1'], input=sql, text=True,
                       capture_output=True)
    res: dict[str, bool] = {}
    for linea in r.stdout.splitlines():
        p = linea.split('\t')
        if len(p) >= 3 and p[0].isdigit() and p[1].strip() in ('ok', 'FALLA'):
            clave = p[2].split(' ')[0]
            res[clave] = res.get(clave, True) and p[1].strip() == 'ok'
    return res, r.stdout + r.stderr


# ═════════════════════════════ P2: medición con volumen de prod ×3 ═════════════════════════════
# Prod (5-dic, desde el corte): 241 FE, 239 pagos de mercadería, 7 NC (6 unidas). ×3 = 723 FE con foto y pago, 21 NC, 6 ND,
# + 3600 FE históricas de relleno con su foto (lo que recorre el cruce) — la misma semilla de la 225. Compara fe_saldos
# contra fe_conciliacion sola: lo nuevo no puede costar mucho más que la conciliación que ya corre. Meta (diseño §1.5) < 1 s.
METAS = {
    'saldos': {'max_ms': 1000, 'contra': 'conciliacion', 'max_x': 1.5},
    'base': {'max_ms': 1000, 'contra': 'conciliacion', 'max_x': 1.5},
}
SEMBRAR = r"""
do $sem234$
declare
  v_owner uuid := '00000000-0000-4000-8234-00000000aa01';
  v_sup uuid[];
begin
  if exists (select 1 from public.locations where id = 'prueba-234m') then
    raise exception '234 P2: ya hay una siembra (prueba-234m): limpiá primero';
  end if;
  insert into public.locations (id, name, is_active) values ('prueba-234m', 'Local de prueba 234 medir', false);
  insert into auth.users (id, raw_user_meta_data) values (v_owner, '{"full_name":"Ficticio 234 medir"}');
  update public.profiles set role = 'owner', is_active = true where id = v_owner;
  with s as (insert into public.suppliers (name) select 'Proveedor ficticio 234m-' || e from generate_series(1, 60) e returning id, name)
  select array_agg(id order by name) into v_sup from s;
  insert into public.fe_emisor_proveedor (cedula, supplier_id) select '31010234' || lpad(e::text, 4, '0'), v_sup[e] from generate_series(1, 60) e;
  -- n ≤ 723: posteriores al corte (×3 de prod); el resto, históricas de relleno (lo que el cruce recorre igual)
  insert into public.fe_comprobantes (location_id, clave, tipo, version_xml, consecutivo, moneda, tipo_cambio, total_comprobante, xml_path, xml_sha256,
                                      estado_parseo, fuente, emisor_cedula, emisor_nombre, fecha_emision, recibido_en)
  select 'prueba-234m', '2340' || lpad(n::text, 46, '0'), 'factura', '4.4', lpad(n::text, 20, '0'), 'CRC', 1, 10000 + n, 'prueba-234m/' || n || '.xml',
         md5('234m' || n) || md5('234m-b' || n), 'ok', 'prueba-234m', '31010234' || lpad((1 + n % 60)::text, 4, '0'), 'Proveedor ficticio 234m-' || (1 + n % 60),
         case when n <= 723 then now() - interval '34 days' + n * interval '45 minutes' else now() - interval '300 days' + n * interval '1 hour' end,
         case when n <= 723 then now() - interval '34 days' + n * interval '45 minutes' else now() - interval '300 days' + n * interval '1 hour' end
    from generate_series(1, 4323) n;
  insert into public.fe_lineas (comprobante_id, numero_linea, cabys, codigo_comercial, detalle, cantidad, unidad, subtotal, monto_total, impuesto_neto)
  select f.id, k, '2300000000000', 'X' || k, 'Artículo ficticio ' || k, 1, 'Unid', 2500, 2500, 0
    from public.fe_comprobantes f cross join generate_series(1, 4) k where f.fuente = 'prueba-234m';
  insert into public.cash_movements (created_by, movement_type, amount_crc, description, status, location_id, supplier_id, created_at)
  select v_owner, 'egreso_mercaderia', 10000 + n + case when n % 7 = 0 then 500 else 0 end, 'Prueba 234m ' || n, 'aprobado', 'prueba-234m',
         v_sup[1 + n % 60], f.recibido_en + interval '1 day'
    from generate_series(1, 4323) n join public.fe_comprobantes f on f.clave = '2340' || lpad(n::text, 46, '0');
  insert into public.documents (image_path, sha256, clave_fe, tipo, raw_json, estado, linked_movement_id, created_at)
  select 'prueba-234m/' || n || '.jpg', md5('234m-foto-' || n), '2340' || lpad(n::text, 46, '0'), 'factura',
         jsonb_build_object('tipo', 'factura', 'clave_fe', '2340' || lpad(n::text, 46, '0'), 'moneda', 'CRC', 'total', 10000 + n), 'procesado', m.id, m.created_at
    from generate_series(1, 4323) n join public.cash_movements m on m.description = 'Prueba 234m ' || n;
  -- 21 NC (02) y 6 ND sobre facturas posteriores al corte
  insert into public.fe_comprobantes (location_id, clave, tipo, version_xml, consecutivo, moneda, tipo_cambio, total_comprobante, xml_path, xml_sha256,
                                      estado_parseo, fuente, emisor_cedula, emisor_nombre, fecha_emision, recibido_en, ref_clave, ref_codigo)
  select 'prueba-234m', '2341' || lpad(n::text, 46, '0'), case when n % 5 = 0 then 'nota_debito' else 'nota_credito' end, '4.4',
         lpad((90000 + n)::text, 20, '0'), 'CRC', 1, 300, 'prueba-234m/n' || n || '.xml', md5('234mn' || n) || md5('234mn-b' || n), 'ok', 'prueba-234m',
         '31010234' || lpad((1 + n % 60)::text, 4, '0'), 'Proveedor ficticio 234m-' || (1 + n % 60), now() - interval '2 days', now() - interval '2 days',
         '2340' || lpad(n::text, 46, '0'), case when n % 5 = 0 then '10' else '02' end
    from generate_series(600, 723, 4) n where n <= 723 limit 27;
  insert into public.fe_referencias (comprobante_id, orden, tipo_doc, codigo, numero)
  select f.id, 1, '01', f.ref_codigo, f.ref_clave from public.fe_comprobantes f where f.fuente = 'prueba-234m' and f.tipo in ('nota_credito', 'nota_debito');
  analyze public.fe_comprobantes; analyze public.fe_lineas; analyze public.documents; analyze public.cash_movements; analyze public.fe_referencias;
end
$sem234$;
"""
MEDIR = r"""
do $med234$
declare
  v_owner uuid := '00000000-0000-4000-8234-00000000aa01';
  v_res jsonb := '[]';
  t0 timestamptz;
  o jsonb;
  x jsonb;
  v_dias integer;
  v_n integer;
  v_corte timestamptz;
begin
  if not exists (select 1 from public.locations where id = 'prueba-234m') then
    raise exception '234 P2: no hay siembra: sembrá primero';
  end if;
  v_corte := public.fe_corte_historico();
  -- el corte se mueve SOLO dentro de esta transacción (termina en ERROR): 30 días atrás, como el de prod hoy
  update public.fe_ajustes set corte_historico = now() - interval '35 days';
  perform set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  v_dias := least(400, greatest(7, (now() at time zone 'America/Costa_Rica')::date - (public.fe_corte_historico() at time zone 'America/Costa_Rica')::date + 1));
  for i in 1..5 loop
    t0 := clock_timestamp(); x := public.fe_conciliacion('prueba-234m', v_dias);
    o := jsonb_build_object('conciliacion', round((extract(epoch from clock_timestamp() - t0) * 1000)::numeric, 1));
    t0 := clock_timestamp(); select count(*) into v_n from public._fe_saldo_base('prueba-234m');
    o := o || jsonb_build_object('base', round((extract(epoch from clock_timestamp() - t0) * 1000)::numeric, 1), 'filas_base', v_n);
    t0 := clock_timestamp(); x := public.fe_saldos('prueba-234m');
    o := o || jsonb_build_object('saldos', round((extract(epoch from clock_timestamp() - t0) * 1000)::numeric, 1),
                                 'filas_lista', jsonb_array_length(x -> 'facturas'));
    v_res := v_res || jsonb_build_array(o);
  end loop;
  raise exception '%', jsonb_build_object(
    'semilla', jsonb_build_object('fe_cruce', (select count(*) from public.fe_comprobantes where fuente = 'prueba-234m' and tipo = 'factura'
                                                 and fecha_emision >= public.fe_corte_historico()),
                                  'fe_total', (select count(*) from public.fe_comprobantes where fuente = 'prueba-234m'),
                                  'notas', (select count(*) from public.fe_comprobantes where fuente = 'prueba-234m' and tipo like 'nota%'),
                                  'dias', v_dias),
    'md5_234', (select jsonb_object_agg(p.proname, md5(regexp_replace(p.prosrc, '\s', '', 'g'))) from pg_proc p
                 where p.proname in ('_fe_saldo_base', 'fe_saldos')),
    'mediana_ms', (select jsonb_object_agg(k, (select percentile_disc(0.5) within group (order by (e ->> k)::numeric) from jsonb_array_elements(v_res) e))
                   from unnest(array['conciliacion', 'base', 'saldos']) k),
    'rondas', v_res)::text;
end
$med234$;
"""
LIMPIAR = r"""
do $lim234$
declare v_owner uuid := '00000000-0000-4000-8234-00000000aa01';
begin
  delete from public.documents where image_path like 'prueba-234m/%';
  delete from public.cash_movements where description like 'Prueba 234m %';
  delete from public.fe_referencias where comprobante_id in (select id from public.fe_comprobantes where fuente = 'prueba-234m');
  delete from public.fe_lineas where comprobante_id in (select id from public.fe_comprobantes where fuente = 'prueba-234m');
  delete from public.fe_comprobantes where fuente = 'prueba-234m';
  delete from public.fe_emisor_proveedor where cedula like '31010234%';
  delete from public.suppliers where name like 'Proveedor ficticio 234m-%';
  delete from public.profiles where id = v_owner;
  delete from auth.users where id = v_owner;
  delete from public.locations where id = 'prueba-234m';
  raise notice '234 P2: siembra limpia';
end
$lim234$;
"""


def medir(local: bool = False) -> str:
    pre = (PRELUDIO.read_text() + '\n' + PRELUDIO_211.read_text() + '\n' if local else '') + MIG.read_text() + '\n'
    return pre + SEMBRAR + MEDIR


def contra_metas(r: dict) -> list[str]:
    out = []
    med = r['mediana_ms']
    for k, m in METAS.items():
        d = med.get(k)
        bien = d is not None and d < m['max_ms']
        txt = f"{k}: {d} ms (meta < {m['max_ms']} ms"
        if m['contra']:
            a = med.get(m['contra'])
            ratio = d / a if a and d is not None else float('inf')
            bien = bien and ratio <= m['max_x']
            txt += f"; ×{ratio:.2f} de {m['contra']} {a} ms, meta ≤ ×{m['max_x']}"
        out.append(f"{'✓' if bien else '✗'} {txt})")
    return out


if __name__ == '__main__':
    a = sys.argv[1:]
    local = '--local' in a
    conn = a[a.index('--psql') + 1] if '--psql' in a else None
    mutar = a[a.index('--mutar') + 1] if '--mutar' in a else None
    semilla = int(a[a.index('--semilla') + 1]) if '--semilla' in a else SEMILLA
    pasos = int(a[a.index('--pasos') + 1]) if '--pasos' in a else PASOS
    if conn and 'yiczgdti' in conn:
        sys.exit('234_pruebas: nunca contra PROD')
    if '--lista' in a:
        for k, (_, caen) in MUTACIONES.items():
            print(f'{k}: caen {", ".join(sorted(caen))}')
        print('METAS (P2): ' + json.dumps(METAS, ensure_ascii=False))
        sys.exit(0)
    if '--bloque-staging' in a:
        # staging (§8 del PASE): casos · guardas · oráculo en bloques de 2 secuencias × 100 pasos (< 95 KB cada uno)
        parte = a[a.index('--parte') + 1] if '--parte' in a else 'casos'
        b = para_staging(armar(False, None, semilla, 200 if parte == 'oraculo' else 0, parte, 2))
        if len(b.encode()) >= 95_000:
            sys.exit(f'bloque de {len(b.encode())} bytes: ≥ 95 KB')
        print(b)
        sys.exit(0)
    if '--p2-staging' in a:
        paso = a[a.index('--p2-staging') + 1]
        # staging: la 234 NO está aplicada → medir la aplica dentro de su transacción (que termina en ERROR)
        print(compactar({'sembrar': SEMBRAR, 'medir': MIG.read_text() + '\n' + MEDIR, 'limpiar': LIMPIAR}[paso]))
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
    if '--armar' in a:
        print(armar(local, mutar, semilla, pasos))
        sys.exit(0)
    if not conn:
        sys.exit(__doc__)
    if mutar:
        nombres = list(MUTACIONES) if mutar == 'todas' else [mutar]
        malas = 0
        for k in nombres:
            res, salida = correr(conn, armar(local, k, semilla, pasos))
            caen = {c for c, bien in res.items() if not bien}
            esperadas = MUTACIONES[k][1]
            if not res:
                print(f'✗ {k}: la batería no corrió\n{salida[-1500:]}')
                malas += 1
                continue
            faltan = esperadas - caen
            if not esperadas:   # equivalente: no puede caer nada
                if caen:
                    print(f'✗ {k}: equivalente, pero cayeron {sorted(caen)} (¿cambió el cruce?)')
                    malas += 1
                else:
                    print(f'✓ {k}: equivalente, no cae nada (esperado)')
            elif faltan or not caen:
                print(f'✗ {k}: tenían que caer {sorted(esperadas)}; cayeron {sorted(caen)}')
                malas += 1
            else:
                print(f'✓ {k}: caen {sorted(caen)}')
        sys.exit(1 if malas else 0)
    res, salida = correr(conn, armar(local, None, semilla, pasos))
    print(salida)
    sys.exit(0 if res and all(res.values()) else 1)
