#!/usr/bin/env python3
"""
Arma y corre scripts/sql/225_pruebas.sql (registro de saldos a favor de NC electrónicas; ítem 40 PR-A) y la medición
con volumen de prod (P2, R39). Todo termina en ROLLBACK o en un ERROR a propósito: no queda nada.

  python3 scripts/sql/225_pruebas.py --armar [--local] [--mutar X]             # imprime la batería armada (psql)
  python3 scripts/sql/225_pruebas.py --psql "<conexión>" [--local] [--mutar todas | X]   # corre y dice si muerde
  python3 scripts/sql/225_pruebas.py --bloque-staging [--mutar X]              # UN bloque SQL para el conector de Supabase
                                                                               # (staging): termina en ERROR con el JSON
  python3 scripts/sql/225_pruebas.py --medir [--local] [--psql "<conexión>"]   # P2: UN bloque (también para el conector)
  python3 scripts/sql/225_pruebas.py --lista                                   # mutaciones y casos que tienen que caer

--local: suma los preludios 207 y 211 (esquema REAL de staging/prod, R38) para un Postgres 16 armado con
  `HASTA=224 PGHOST=… PGPORT=… PGUSER=… bash scripts/sql/local_armar_base.sh <base>`.
Necesita la 212 y la 216 (fe_conciliacion con md5 1d361f8a…) y NO la 225. Staging (ref hwiatgic…) o local. Nunca contra PROD (ref yiczgdti…).
"""
from __future__ import annotations
import json, re, subprocess, sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from sql_compacto import compactar  # noqa: E402  (R37: respeta los cuerpos dollar-quoted)

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/225_fe_saldos_registro.sql'
ROLLBACK = RAIZ / 'scripts/sql/225_rollback.sql'
PRELUDIO = RAIZ / 'scripts/sql/207_preludio_local.sql'
PRELUDIO_211 = RAIZ / 'scripts/sql/211_preludio_local.sql'
BATERIA = RAIZ / 'scripts/sql/225_pruebas.sql'

