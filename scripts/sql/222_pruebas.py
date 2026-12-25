#!/usr/bin/env python3
"""
Arma y corre scripts/sql/222_pruebas.sql (contenido por unidad, mig 222 = la «219» de SPEC-contenido-por-unidad §5) y la
medición con volumen de prod ×3 (P2, R39). Todo termina en ROLLBACK (o en un ERROR con el resumen: no deja nada).

  python3 scripts/sql/222_pruebas.py --armar [--local] [--mutar X]               # imprime la batería armada (psql)
  python3 scripts/sql/222_pruebas.py --psql "<conexión>" [--local] [--mutar todas | X]   # corre y dice si muerde
  python3 scripts/sql/222_pruebas.py --lista                                      # mutaciones y casos que tienen que caer
  python3 scripts/sql/222_pruebas.py --contrato-prod                              # contrato de inv_costos en PROD, SOLO
                                                                                  # LECTURA (antes de la firma): el cuerpo de
                                                                                  # la 222 como consulta suelta vs la viva
  python3 scripts/sql/222_pruebas.py --conector [--local]                         # UNA consulta para execute_sql (conector
                                                                                  # de Supabase, sin psql): la batería sana
                                                                                  # + TODAS las mutaciones; el resultado sale
                                                                                  # como ERROR JSON («todo_ok»)
  python3 scripts/sql/222_pruebas.py --medir [--local] [--psql "<conexión>"]     # P2: UN bloque DO (sirve para el conector);
                                                                                  # el resultado sale como ERROR JSON

--local: suma scripts/sql/207_preludio_local.sql y 211_preludio_local.sql (esquema REAL de staging/prod, R38) para un
  Postgres 16 armado con `HASTA=221 PGHOST=… PGPORT=… PGUSER=… bash scripts/sql/local_armar_base.sh <base>`.
Necesita la 218 (y la 208, 210) y NO la 222. No necesita la 220. Staging (ref hwiatgic…) o local. Nunca contra PROD (yiczgdti…).
"""
from __future__ import annotations
import hashlib, json, re, subprocess, sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from sql_compacto import compactar  # noqa: E402  (R37: respeta los cuerpos dollar-quoted)

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/222_inv_contenido_por_unidad.sql'
ROLLBACK = RAIZ / 'scripts/sql/222_rollback.sql'
PRELUDIO = RAIZ / 'scripts/sql/207_preludio_local.sql'
PRELUDIO_211 = RAIZ / 'scripts/sql/211_preludio_local.sql'
BATERIA = RAIZ / 'scripts/sql/222_pruebas.sql'

_CHK_MEDIDA = ("  add constraint inv_productos_contenido_medida_chk\n"
               "    check (coalesce(case when (public._inv_base_de_unidad(unidad)).base is not null\n"
               "                         then contenido_origen = 'medida' and unidad_base = (public._inv_base_de_unidad(unidad)).base\n"
               "                              and contenido_base = (public._inv_base_de_unidad(unidad)).contenido\n"
               "                         else contenido_origen is distinct from 'medida' end, false)),\n")
_RELLENO = "  from (select x.id, (public._inv_base_de_unidad(x.unidad)).* from public.inv_productos x) b\n"
_FIN_MEDIDA = ("  if exists (select 1 from public.inv_productos p\n"
               "              where (public._inv_base_de_unidad(p.unidad)).base is not null and p.contenido_origen is distinct from 'medida') then\n")
_MGR = "  if v_rol = 'manager' then\n    if v_p.contenido_origen is null then\n"
_UNDO = ("      if not (p_base is null and p_origen is null\n"
         "              and v_ult.por is not distinct from v_uid and v_ult.antes_origen is null\n"
         "              and v_ult.despues_base is not distinct from v_p.unidad_base and v_ult.despues_contenido is not distinct from v_p.contenido_base\n"
         "              and v_ult.despues_origen is not distinct from v_p.contenido_origen) then\n")
_PEND_LIN = "      join public.inv_linea_producto r on r.id = m.regla_id and r.vigente\n"
_PEND_EST = "     where m.origen = 'fe' and m.tipo = 'compra' and m.estado in ('vigente', 'a_confirmar') and m.fecha > v_hoy - 90\n"
_PEND_P = ("     where x.activo and x.contenido_origen is null\n"
           "       and (p_local is null or x.location_id = p_local) and x.location_id = any (v_locs)\n")
_COSTOS_222 = ("           || jsonb_build_object('unidad_base', f.unidad_base, 'contenido_base', f.contenido_base, -- 222\n"
               "                                 'costo_base', public._inv_costo_base(f.referencia, f.contenido_base)) -- 222\n")

