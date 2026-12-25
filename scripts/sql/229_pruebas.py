#!/usr/bin/env python3
"""
Arma y corre scripts/sql/229_pruebas.sql (catálogo: editar, fusionar con el gancho de I17 y aceptar en lote con deshacer;
ítem 42), el CONTRATO de igualdad (la batería de la 224 sobre la 224 + 229) y la medición con volumen de prod (P2, R39).
Todo termina en ROLLBACK.

  python3 scripts/sql/229_pruebas.py --armar [--local] [--bloque 1|2] [--mutar X]   # imprime la batería armada (psql)
  python3 scripts/sql/229_pruebas.py --psql "<conexión>" [--local] [--bloques] [--mutar todas | X]   # corre y dice si muerde
                                                                         # (--bloques: en los 2 bloques de staging, < 100 KB c/u)
  python3 scripts/sql/229_pruebas.py --contrato --psql "<conexión>" [--local] [--previas 225.sql,226.sql]   # batería de la 224
                                                                         # con (225, 226,) 228 y 229 encima, en orden de archivo
                                                                         # (base SIN la 224: HASTA=222)
  python3 scripts/sql/229_pruebas.py --contrato228 --psql "<conexión>" [--local]   # batería de la 228 con la 229 encima
                                                                         # (base CON la 224, SIN la 228: HASTA=224)
  python3 scripts/sql/229_pruebas.py --staging [--mutar todas | X]       # STAGING por la Management API, en 2 bloques (ref FIJO; termina
                                                                         # siempre en un ERROR con el resultado: no queda nada)
  P2 en STAGING, en tres pasos (cada llamada tiene statement_timeout de 2 min; ref FIJO):
  python3 scripts/sql/229_pruebas.py --staging-sembrar                   # 1. COMMIT de la semilla ×3 (ids reservados: local y fuente
                                                                         #    'prueba-229m', usuario …8229-00000000aa01, claves Z229…); sin compras
  python3 scripts/sql/229_pruebas.py --staging-medir [--rondas N]        # 2. UNA corrida (default 1 ronda): aplica la 229, arma las compras,
                                                                         #    mide y termina en ERROR con el JSON (no deja nada). 3 veces.
  python3 scripts/sql/229_pruebas.py --staging-limpiar                   # 3. COMMIT: borra exactamente la semilla, 0 restos, ledger 228
  (local, lo mismo con --sembrar / --medir-corrida --local / --limpiar y --psql "<conexión>")
  … --con228: la base todavía no tiene la 228 (#462): se aplica adentro de la misma transacción descartada (3 bloques)
  python3 scripts/sql/229_pruebas.py --lista                             # mutaciones y casos que tienen que caer
  python3 scripts/sql/229_pruebas.py --medir [--local] [--psql "<conexión>"]   # P2: UN bloque DO; el resultado sale como
                                                                         # ERROR JSON y, con --psql, se compara con METAS

--local: suma scripts/sql/207_preludio_local.sql y 211_preludio_local.sql (esquema REAL de staging/prod, R38) para un
  Postgres 16 armado con `HASTA=224 PGHOST=… PGPORT=… PGUSER=… bash scripts/sql/local_armar_base.sh <base>` + la 228 (psql -f).
Necesita la 224 y la 228 (#462: la 229 va DESPUÉS) y NO la 229 (contratos: bases HASTA=222 y HASTA=224). Staging (ref hwiatgic…) o local. Nunca contra PROD.
"""
from __future__ import annotations
import importlib.util, json, os, re, subprocess, sys, urllib.error, urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from sql_compacto import compactar  # noqa: E402  (R37: respeta los cuerpos dollar-quoted)

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/229_inv_catalogo_editar_lote.sql'
ROLLBACK = RAIZ / 'scripts/sql/229_rollback.sql'
PRELUDIO = RAIZ / 'scripts/sql/207_preludio_local.sql'
PRELUDIO_211 = RAIZ / 'scripts/sql/211_preludio_local.sql'
BATERIA = RAIZ / 'scripts/sql/229_pruebas.sql'
MIG224 = RAIZ / 'supabase/migrations/224_inv_producto_reasignar.sql'
BATERIA224 = RAIZ / 'scripts/sql/224_pruebas.sql'
ROLLBACK224 = RAIZ / 'scripts/sql/224_rollback.sql'
MIG228 = RAIZ / 'supabase/migrations/228_inv_menores_224_aviso_asociar.sql'
REF_STAGING = 'hwiatgicyyqyezqwldia'   # SOLO staging (regla 7): fijo, no se pasa por argumento