# nombre → ([(texto, reemplazo)] sobre la migración, casos que tienen que caer)
MUTACIONES: dict[str, tuple[list[tuple[str, str]], set[str]]] = {
    # D-B4: el trigger no mira el local
    'sin_local': ([("    if v_loc is distinct from c.location_id then\n", "    if false then\n")], {'42'}),
    # un crédito cerrado se aplica igual
    'cerrado_se_aplica': ([("  if c.cerrado_en is not null then\n    raise exception 'Ese saldo a favor ya está cerrado",
                            "  if false then\n    raise exception 'Ese saldo a favor ya está cerrado")], {'52'}),
    # sin el trigger de aplicar (las dos guardas)
    'sin_trigger_aplicar': ([("create trigger trg_credito_aplicar_guarda before insert on public.credit_applications\n  for each row execute function public._credito_aplicar_guarda();\n", "")],
                            {'42', '52'}),
    # la fecha del pago ignora movement_edits (approved_at vacío → created_at)
    'fecha_sin_edits': ([("           coalesce((select max(e.edited_at) from public.movement_edits e\n                      where e.movement_id = m.id and e.after ->> 'status' = 'aprobado'\n                        and (e.before ->> 'status') is distinct from 'aprobado'),\n                    m.approved_at, m.created_at)",
                          "           coalesce(m.approved_at, m.created_at)")],
                        {'08', '19b'}),
    # ── ronda 2 (verificador) ──
    # la PRIMERA aprobación en vez de la vigente (V3)
    'primera_aprobacion': ([("           coalesce((select max(e.edited_at) from public.movement_edits e", "           coalesce((select min(e.edited_at) from public.movement_edits e")], {'19b'}),
    # cualquier cambio estando aprobado cuenta como aprobación
    'edits_sin_before': ([("                        and (e.before ->> 'status') is distinct from 'aprobado'),\n", "                        ),\n")], {'19c'}),
    # D-40-1: notas recibidas antes del corte cuentan
    'nc_antes_corte': ([("     where nt.ntipo = 'nota_credito' and not nt.descontado and nt.nrec >= v_corte",
                         "     where nt.ntipo = 'nota_credito' and not nt.descontado")], {'14'}),
    # sin el estado «otro_local» en la detección
    'sin_otro_local_detectar': ([("              when p.mov_loc is distinct from p.el then 'otro_local'\n", "")], {'15'}),
    # abrir sin mirar el local de la factura
    'abrir_sin_local': ([("  if v_loc is null or not public._fe211_puede_local(v_loc) then\n    raise exception 'Ese local no es tuyo' using errcode = '42501';\n  end if;\n  -- candado",
                          "  if false then\n    raise exception 'Ese local no es tuyo' using errcode = '42501';\n  end if;\n  -- candado")], {'45'}),
    # se reabre un deshecho
    'reabrir_revertido': ([("  if s.cerrado_motivo = 'revertir' then\n", "  if false then\n")], {'57'}),
    # unir: dos cédulas vacías pasan como «mismo emisor»
    'unir_cedula_vacia': ([("    if v_f.ced is distinct from v_n.ced or v_n.ced = '' then\n", "    if v_f.ced is distinct from v_n.ced then\n")], {'80d'}),
    # sin el filtro de monto > 0
    'monto_cero': ([("   where c.monto > 0\n", "   where c.monto > -1e9\n")], {'13'}),
    # V2: una segunda diferencia de la misma factura se propone
    # (ronda 3: la guarda por nota también lo cubre; se apagan las dos para que muerda la de la factura)
    'dif_dos_por_factura': ([("                        where s.fe_factura_id = p.fid and s.fe_origen = 'dif_pago'",
                              "                        where false and s.fe_factura_id = p.fid and s.fe_origen = 'dif_pago'"),
                             ("                      where s.fe_nota_id is not null and s.fe_notas && c.ids and s.cerrado_motivo",
                              "                      where false and s.fe_notas && c.ids and s.cerrado_motivo")], {'19a'}),
    # sin el índice único de la diferencia
    'sin_indice_dif': ([("create unique index supplier_credits_fe_dif_un", "create index supplier_credits_fe_dif_un")], {'19d'}),
    # D-40-1: el pago se mide solo con las facturas del cruce (lo anterior al corte no cuenta)
    'n_fact_solo_cruce': ([("           greatest(coalesce(nm.n, 0),\n", "           coalesce(nm.n, 0) + 0 * (\n")], {'18'}),
    # la fecha del pago es -infinity (como el saldo de la 216: toda NC es «posterior»)
    'fecha_infinito': ([("    select nt.*, (nt.nrec > coalesce(nt.pago_en, '-infinity'::timestamptz)) as posterior",
                         "    select nt.*, true as posterior")], {'02', '08', '09', '10', '36', '37'}),
    # sin tope de la diferencia en lo que suman las notas
    'dif_sin_tope': ([("           least(a.suma, p.pagado - (p.total - a.suma + coalesce(d.suma, 0)))::numeric(12,2), 'dif_pago'",
                       "           (p.pagado - (p.total - a.suma + coalesce(d.suma, 0)))::numeric(12,2), 'dif_pago'")], {'09'}),
    # la diferencia se mide aunque el pago cubra varias facturas
    'sin_pago_compartido': ([("              when c.origen = 'dif_pago' and p.n_fact <> 1 then 'pago_compartido'\n", "")], {'10', '38'}),
    # las «por decidir» se abren (el saldo de la 216 ya las sumaba)
    'por_decidir_abre': ([("         case when c.sin_decidir then 'falta_decidir'\n", "         case when false then 'falta_decidir'\n")], {'04', '35'}),
    # D-40-1: notas antes del corte cuentan (la factura igual tiene que ser posterior: el caso 05 cae por la ventana)
    'ventana_400': ([("  v_dias := least(400, greatest(7, v_hoy - (v_corte at time zone 'America/Costa_Rica')::date + 1));",
                      "  v_dias := 400;")], set()),
    # las ya descontadas siguen apareciendo (B1)
    'descontada_aparece': ([("     where nt.ntipo = 'nota_credito' and not nt.descontado and nt.nrec >= v_corte",
                             "     where nt.ntipo = 'nota_credito' and nt.nrec >= v_corte")], {'60'}),
    # lo que ya está en Caja vuelve a aparecer
    'registrado_aparece': ([("                      where s.fe_nota_id is not null and s.fe_notas && c.ids",
                             "                      where false and s.fe_nota_id is not null and s.fe_notas && c.ids")],
                           {'34'}),   # el 53 lo cubre también la guarda por factura (ronda 2)
    # el manager abre
    'abrir_sin_rol': ([("    raise exception 'Pasar un saldo a favor a Caja lo hace el dueño o el contador' using errcode = '42501';", "    null;")], {'21'}),
    # el manager lee
    'leer_sin_rol': ([("    raise exception 'Los saldos a favor los ven el dueño y el contador' using errcode = '42501';", "    null;")], {'20'}),
    # el manager cierra
    'cerrar_sin_rol': ([("    raise exception 'Cerrar un saldo a favor lo hace el dueño o el contador' using errcode = '42501';", "    null;")], {'50'}),
    # D-B2: dif_pago sin confirmación
    'dif_sin_confirmar': ([("  if d.origen = 'dif_pago' and v_txt is null then\n", "  if false then\n")], {'36'}),
    # abrir confía en lo que manda la pantalla (no revalida)
    'abrir_sin_revalidar': ([("  if not found then\n    raise exception 'Ese saldo ya no está para pasar a Caja (actualizá la lista)' using errcode = '22023';\n  end if;\n  if d.estado <> 'por_abrir' then",
                              "  if not found then\n    return jsonb_build_object('resultado', 'abierto');\n  end if;\n  if d.estado <> 'por_abrir' then")],
                            {'39', '39b'}),
    # abrir dos veces no devuelve «ya_estaba» (cae en el índice único)
    'sin_ya_estaba': ([("  if v_ya is not null then\n    return jsonb_build_object('resultado', 'ya_estaba', 'id', v_ya);\n  end if;\n", "")], {'32'}),
    # sin el índice único (abrir dos veces = dos filas)
    'sin_unico': ([("  if v_ya is not null then\n    return jsonb_build_object('resultado', 'ya_estaba', 'id', v_ya);\n  end if;\n", ""),
                   ("create unique index supplier_credits_fe_nota_un", "create index supplier_credits_fe_nota_un")], {'32'}),
    # revertir con algo aplicado
    'revertir_con_aplicado': ([("  if p_motivo = 'revertir' and v_ap > 0 then\n", "  if false then\n")], {'55'}),
    # la bitácora no anota el abrir
    'sin_bitacora_abrir': ([("  values (v_id, 'abrir', d.origen, d.monto, v_txt, v_uid, v_rol);\n", "  select 1 where false;\n")], {'33'}),
    # la bitácora se edita
    'bitacora_editable': ([("create trigger trg_fe_saldo_bitacora_inmutable before update or delete on public.fe_saldo_bitacora\n", "create trigger trg_fe_saldo_bitacora_inmutable before delete on public.fe_saldo_bitacora\n")], {'72'}),
    # un crédito de NC electrónica se borra
    'se_borra': ([("  if old.fe_nota_id is not null then\n    raise exception 'Un saldo de nota", "  if false then\n    raise exception 'Un saldo de nota")], {'70', '71'}),
    # authenticated escribe la bitácora
    'bitacora_abierta': ([("grant select on table public.fe_saldo_bitacora to authenticated;\n", "grant select, insert on table public.fe_saldo_bitacora to authenticated;\ncreate policy fe_saldo_bitacora_ins on public.fe_saldo_bitacora for insert to authenticated with check (true);\n")], {'24'}),
    # las internas abiertas a authenticated
    'internas_abiertas': ([("revoke all on function public._fe_saldos_detectar(text, boolean) from public, anon, authenticated;\n",
                            "grant execute on function public._fe_saldos_detectar(text, boolean) to authenticated;\n")], {'23'}),
    # 276: unir a mano sin mirar el emisor
    'unir_otro_emisor': ([("    if v_f.ced is distinct from v_n.ced or v_n.ced = '' then\n", "    if false then\n")], {'80a'}),
    # 276: unir a mano sin mirar el local
    'unir_otro_local': ([("    if v_f.el is distinct from v_n.el then\n      raise exception 'La factura es de otro local", "    if false then\n      raise exception 'La factura es de otro local")], {'80b'}),
    # sin la guarda md5 de fe_nota_decidir
    'sin_guarda_decidir': ([("    raise exception '225: public.fe_nota_decidir no es la de la 212 (md5 distinto): se para sin tocar nada';", "    null;")], {'96'}),
    # ── ronda 3 (auditor: 344 y 345) ──
    # 344: la lista vuelve a mirar el par (nota, factura) y no la nota
    'detectar_por_par': ([("                      where s.fe_nota_id is not null and s.fe_notas && c.ids and s.cerrado_motivo",
                           "                      where s.fe_nota_id = c.nid and s.fe_factura_id = c.fid and s.cerrado_motivo")], {'101'}),
    # 344: fe_nota_decidir no mira el saldo vivo
    'decidir_sin_guarda': ([("  -- 225 ronda 3 (hallazgo 344): con un saldo a favor vivo (abierto o cerrado sin deshacer) la nota no se cambia\n  if exists",
                             "  -- 225 ronda 3 (hallazgo 344): con un saldo a favor vivo (abierto o cerrado sin deshacer) la nota no se cambia\n  if false and exists")],
                           {'19f', '100', '103', '104'}),
    # 344: fe_nota_deshacer no mira el saldo vivo
    'deshacer_sin_guarda': ([("  -- 225 ronda 3 (hallazgo 344)\n  if exists", "  -- 225 ronda 3 (hallazgo 344)\n  if false and exists")], {'105'}),
    # 344: «Pasar a Caja» no mira si la nota ya tiene un saldo con otra factura
    'abrir_sin_guarda_nota': ([("  if exists (select 1 from public.supplier_credits s\n              where s.fe_nota_id is not null and p_nota = any (s.fe_notas) and s.cerrado_motivo is distinct from 'revertir') then\n    raise exception 'Esa nota ya tiene un saldo a favor en Caja (de otra factura)",
                                "  if false then\n    raise exception 'Esa nota ya tiene un saldo a favor en Caja (de otra factura)")], {'101'}),
    # 344: la diferencia guarda solo la nota de la que cuelga
    'fe_notas_solo_una': ([("          (select array_agg(distinct x order by x) from unnest(array_append(d.notas, p_nota)) x), d.origen",
                            "          array[p_nota], d.origen")], {'19f', '19g'}),
    # 344: sin el trigger de una nota por crédito vivo (lo cubre solo el índice por fe_nota_id)
    'sin_una_por_nota': ([("  if new.fe_nota_id is not null and new.cerrado_motivo is distinct from 'revertir'\n     and exists",
                           "  if false\n     and exists")], {'19g'}),
    # 344: índice por par (nota, factura) como en la ronda 2, y sin el trigger
    'indice_por_par': ([("create unique index supplier_credits_fe_nota_un on public.supplier_credits (fe_nota_id)\n",
                         "create unique index supplier_credits_fe_nota_un on public.supplier_credits (fe_nota_id, fe_factura_id)\n"),
                        ("  if new.fe_nota_id is not null and new.cerrado_motivo is distinct from 'revertir'\n     and exists",
                         "  if false\n     and exists")], {'102', '19g'}),
    # 345: aplicar no mira «a revisar»
    # (ronda 4: 111 y 113 los frena también la revalidación al aplicar; el 112 —solo cambió el monto— solo esta guarda)
    'aplicar_sin_revisar': ([("  if c.revisar_en is not null then\n", "  if false then\n")], {'112'}),
    # 345: sin el trigger sobre cash_movements
    'sin_trigger_caja': ([("create trigger trg_caja_pago_fe_revisar after update on public.cash_movements\n",
                           "create trigger trg_caja_pago_fe_revisar after update of id on public.cash_movements\n")],
                         {'111', '112', '114', '115'}),
    # 345: el trigger no mira el monto
    'revisar_sin_monto': ([("  when (old.status is distinct from new.status or old.amount_crc is distinct from new.amount_crc\n",
                            "  when (old.status is distinct from new.status\n")], {'112'}),
    # 345: cualquier cambio del pago (también la descripción) deja el crédito a revisar
    'revisar_todo': ([("  when (old.status is distinct from new.status or old.amount_crc is distinct from new.amount_crc\n",
                       "  when (true or old.status is distinct from new.status or old.amount_crc is distinct from new.amount_crc\n")], {'110'}),
    # 345: el borrado del pago (SET NULL de la FK) no deja el crédito a revisar
    'borrado_sin_revisar': ([("  if tg_op = 'UPDATE' and old.fe_pago_movimiento_id is not null", "  if false and old.fe_pago_movimiento_id is not null")],
                            {'113', '114'}),
    # 345: el manager confirma
    'confirmar_sin_rol': ([("    raise exception 'Confirmar un saldo a favor lo hace el dueño o el contador' using errcode = '42501';", "    null;")], {'115'}),
    # 344: sin la guarda md5 de fe_nota_deshacer
    'sin_guarda_deshacer': ([("    raise exception '225: public.fe_nota_deshacer no es la de la 212 (md5 distinto): se para sin tocar nada';", "    null;")], {'97'}),
    # ── ronda 4 (verificador independiente: H1–H5) ──
    # H1: al aplicar no se vuelve a armar el saldo
    'sin_revalidar': ([("  if c.fe_nota_id is not null then\n    v_vig := public._fe_saldo_vigente(new.credit_id);", "  if false then\n    v_vig := public._fe_saldo_vigente(new.credit_id);")],
                      {'125', '126'}),
    # H1: la revalidación no mira que sea EL MISMO pago
    'vigente_sin_pago': ([("                    and d.pago_movimiento = c.fe_pago_movimiento_id and d.location_id = c.location_id\n",
                           "                    and d.location_id = c.location_id\n")], {'125'}),
    # H1: «Sigue valiendo» confirma sin volver a armar el saldo
    'confirmar_sin_revalidar': ([("  v_vig := public._fe_saldo_vigente(p_credito);\n  if v_vig is not null then\n    raise exception 'No se puede confirmar",
                                  "  v_vig := public._fe_saldo_vigente(p_credito);\n  if false then\n    raise exception 'No se puede confirmar")], {'117', '127'}),
    # H1: sin marcar al reclasificar
    'sin_marcar_clasif': ([("create trigger trg_fe_saldo_vinculo_clasif after insert or update on public.fe_clasificaciones",
                            "create trigger trg_fe_saldo_vinculo_clasif after update of id on public.fe_clasificaciones")], {'120', '121'}),
    # H1: sin marcar al deshacer el cruce a mano
    'sin_marcar_cruce': ([("create trigger trg_fe_saldo_vinculo_cruce after insert or update on public.fe_cruces",
                           "create trigger trg_fe_saldo_vinculo_cruce after update of id on public.fe_cruces")], {'123'}),
    # H1: sin marcar los pagos agrupados
    'sin_marcar_grupo': ([("create trigger trg_fe_saldo_vinculo_grupo after insert or update or delete on public.fe_pago_grupos",
                           "create trigger trg_fe_saldo_vinculo_grupo after update of id on public.fe_pago_grupos")], {'124', '125'}),
    # H1: sin marcar cuando cambia la foto
    'sin_marcar_foto': ([("create trigger trg_fe_saldo_vinculo_foto_upd after update on public.documents",
                          "create trigger trg_fe_saldo_vinculo_foto_upd after update of id on public.documents")], {'122'}),
    # H3: approved_at no cuenta
    'revisar_sin_approved': ([("        or old.approved_at is distinct from new.approved_at\n", "")], {'128'}),
    # H4: el aviso no distingue el saldo ya usado
    'texto_sin_usado': ([("    when exists (select 1 from public.supplier_credits s\n                  where s.fe_nota_id is not null and p_nota = any (s.fe_notas) and s.cerrado_motivo is distinct from 'revertir'\n                    and exists",
                          "    when false and exists (select 1 from public.supplier_credits s\n                  where s.fe_nota_id is not null and p_nota = any (s.fe_notas) and s.cerrado_motivo is distinct from 'revertir'\n                    and exists")],
                        {'129'}),
    # H5: fe_nota_deshacer mira solo la nota principal (la v4 del verificador)
    'deshacer_solo_principal': ([("  -- 225 ronda 3 (hallazgo 344)\n  if exists (select 1 from public.supplier_credits s\n              where s.fe_nota_id is not null and p_nota = any (s.fe_notas)",
                                  "  -- 225 ronda 3 (hallazgo 344)\n  if exists (select 1 from public.supplier_credits s\n              where s.fe_nota_id = p_nota")], {'130'}),
    # la lista mira solo la nota principal de lo que ya está en Caja (la v12 del verificador)
    'detectar_solo_principal': ([("                      where s.fe_nota_id is not null and s.fe_notas && c.ids and s.cerrado_motivo",
                                  "                      where s.fe_nota_id = any (c.ids) and s.cerrado_motivo")], {'131'}),
    # ── ronda 5 (V22/V20 y huecos de la revalidación) ──
    # el saldo puede superar la diferencia real de hoy
    'vigente_sin_monto': ([("  if v_real < c.amount_crc then\n", "  if false then\n")], {'140', '141'}),
    # se compara con lo que QUEDA y no con el total del crédito (con nada aplicado es lo mismo; documenta el criterio)
    # (sin caso propio: equivale a 'vigente_sin_monto' cuando no hay nada aplicado)
    # una nota nueva que apunta a la factura no la deja a revisar
    'sin_marcar_referencia': ([("create trigger trg_fe_saldo_vinculo_ref after insert on public.fe_referencias",
                                "create trigger trg_fe_saldo_vinculo_ref after update on public.fe_referencias")], {'140'}),
    # la revalidación no mira el estado de la fila del cruce
    'vigente_sin_estado': ([("                    and d.estado = 'por_abrir';\n", "                    ;\n")], {'143'}),
    # la revalidación no mira el local (ni en la llamada ni en el filtro)
    'vigente_sin_local': ([("  select max(d.monto) into v_real from public._fe_saldos_detectar(c.location_id, true) d",
                            "  select max(d.monto) into v_real from public._fe_saldos_detectar(null, true) d"),
                           ("                    and d.pago_movimiento = c.fe_pago_movimiento_id and d.location_id = c.location_id\n",
                            "                    and d.pago_movimiento = c.fe_pago_movimiento_id\n")], {'144'}),
    # «el pago se borró» no va primero
    'vigente_borrado_sin_prioridad': ([("  if c.fe_pago_movimiento_id is null then\n    return 'el pago de la factura se borró';\n  end if;\n", "")],
                                      {'145'}),
    # sin la guarda de dos veces
    'sin_guarda_existe': ([("    raise exception '225: algo de la 225 ya existe (¿corrió dos veces?): se para sin tocar nada';", "    null;")], {'90'}),
    # sin la guarda md5 de fe_conciliacion
    'sin_guarda_md5': ([("    raise exception '225: public.fe_conciliacion no es la de la 216 (md5 distinto): se para sin tocar nada';", "    null;")], {'94'}),
}