# nombre → ([(dónde: 'mig' | 'rb', texto, reemplazo)], casos que tienen que caer). «00» = la migración rota no aplica (la
# restricción o el chequeo final la frena): la batería sigue con la sana. Toda mutación de un cuerpo hace caer además N3.
MUTACIONES: dict[str, tuple[list[tuple[str, str, str]], set[str]]] = {
    # ── restricciones de inv_productos
    'sin_par': ([('mig', "  add constraint inv_productos_contenido_par_chk\n    check (coalesce(case", "  add constraint inv_productos_contenido_par_chk\n    check (true or coalesce(case")], {'X1', 'X2', 'X3'}),
    'sin_medida_chk': ([('mig', _CHK_MEDIDA, "")], {'X4', 'X5', 'X6'}),
    'medida_sin_coalesce': ([('mig', "                         else contenido_origen is distinct from 'medida' end, false)),\n",
                              "                         else contenido_origen is distinct from 'medida' end, null)),\n")], {'X4'}),
    'sin_ud_uno': ([('mig', "  add constraint inv_productos_ud_uno_chk check (not (unidad = 'ud' and unidad_base = 'ud') or contenido_base = 1),\n", "")], {'X7'}),
    'sin_ud_entero': ([('mig', ",\n  add constraint inv_productos_ud_entero_chk check (unidad_base is distinct from 'ud' or contenido_base = trunc(contenido_base));\n", ";\n")], {'X8'}),
    'sin_base_lista': ([('mig', "check (unidad_base is null or unidad_base in ('g', 'ml', 'ud'))", "check (true)")], {'X9'}),
    'sin_rango': ([('mig', "check (contenido_base is null or (contenido_base > 0 and contenido_base <= 1000000))", "check (true)")], {'X10'}),
    'sin_origen_lista': ([('mig', "    check (contenido_origen is null or contenido_origen in ('medida', 'factura', 'nombre', 'habitual', 'manual', 'no_aplica')),\n",
                           "    check (true),\n")], {'X11'}),
    # ── relleno
    'relleno_sin_inactivos': ([('mig', _RELLENO, "  from (select x.id, (public._inv_base_de_unidad(x.unidad)).* from public.inv_productos x where x.activo) b\n")], {'00'}),
    'relleno_sin_inactivos_sin_frenos': ([('mig', _RELLENO, "  from (select x.id, (public._inv_base_de_unidad(x.unidad)).* from public.inv_productos x where x.activo) b\n"),
                                          ('mig', _CHK_MEDIDA, ""), ('mig', _FIN_MEDIDA, "  if false then\n")], {'R1'}),
    'base_galon_mal': ([('mig', "when 'galon' then 3785::numeric", "when 'galon' then 3785.41::numeric")], {'R1'}),
    # ── inv_producto_contenido (D6-bis)
    'mgr_sin_d6bis': ([('mig', _MGR, "  if false then\n    if v_p.contenido_origen is null then\n")],
                      {'M5b', 'M6', 'M7', 'M8', 'M9', 'M10', 'M12', 'M19', 'M20', 'M21'}),
    # ronda 2 (dueño): el manager SÍ usa los botones de sugerencia en un vacío
    'mgr_sin_habitual': ([('mig', "      if p_base is null or p_origen not in ('factura', 'nombre', 'habitual', 'manual') then\n",
                           "      if p_base is null or p_origen not in ('factura', 'nombre', 'manual') then\n")], {'M5'}),
    'mgr_no_aplica': ([('mig', "      if p_base is null or p_origen not in ('factura', 'nombre', 'habitual', 'manual') then\n",
                        "      if p_base is not null and p_origen not in ('factura', 'nombre', 'habitual', 'manual') then\n")], {'M6'}),
    # ronda 2 (dueño): solo artículos activos
    'contenido_inactivo': ([('mig', "  if not v_p.activo then\n    raise exception 'Artículo inactivo", "  if false then\n    raise exception 'Artículo inactivo")], {'M22'}),
    'mgr_undo_sin_por': ([('mig', "              and v_ult.por is not distinct from v_uid and v_ult.antes_origen is null\n",
                           "              and v_ult.antes_origen is null\n")], {'M10'}),
    'mgr_undo_sin_antes': ([('mig', "              and v_ult.por is not distinct from v_uid and v_ult.antes_origen is null\n",
                             "              and v_ult.por is not distinct from v_uid\n")], {'M19'}),
    'mgr_undo_sin_vivo': ([('mig', "              and v_ult.despues_base is not distinct from v_p.unidad_base and v_ult.despues_contenido is not distinct from v_p.contenido_base\n"
                                   "              and v_ult.despues_origen is not distinct from v_p.contenido_origen) then\n",
                            "              ) then\n")], {'M20'}),
    'mgr_undo_libre': ([('mig', _UNDO, "      if not (p_base is null and p_origen is null) then\n")], {'M8', 'M10', 'M12', 'M19', 'M20'}),
    'contenido_sin_medida': ([('mig', "  if (public._inv_base_de_unidad(v_p.unidad)).base is not null then\n    raise exception 'Artículo de medida: su base es fija y no se edita' using errcode = '22023';\n",
                               "  if false then\n    raise exception 'Artículo de medida: su base es fija y no se edita' using errcode = '22023';\n")], {'M16'}),
    'contenido_sin_local': ([('mig', "  if not public._fe_puede_local(v_p.location_id) then\n", "  if false then\n")], {'M13'}),
    'contenido_abierta_anon': ([('mig', "grant execute on function public.inv_producto_contenido(uuid, text, numeric, text, text) to authenticated;\n",
                                 "grant execute on function public.inv_producto_contenido(uuid, text, numeric, text, text) to authenticated, anon;\n")], {'G2'}),   # anon igual choca con el rol (M14): defensa en profundidad
    'contenido_sin_bitacora': ([('mig', "  values ('contenido', p_id, v_p.location_id, v_p.unidad_base, v_p.contenido_base, v_p.contenido_origen,\n"
                                        "          p_base, v_c, p_origen, nullif(btrim(coalesce(p_lectura, '')), ''), v_uid, v_rol);\n",
                                 "  select 'contenido', p_id, v_p.location_id, v_p.unidad_base, v_p.contenido_base, v_p.contenido_origen,\n"
                                 "          p_base, v_c, p_origen, null, v_uid, v_rol where false;\n")], {'M1', 'M2', 'M11'}),
    # ── costo por unidad base e inv_costos
    'costo_base_cero': ([('mig', "  select case when p_referencia > 0 and p_contenido > 0 then p_referencia / p_contenido end\n",
                          "  select case when p_referencia > 0 and p_contenido > 0 then p_referencia / p_contenido else 0 end\n")], {'K4', 'K6', 'K8', 'K9'}),
    'costo_base_sin_positivo': ([('mig', "  select case when p_referencia > 0 and p_contenido > 0 then p_referencia / p_contenido end\n",
                                  "  select case when p_referencia is not null and p_contenido is not null then p_referencia / p_contenido end\n")], {'K9'}),
    'costo_base_abierta': ([('mig', "revoke all on function public._inv_costo_base(numeric, numeric) from public, anon, authenticated;\n",
                             "grant execute on function public._inv_costo_base(numeric, numeric) to authenticated;\n")], {'G2'}),
    'costos_sin_claves': ([('mig', _COSTOS_222, "")], {'K1', 'K2', 'K3', 'K5', 'K7', 'N3'}),
    'costos_toca_viejo': ([('mig', "           'ultimo', f.ultimo, 'ultimo_fecha', f.ultimo_fecha, 'ultimo_proveedor', f.ultimo_proveedor,\n"
                                   "           'promedio_90', f.promedio, 'compras_90', coalesce(f.n, 0), 'cantidad_30d', coalesce(f.cantidad_30d, 0),\n"
                                   "           'referencia', f.referencia, 'fuente', f.fuente, 'sin_precio', f.referencia is null)\n           || jsonb_build_object(",
                            "           'ultimo', f.ultimo, 'ultimo_fecha', f.ultimo_fecha, 'ultimo_proveedor', null,\n"
                            "           'promedio_90', f.promedio, 'compras_90', coalesce(f.n, 0), 'cantidad_30d', coalesce(f.cantidad_30d, 0),\n"
                            "           'referencia', f.referencia, 'fuente', f.fuente, 'sin_precio', f.referencia is null)\n           || jsonb_build_object(")],
                          {'C1', 'C2', 'N3'}),
    # la consulta nueva deja afuera filas (los de medida): el contrato por fila tiene que caer
    'costos_filtra_medida': ([('mig', "      from p left join ult u on u.producto_id = p.id left join prom pr on pr.producto_id = p.id left join c30 on c30.producto_id = p.id\n  )\n  select jsonb_build_object('hoy', v_hoy, 'rol', v_rol, 'productos'",
                               "      from p left join ult u on u.producto_id = p.id left join prom pr on pr.producto_id = p.id left join c30 on c30.producto_id = p.id\n     where p.contenido_origen is distinct from 'medida'\n  )\n  select jsonb_build_object('hoy', v_hoy, 'rol', v_rol, 'productos'")],
                             {'C1', 'C2'}),
    # ── inv_contenido_pendientes
    'pend_sin_regla_vigente': ([('mig', _PEND_LIN, "      join public.inv_linea_producto r on r.id = m.regla_id\n")], {'L2'}),
    'pend_con_reemplazadas': ([('mig', _PEND_EST, "     where m.origen = 'fe' and m.tipo = 'compra' and m.fecha > v_hoy - 90\n")], {'L2'}),
    'pend_sin_a_confirmar': ([('mig', _PEND_EST, "     where m.origen = 'fe' and m.tipo = 'compra' and m.estado = 'vigente' and m.fecha > v_hoy - 90\n")], {'L2', 'L3'}),
    'pend_sin_90_dias': ([('mig', _PEND_EST, "     where m.origen = 'fe' and m.tipo = 'compra' and m.estado in ('vigente', 'a_confirmar')\n")], {'L2'}),
    'pend_con_completos': ([('mig', _PEND_P, "     where x.activo\n       and (p_local is null or x.location_id = p_local) and x.location_id = any (v_locs)\n")], {'L1'}),
    'pend_con_inactivos': ([('mig', _PEND_P, "     where x.contenido_origen is null\n       and (p_local is null or x.location_id = p_local) and x.location_id = any (v_locs)\n")], {'L1'}),
    'pend_sin_locales': ([('mig', _PEND_P, "     where x.activo and x.contenido_origen is null\n       and (p_local is null or x.location_id = p_local)\n")], {'L7'}),
    'pend_sin_orden_categoria': ([('mig', "             order by array_position(array['alimentos', 'bebidas_sin_alcohol', 'licores', 'vinos', 'cervezas', 'insumos'], p.categoria),\n                      coalesce(mo.monto_30d, 0) desc",
                                   "             order by coalesce(mo.monto_30d, 0) desc")], {'L1', 'L6'}),
    'pend_monto_con_a_confirmar': ([('mig', "     where m.tipo = 'compra' and m.estado = 'vigente' and m.fecha > v_hoy - 30\n     group by m.producto_id\n  )\n  select jsonb_build_object('hoy', v_hoy, 'rol', v_rol, 'dias'",
                                     "     where m.tipo = 'compra' and m.estado <> 'reemplazado' and m.fecha > v_hoy - 30\n     group by m.producto_id\n  )\n  select jsonb_build_object('hoy', v_hoy, 'rol', v_rol, 'dias'")], {'L4'}),
    'pend_abierta_anon': ([('mig', "grant execute on function public.inv_contenido_pendientes(text) to authenticated;\n",
                            "grant execute on function public.inv_contenido_pendientes(text) to authenticated, anon;\n")], {'G2'}),   # ídem (L8)
    # ── «Asociar igual»
    'asociar_sin_local': ([('mig', "   where c.clave = v_m[1] and l.numero_linea = v_m[2]::integer and c.location_id = v_loc;\n",
                            "   where c.clave = v_m[1] and l.numero_linea = v_m[2]::integer;\n")], {'A4'}),
    'asociar_llave_suelta': ([('mig', "regexp_match(coalesce(p_linea, ''), '^fe:([0-9A-Za-z]{50}):([1-9][0-9]{0,5})$');",
                               "regexp_match(coalesce(p_linea, ''), 'fe:([0-9A-Za-z]{50}):([1-9][0-9]{0,5})');")], {'A4'}),
    'bitacora_llave_sin_formato': ([('mig', "  fe_linea          text        check (fe_linea is null or fe_linea ~ '^fe:[0-9A-Za-z]{50}:[1-9][0-9]{0,5}$'),\n",
                                     "  fe_linea          text,\n")], {'B4'}),
    'asociar_sin_permiso': ([('mig', "  if not public._fe_puede_local(v_loc) then\n    raise exception 'Solo owner, contador y el manager de ese local asocian líneas' using errcode = '42501';\n",
                              "  if false then\n    raise exception 'Solo owner, contador y el manager de ese local asocian líneas' using errcode = '42501';\n")], {'A3'}),
    'asociar_inactivo': ([('mig', "  select x.location_id into v_loc from public.inv_productos x where x.id = p_producto and x.activo;\n",
                           "  select x.location_id into v_loc from public.inv_productos x where x.id = p_producto;\n")], {'A4'}),
    # ── bitácora
    'bitacora_sin_trigger': ([('mig', "create trigger trg_inv_contenido_bitacora_inmutable before update or delete on public.inv_producto_contenido_bitacora\n"
                                      "  for each row execute function public._inv_contenido_bitacora_inmutable();\n"
                                      "create trigger trg_inv_contenido_bitacora_sin_truncate before truncate on public.inv_producto_contenido_bitacora\n"
                                      "  for each statement execute function public._inv_contenido_bitacora_inmutable();\n", "")], {'B2'}),
    'bitacora_rls_abierta': ([('mig', "  using ((select public.get_my_role()) in ('owner', 'contador')\n         or ((select public.get_my_role()) = 'manager' and public.puede_ver_local(location_id)));\n\ncreate function public._inv_contenido_bitacora_inmutable()",
                               "  using (true);\n\ncreate function public._inv_contenido_bitacora_inmutable()")], {'B3'}),
    'bitacora_escritura_abierta': ([('mig', "grant select on table public.inv_producto_contenido_bitacora to authenticated;\n",
                                     "grant select, insert, update, delete on table public.inv_producto_contenido_bitacora to authenticated;\n")], {'G1'}),
    'bitacora_tipo_suelto': ([('mig', "      else fe_linea is null and fe_comprobante_id is null and fe_numero_linea is null and aviso is null end)\n", "      else true end)\n")], {'B4'}),
    # ── inv_producto_crear
    'crear_mgr_no_aplica': ([('mig', "    if v_org = 'no_aplica' and v_rol = 'manager' then\n", "    if false then\n")], {'P5'}),
    'crear6_con_contenido': ([('mig', "p_cuenta, null::text, null::numeric, null::text);", "p_cuenta, 'ud'::text, 1::numeric, 'manual'::text);")], {'P1', 'P2'}),
    'crear_con_defaults': ([('mig', "                                          p_base text, p_contenido numeric, p_origen text)\n",
                             "                                          p_base text default null, p_contenido numeric default null, p_origen text default null)\n")], {'P9'}),
    'crear_sin_bitacora': ([('mig', "    insert into public.inv_producto_contenido_bitacora (tipo, producto_id, location_id, despues_base, despues_contenido, despues_origen, por, rol)\n"
                                    "    values ('contenido', v_id, p_local, v_base, v_c, v_org, auth.uid(), v_rol);\n", "    null;\n")], {'P4'}),
    # ── guardas y vuelta atrás
    'sin_guarda_existe': ([('mig', "    raise exception '222: alguna columna, tabla o función de la 222 ya existe (¿corrió dos veces?): se para sin tocar nada';", "    null;")], {'90'}),
    'sin_guarda_md5_costos': ([('mig', "    raise exception '222: public.inv_costos no es la de la 208 (md5 distinto): se para sin tocar nada';", "    null;")], {'95'}),
    'sin_guarda_md5_crear': ([('mig', "    raise exception '222: public.inv_producto_crear no es la de la 208 (md5 distinto): se para sin tocar nada';", "    null;")], {'95b'}),
    'sin_guarda_unidades': ([('mig', "    raise exception '222: hay artículos con unidad fuera de la lista: se para sin tocar nada';", "    null;")], {'95c'}),
    'rb_sin_exportar': ([('rb', "     and current_setting('satori.rollback_222_exportado', true) is distinct from 'si' then\n", "     and false then\n")], {'91'}),
    'rb_sin_md5': ([('rb', "    raise exception '222_rollback: los cuerpos vivos no son los de la 222 (¿otra migración los cambió después?): no se toca nada';", "    null;")], {'92'}),
    'rb_sin_guarda_no_esta': ([('rb', "    raise exception '222_rollback: la 222 no está (falta la bitácora o inv_producto_crear con contenido): no se toca nada';", "    null;")], {'94'}),
}