# nombre → ([(texto, reemplazo)] sobre la migración, ids de casos que tienen que caer)
MUTACIONES: dict[str, tuple[list[tuple[str, str]], set[str]]] = {
    # ── editar ──
    'editar_sin_rol': ([("    raise exception 'Editar un artículo lo hace el dueño o el contador' using errcode = '42501';\n", "    null;\n")], {'e3'}),
    'editar_sin_unico': ([("      if exists (select 1 from public.inv_productos x\n                  where x.location_id = p.location_id and x.id <> p.id",
                           "      if false and exists (select 1 from public.inv_productos x\n                  where x.location_id = p.location_id and x.id <> p.id")],
                         {'e6'}),
    'editar_sin_bitacora': ([("  insert into public.inv_producto_edicion (location_id, producto_id, antes, despues, nota, por, rol)\n  values (p.location_id, p.id, v_antes, v_desp, v_nota, v_uid, v_rol);\n", "")],
                            {'e1', 'e2'}),
    'editar_bitacora_editable': ([("  raise exception '%: la bitácora solo inserta', tg_table_name using errcode = '42501';\n",
                                   "  if tg_op = 'DELETE' then return old; end if; return new;\n")], {'e14', 'e15'}),
    'editar_tabla_abierta': ([("grant select on table public.inv_producto_edicion to authenticated;\n",
                               "grant select, insert on table public.inv_producto_edicion to authenticated;\n")], {'e13b'}),
    # ── fusionar = reasignar + gancho I17 ──
    'gancho_no_llamado': ([("  v_freno := public._inv_freno_baja_articulo(p_origen);\n", "  v_freno := null;\n")], {'f5', 'f6'}),
    'gancho_no_frena': ([("    raise exception 'No se puede fusionar «%»: %', o.nombre, v_freno using errcode = '22023';\n", "    null;\n")], {'f6'}),
    'gancho_mira_destino': ([("  v_freno := public._inv_freno_baja_articulo(p_origen);\n", "  v_freno := public._inv_freno_baja_articulo(p_destino);\n")],
                            {'f5', 'f6', 'f7'}),
    'fusion_otra_unidad': ([("  if o.unidad <> d.unidad then\n", "  if false then\n")], {'f2'}),
    'fusion_sin_rol': ([("    raise exception 'Pasar un artículo a otro lo hace el dueño o el contador' using errcode = '42501';\n", "    null;\n")],
                       {'f3', 'f4'}),
    # ── lote ── (sin el chequeo de rol, el manager de OTRO local igual choca con el de inv_compras_sincronizar: cae l1)
    'lote_sin_rol': ([("    raise exception 'Solo owner, contador y el manager de ese local asocian líneas' using errcode = '42501';\n  end if;\n  if p_op is null",
                       "    null;\n  end if;\n  if p_op is null")], {'l1'}),
    'lote_sin_op': ([("  select * into l from public.inv_lote x where x.op = p_op;\n  if found then\n",
                      "  select * into l from public.inv_lote x where x.op = p_op and false;\n  if found then\n")], {'l12'}),
    'lote_sin_duplicadas': ([("    if v_llave is null or v_k = any (v_llaves) then\n", "    if v_llave is null then\n")], {'l5'}),
    'lote_sin_lineas': ([("    if not (v_prov || '|' || v_llave) = any (v_hay) then\n", "    if false then\n")], {'l6'}),
    'lote_sin_foto_compras': ([("     where v_prev.tabla = 'producto' and m.regla_id = v_prev.id and m.estado <> 'reemplazado';\n",
                                "     where false;\n")], {'l11', 'l22'}),
    'lote_sin_reactivar': ([("        update public.inv_productos x set activo = true, actualizado_en = now() where x.id = v_p.id;\n",
                             "        raise exception 'Ya hay un producto con ese nombre en este local' using errcode = '22023';\n")], {'l26'}),
    'lote_reactiva_cualquiera': ([("            and not exists (select 1 from public.inv_producto_reasignacion r where r.origen_id = v_p.id and r.vigente)\n            and exists (select 1 from (select g.deshecho_en, g.deshacer from public.inv_lote g\n",
                                   "            and exists (select 1 from (select g.deshecho_en, g.deshacer from public.inv_lote g\n"),
                                  ("                         where u.deshecho_en = v_p.actualizado_en\n                           and not coalesce(u.deshacer -> 'quedan_activos', '[]'::jsonb) @> jsonb_build_array(jsonb_build_object('id', v_p.id))) then\n",
                                   "                         where true or true) then\n")],
                                 {'l32', 'l33', 'l34'}),
    # Grok 351: cada pata de la guarda, por separado
    'reactiva_fusionado': ([("            and not exists (select 1 from public.inv_producto_reasignacion r where r.origen_id = v_p.id and r.vigente)\n", "")], {'l34'}),
    'reactiva_sin_ultima_baja': ([("                         where u.deshecho_en = v_p.actualizado_en\n", "                         where true\n")], {'l32'}),
    'reactiva_quedo_activo': ([("                           and not coalesce(u.deshacer -> 'quedan_activos', '[]'::jsonb) @> jsonb_build_array(jsonb_build_object('id', v_p.id))) then\n",
                                "                           ) then\n")], {'l33'}),
    'reactiva_sin_creado_por_lote': ([("                                          and v_p.id = any (g.productos_creados || g.productos_reactivados)\n", "")], {'l27'}),
    # Grok 350: activar un fusionado
    'activo_reactiva_fusionado': ([("  if p_activo and exists (select 1 from public.inv_producto_reasignacion r where r.origen_id = p_id and r.vigente) then\n",
                                    "  if false then\n")], {'f8b', 'f8c'}),
    # verificador ronda 4: el pase que frena es solo el VIGENTE (uno deshecho no)
    'v4_activo_sin_vigente': ([("  if p_activo and exists (select 1 from public.inv_producto_reasignacion r where r.origen_id = p_id and r.vigente) then\n",
                                "  if p_activo and exists (select 1 from public.inv_producto_reasignacion r where r.origen_id = p_id) then\n")], {'f9b'}),
    # «desactivados» contaba también los que ya estaban inactivos
    'deshacer_cuenta_ya_inactivos': ([("      if v_n = 1 then   -- cuenta solo los que pasaron de activo a inactivo (uno ya inactivo no se «desactiva»)\n",
                                       "      if true then\n")], {'l36'}),
    'sin_guarda_activo': ([("    raise exception '229: public.inv_producto_activo no es la de la 208 (md5 distinto): se para sin tocar nada';\n", "    null;\n")], {'99'}),
    'lote_tabla_abierta': ([("grant select on table public.inv_lote to authenticated;\n",
                             "grant select, insert on table public.inv_lote to authenticated;\n")], {'l15b'}),
    'lote_rls_abierta': ([("  using ((select public.get_my_role()) in ('owner', 'contador')\n         or ((select public.get_my_role()) = 'manager' and public.puede_ver_local(location_id)));\nrevoke all on table public.inv_lote ",
                           "  using (true);\nrevoke all on table public.inv_lote ")], {'l15'}),
    'lote_bitacora_editable': ([("    raise exception 'inv_lote: solo se marca deshecho, una vez' using errcode = '42501';\n", "    null;\n")], {'l16'}),
    # ── deshacer ──
    # pisar: revive la anterior de CAJA encima de la cambiada → dos vigentes → el índice único tira el deshacer entero (l19)
    'deshacer_pisa': ([("    if v_vig is not true then\n", "    if false then\n")], {'l19'}),
    'deshacer_sin_compras': ([("       where x.id = (m ->> 'id')::uuid and x.estado = 'reemplazado'\n         and not exists",
                               "       where false and x.id = (m ->> 'id')::uuid and x.estado = 'reemplazado'\n         and not exists")],
                             {'l19', 'l22'}),
    'deshacer_sin_previa': ([("      update public.inv_linea_producto x set vigente = true, reemplazado_por = null, reemplazado_en = null\n       where x.id = (it -> 'previa' ->> 'id')::uuid and not x.vigente;\n",
                              "      update public.inv_linea_producto x set vigente = true\n       where false;\n")], {'l19'}),
    'deshacer_deja_nuevas': ([("      update public.inv_linea_producto x set vigente = false, reemplazado_por = v_uid, reemplazado_en = now()\n       where x.id = (it ->> 'regla')::uuid and x.vigente;\n", "")],
                             {'l19', 'l21'}),
    'deshacer_manager_ajeno': ([("  if v_rol not in ('owner', 'contador') and g.por is distinct from v_uid then\n", "  if false then\n")], {'l17'}),
    'deshacer_no_desactiva': ([("      update public.inv_productos x set activo = false, actualizado_en = now() where x.id = v_p and x.activo;\n", "")],
                              {'l24'}),
    'deshacer_desactiva_con_reglas': ([("    if exists (select 1 from public.inv_linea_producto x where x.vigente and x.producto_id = v_p) then\n",
                                        "    if false then\n")], {'l28'}),
    'deshacer_sin_i14': ([("      if v_act is not true then\n", "      if false then\n")], {'l29'}),
    'deshacer_sin_sync': ([("  v_sync := public.inv_compras_sincronizar(g.location_id);\n", "")], {'l22'}),
    # ── ronda 2: las 17 del verificador independiente (#461; la 17.ª, sin el candado de artículos del deshacer, va en
    #    229_carrera.py: solo se ve con dos sesiones) ──
    'v_lote_sin_sync': ([('  v_sync := public.inv_compras_sincronizar(p_local);\n  select count(*) filter', '  v_sync := null;\n  select count(*) filter')], {'l10'}),
    'v_lote_no_reemplaza_cuenta': ([("    update public.fe_linea_cuenta x set vigente = false, reemplazado_por = v_uid, reemplazado_en = now()\n     where x.vigente and x.location_id = p_local and x.proveedor = v_prov and x.llave = v_llave;\n    if v_dest = 'producto' then", "    if v_dest = 'producto' then")], {'l9'}),
    'v_lote_sin_ya_estaba': ([('    if v_prev.tabla is not null and v_prev.tabla = v_dest and v_prev.producto_id', '    if false and v_prev.tabla is not null and v_prev.tabla = v_dest and v_prev.producto_id')], {'l14'}),
    'v_lote_sin_candado_llaves': ([('  foreach v_k in array array(select x from unnest(v_llaves) x order by x) loop\n    perform pg_advisory_xact_lock(hashtextextended(v_k, 208));\n  end loop;\n', '')], {'l31'}),
    'v_editar_manager': ([("  if v_rol is null or v_rol not in ('owner', 'contador') then\n    raise exception 'Editar un artículo", "  if v_rol is null or v_rol not in ('owner', 'contador', 'manager') then\n    raise exception 'Editar un artículo")], {'e3'}),
    'v_deshacer_sin_local': ([("  if not public._fe_puede_local(g.location_id) then\n    raise exception 'Ese lote no es de tu local'", "  if false then\n    raise exception 'Ese lote no es de tu local'")], {'l17b'}),
    'v_lote_revive_deshecho': ([('  if not (old.vigente and not new.vigente)\n', '  if false\n')], {'l25c'}),
    'v_reactiva_otra_cuenta': ([("            and v_p.cuenta_pl = v_nu ->> 'cuenta'\n", '\n')], {'l25b'}),
    'v_editar_unico_mayusc': ([('x.id <> p.id and lower(btrim(x.nombre)) = lower(v_nombre)) then', 'x.id <> p.id and x.nombre = v_nombre) then')], {'e6'}),
    'v_deshacer_sin_guarda_linea': ([("       where x.id = (m ->> 'id')::uuid and x.estado = 'reemplazado'\n         and not exists (select 1 from public.inv_movimientos o where o.origen_linea = x.origen_linea and o.estado <> 'reemplazado');", "       where x.id = (m ->> 'id')::uuid and x.estado = 'reemplazado';")], {'l30'}),
    'v_reusa_otra_unidad': ([("        if v_p.unidad is distinct from v_nu ->> 'unidad' then\n", '        if false then\n')], {'l5c'}),
    'v_vista_sin_freno': ([("'contenido_distinto', v_cdis, 'freno', v_freno);", "'contenido_distinto', v_cdis, 'freno', null);")], {'f5'}),
    'v_lote_otro_local': ([('where c.location_id = p_local and c.emisor_cedula = v_k);', 'where c.emisor_cedula = v_k);')], {'l6b'}),
    # ronda 9 (verificador): el paso 1 sin el filtro por proveedor
    'v_hay_sin_proveedor': ([('where c.location_id = p_local and c.emisor_cedula = v_k);', 'where c.location_id = p_local);')], {'l6c'}),
    # ronda 8: el segundo paso tiene que mirar solo las líneas de esos comprobantes
    'v_hay_todas_las_lineas': ([('                              from public.fe_lineas x where x.comprobante_id = any (v_cids));',
                                 '                              from public.fe_lineas x);')], {'l6b'}),
    'v_lote_sin_factor': ([("      if v_factor is null or not (v_factor > 0 and v_factor <= 100000) then\n        raise exception 'El factor", "      if false then\n        raise exception 'El factor")], {'l5b'}),
    'v_deshacer_sin_prod_inactivo_check': ([("      if v_act is not true then\n        v_toc := v_toc || jsonb_build_array(jsonb_build_object('i', it -> 'i', 'linea', it -> 'linea', 'motivo', 'articulo_inactivo'));", "      if false then\n        v_toc := v_toc || jsonb_build_array(jsonb_build_object('i', it -> 'i', 'linea', it -> 'linea', 'motivo', 'articulo_inactivo'));")], {'l29'}),
    'v_deshacer_owner_otro_lote_no': ([("  if v_rol not in ('owner', 'contador') and g.por is distinct from v_uid then", '  if g.por is distinct from v_uid then')], {'l29'}),
    # ── guarda ──
    'sin_guarda_reasignar': ([("    raise exception '229: public.inv_producto_reasignar no es la de la 228 (md5 distinto; la 229 va DESPUÉS de la 228, #462): se para sin tocar nada';", "    null;")],
                             {'93'}),
    'sin_guarda_resolver': ([("    raise exception '229: public.inv_linea_resolver no es la de la 208 (md5 distinto; su lógica y su candado se replican): se para sin tocar nada';",
                              "    null;")], {'94'}),
    'sin_guarda_crear9': ([("    raise exception '229: public.inv_producto_crear de 9 argumentos no es la de la 222 (md5 distinto): se para sin tocar nada';", "    null;")], {'97'}),
    'sin_guarda_sync_candado': ([("    raise exception '229: public.inv_compras_sincronizar ya no toma el candado inv-sync: (o cambió su firma): se para sin tocar nada';", "    null;")], {'98b'}),
    # la guarda vuelve a fijar UNA versión de sincronizar (como el md5 de la 218): cualquier otra, aunque tome inv-sync:, frena.
    # (Con el md5 literal de la 218 no corre ni la batería sobre la 226: por eso se simula fijando la versión viva.)
    'guarda_sync_fija_version': ([("         and position('hashtextextended(''inv-sync:''' in p.prosrc) > 0) <> 1\n",
                                   "         and position('hashtextextended(''inv-sync:''' in p.prosrc) > 0 and position('otra versión' in p.prosrc) = 0) <> 1\n")],
                                 {'98a'}),
    'sin_guarda_existe': ([("    raise exception '229: alguna función de la 229 ya existe (¿corrió dos veces?): se para sin tocar nada';", "    null;")], {'90'}),
}