# P2 (staging, volumen ×3 de prod si no lo tiene; R45). Prod 4-dic: 8 NC en nov (6 con factura), _fe_notas 54 ms.
METAS = {
    'registro': {'max_ms': 1500, 'contra': 'conciliacion', 'max_x': 1.5},   # una conciliación + lo suyo
    'abrir': {'max_ms': 2000, 'contra': 'conciliacion', 'max_x': 1.6},
    'cerrar': {'max_ms': 100, 'contra': None},
    # ronda 5 (C25): revalidan con UNA conciliación; aviso si pasa de ~1 s
    'confirmar': {'max_ms': 1000, 'contra': None},
    'aplicar': {'max_ms': 1000, 'contra': None},
}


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
    assert '$rb225t$' not in rb
    return '$rb225t$' + rb + '$rb225t$'


def armar(local: bool, mutar: str | None = None) -> str:
    s = BATERIA.read_text()
    mig = migracion(mutar)
    assert '$mig225$' not in mig
    s = s.replace('-- @@preludio@@', PRELUDIO.read_text() + '\n' + PRELUDIO_211.read_text() if local else '-- (sin preludio: staging)')
    s = s.replace('-- @@225@@', mig)
    s = s.replace('@@225_texto@@', '$mig225$' + mig + '$mig225$')
    s = s.replace('@@225_rollback_texto@@', rollback_texto())
    assert not re.search(r'@@(preludio|225\w*)@@', s)
    return s