# P2 (spec §6 fila 3): inv_costos con 407 artículos y 4 789 movimientos ×3 ≤ 10 % sobre hoy; inv_contenido_pendientes ≤ 500 ms.
# Prod (3-dic, solo lectura, conteos): 407 artículos (108 de medida, 299 de conteo), 4 789 movimientos (4 355 vigentes),
# 5 864 líneas de FE, 296 reglas vigentes. La semilla es ×3.
METAS = {
    'costos': {'max_x': 1.10},
    'pendientes': {'max_ms': 500},
}


def md5_cuerpo(texto: str, fn: str, firma: str = r'\(') -> str:
    m = re.search(r'create (?:or replace )?function public\.' + fn + firma + r'[\s\S]*?as \$function\$([\s\S]*?)\$function\$;', texto)
    assert m, fn
    return hashlib.md5(re.sub(r'\s', '', m.group(1)).encode()).hexdigest()


def md5s_sanos() -> dict[str, str]:
    mig = MIG.read_text()
    c6 = md5_cuerpo(mig, 'inv_producto_crear', r'\(p_local text, p_nombre text, p_unidad text, p_area text, p_categoria text, p_cuenta text\)')
    c9 = md5_cuerpo(mig, 'inv_producto_crear', r'\(p_local text, p_nombre text, p_unidad text, p_area text, p_categoria text, p_cuenta text,\s+p_base')
    return {'costos': md5_cuerpo(mig, 'inv_costos'), 'crear': c6 + ',' + c9}