# P2: semilla ×3 de prod (la de la 224: 3600 FE, 16 140 líneas, 631 reglas). El lote es el PEOR caso: 20 líneas que YA
# tenían regla (~1 740 compras que se mueven, ×20 las de una línea; en «Por factura» las líneas son pendientes y no traen
# compras viejas). Lote y deshacer sincronizan UNA vez: metas = techo del rol (statement_timeout 8 s) y, el lote, no más de
# ×3 de UNA línea con inv_linea_resolver (hoy esas 20 líneas son 20 llamadas en fila, ~×20); el deshacer, ×2.
METAS = {
    'vista': {'max_ms': 500, 'contra': None},
    'editar': {'max_ms': 200, 'contra': None},
    'lote20': {'max_ms': 8000, 'contra': 'resolver_regla', 'max_x': 3.0},
    'deshacer20': {'max_ms': 8000, 'contra': 'resolver_regla', 'max_x': 2.0},
}


def migracion(mutar: str | None) -> str:
    mig = MIG.read_text()
    if mutar:
        for viejo, nuevo in MUTACIONES[mutar][0]:
            if mig.count(viejo) != 1:
                sys.exit(f'mutación {mutar}: el texto calza {mig.count(viejo)} veces:\n{viejo}')
            mig = mig.replace(viejo, nuevo)
    return mig