# Para el conector de Supabase (staging): la cola de la batería se cambia por un ERROR con el resultado en JSON (la
# transacción nunca llega a commit). Sin begin/rollback sueltos: el conector corre el bloque entero en una transacción.
_COLA = re.compile(r"\nselect n, case when ok[\s\S]*\nrollback;\n?$")
_FIN = ("\ndo $fin225$ begin raise exception '225-RESULTADO %', (select jsonb_build_object('total', count(*), 'ok', count(*) filter (where ok),"
        " 'fallan', coalesce(jsonb_agg(split_part(caso, ' ', 1)) filter (where not ok), '[]'::jsonb)) from _r225)::text; end $fin225$;\n")


def para_staging(sql: str) -> str:
    out, n = _COLA.subn(lambda _: _FIN, sql)
    assert n == 1, 'no encontré la cola de la batería'
    return compactar(out)


def correr(conn: str, sql: str) -> tuple[dict[str, bool], str]:
    if 'yiczgdti' in conn:
        sys.exit('225_pruebas: nunca contra PROD')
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
# Semilla: 3600 FE (60 emisores) con su foto y su pago aprobado, 90 NC (×3 de las ~30 de prod desde jun) unidas por clave,
# 60 de ellas posteriores al pago. Compara fe_saldos_registro y fe_saldo_abrir contra fe_conciliacion(local, días desde el
# corte) sola: lo nuevo no puede costar mucho más que la conciliación que ya corre.
MEDIR = r"""
do $med225$
declare
  v_owner uuid := '00000000-0000-4000-8225-00000000aa01';
  v_sup uuid[];
  v_res jsonb := '[]';
  v_semilla jsonb;
  v_nota uuid; v_fact uuid; v_cred uuid; v_pend uuid;
  t0 timestamptz;
  o jsonb;
  x jsonb;
  v_dias integer;
begin
  insert into public.locations (id, name, is_active) values ('prueba-225m', 'Local de prueba 225 medir', false) on conflict (id) do nothing;
  insert into auth.users (id, raw_user_meta_data) values (v_owner, '{"full_name":"Ficticio 225 medir"}');
  update public.profiles set role = 'owner', is_active = true where id = v_owner;
  update public.fe_ajustes set corte_historico = now() - interval '200 days';
  with s as (insert into public.suppliers (name) select 'Proveedor ficticio 225m-' || e from generate_series(1, 60) e returning id, name)
  select array_agg(id order by name) into v_sup from s;
  insert into public.fe_emisor_proveedor (cedula, supplier_id) select '31010225' || lpad(e::text, 4, '0'), v_sup[e] from generate_series(1, 60) e;
  create temp table _m225 on commit drop as
  select n, 1 + n % 60 as em, '2250' || lpad(n::text, 46, '0') as clave, now() - interval '190 days' + n * interval '1 hour' as fecha
    from generate_series(1, 3600) n;
  insert into public.fe_comprobantes (location_id, clave, tipo, version_xml, consecutivo, moneda, tipo_cambio, total_comprobante, xml_path, xml_sha256,
                                      estado_parseo, fuente, emisor_cedula, emisor_nombre, fecha_emision, recibido_en)
  select 'prueba-225m', c.clave, 'factura', '4.4', lpad(c.n::text, 20, '0'), 'CRC', 1, 10000 + c.n, 'prueba-225m/' || c.n || '.xml',
         md5(c.clave) || md5(c.clave || 'b'), 'ok', 'prueba-225m', '31010225' || lpad(c.em::text, 4, '0'), 'Proveedor ficticio 225m-' || c.em,
         c.fecha, c.fecha
    from _m225 c;
  insert into public.fe_lineas (comprobante_id, numero_linea, cabys, codigo_comercial, detalle, cantidad, unidad, subtotal, monto_total, impuesto_neto)
  select f.id, k, '2300000000000', 'X' || k, 'Artículo ficticio ' || k, 1, 'Unid', 2500, 2500, 0
    from public.fe_comprobantes f cross join generate_series(1, 4) k where f.fuente = 'prueba-225m';
  insert into public.cash_movements (created_by, movement_type, amount_crc, description, status, location_id, supplier_id, created_at)
  select v_owner, 'egreso_mercaderia', 10000 + c.n, 'Prueba 225m ' || c.n, 'aprobado', 'prueba-225m', v_sup[c.em], c.fecha + interval '1 day'
    from _m225 c;
  insert into public.documents (image_path, sha256, clave_fe, tipo, raw_json, estado, linked_movement_id, created_at)
  select 'prueba-225m/' || c.n || '.jpg', md5('225m-' || c.n), c.clave, 'factura',
         jsonb_build_object('tipo', 'factura', 'clave_fe', c.clave, 'moneda', 'CRC', 'total', 10000 + c.n), 'procesado', m.id, m.created_at
    from _m225 c join public.cash_movements m on m.description = 'Prueba 225m ' || c.n;
  -- 90 NC de 02 sobre facturas de los últimos días: 60 posteriores al pago, 30 anteriores
  insert into public.fe_comprobantes (location_id, clave, tipo, version_xml, consecutivo, moneda, tipo_cambio, total_comprobante, xml_path, xml_sha256,
                                      estado_parseo, fuente, emisor_cedula, emisor_nombre, fecha_emision, recibido_en, ref_clave, ref_codigo)
  select 'prueba-225m', '2251' || lpad(c.n::text, 46, '0'), 'nota_credito', '4.4', lpad((90000 + c.n)::text, 20, '0'), 'CRC', 1, 500,
         'prueba-225m/n' || c.n || '.xml', md5('n' || c.clave) || md5('n' || c.clave || 'b'), 'ok', 'prueba-225m', '31010225' || lpad(c.em::text, 4, '0'),
         'Proveedor ficticio 225m-' || c.em, c.fecha + case when c.n % 3 = 0 then interval '6 hours' else interval '2 days' end,
         c.fecha + case when c.n % 3 = 0 then interval '6 hours' else interval '2 days' end, c.clave, '02'
    from _m225 c where c.n > 3510;
  insert into public.fe_referencias (comprobante_id, orden, tipo_doc, codigo, numero)
  select f.id, 1, '01', '02', f.ref_clave from public.fe_comprobantes f where f.fuente = 'prueba-225m' and f.tipo = 'nota_credito';
  analyze public.fe_comprobantes; analyze public.fe_lineas; analyze public.documents; analyze public.cash_movements; analyze public.fe_referencias;
  perform set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  v_dias := least(400, greatest(7, (now() at time zone 'America/Costa_Rica')::date - (public.fe_corte_historico() at time zone 'America/Costa_Rica')::date + 1));
  x := public.fe_saldos_registro('prueba-225m');
  v_semilla := jsonb_build_object('fe', 3600, 'nc', 90, 'dias', v_dias,
    'detectados', jsonb_array_length(x -> 'detectados'),
    'por_abrir', (select count(*) from jsonb_array_elements(x -> 'detectados') d where d ->> 'estado' = 'por_abrir'));
  select (d ->> 'nota_id')::uuid, (d ->> 'factura_id')::uuid into v_nota, v_fact
    from jsonb_array_elements(x -> 'detectados') d where d ->> 'estado' = 'por_abrir' limit 1;
  for i in 1..5 loop
    o := '{}';
    begin
      t0 := clock_timestamp(); x := public.fe_conciliacion('prueba-225m', v_dias);
      o := o || jsonb_build_object('conciliacion', round((extract(epoch from clock_timestamp() - t0) * 1000)::numeric, 1));
      t0 := clock_timestamp(); x := public.fe_saldos_registro('prueba-225m');
      o := o || jsonb_build_object('registro', round((extract(epoch from clock_timestamp() - t0) * 1000)::numeric, 1));
      t0 := clock_timestamp(); x := public.fe_saldo_abrir(v_nota, v_fact, 'medición');
      o := o || jsonb_build_object('abrir', round((extract(epoch from clock_timestamp() - t0) * 1000)::numeric, 1));
      v_cred := (x ->> 'id')::uuid;
      -- ronda 5 (C25): «Sigue valiendo» y aplicar revalidan con el cruce
      update public.supplier_credits set revisar_en = now(), revisar_motivo = 'pago_cambio' where id = v_cred;
      t0 := clock_timestamp(); x := public.fe_saldo_confirmar(v_cred, 'medición');
      o := o || jsonb_build_object('confirmar', round((extract(epoch from clock_timestamp() - t0) * 1000)::numeric, 1));
      insert into public.cash_movements (created_by, movement_type, amount_crc, description, status, location_id, supplier_id, created_at)
      select v_owner, 'egreso_mercaderia', 50000, 'Prueba 225m pendiente', 'pendiente', 'prueba-225m', s.supplier_id, now()
        from public.supplier_credits s where s.id = v_cred returning id into v_pend;
      t0 := clock_timestamp(); perform public.apply_supplier_credit(v_cred, v_pend, 1, gen_random_uuid());
      o := o || jsonb_build_object('aplicar', round((extract(epoch from clock_timestamp() - t0) * 1000)::numeric, 1));
      t0 := clock_timestamp(); x := public.fe_saldo_cerrar(v_cred, 'descontado', 'medición');
      o := o || jsonb_build_object('cerrar', round((extract(epoch from clock_timestamp() - t0) * 1000)::numeric, 1));
      raise exception using errcode = 'P0225', message = o::text;
    exception when sqlstate 'P0225' then o := sqlerrm::jsonb;
    end;
    v_res := v_res || jsonb_build_array(o);
  end loop;
  raise exception '%', jsonb_build_object('semilla', v_semilla,
    'md5_225', (select jsonb_object_agg(p.proname, md5(regexp_replace(p.prosrc, '\s', '', 'g'))) from pg_proc p
                 where p.proname in ('fe_saldos_registro', '_fe_saldos_detectar', 'fe_saldo_abrir', 'fe_saldo_cerrar', '_credito_aplicar_guarda')),
    'mediana_ms', (select jsonb_object_agg(k, (select percentile_disc(0.5) within group (order by (e ->> k)::numeric) from jsonb_array_elements(v_res) e))
                   from unnest(array['conciliacion', 'registro', 'abrir', 'confirmar', 'aplicar', 'cerrar']) k),
    'rondas', v_res)::text;
end
$med225$;
"""