def aplicar(texto: str, cambios: list[tuple[str, str, str]], donde: str, nombre: str) -> str:
    for d, viejo, nuevo in cambios:
        if d != donde:
            continue
        if texto.count(viejo) != 1:
            sys.exit(f'mutación {nombre}: el texto calza {texto.count(viejo)} veces:\n{viejo}')
        texto = texto.replace(viejo, nuevo)
    return texto


def sin_tx(sql: str) -> str:
    sql = re.sub(r'^begin;\n', '', sql, flags=re.M)
    return re.sub(r'^commit;\n', '', sql, flags=re.M)


def lit(tag: str, texto: str) -> str:
    assert f'${tag}$' not in texto
    return f'${tag}${texto}${tag}$'


def cuerpo() -> str:
    s = BATERIA.read_text()
    m = md5s_sanos()
    s = s.replace('@@md5_costos@@', m['costos']).replace('@@md5_crear@@', m['crear'])
    assert '@@' not in s
    return s


def textos(mutar: str | None) -> tuple[str, str]:
    mig, rb = MIG.read_text(), sin_tx(ROLLBACK.read_text())
    if mutar:
        mig = aplicar(mig, MUTACIONES[mutar][0], 'mig', mutar)
        rb = aplicar(rb, MUTACIONES[mutar][0], 'rb', mutar)
    return mig, rb


def preludio(local: bool) -> str:
    return (PRELUDIO.read_text() + '\n' + PRELUDIO_211.read_text()) if local else '-- (sin preludio: staging)'