def rollback_texto(ruta: Path, tag: str) -> str:
    rb = ruta.read_text()
    rb = re.sub(r'^begin;\n', '', rb, flags=re.M)
    rb = re.sub(r'^commit;\n', '', rb, flags=re.M)
    assert f'${tag}$' not in rb
    return f'${tag}$' + rb + f'${tag}$'


def preludio() -> str:
    return PRELUDIO.read_text() + '\n' + PRELUDIO_211.read_text()


# Bloques (ronda 2, PASE §8): la Management API y el conector aceptan ~100 KB por llamada. La migración y la vuelta atrás van
# UNA vez, como texto en una tabla temporal (_txt229), y se ejecutan desde ahí; la batería se parte en dos bloques
# independientes (cada uno con el mismo escenario): 1 = E (editar) y L (lote y deshacer) · 2 = F (fusionar) y 90+ (guardas).
BLOQUES = (1, 2)
MAX_BLOQUE = 95_000   # tope propio (la API acepta ~100 KB): margen para el SQL de la llamada


# con la 228 adentro (≈ 71 KB de las dos migraciones) no entran en 2: E · L en 4 partes (1b, 1c; 1d = l29–l31 y 1e = Grok 351
# arrancan del escenario: no dependen de lo anterior de L) · F · guardas 90–94 · 95–99 · 98 (las guardas, sin escenario:
# no lo usan y con la vuelta atrás adentro no entra)
BLOQUES_CON228 = ('1a', '1b', '1c', '1d', '1e', '2a', '2b', '2b2', '2c')
SIN_ESCENARIO = ('2b', '2b2', '2c')


def podar_utilidades(cabecera: str, resto: str, sin_escenario: bool = False) -> str:
    """Solo en bloques: saca de las utilidades las funciones pg_temp que el bloque no usa (ni directa ni indirectamente).
    No cambia ningún caso: una función que faltara haría fallar el bloque con un error, nunca lo pondría en verde."""
    i, j = cabecera.index('-- ── utilidades'), cabecera.index('-- ── escenario')
    if sin_escenario:
        cabecera = cabecera[:j]
    trozos = re.split(r'(?m)^(?=create |-- )', cabecera[i:j])
    nombre = lambda t: (re.match(r'create function pg_temp\.(\w+)\(', t) or [None, None])[1]
    usadas = set(re.findall(r'pg_temp\.(\w+)\(', cabecera[:i] + cabecera[j:] + resto))
    while True:
        nuevas = {n for t in trozos if (nm := nombre(t)) in usadas for n in re.findall(r'pg_temp\.(\w+)\(', t)} - usadas
        if not nuevas:
            break
        usadas |= nuevas
    return cabecera[:i] + ''.join(t for t in trozos if nombre(t) is None or nombre(t) in usadas) + cabecera[j:]


def con228() -> str:
    """Staging todavía SIN la 228 (#462): se aplica adentro de la misma transacción descartada, solo si falta."""
    m = compactar(MIG228.read_text())
    assert '$mig228$' not in m
    return ("do $con228$ begin if position('no hay nada que pasar' in (select prosrc from pg_proc where proname = 'inv_producto_reasignar')) = 0 "
            "then execute $mig228$" + m + "$mig228$; end if; end $con228$;\n")


def armar(local: bool, mutar: str | None = None, bloque: int | str | None = None, con_228: bool = False) -> str:
    s = BATERIA.read_text()
    mig = migracion(mutar)
    assert '$mig229$' not in mig
    s = s.replace('-- @@preludio@@', (preludio() if local else '-- (sin preludio: staging)') + ('\n' + con228() if con_228 else ''))
    rb = rollback_texto(ROLLBACK, 'rb229t')
    if bloque in ('1a', '1b', '1c', '1d', '1e', '2a', 1):
        rb = "''"   # la vuelta atrás solo la usan los casos 90+ (bloque 2)
    if bloque is not None:
        # sin comentarios ni sangría FUERA de los cuerpos (sql_compacto respeta los $…$: las huellas md5 no cambian)
        mig = compactar(mig)
        rb = '$rb229t$' + compactar(rb[len('$rb229t$'):-len('$rb229t$')]) + '$rb229t$'
    s = s.replace('-- @@229_textos@@', 'create temp table _txt229 on commit drop as select $mig229$' + mig + '$mig229$::text as mig, '
                  + rb + '::text as rb;')
    if bloque is not None:
        i1, i1b, i1c, i1c2, i1d = (s.index('-- @@b1@@'), s.index('-- @@b1b@@'), s.index('-- @@b1c@@'), s.index('-- @@b1c2@@'),
                                   s.index('-- @@b1d@@'))
        i2, i2b, i2b2, i2c = s.index('-- @@b2@@'), s.index('-- @@b2b@@'), s.index('-- @@b2b2@@'), s.index('-- @@b2c@@')
        fin = s.index("\nselect n, case when ok")
        # 1c (segunda mitad de L) arranca del lote ya aceptado: repite, sin casos, las 4 tablas que arma la primera mitad
        prep = ''.join(s[k:s.index('\n', s.index(';', k)) + 1] for k in (s.index('create temp table _l1i '), s.index('create temp table _hl '),
                                                            s.index('create temp table _l8 '), s.index('create temp table _g1 ')))
        parte = {1: s[i1:i2], '1a': s[i1:i1b], '1b': s[i1b:i1c], '1c': prep + s[i1c:i1c2], '1d': s[i1c2:i1d], '1e': s[i1d:i2],
                 2: s[i2:fin],
                 '2a': s[i2:i2b], '2b': s[i2b:i2b2], '2b2': s[i2b2:i2c], '2c': s[i2c:fin]}[bloque]
        s = podar_utilidades(s[:i1], parte + s[fin:], bloque in SIN_ESCENARIO) + parte + s[fin:]
        s = compactar(s)
    assert not re.search(r'@@(preludio|229\w*)@@', s)
    return s