def medir(local: bool = False) -> str:
    mig = MIG.read_text()
    pre = (PRELUDIO.read_text() + '\n' + PRELUDIO_211.read_text() + '\n' if local else '') + mig + '\n'
    return pre + compactar(MEDIR)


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
    if conn and 'yiczgdti' in conn:
        sys.exit('225_pruebas: nunca contra PROD')
    if '--lista' in a:
        for k, (_, caen) in MUTACIONES.items():
            print(f'{k}: caen {", ".join(sorted(caen)) or "(ninguno: documenta que la ventana no cambia el resultado)"}')
        print('METAS (P2): ' + json.dumps(METAS, ensure_ascii=False))
        sys.exit(0)
    if '--bloque-staging' in a:
        print(para_staging(armar(False, mutar if mutar != 'todas' else None)))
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
        print(armar(local, mutar))
        sys.exit(0)
    if not conn:
        sys.exit(__doc__)
    if mutar:
        nombres = list(MUTACIONES) if mutar == 'todas' else [mutar]
        malas = 0
        for k in nombres:
            res, salida = correr(conn, armar(local, k))
            caen = {c for c, bien in res.items() if not bien}
            esperadas = MUTACIONES[k][1]
            if not res:
                print(f'✗ {k}: la batería no corrió\n{salida[-1500:]}')
                malas += 1
                continue
            faltan = esperadas - caen
            if faltan or (esperadas == set() and caen):
                print(f'✗ {k}: tenían que caer {sorted(esperadas)}; cayeron {sorted(caen)}')
                malas += 1
            else:
                print(f'✓ {k}: caen {sorted(caen) or "ninguno (esperado)"}')
        sys.exit(1 if malas else 0)
    res, salida = correr(conn, armar(local))
    print(salida)
    sys.exit(0 if res and all(res.values()) else 1)