def tabla_textos(mig: str, rb: str) -> str:
    # 'sana': la migración sin mutar (00 la aplica si la rota no aplica). Si 'mig' ES la sana, se copia (la consulta del
    # conector pesa la mitad).
    sana = "insert into _txt222 select 'sana', t from _txt222 where k = 'mig';\n" if mig == MIG.read_text() \
        else f"insert into _txt222 values ('sana', {lit('mig222', MIG.read_text())});\n"
    return ("create temp table _txt222 (k text primary key, t text) on commit drop;\n"
            f"insert into _txt222 values ('mig', {lit('mig222', mig)}), ('rb', {lit('rb222', rb)});\n" + sana)


def armar(local: bool, mutar: str | None = None) -> str:
    mig, rb = textos(mutar)
    final = ("select n, case when ok then 'ok  ' else 'FALLA' end as r, caso, case when ok is not true then left(detalle, 600) end as detalle from _r222 order by n;\n"
             "select 'RESUMEN ' || count(*) filter (where ok) || '/' || count(*) || case when bool_and(ok) then ' TODO OK' else ' HAY FALLAS' end from _r222;\n"
             "rollback;\n")
    return 'begin;\n' + preludio(local) + '\n' + tabla_textos(mig, rb) + cuerpo() + '\n' + final


# ═════════════════ modo conector: la sana + TODAS las mutaciones en UNA consulta; el resultado, como ERROR JSON ═════════════════
CONECTOR = r"""
create temp table _mut222 (n int, nombre text, donde text[], viejo text[], nuevo text[], caen text[]) on commit drop;
@@mutaciones@@
do $loop222$
declare
  v_casos text := (select t from _txt222 where k = 'casos');
  v_mig0  text := (select t from _txt222 where k = 'mig');
  v_rb0   text := (select t from _txt222 where k = 'rb');
  v_mig text; v_rb text; m record; v_res jsonb; v_sano jsonb; v_muts jsonb := '{}'; v_mal int := 0; i int;
begin
  for m in select 0 as n, 'sana' as nombre, '{}'::text[] as donde, '{}'::text[] as viejo, '{}'::text[] as nuevo, '{}'::text[] as caen
           union all select * from _mut222 order by 1 loop
    v_mig := v_mig0; v_rb := v_rb0; v_res := null;
    for i in 1 .. coalesce(array_length(m.viejo, 1), 0) loop
      if m.donde[i] = 'mig' then
        if (length(v_mig) - length(replace(v_mig, m.viejo[i], ''))) / length(m.viejo[i]) <> 1 then
          v_res := jsonb_build_object('error', 'el texto de la mutación no calza una sola vez');
        end if;
        v_mig := replace(v_mig, m.viejo[i], m.nuevo[i]);
      else
        if (length(v_rb) - length(replace(v_rb, m.viejo[i], ''))) / length(m.viejo[i]) <> 1 then
          v_res := jsonb_build_object('error', 'el texto de la mutación no calza una sola vez');
        end if;
        v_rb := replace(v_rb, m.viejo[i], m.nuevo[i]);
      end if;
    end loop;
    if v_res is null then
      begin
        update _txt222 set t = v_mig where k = 'mig';
        update _txt222 set t = v_rb where k = 'rb';
        execute v_casos;
        select jsonb_build_object('total', count(*), 'ok', count(*) filter (where ok),
                                  'caen', coalesce(jsonb_agg(split_part(caso, ' ', 1) order by n) filter (where ok is not true), '[]'),
                                  'fallas', coalesce(jsonb_agg(jsonb_build_object('caso', caso, 'detalle', left(detalle, 200)) order by n) filter (where ok is not true), '[]'))
          into v_res from _r222;
        raise exception using errcode = 'P0222', message = 'deshacer';
      exception when sqlstate 'P0222' then null;
                when others then v_res := jsonb_build_object('error', sqlstate || ' ' || sqlerrm);
      end;
    end if;
    if m.n = 0 then
      v_sano := v_res;
    else
      v_muts := v_muts || jsonb_build_object(m.nombre, jsonb_build_object(
        'muerde', v_res ? 'caen' and (select bool_and(v_res -> 'caen' ? c) from unnest(m.caen) c),
        'deben_caer', to_jsonb(m.caen), 'cayeron', coalesce(v_res -> 'caen', v_res -> 'error')));
      if not (v_res ? 'caen' and (select bool_and(v_res -> 'caen' ? c) from unnest(m.caen) c)) then v_mal := v_mal + 1; end if;
    end if;
  end loop;
  raise exception '%', jsonb_build_object(
    'todo_ok', coalesce((v_sano ->> 'total')::int = (v_sano ->> 'ok')::int, false) and v_mal = 0,
    'bateria', coalesce(v_sano ->> 'ok', '?') || '/' || coalesce(v_sano ->> 'total', '?'),
    'fallas_bateria', coalesce(v_sano -> 'fallas', v_sano),
    'mutaciones', (select count(*) from _mut222) - v_mal || '/' || (select count(*) from _mut222) || ' muerden',
    'no_muerden', (select coalesce(jsonb_object_agg(k, v), '{}') from jsonb_each(v_muts) e(k, v) where not coalesce((v ->> 'muerde')::boolean, false)))::text;
end
$loop222$;
"""


def conector(local: bool) -> str:
    mig, rb = textos(None)
    filas = []
    for i, (nombre, (cambios, caen)) in enumerate(MUTACIONES.items(), 1):
        arr = lambda xs, tag: 'array[' + ', '.join(lit(tag, x) for x in xs) + ']::text[]'  # noqa: E731
        filas.append(f"({i}, '{nombre}', {arr([c[0] for c in cambios], 'w')}, {arr([c[1] for c in cambios], 'v')}, "
                     f"{arr([c[2] for c in cambios], 'v')}, array[{', '.join(repr(c) for c in sorted(caen))}]::text[])")
    muts = 'insert into _mut222 values\n' + ',\n'.join(filas) + ';\n'
    s = ('begin;\n' + (preludio(local) + '\n' if local else '') + tabla_textos(mig, rb)
         + f"insert into _txt222 values ('casos', {lit('casos222', compactar(cuerpo()))});\n"
         + CONECTOR.replace('@@mutaciones@@', muts)
         + '\nrollback;\n')  # la guardia de SQL exige que la prueba termine en ROLLBACK
    return s