def armar_contrato(local: bool, previas: list[Path] | None = None) -> str:
    """Contrato de igualdad (§3.3 regla 1): la batería ENTERA de la 224 con la 228 y la 229 aplicadas encima (gancho en null).
    previas: migraciones de otros PRs que van entre la 224 y la 228 en orden de archivo (225, 226), con --previas."""
    s = BATERIA224.read_text()
    m224, m228, m229 = MIG224.read_text(), MIG228.read_text(), MIG.read_text()
    medio = ''.join(x.read_text() + '\n' for x in (previas or []))
    s = s.replace('-- @@preludio@@', preludio() if local else '-- (sin preludio: staging)')
    s = s.replace('-- @@224@@', m224 + '\n' + medio + m228 + '\n' + m229)
    s = s.replace('@@224_texto@@', '$mig224$' + m224 + '$mig224$')
    s = s.replace('@@224_rollback_texto@@', rollback_texto(ROLLBACK224, 'rb224t'))
    return s


def armar_contrato228(local: bool) -> str:
    """La batería de la 228 (#462) con la 229 encima: se aplica justo después de la 228 y se deshace (229_rollback) antes de
    los casos 90+ de la 228 (guarda y vuelta atrás de la 228, que miden los cuerpos de la 228 sin nada encima)."""
    spec = importlib.util.spec_from_file_location('p228', RAIZ / 'scripts/sql/228_pruebas.py')
    p228 = importlib.util.module_from_spec(spec)
    assert spec.loader
    spec.loader.exec_module(p228)
    s = p228.armar(local)
    ancla = 'create temp table _md5_228 on commit drop as select pg_temp.md5s() as m;\n'
    guardas = '-- ── 90–95 · guarda, vuelta atrás y reaplicar'
    assert s.count(ancla) == 1 and s.count(guardas) == 1
    rb = ROLLBACK.read_text().replace('begin;\n', '', 1).replace('commit;\n', '')
    s = s.replace(ancla, ancla + 'do $c229$ begin execute $mig229$' + MIG.read_text() + '$mig229$; end $c229$;\n')
    s = s.replace(guardas, 'do $c229rb$ begin execute $rb229t$' + rb + '$rb229t$; end $c229rb$;\n' + guardas)
    return s


# En staging no hay psql: la cola de la batería se cambia por un ERROR con el resultado en JSON (la transacción nunca
# llega a commit: el error la aborta) y se lee del cuerpo de la respuesta.
_COLA = re.compile(r"\nselect n, case when ok[\s\S]*\nrollback;\n?$")
_FIN = ("\ndo $fin229$ begin raise exception '229-RESULTADO %', (select jsonb_build_object('total', count(*), 'ok', count(*) filter (where ok),"
        " 'fallan', coalesce(jsonb_agg(split_part(caso, ' ', 1)) filter (where ok is not true), '[]'::jsonb)) from _r229)::text; end $fin229$;\n")


def para_staging(sql: str) -> str:
    out, n = _COLA.subn(lambda _: _FIN, sql)
    assert n == 1, 'no encontré la cola de la batería'
    return out