def correr(conn: str, sql: str) -> tuple[dict[str, bool], str]:
    if 'yiczgdti' in conn:
        sys.exit('222_pruebas: nunca contra PROD')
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
MEDIR = r"""
do $med222$
declare
  v_owner uuid := '00000000-0000-4000-8222-00000000aa01';
  v_costos jsonb := '[]';
  v_costos_d jsonb := '[]';
  v_pend jsonb := '[]';
  v_contenido jsonb := '[]';
  v_semilla jsonb;
  v_md5_a text; v_md5_d text; v_contrato boolean := true;
  v_a float8; v_d float8; v_pares jsonb := '[]'; v_faltan int;
  t0 timestamptz;
  x jsonb;
begin
  -- ── semilla ficticia ×3: 1 221 artículos (324 de medida, 897 de conteo), 3 600 FE, ~17 600 líneas, ~900 reglas,
  --    ~14 400 movimientos (90 % vigentes, 8 % reemplazados, 2 % a confirmar), fechas en 400 días ──
  insert into public.locations (id, name, is_active) values ('prueba-222m', 'Local de prueba 222 medir', false) on conflict (id) do nothing;
  insert into auth.users (id, raw_user_meta_data) values (v_owner, '{"full_name":"Ficticio 222 medir"}');
  update public.profiles set role = 'owner', is_active = true where id = v_owner;
  insert into public.inv_productos (location_id, nombre, unidad, area, categoria, cuenta_pl, creado_por, creado_rol, costo_manual)
  select 'prueba-222m', 'Artículo ficticio 222-' || lpad(n::text, 4, '0'),
         (array['g', 'g', 'g', 'litro', 'galon', 'ud', 'ud', 'ud', 'ud', 'ud', 'ud', 'botella', 'paquete'])[1 + n % 13],
         'cocina', (array['alimentos', 'bebidas_sin_alcohol', 'cervezas', 'licores', 'vinos', 'insumos'])[1 + n % 6],
         'alimentos', v_owner, 'owner', case when n % 17 = 0 then 1000 end
    from generate_series(1, 1221) n;
  create temp table _c222m on commit drop as
  select n, 1 + n % 60 as em, 'Z222' || lpad(n::text, 46, '0') as clave, 1 + (n * 7) % 400 as dias
    from generate_series(1, 3600) n;
  insert into public.fe_comprobantes (location_id, clave, tipo, moneda, tipo_cambio, xml_path, xml_sha256, estado_parseo, fuente,
                                      emisor_cedula, emisor_nombre, fecha_emision)
  select 'prueba-222m', c.clave, 'factura', 'CRC', 1, 'prueba-222m/' || c.clave || '.xml', md5(c.clave) || md5(c.clave || 'b'), 'ok',
         'prueba-222m', '31010002' || lpad(c.em::text, 4, '0'), 'Proveedor ficticio 222-' || c.em,
         ((now() at time zone 'America/Costa_Rica')::date - c.dias + time '10:00') at time zone 'America/Costa_Rica'
    from _c222m c;
  insert into public.fe_lineas (comprobante_id, numero_linea, codigo_comercial, cabys, detalle, cantidad, unidad, unidad_comercial,
                                subtotal, monto_total, impuesto_neto)
  select f.id, k, 'C' || lpad(((c.n * 3 + k) % 15)::text, 2, '0'), '2300000000000', 'Artículo ficticio ' || k || ' 750ML', 2, 'Unid', 'Unid',
         2000, 2000, 0
    from _c222m c join public.fe_comprobantes f on f.clave = c.clave cross join generate_series(1, 4 + c.n % 2) k;
  -- 900 reglas: emisor × código (60 × 15), cada una a un artículo
  insert into public.inv_linea_producto (location_id, proveedor, llave, codigo_comercial, cabys, detalle_norm, unidad, producto_id, factor,
                                         creado_por, creado_rol)
  select 'prueba-222m', '31010002' || lpad(e::text, 4, '0'), 'llave-222m-' || e || '-' || g, 'C' || lpad(g::text, 2, '0'), '2300000000000', null, 'unid',
         (select p.id from public.inv_productos p where p.location_id = 'prueba-222m'
             and p.nombre = 'Artículo ficticio 222-' || lpad((1 + ((e * 15 + g) * 7) % 1221)::text, 4, '0')),
         1, v_owner, 'owner'
    from generate_series(1, 60) e cross join generate_series(0, 14) g;
  -- un movimiento por línea (~16 200) con su regla
  insert into public.inv_movimientos (location_id, tipo, producto_id, cantidad, costo_unitario, moneda, tipo_cambio, fecha, proveedor,
                                      proveedor_nombre, origen, origen_linea, idem_key, fe_comprobante_id, fe_numero_linea, regla_id,
                                      factor_usado, cantidad_original, estado)
  select 'prueba-222m', 'compra', r.producto_id, 2, 1000 + (l.numero_linea * 37 + length(c.clave)) % 500, 'CRC', 1,
         (c.fecha_emision at time zone 'America/Costa_Rica')::date, c.emisor_cedula, c.emisor_nombre, 'fe',
         'fe:' || c.clave || ':' || l.numero_linea, 'fe:' || c.clave || ':' || l.numero_linea, c.id, l.numero_linea, r.id, 1, 2,
         case when (hashtext(c.clave) + l.numero_linea) % 50 = 0 then 'a_confirmar'
              when (hashtext(c.clave) + l.numero_linea) % 12 = 0 then 'reemplazado' else 'vigente' end
    from public.fe_comprobantes c join public.fe_lineas l on l.comprobante_id = c.id
    join public.inv_linea_producto r on r.location_id = 'prueba-222m' and r.proveedor = c.emisor_cedula and r.codigo_comercial = l.codigo_comercial
   where c.fuente = 'prueba-222m';
  analyze public.inv_productos; analyze public.inv_movimientos; analyze public.fe_lineas; analyze public.inv_linea_producto;
  perform set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  v_semilla := jsonb_build_object(
    'articulos', (select count(*) from public.inv_productos where location_id = 'prueba-222m'),
    'movimientos', (select count(*) from public.inv_movimientos where location_id = 'prueba-222m'),
    'lineas', (select count(*) from public.fe_lineas l join public.fe_comprobantes c on c.id = l.comprobante_id where c.fuente = 'prueba-222m'),
    'reglas', (select count(*) from public.inv_linea_producto where location_id = 'prueba-222m'));

  -- ── ANTES (208) y DESPUÉS (222) alternados: 4 rondas × 6 corridas de cada uno (antes de la primera ronda, 5 de calentamiento).
  --    Cada ronda aplica la 222 y la saca con su vuelta atrás (la máquina varía entre corridas: R39, 218).
  for i in 1..5 loop x := public.inv_costos('prueba-222m'); end loop;
  perform set_config('satori.rollback_222_exportado', 'si', true);
  for r in 1..4 loop
    for i in 1..6 loop
      t0 := clock_timestamp(); x := public.inv_costos('prueba-222m');
      v_costos := v_costos || to_jsonb(round((extract(epoch from clock_timestamp() - t0) * 1000)::numeric, 1));
    end loop;
    v_md5_a := md5((select string_agg(e::text, '|' order by o) from jsonb_array_elements(x -> 'productos') with ordinality y(e, o)));
    execute @@222_texto@@;
    analyze public.inv_productos;
    for i in 1..6 loop
      t0 := clock_timestamp(); x := public.inv_costos('prueba-222m');
      v_costos_d := v_costos_d || to_jsonb(round((extract(epoch from clock_timestamp() - t0) * 1000)::numeric, 1));
    end loop;
    v_md5_d := md5((select string_agg((e - 'unidad_base' - 'contenido_base' - 'costo_base')::text, '|' order by o)
                      from jsonb_array_elements(x -> 'productos') with ordinality y(e, o)));
    if v_md5_a is distinct from v_md5_d then v_contrato := false; end if;
    for i in 1..3 loop
      t0 := clock_timestamp(); x := public.inv_contenido_pendientes('prueba-222m');
      v_pend := v_pend || to_jsonb(round((extract(epoch from clock_timestamp() - t0) * 1000)::numeric, 1));
    end loop;
    execute @@222_rollback_texto@@;
    analyze public.inv_productos;
  end loop;
  execute @@222_texto@@;
  -- completar un artículo (con su fila de bitácora), 5 veces sobre artículos distintos
  for i in 1..5 loop
    t0 := clock_timestamp();
    perform public.inv_producto_contenido((select p.id from public.inv_productos p where p.location_id = 'prueba-222m' and p.unidad = 'botella'
                                            and p.contenido_origen is null order by p.nombre limit 1), 'ml', 750, 'factura');
    v_contenido := v_contenido || to_jsonb(round((extract(epoch from clock_timestamp() - t0) * 1000)::numeric, 2));
  end loop;
  x := public.inv_contenido_pendientes('prueba-222m');
  v_faltan := (x ->> 'faltan')::int;
  -- ── PAREADO (poco ruido): el cuerpo de la 208 (copia en pg_temp) contra el de la 222, sobre LOS MISMOS datos (ya con la
  --    222), alternando cuál va primero; 30 pares. Mide solo el cambio de la función (claves nuevas + _inv_costo_base). ──
  execute @@costos_208@@;
  for i in 1..30 loop
    if i % 2 = 1 then
      t0 := clock_timestamp(); x := pg_temp.inv_costos_208('prueba-222m'); v_a := extract(epoch from clock_timestamp() - t0);
      t0 := clock_timestamp(); x := public.inv_costos('prueba-222m'); v_d := extract(epoch from clock_timestamp() - t0);
    else
      t0 := clock_timestamp(); x := public.inv_costos('prueba-222m'); v_d := extract(epoch from clock_timestamp() - t0);
      t0 := clock_timestamp(); x := pg_temp.inv_costos_208('prueba-222m'); v_a := extract(epoch from clock_timestamp() - t0);
    end if;
    v_pares := v_pares || to_jsonb(round((v_d / v_a)::numeric, 3));
  end loop;
  raise exception '%', jsonb_build_object('semilla', v_semilla,
    'costos_antes_ms', v_costos, 'costos_despues_ms', v_costos_d,
    'costos_antes_mediana', (select percentile_disc(0.5) within group (order by e::numeric) from jsonb_array_elements_text(v_costos) e),
    'costos_despues_mediana', (select percentile_disc(0.5) within group (order by e::numeric) from jsonb_array_elements_text(v_costos_d) e),
    'contrato_md5_igual', v_contrato,
    'pareado_x', v_pares,
    'pareado_mediana_x', (select percentile_disc(0.5) within group (order by e::numeric) from jsonb_array_elements_text(v_pares) e),
    'pendientes_ms', v_pend,
    'pendientes_mediana', (select percentile_disc(0.5) within group (order by e::numeric) from jsonb_array_elements_text(v_pend) e),
    'pendientes_faltan', v_faltan,
    'contenido_ms', v_contenido)::text;
end
$med222$;
"""