def api_staging(sql: str) -> tuple[int, str]:
    """Management API sobre el ref FIJO de staging. Token: SUPABASE_ACCESS_TOKEN o el proxy de la sesión (nunca se imprime)."""
    req = urllib.request.Request(f'https://api.supabase.com/v1/projects/{REF_STAGING}/database/query', method='POST',
                                 data=json.dumps({'query': sql}).encode(),
                                 headers={'Authorization': f"Bearer {os.environ.get('SUPABASE_ACCESS_TOKEN', 'x')}",
                                          'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(req, timeout=300) as r:
            return r.status, r.read().decode()
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode()


def correr_staging_bloques(local: bool, mutar: str | None, con_228: bool = False) -> tuple[dict[str, bool], str]:
    """Una llamada por bloque (cada una < MAX_BLOQUE); junta los resultados."""
    res: dict[str, bool] = {}
    salidas = []
    for b in (BLOQUES_CON228 if con_228 else BLOQUES):
        sql = armar(local, mutar, b, con_228)
        assert len(para_staging(sql).encode()) < MAX_BLOQUE, f'bloque {b}: {len(para_staging(sql).encode())} bytes'
        r, t = correr_staging(sql)
        if not r:
            return {}, t
        res.update({f'b{b}{k}' if k.startswith('caso') else k: v for k, v in r.items()})
        salidas.append(f'bloque {b}: {t}')
    return res, '\n'.join(salidas)


def correr_staging(sql: str) -> tuple[dict[str, bool], str]:
    _, txt = api_staging(para_staging(sql))
    m = re.search(r'229-RESULTADO (\{.*?\})(?:"|\\n|$)', txt.replace('\\"', '"'))
    if not m:
        return {}, txt[:1500]
    r = json.loads(m.group(1))
    res = {f'caso{i}': True for i in range(r['ok'])}
    for c in r['fallan']:
        res[c] = False
    return res, json.dumps(r, ensure_ascii=False)


def correr(conn: str, sql: str) -> tuple[dict[str, bool], str]:
    if 'yiczgdti' in conn:
        sys.exit('229_pruebas: nunca contra PROD')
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
# P2 en tres pedazos (ronda 7): la semilla, las compras de la semilla (sincronizar) y las rondas. --medir (local) los corre
# juntos en UNA transacción, como siempre. En STAGING cada llamada tiene statement_timeout de 2 min: --staging-sembrar
# guarda la semilla (COMMIT, ids reservados), --staging-medir mide UNA ronda por llamada (aplica la 229 y termina en ERROR:
# no deja nada) y --staging-limpiar borra exactamente lo sembrado.
MEDIR_DECL = r"""
declare
  v_owner uuid := '00000000-0000-4000-8229-00000000aa01';
  v_cuenta text;
  v_semilla jsonb;
  v_org uuid;
  v_dst uuid;
  v_regla record;
  v_items jsonb;
  v_id uuid;
  v_res jsonb := '[]';
  t0 timestamptz;
  o  jsonb;
  x  jsonb;
begin
"""
MEDIR_SEMILLA = r"""  insert into public.locations (id, name, is_active) values ('prueba-229m', 'Local de prueba 229 medir', false) on conflict (id) do nothing;
  insert into auth.users (id, raw_user_meta_data) values (v_owner, '{"full_name":"Ficticio 229 medir"}');
  update public.profiles set role = 'owner', is_active = true where id = v_owner;
  select c.id into v_cuenta from public.pl_cuentas c where c.activo order by c.orden limit 1;
  insert into public.inv_productos (location_id, nombre, unidad, area, categoria, cuenta_pl, creado_por, creado_rol)
  select 'prueba-229m', 'Producto ficticio 229-' || lpad(n::text, 4, '0'), 'ud', 'cocina', 'alimentos', v_cuenta, v_owner, 'owner'
    from generate_series(1, 1221) n;
  create temp table _c229m on commit drop as
  select n, case when n <= 1740 then 1 else 2 + n % 59 end as em,
         'Z229' || lpad(n::text, 46, '0') as clave,
         timestamptz '2025-02-01 10:00:00-06' + n * interval '3 hours' as fecha
    from generate_series(1, 3600) n;
  insert into public.fe_comprobantes (location_id, clave, tipo, moneda, tipo_cambio, xml_path, xml_sha256, estado_parseo, fuente,
                                      emisor_cedula, emisor_nombre, fecha_emision)
  select 'prueba-229m', c.clave, 'factura', 'CRC', 1, 'prueba-229m/' || c.clave || '.xml', md5(c.clave) || md5(c.clave || 'b'), 'ok',
         'prueba-229m', '31010002' || lpad(c.em::text, 4, '0'), 'Proveedor ficticio 229-' || c.em, c.fecha
    from _c229m c;
  insert into public.fe_lineas (comprobante_id, numero_linea, codigo_comercial, cabys, detalle, cantidad, unidad, unidad_comercial,
                                subtotal, monto_total, impuesto_neto)
  select f.id, k, case when c.em = 1 then 'P' || lpad(((c.n * 7 + k) % 100)::text, 2, '0') else 'X' || lpad(((c.n + k) % 9)::text, 2, '0') end,
         '2300000000000', 'Artículo ficticio ' || k, (1 + (c.n + k) % 4)::numeric, 'Unid', 'Unid',
         (1 + (c.n + k) % 4) * (1000 + ((c.n * 7 + k) % 100) * 10), null, 0
    from _c229m c join public.fe_comprobantes f on f.clave = c.clave
    cross join generate_series(1, case when c.em = 1 then 5 else 4 end) k;
  insert into public.inv_linea_producto (location_id, proveedor, llave, codigo_comercial, cabys, detalle_norm, unidad, producto_id, factor,
                                         creado_por, creado_rol)
  select 'prueba-229m', r.prov, public._inv_llave(r.cod, '2300000000000', 'x', 'unid'), r.cod, '2300000000000', null, 'unid',
         (select p.id from public.inv_productos p where p.location_id = 'prueba-229m' and p.nombre = 'Producto ficticio 229-' || lpad(r.prod::text, 4, '0')),
         1, v_owner, 'owner'
    from (select '310100020001' as prov, 'P' || lpad(g::text, 2, '0') as cod, case when g < 6 then 1 else 1 + g end as prod
            from generate_series(0, 99) g
          union all
          select '31010002' || lpad(e::text, 4, '0'), 'X' || lpad(g::text, 2, '0'), 101 + ((e * 9 + g) % 1100)
            from generate_series(2, 60) e cross join generate_series(0, 8) g) r;
  analyze public.fe_comprobantes; analyze public.fe_lineas; analyze public.inv_linea_producto;
"""
MEDIR_CORTE = "  update public.fe_ajustes set corte_historico = timestamptz '2025-01-01 00:00:00-06';\n"
MEDIR_MOVS = r"""  perform set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  x := public.inv_compras_sincronizar('prueba-229m');
  analyze public.inv_movimientos;
"""
MEDIR_RONDAS = r"""  select p.id into v_org from public.inv_productos p where p.location_id = 'prueba-229m' and p.nombre = 'Producto ficticio 229-0001';
  select p.id into v_dst from public.inv_productos p where p.location_id = 'prueba-229m' and p.nombre = 'Producto ficticio 229-1221';
  select r.proveedor, r.codigo_comercial into v_regla from public.inv_linea_producto r
   where r.location_id = 'prueba-229m' and r.vigente and r.producto_id = v_org order by r.codigo_comercial limit 1;
  -- el lote: 20 líneas del emisor grande que YA tienen regla (P06..P25) → a v_dst (cada una con la foto de sus compras)
  select jsonb_agg(jsonb_build_object('linea', g, 'proveedor', '310100020001', 'codigo', 'P' || lpad(g::text, 2, '0'),
                                      'cabys', '2300000000000', 'detalle', 'x', 'unidad', 'Unid', 'destino', 'producto',
                                      'producto_id', v_dst, 'factor', 2) order by g)
    into v_items from generate_series(6, 25) g;
  v_semilla := jsonb_build_object('fe', (select count(*) from public.fe_comprobantes where fuente = 'prueba-229m'),
    'lineas', (select count(*) from public.fe_lineas l join public.fe_comprobantes c on c.id = l.comprobante_id where c.fuente = 'prueba-229m'),
    'reglas', (select count(*) from public.inv_linea_producto where location_id = 'prueba-229m' and vigente),
    'movimientos', (select count(*) from public.inv_movimientos where location_id = 'prueba-229m'),
    'lote_lineas', jsonb_array_length(v_items),
    'lote_compras', (select count(*) from public.inv_movimientos m join public.inv_linea_producto r on r.id = m.regla_id
                      where r.vigente and r.proveedor = '310100020001' and r.codigo_comercial between 'P06' and 'P25' and m.estado <> 'reemplazado'));
  for i in 1..@@rondas@@ loop
    o := '{}';
    begin
      t0 := clock_timestamp(); x := public.inv_compras_sincronizar('prueba-229m');
      o := o || jsonb_build_object('sync_nada', round((extract(epoch from clock_timestamp() - t0) * 1000)::numeric, 1));
      t0 := clock_timestamp();
      x := public.inv_linea_resolver('prueba-229m', v_regla.proveedor, v_regla.codigo_comercial, '2300000000000', 'x', 'Unid', 'producto',
                                     v_dst, 1, null);
      o := o || jsonb_build_object('resolver_regla', round((extract(epoch from clock_timestamp() - t0) * 1000)::numeric, 1));
      raise exception using errcode = 'P0229', message = o::text;
    exception when sqlstate 'P0229' then o := sqlerrm::jsonb;
    end;
    begin
      t0 := clock_timestamp(); x := public.inv_producto_reasignar(v_org, v_dst, false, null, false);
      o := o || jsonb_build_object('vista', round((extract(epoch from clock_timestamp() - t0) * 1000)::numeric, 1));
      t0 := clock_timestamp(); x := public.inv_producto_editar(v_org, 'Producto ficticio 229 renombrado', 'barra', null, false, 'medición');
      o := o || jsonb_build_object('editar', round((extract(epoch from clock_timestamp() - t0) * 1000)::numeric, 1));
      t0 := clock_timestamp(); x := public.inv_lote_aceptar('prueba-229m', v_items, gen_random_uuid());
      o := o || jsonb_build_object('lote20', round((extract(epoch from clock_timestamp() - t0) * 1000)::numeric, 1),
                                   'hechas', (x ->> 'hechas')::int, 'compras_lote', (x ->> 'movimientos')::int);
      v_id := (x ->> 'id')::uuid;
      t0 := clock_timestamp(); x := public.inv_lote_deshacer(v_id, 'medición');
      o := o || jsonb_build_object('deshacer20', round((extract(epoch from clock_timestamp() - t0) * 1000)::numeric, 1),
                                   'deshechas', (x ->> 'deshechas')::int);
      raise exception using errcode = 'P0229', message = o::text;
    exception when sqlstate 'P0229' then o := sqlerrm::jsonb;
    end;
    v_res := v_res || jsonb_build_array(o);
  end loop;
  raise exception '%', jsonb_build_object('semilla', v_semilla,
    'md5_229', (select jsonb_object_agg(p.proname, md5(regexp_replace(p.prosrc, '\s', '', 'g'))) from pg_proc p
                 where p.proname in ('inv_producto_reasignar', 'inv_lote_aceptar', 'inv_lote_deshacer', 'inv_producto_editar',
                                     '_inv_freno_baja_articulo')),
    'mediana_ms', (select jsonb_object_agg(k, (select percentile_disc(0.5) within group (order by (e ->> k)::numeric) from jsonb_array_elements(v_res) e))
                   from unnest(array['sync_nada', 'resolver_regla', 'vista', 'editar', 'lote20', 'deshacer20']) k),
    'rondas', v_res)::text;
end
$med229$;
"""
MEDIR = ('do $med229$\n' + MEDIR_DECL + MEDIR_CORTE + MEDIR_SEMILLA + MEDIR_MOVS + MEDIR_RONDAS).replace('@@rondas@@', '5')


def medir(local: bool = False, con_228: bool = False) -> str:
    pre = 'begin;\n' + (preludio() + '\n' if local else '') + (con228() if con_228 else '') + compactar(MIG.read_text()) + '\n'
    return pre + compactar(MEDIR) + '\nrollback;\n'


OWNER_P2 = '00000000-0000-4000-8229-00000000aa01'   # reservado (P2): usuario ficticio de la semilla
LOC_P2 = 'prueba-229m'                               # reservado (P2): local y «fuente» de las FE de la semilla


def _ledger_ok() -> str:
    """Freno común de los 3 pasos de staging: ledger 228 y la 229 SIN aplicar (si no, no se toca nada)."""
    return ("do $l229$ begin\n"
            "  if to_regclass('supabase_migrations.schema_migrations') is not null\n"
            "     and (select max(version) from supabase_migrations.schema_migrations) is distinct from '228' then\n"
            "    raise exception '229-P2: el ledger no es 228: no se toca nada';\n  end if;\n"
            "  if to_regprocedure('public.inv_lote_aceptar(text,jsonb,uuid)') is not null then\n"
            "    raise exception '229-P2: la 229 ya está aplicada: no se toca nada';\n  end if;\nend $l229$;\n")


def sembrar() -> str:
    """Paso 1 (COMMIT): la semilla ×3 de la P2 (FE, líneas, artículos, reglas, usuario y local ficticios, ids reservados). Sin
    compras (inv_movimientos solo inserta: no se podrían borrar); esas las arma cada medición adentro de su transacción."""
    return ('begin;\n' + _ledger_ok()
            + f"do $s229$ begin if exists (select 1 from public.locations where id = '{LOC_P2}') "
              f"or exists (select 1 from auth.users where id = '{OWNER_P2}') then "
              "raise exception '229-P2: ya hay una semilla (corré --staging-limpiar primero)'; end if; end $s229$;\n"
            + 'do $sem229$\n' + MEDIR_DECL + MEDIR_SEMILLA + '  analyze public.inv_productos;\nend\n$sem229$;\ncommit;\n'
            + f"select jsonb_build_object('sembrado', (select count(*) from public.fe_comprobantes where fuente = '{LOC_P2}') = 3600, 'fe', (select count(*) from public.fe_comprobantes where fuente = '{LOC_P2}'),"
              f" 'lineas', (select count(*) from public.fe_lineas l join public.fe_comprobantes c on c.id = l.comprobante_id where c.fuente = '{LOC_P2}'),"
              f" 'productos', (select count(*) from public.inv_productos where location_id = '{LOC_P2}'),"
              f" 'reglas', (select count(*) from public.inv_linea_producto where location_id = '{LOC_P2}'))::text as r;\n")


def medir_corrida(local: bool = False, rondas: int = 1) -> str:
    """Paso 2: UNA llamada por corrida. Aplica la 229, arma las compras de la semilla (sincronizar) y mide `rondas` rondas;
    termina en ERROR con el JSON (la transacción no llega a commit: no queda la 229 ni nada de lo que hizo)."""
    falta = (f"  if not exists (select 1 from public.inv_productos where location_id = '{LOC_P2}') then\n"
             "    raise exception '229-P2: falta la semilla (corré --staging-sembrar)';\n  end if;\n")
    return ('begin;\n' + (preludio() + '\n' if local else '') + _ledger_ok() + compactar(MIG.read_text()) + '\n'
            + 'do $med229$\n' + MEDIR_DECL + falta + MEDIR_CORTE + MEDIR_MOVS + MEDIR_RONDAS.replace('@@rondas@@', str(rondas))
            + '\nrollback;\n')


def limpiar() -> str:
    """Paso 3 (COMMIT): borra EXACTAMENTE lo sembrado (por los ids y el prefijo reservados), verifica 0 restos, ledger 228 y la
    229 sin aplicar. Si algo apunta a la semilla (p. ej. una compra que alguien sincronizó con ese local), frena sin tocar nada."""
    return ('begin;\n' + _ledger_ok()
            + f"""do $lim229$
declare v_n int;
begin
  select count(*) into v_n from public.inv_movimientos where location_id = '{LOC_P2}';
  if v_n > 0 then
    raise exception '229-P2: hay % compras del local de prueba (inv_movimientos solo inserta): no se borra nada; avisá', v_n;
  end if;
  delete from public.fe_lineas l using public.fe_comprobantes c
   where l.comprobante_id = c.id and c.fuente = '{LOC_P2}' and c.location_id = '{LOC_P2}';
  delete from public.fe_comprobantes where fuente = '{LOC_P2}' and location_id = '{LOC_P2}' and clave like 'Z229%';
  delete from public.inv_linea_producto where location_id = '{LOC_P2}';
  delete from public.inv_productos where location_id = '{LOC_P2}';
  delete from public.profiles where id = '{OWNER_P2}';
  delete from auth.users where id = '{OWNER_P2}';
  delete from public.locations where id = '{LOC_P2}';
  if exists (select 1 from public.fe_comprobantes where fuente = '{LOC_P2}' or location_id = '{LOC_P2}')
     or exists (select 1 from public.inv_productos where location_id = '{LOC_P2}')
     or exists (select 1 from public.inv_linea_producto where location_id = '{LOC_P2}')
     or exists (select 1 from auth.users where id = '{OWNER_P2}')
     or exists (select 1 from public.locations where id = '{LOC_P2}') then
    raise exception '229-P2: quedaron restos de la semilla: no se borra nada';
  end if;
end
$lim229$;
commit;
select jsonb_build_object('limpio', (select count(*) from public.locations where id = '{LOC_P2}') = 0
                                   and (select count(*) from public.inv_productos where location_id = '{LOC_P2}') = 0
                                   and (select count(*) from public.fe_comprobantes where fuente = '{LOC_P2}') = 0
                                   and to_regprocedure('public.inv_lote_aceptar(text,jsonb,uuid)') is null,
  'restos', (select count(*) from public.fe_comprobantes where fuente = '{LOC_P2}' or location_id = '{LOC_P2}')
          + (select count(*) from public.inv_productos where location_id = '{LOC_P2}')
          + (select count(*) from public.inv_linea_producto where location_id = '{LOC_P2}')
          + (select count(*) from public.locations where id = '{LOC_P2}')
          + (select count(*) from auth.users where id = '{OWNER_P2}'),
  'ledger', case when to_regclass('supabase_migrations.schema_migrations') is not null
                 then (select max(version) from supabase_migrations.schema_migrations) end,
  'la_229', to_regprocedure('public.inv_lote_aceptar(text,jsonb,uuid)') is not null)::text as r;
""")


def json_del_error(txt: str) -> dict | None:
    """El JSON que viene en el ERROR de la API (Postgres reordena las claves del jsonb: no se busca por la primera)."""
    t = txt.replace('\\"', '"')
    i = t.find('{"', t.find('P0001') if 'P0001' in t else 0)
    while i != -1:
        try:
            return json.JSONDecoder().raw_decode(t, i)[0]
        except json.JSONDecodeError:
            i = t.find('{"', i + 1)
    return None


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
    if conn and 'yiczgdti' in conn:
        sys.exit('229_pruebas: nunca contra PROD')
    if '--lista' in a:
        for k, (_, caen) in MUTACIONES.items():
            print(f'{k}: caen {", ".join(sorted(caen))}')
        print('METAS (P2): ' + json.dumps(METAS, ensure_ascii=False))
        sys.exit(0)
    if '--contrato228' in a:
        if not conn:
            sys.exit('--contrato228 necesita --psql (base local CON la 224 y SIN la 228 ni la 229: HASTA=224)')
        r = subprocess.run(['psql', conn, '-X', '-q', '-At', '-F', '\t', '-v', 'ON_ERROR_STOP=1'], input=armar_contrato228(local),
                           text=True, capture_output=True)
        print(r.stdout + r.stderr)
        sys.exit(0 if 'TODO OK' in r.stdout else 1)
    if '--contrato' in a:
        if not conn:
            sys.exit('--contrato necesita --psql (base local SIN la 224: HASTA=222)')
        prev = [Path(x) for x in a[a.index('--previas') + 1].split(',')] if '--previas' in a else None
        r = subprocess.run(['psql', conn, '-X', '-q', '-At', '-F', '\t', '-v', 'ON_ERROR_STOP=1'], input=armar_contrato(local, prev),
                           text=True, capture_output=True)
        print(r.stdout + r.stderr)
        sys.exit(0 if 'TODO OK' in r.stdout else 1)
    rondas = int(a[a.index('--rondas') + 1]) if '--rondas' in a else 1
    for paso, armar_paso in (('sembrar', sembrar), ('limpiar', limpiar)):
        if f'--staging-{paso}' in a or f'--{paso}' in a:
            if f'--staging-{paso}' in a:
                cod, txt = api_staging(armar_paso())
            elif conn:
                r = subprocess.run(['psql', conn, '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1'], input=armar_paso(), text=True,
                                   capture_output=True)
                cod, txt = (200 if r.returncode == 0 else 400), r.stdout + r.stderr
            else:
                print(armar_paso())
                sys.exit(0)
            print(txt.strip()[-1500:])
            sys.exit(0 if cod in (200, 201) and ('"sembrado": true' in txt or '"limpio": true' in txt) else 1)
    if '--staging-medir' in a or '--medir-corrida' in a:
        if '--staging-medir' in a:
            _, txt = api_staging(medir_corrida(False, rondas))
        else:
            if not conn:
                print(medir_corrida(local, rondas))
                sys.exit(0)
            r = subprocess.run(['psql', conn, '-X', '-q'], input=medir_corrida(local, rondas), text=True, capture_output=True)
            m = re.search(r'ERROR:\s+(\{.*\})', r.stderr)
            txt = m.group(1) if m else r.stderr + r.stdout
        res = json_del_error(txt)
        if res is None:
            sys.exit(txt[:1500])
        print(json.dumps(res, indent=1, ensure_ascii=False))
        lineas = contra_metas(res)
        print('\n'.join(lineas))
        sys.exit(1 if any(x.startswith('✗') for x in lineas) else 0)
    if '--medir' in a:
        sql = medir(local, '--con228' in a)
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
        bl = int(a[a.index('--bloque') + 1]) if '--bloque' in a else None
        print(armar(local, None if mutar == 'todas' else mutar, bl))
        sys.exit(0)
    staging = '--staging' in a
    if not conn and not staging:
        sys.exit(__doc__)
    bloques = '--bloques' in a or staging   # en staging, siempre por bloques; local, entera (o por bloques con --bloques)
    c228 = '--con228' in a   # base SIN la 228 (#462): se aplica adentro de la transacción y se usan 3 bloques

    def ejecutar(mut: str | None) -> tuple[dict[str, bool], str]:
        if staging:
            return correr_staging_bloques(local, mut, c228)
        if not bloques:
            return correr(conn, armar(local, mut, None, c228))
        res: dict[str, bool] = {}
        salida = ''
        for b in (BLOQUES_CON228 if c228 else BLOQUES):
            sql = armar(local, mut, b, c228)
            n = len(para_staging(armar(False, mut, b, c228)).encode())   # lo que viajaría a staging (sin el preludio local)
            assert n < MAX_BLOQUE, f'bloque {b}: {n} bytes'
            r, t = correr(conn, sql)
            if not r:
                return {}, t
            res.update(r)
            salida += t
        return res, salida
    if mutar is None:
        res, salida = ejecutar(None)
        print(salida)
        sys.exit(0 if res and all(res.values()) else 1)
    nombres = list(MUTACIONES) if mutar == 'todas' else [mutar]
    malas = 0
    for nombre in nombres:
        res, salida = ejecutar(nombre)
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