def medir(local: bool = False) -> str:
    mig, rb = MIG.read_text(), sin_tx(ROLLBACK.read_text())
    pre = 'begin;\n' + PRELUDIO.read_text() + '\n' + PRELUDIO_211.read_text() + '\n' if local else 'begin;\n'
    c208 = re.search(r'create or replace function public\.inv_costos\(.*?\n\$function\$;\n', rb, re.S).group(0)
    c208 = c208.replace('create or replace function public.inv_costos(', 'create function pg_temp.inv_costos_208(', 1)
    return pre + compactar(MEDIR.replace('@@222_texto@@', lit('mig222', mig)).replace('@@222_rollback_texto@@', lit('rb222', rb))
                           .replace('@@costos_208@@', lit('c208', c208))) + '\nrollback;\n'  # ídem


def contra_metas(r: dict) -> list[str]:
    a, d = r['costos_antes_mediana'], r['costos_despues_mediana']
    ratio = d / a if a else float('inf')
    px = r['pareado_mediana_x']
    out = [f"{'✓' if px <= METAS['costos']['max_x'] else '✗'} inv_costos ×3, pareado 208 vs 222 sobre los mismos datos: mediana ×{px} "
           f"(meta ≤ ×{METAS['costos']['max_x']})",
           f"· inv_costos ×3, rondas antes/después de aplicar (incluye el ancho nuevo de la tabla; ruido de la máquina): {a} → {d} ms (×{ratio:.3f})",
           f"{'✓' if r['contrato_md5_igual'] else '✗'} contrato: md5 de todas las filas (menos las 3 claves) igual antes y después",
           f"{'✓' if r['pendientes_mediana'] <= METAS['pendientes']['max_ms'] else '✗'} inv_contenido_pendientes ×3: {r['pendientes_mediana']} ms "
           f"(meta ≤ {METAS['pendientes']['max_ms']} ms; {r['pendientes_faltan']} artículos)"]
    return out


# ═════════════ contrato en PROD, solo lectura (propuesta del verificador, ronda 2): el cuerpo de la 222 como consulta suelta ═════════════
def contrato_prod() -> str:
    """El cuerpo de inv_costos de la 222 como consulta suelta, con la base fija INLINE (sale del cuerpo de _inv_base_de_unidad y
    de _inv_costo_base de la propia migración), comparado fila por fila (md5 sin las 3 claves) contra inv_costos(null) VIVA.
    Corre en PROD en `begin read only` como el owner (JWT en la sesión). No escribe nada; devuelve solo conteos."""
    mig = MIG.read_text()
    c = re.search(r'create or replace function public\.inv_costos\(.*?\$function\$(.*?)\$function\$;', mig, re.S).group(1)
    q = c[c.index('  with p as ('):c.index('    into v_res\n')] + '    from filas f'
    q = q.replace('\n    into v_res\n', '\n')
    base = re.search(r'select (case p_unidad .*?end),\s*(case p_unidad .*?end)\n', cuerpo_fn(mig, '_inv_base_de_unidad'), re.S)
    b1, b2 = (base.group(i).replace('p_unidad', 'x.unidad') for i in (1, 2))
    cb = re.search(r'select (case .*? end)\n', cuerpo_fn(mig, '_inv_costo_base'), re.S).group(1)
    cb = cb.replace('p_referencia', 'f.referencia').replace('p_contenido', 'f.contenido_base')
    viejo_p = '    select x.* from public.inv_productos x\n'
    assert q.count(viejo_p) == 1 and q.count('public._inv_costo_base(f.referencia, f.contenido_base)') == 1
    q = q.replace(viejo_p, f'    select x.*, ({b1})::text as unidad_base, ({b2})::numeric as contenido_base from public.inv_productos x\n')
    q = q.replace('public._inv_costo_base(f.referencia, f.contenido_base)', f'({cb})')
    q = q.replace('p_local', 'null::text').replace('v_hoy', "(now() at time zone 'America/Costa_Rica')::date").replace('v_rol', 'public._fe_rol_compras()')
    q = re.sub(r' *-- 222', '', q)
    return f"""begin read only;
select set_config('request.jwt.claims', json_build_object('sub', (select id from public.profiles where role = 'owner' and is_active
       order by id limit 1), 'role', 'authenticated')::text, true);
with nuevo as (select ({q.strip()}) as r), viejo as (select public.inv_costos(null) as r),
v as (select e, o from viejo, jsonb_array_elements(viejo.r -> 'productos') with ordinality y(e, o)),
n as (select e, o from nuevo, jsonb_array_elements(nuevo.r -> 'productos') with ordinality y(e, o))
select jsonb_build_object(
  'filas_viva', (select count(*) from v), 'filas_222', (select count(*) from n),
  'filas_distintas', (select count(*) from v full join n on n.e ->> 'id' = v.e ->> 'id'
                       where v.e is null or n.e is null or md5(v.e::text) <> md5((n.e - 'unidad_base' - 'contenido_base' - 'costo_base')::text)),
  'orden_igual', (select array_agg(e ->> 'id' order by o) from v) is not distinct from (select array_agg(e ->> 'id' order by o) from n),
  'cabecera_igual', (select (viejo.r - 'productos') = (nuevo.r - 'productos') from viejo, nuevo),
  'con_base', (select count(*) from n where n.e ->> 'unidad_base' is not null),
  'con_costo_base', (select count(*) from n where n.e ->> 'costo_base' is not null),
  'costo_base_cero', (select count(*) from n where (n.e ->> 'costo_base')::numeric = 0),
  'costo_base_x_contenido_fuera', (select count(*) from n where n.e ->> 'costo_base' is not null
       and abs((n.e ->> 'costo_base')::numeric * (n.e ->> 'contenido_base')::numeric - (n.e ->> 'referencia')::numeric) > 0.000001))::text;
rollback;
"""


def cuerpo_fn(mig: str, fn: str) -> str:
    m = re.search(r'create function public\.' + fn + r'\(.*?\$function\$(.*?)\$function\$;', mig, re.S)
    assert m, fn
    return m.group(1)


if __name__ == '__main__':
    a = sys.argv[1:]
    local = '--local' in a
    conn = a[a.index('--psql') + 1] if '--psql' in a else None
    if conn and 'yiczgdti' in conn:
        sys.exit('222_pruebas: nunca contra PROD')
    if '--contrato-prod' in a:
        print(contrato_prod())
        sys.exit(0)
    if '--lista' in a:
        for k, (_, caen) in MUTACIONES.items():
            print(f'{k}: caen {", ".join(sorted(caen))}')
        print(f'{len(MUTACIONES)} mutaciones. METAS (P2): inv_costos ≤ ×{METAS["costos"]["max_x"]} · pendientes ≤ {METAS["pendientes"]["max_ms"]} ms')
        sys.exit(0)
    if '--conector' in a:
        sql = conector(local)
        if not conn:
            print(sql)
            sys.exit(0)
        r = subprocess.run(['psql', conn, '-X', '-q'], input=sql, text=True, capture_output=True)
        m = re.search(r'ERROR:\s+(\{.*\})', r.stderr)
        if not m:
            print(r.stderr[-3000:] + r.stdout[-2000:])
            sys.exit(1)
        res = json.loads(m.group(1))
        print(json.dumps(res, indent=1, ensure_ascii=False))
        sys.exit(0 if res.get('todo_ok') else 1)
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
    print(f'{len(nombres) - malas}/{len(nombres)} mutaciones muerden')
    sys.exit(1 if malas else 0)
