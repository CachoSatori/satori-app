#!/usr/bin/env python3
"""
Arma y corre scripts/sql/224_pruebas.sql (desactivar un artículo y pasar sus asociaciones a otro, con deshacer exacto;
hallazgo 291) y la medición con volumen de prod (P2, R39). Todo termina en ROLLBACK.

  python3 scripts/sql/224_pruebas.py --armar [--local] [--mutar X]      # imprime la batería armada (psql)
  python3 scripts/sql/224_pruebas.py --psql "<conexión>" [--local] [--mutar todas | X]   # corre y dice si muerde
  python3 scripts/sql/224_pruebas.py --staging [--mutar todas | X]       # STAGING por la Management API (ref FIJO; termina
                                                                         # siempre en un ERROR con el resultado: no queda nada)
  python3 scripts/sql/224_pruebas.py --staging-medir                     # P2 en STAGING (ídem)
  python3 scripts/sql/224_pruebas.py --lista                             # mutaciones y casos que tienen que caer
  python3 scripts/sql/224_pruebas.py --medir [--local] [--psql "<conexión>"]   # P2: UN bloque DO (sirve para el conector de
                                                                         # STAGING); el resultado sale como ERROR JSON y,
                                                                         # con --psql, se compara contra METAS

--local: suma scripts/sql/207_preludio_local.sql y 211_preludio_local.sql (esquema REAL de staging/prod, R38) para un
  Postgres 16 armado con `HASTA=222 PGHOST=… PGPORT=… PGUSER=… bash scripts/sql/local_armar_base.sh <base>`.
Necesita la 222 (y la 218, 217) y NO la 224. Staging (ref hwiatgic…) o local. Nunca contra PROD (ref yiczgdti…).
"""
from __future__ import annotations
import json, os, re, subprocess, sys, urllib.error, urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from sql_compacto import compactar  # noqa: E402  (R37: respeta los cuerpos dollar-quoted)

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/224_inv_producto_reasignar.sql'
ROLLBACK = RAIZ / 'scripts/sql/224_rollback.sql'
PRELUDIO = RAIZ / 'scripts/sql/207_preludio_local.sql'
PRELUDIO_211 = RAIZ / 'scripts/sql/211_preludio_local.sql'
BATERIA = RAIZ / 'scripts/sql/224_pruebas.sql'
REF_STAGING = 'hwiatgicyyqyezqwldia'   # SOLO staging (regla 7): fijo, no se pasa por argumento

# nombre → ([(texto, reemplazo)] sobre la migración, ids de casos que tienen que caer)
MUTACIONES: dict[str, tuple[list[tuple[str, str]], set[str]]] = {
    # el manager (o cualquiera con rol de compras) pasa artículos
    'sin_rol': ([("    raise exception 'Pasar un artículo a otro lo hace el dueño o el contador' using errcode = '42501';\n", "    null;\n")], {'2a'}),
    # el manager deshace
    'deshacer_sin_rol': ([("    raise exception 'Lo deshace el dueño o el contador' using errcode = '42501';\n", "    null;\n")], {'6b'}),
    # el deshacer no pide nota
    'deshacer_sin_nota': ([("    raise exception 'Escribí por qué se deshace (de 3 a 500 caracteres)' using errcode = '22023';\n", "    null;\n")], {'6c'}),
    # otra unidad pasa (el factor copiado ya no vale)
    'sin_unidad': ([("  if o.unidad <> d.unidad then\n", "  if false then\n")], {'3d'}),
    # otro local pasa
    'sin_local': ([("    raise exception 'Los dos artículos tienen que ser del mismo local' using errcode = '22023';\n", "    null;\n")], {'3b'}),
    # destino inactivo pasa
    'sin_destino_activo': ([("  if not d.activo then\n", "  if false then\n")], {'3c'}),
    # el mismo artículo dos veces
    'sin_ya_paso': ([("  if exists (select 1 from public.inv_producto_reasignacion r where r.origen_id = p_origen and r.vigente) then\n",
                      "  if false then\n")], {'4i'}),
    # la vista aplica
    'vista_aplica': ([("  if not p_aplicar then\n", "  if false then\n")], {'1a', '1c'}),
    # el origen no se desactiva
    'no_desactiva': ([("  update public.inv_productos p set activo = false, actualizado_en = now() where p.id = p_origen;\n", "")], {'4b'}),
    # la regla nueva no copia el factor
    'factor_1': ([("            p_destino, rg.factor, v_uid, v_rol)\n", "            p_destino, 1, v_uid, v_rol)\n")], {'4c', '4d'}),
    # no se sincroniza: las compras no pasan
    'sin_sync': ([("  v_sync := public.inv_compras_sincronizar(o.location_id);\n", "")], {'4a', '4d'}),
    # la foto de las compras no guarda quién confirmó
    'foto_sin_estado_por': ([("                                               'estado_por', m.estado_por, 'estado_en', m.estado_en) order by m.id), '[]'::jsonb)\n    into v_movs\n",
                              "                                               'estado_en', m.estado_en) order by m.id), '[]'::jsonb)\n    into v_movs\n")],
                            {'4h', '7c'}),
    # el deshacer no devuelve las compras
    'deshacer_sin_compras': ([("     where x.id = (m ->> 'id')::uuid and x.estado = 'reemplazado'\n", "     where false and x.id = (m ->> 'id')::uuid\n")], {'7a', '7c'}),
    # el deshacer no frena si una regla cambió después
    'deshacer_sin_fail_closed': ([("  if v_n <> cardinality(g.reglas_nuevas) then\n", "  if false then\n")], {'8a'}),
    # el deshacer no saca las reglas nuevas
    'deshacer_deja_nuevas': ([("  update public.inv_linea_producto r set vigente = false, reemplazado_por = v_uid, reemplazado_en = now()\n   where r.id = any (g.reglas_nuevas);\n", "")],
                             {'7a', '7b'}),
    # el deshacer no reactiva el origen
    'deshacer_no_reactiva': ([("   where p.id = g.origen_id and not p.activo and g.origen_activo_antes;\n", "   where false;\n")], {'7d', '9b'}),
    # el deshacer no sincroniza: lo que llegó entre medio queda sin contar
    'deshacer_sin_sync': ([("  v_sync := public.inv_compras_sincronizar(g.location_id);\n", "")], {'7g'}),
    # la bitácora se edita
    'bitacora_editable': ([("    raise exception 'inv_producto_reasignacion: solo se marca deshecha, una vez' using errcode = '42501';\n", "    null;\n")],
                          {'10a', '10b'}),
    # la bitácora se borra
    'bitacora_borrable': ([("    raise exception 'inv_producto_reasignacion: la bitácora no se borra' using errcode = '42501';\n", "    return old;\n")],
                          {'10c', '10d'}),
    # authenticated con grant de escritura (la RLS sin política de alta igual frena el 2e: cae el chequeo de grants)
    'tabla_abierta': ([("grant select on table public.inv_producto_reasignacion to authenticated;\n",
                        "grant select, insert, update on table public.inv_producto_reasignacion to authenticated;\n")], {'10e'}),
    # la bitácora la lee cualquiera con sesión
    'rls_abierta': ([("  using ((select public.get_my_role()) in ('owner', 'contador')\n         or ((select public.get_my_role()) = 'manager' and public.puede_ver_local(location_id)));\nrevoke all on table public.inv_producto_reasignacion",
                      "  using (true);\nrevoke all on table public.inv_producto_reasignacion")], {'5b', '5c'}),
    # sin la guarda de md5
    'sin_guarda_md5': ([("    raise exception '224: public.inv_compras_sincronizar no es la de la 218 (md5 distinto): se para sin tocar nada';", "    null;")],
                       {'93'}),
    # ── 322 · contenido (D-291-4) ──
    # contenido distinto pasa sin confirmar
    'contenido_sin_freno': ([("    if p_confirmar_contenido is not true then\n", "    if false then\n")], {'11e', '11i'}),
    # confirmado sin nota pasa
    'contenido_sin_nota': ([("    if v_nota is null or length(v_nota) < 3 then\n      raise exception 'Escribí por qué se pasa",
                             "    if false then\n      raise exception 'Escribí por qué se pasa")], {'11f'}),
    # mira solo el número y no la base (750 ml contra 750 g pasa)
    'contenido_ignora_base': ([("(o.unidad_base is distinct from d.unidad_base or o.contenido_base <> d.contenido_base)",
                                "(o.contenido_base <> d.contenido_base)")], {'11i'}),
    # si a uno le falta el contenido, frena igual
    'contenido_falta_uno_frena': ([("  v_cdis := v_co is not null and v_cd is not null\n            and",
                                    "  v_cdis := (v_co is null) <> (v_cd is null) or")], {'11j', '11k'}),
    # la confirmación no queda en la bitácora
    'contenido_no_anota': ([("          v_nota, v_conf, v_uid, v_rol)\n", "          v_nota, false, v_uid, v_rol)\n")], {'11g'}),
    # ── 324 · banda ×3 ──
    # al aplicar no se devuelve la banda (solo la vista la calcula)
    'x3_solo_vista': ([("                            'referencia_destino', v_rd, 'lejos_x3', v_lejos, 'contenido_origen', v_co,\n",
                        "                            'referencia_destino', v_rd, 'lejos_x3', false, 'contenido_origen', v_co,\n")], {'12a'}),
    # ── 323 · carrera con inv_linea_resolver (la carrera de verdad, con dos sesiones: 224_carrera.py, solo local) ──
    # sin los candados de las llaves de las reglas
    'sin_lock_reglas': ([("      perform pg_advisory_xact_lock(hashtextextended(v_k, 208));\n    end loop;\n    perform 1 from public.inv_productos p where p.id in (p_origen, p_destino)",
                          "      null;\n    end loop;\n    perform 1 from public.inv_productos p where p.id in (p_origen, p_destino)")], {'13a'}),
    # sin la guarda md5 del resolver
    'sin_guarda_resolver': ([("    raise exception '224: public.inv_linea_resolver no es la de la 208 (md5 distinto; la llave del candado puede ser otra): se para sin tocar nada';",
                              "    null;")], {'96'}),
    # sin la guarda de la 222
    'sin_guarda_222': ([("    raise exception '224: falta la 222 (inv_productos.unidad_base / contenido_base): se para sin tocar nada';", "    null;")], {'97'}),
    # ── S4 · trigger: ninguna regla vigente nueva a un inactivo ──
    # sin el trigger de insert
    'sin_trigger_ins': ([("create trigger trg_inv_regla_a_activo_ins before insert on public.inv_linea_producto\n  for each row when (new.vigente) execute function public._inv_regla_a_activo();\n", "")],
                        {'14a'}),
    # sin el trigger de cambio de artículo
    'sin_trigger_upd': ([("create trigger trg_inv_regla_a_activo_upd before update of producto_id on public.inv_linea_producto\n  for each row when (new.vigente and new.producto_id is distinct from old.producto_id) execute function public._inv_regla_a_activo();\n", "")],
                        {'14d'}),
    # el trigger frena también la historia (reglas no vigentes)
    'trigger_frena_historia': ([("  for each row when (new.vigente) execute function public._inv_regla_a_activo();\n",
                                 "  for each row execute function public._inv_regla_a_activo();\n")], {'14b'}),
    # el trigger frena también la vuelta a vigente (rompería los deshacer)
    'trigger_frena_revivir': ([("create trigger trg_inv_regla_a_activo_upd before update of producto_id on public.inv_linea_producto\n  for each row when (new.vigente and new.producto_id is distinct from old.producto_id)",
                                "create trigger trg_inv_regla_a_activo_upd before update of producto_id, vigente on public.inv_linea_producto\n  for each row when (new.vigente)")],
                              {'14c', '9d'}),
    # sin la guarda de «ya existe»
    'sin_guarda_existe': ([("    raise exception '224: algo de la 224 ya existe (¿corrió dos veces?): se para sin tocar nada';", "    null;")], {'90'}),
}

# P2: semilla ×3 de prod (3-dic, solo lectura: 5877 líneas, 296 reglas vigentes, 4789 movimientos, 407 artículos).
# Las dos funciones nuevas llaman a inv_compras_sincronizar del local (como inv_linea_resolver): la meta es el techo del
# rol (statement_timeout 8 s) y no alejarse más de ×2 de corregir UNA regla con inv_linea_resolver sobre los mismos datos.
METAS = {
    'vista': {'max_ms': 500, 'contra': None},
    'reasignar': {'max_ms': 8000, 'contra': 'resolver_regla', 'max_x': 2.0},
    'deshacer': {'max_ms': 8000, 'contra': 'resolver_regla', 'max_x': 2.0},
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
    assert '$rb224t$' not in rb
    return '$rb224t$' + rb + '$rb224t$'


def armar(local: bool, mutar: str | None = None) -> str:
    s = BATERIA.read_text()
    mig = migracion(mutar)
    assert '$mig224$' not in mig
    s = s.replace('-- @@preludio@@', PRELUDIO.read_text() + '\n' + PRELUDIO_211.read_text() if local else '-- (sin preludio: staging)')
    s = s.replace('-- @@224@@', mig)
    s = s.replace('@@224_texto@@', '$mig224$' + mig + '$mig224$')
    s = s.replace('@@224_rollback_texto@@', rollback_texto())
    assert not re.search(r'@@(preludio|224\w*)@@', s)
    return s


# En staging no hay psql: la cola de la batería se cambia por un ERROR con el resultado en JSON (la transacción nunca
# llega a commit: el error la aborta) y se lee del cuerpo de la respuesta.
_COLA = re.compile(r"\nselect n, case when ok[\s\S]*\nrollback;\n?$")
_FIN = ("\ndo $fin224$ begin raise exception '224-RESULTADO %', (select jsonb_build_object('total', count(*), 'ok', count(*) filter (where ok),"
        " 'fallan', coalesce(jsonb_agg(split_part(caso, ' ', 1)) filter (where ok is not true), '[]'::jsonb)) from _r224)::text; end $fin224$;\n")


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


def correr_staging(sql: str) -> tuple[dict[str, bool], str]:
    _, txt = api_staging(para_staging(sql))
    m = re.search(r'224-RESULTADO (\{.*?\})(?:"|\\n|$)', txt.replace('\\"', '"'))
    if not m:
        return {}, txt[:1500]
    r = json.loads(m.group(1))
    res = {f'caso{i}': True for i in range(r['ok'])}
    for c in r['fallan']:
        res[c] = False
    return res, json.dumps(r, ensure_ascii=False)


def correr(conn: str, sql: str) -> tuple[dict[str, bool], str]:
    if 'yiczgdti' in conn:
        sys.exit('224_pruebas: nunca contra PROD')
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
do $med224$
declare
  v_owner uuid := '00000000-0000-4000-8224-00000000aa01';
  v_cuenta text;
  v_semilla jsonb;
  v_org uuid;
  v_dst uuid;
  v_regla record;
  v_id uuid;
  v_res jsonb := '[]';
  t0 timestamptz;
  o  jsonb;
  x  jsonb;
begin
  insert into public.locations (id, name, is_active) values ('prueba-224m', 'Local de prueba 224 medir', false) on conflict (id) do nothing;
  insert into auth.users (id, raw_user_meta_data) values (v_owner, '{"full_name":"Ficticio 224 medir"}');
  update public.profiles set role = 'owner', is_active = true where id = v_owner;
  update public.fe_ajustes set corte_historico = timestamptz '2025-01-01 00:00:00-06';
  select c.id into v_cuenta from public.pl_cuentas c where c.activo order by c.orden limit 1;
  insert into public.inv_productos (location_id, nombre, unidad, area, categoria, cuenta_pl, creado_por, creado_rol)
  select 'prueba-224m', 'Producto ficticio 224-' || lpad(n::text, 4, '0'), 'ud', 'cocina', 'alimentos', v_cuenta, v_owner, 'owner'
    from generate_series(1, 1221) n;
  -- 3600 FE: n 1..1740 = emisor 1 (5 líneas, 100 códigos); el resto, 59 emisores más (4 líneas, 9 códigos c/u)
  create temp table _c224m on commit drop as
  select n, case when n <= 1740 then 1 else 2 + n % 59 end as em,
         'Z224' || lpad(n::text, 46, '0') as clave,
         timestamptz '2025-02-01 10:00:00-06' + n * interval '3 hours' as fecha
    from generate_series(1, 3600) n;
  insert into public.fe_comprobantes (location_id, clave, tipo, moneda, tipo_cambio, xml_path, xml_sha256, estado_parseo, fuente,
                                      emisor_cedula, emisor_nombre, fecha_emision)
  select 'prueba-224m', c.clave, 'factura', 'CRC', 1, 'prueba-224m/' || c.clave || '.xml', md5(c.clave) || md5(c.clave || 'b'), 'ok',
         'prueba-224m', '31010002' || lpad(c.em::text, 4, '0'), 'Proveedor ficticio 224-' || c.em, c.fecha
    from _c224m c;
  insert into public.fe_lineas (comprobante_id, numero_linea, codigo_comercial, cabys, detalle, cantidad, unidad, unidad_comercial,
                                subtotal, monto_total, impuesto_neto)
  select f.id, k, case when c.em = 1 then 'P' || lpad(((c.n * 7 + k) % 100)::text, 2, '0') else 'X' || lpad(((c.n + k) % 9)::text, 2, '0') end,
         '2300000000000', 'Artículo ficticio ' || k, (1 + (c.n + k) % 4)::numeric, 'Unid', 'Unid',
         (1 + (c.n + k) % 4) * (1000 + ((c.n * 7 + k) % 100) * 10), null, 0
    from _c224m c join public.fe_comprobantes f on f.clave = c.clave
    cross join generate_series(1, case when c.em = 1 then 5 else 4 end) k;
  -- reglas: 100 del emisor 1 (P00..P99; las P00..P05 al artículo 1: 6 reglas, el máximo de prod) + 531 de los demás
  insert into public.inv_linea_producto (location_id, proveedor, llave, codigo_comercial, cabys, detalle_norm, unidad, producto_id, factor,
                                         creado_por, creado_rol)
  select 'prueba-224m', r.prov, public._inv_llave(r.cod, '2300000000000', 'x', 'unid'), r.cod, '2300000000000', null, 'unid',
         (select p.id from public.inv_productos p where p.location_id = 'prueba-224m' and p.nombre = 'Producto ficticio 224-' || lpad(r.prod::text, 4, '0')),
         1, v_owner, 'owner'
    from (select '310100020001' as prov, 'P' || lpad(g::text, 2, '0') as cod, case when g < 6 then 1 else 1 + g end as prod
            from generate_series(0, 99) g
          union all
          select '31010002' || lpad(e::text, 4, '0'), 'X' || lpad(g::text, 2, '0'), 101 + ((e * 9 + g) % 1100)
            from generate_series(2, 60) e cross join generate_series(0, 8) g) r;
  analyze public.fe_comprobantes; analyze public.fe_lineas; analyze public.inv_linea_producto;
  perform set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  x := public.inv_compras_sincronizar('prueba-224m');
  analyze public.inv_movimientos;
  select p.id into v_org from public.inv_productos p where p.location_id = 'prueba-224m' and p.nombre = 'Producto ficticio 224-0001';
  select p.id into v_dst from public.inv_productos p where p.location_id = 'prueba-224m' and p.nombre = 'Producto ficticio 224-1221';
  select r.proveedor, r.codigo_comercial, r.producto_id into v_regla from public.inv_linea_producto r
   where r.location_id = 'prueba-224m' and r.vigente and r.producto_id = v_org order by r.codigo_comercial limit 1;
  v_semilla := jsonb_build_object('fe', (select count(*) from public.fe_comprobantes where fuente = 'prueba-224m'),
    'lineas', (select count(*) from public.fe_lineas l join public.fe_comprobantes c on c.id = l.comprobante_id where c.fuente = 'prueba-224m'),
    'reglas', (select count(*) from public.inv_linea_producto where location_id = 'prueba-224m' and vigente),
    'movimientos', (select count(*) from public.inv_movimientos where location_id = 'prueba-224m'),
    'reglas_origen', (select count(*) from public.inv_linea_producto where vigente and producto_id = v_org),
    'compras_origen', (select count(*) from public.inv_movimientos where producto_id = v_org and estado <> 'reemplazado'));
  for i in 1..5 loop
    o := '{}';
    begin
      t0 := clock_timestamp(); x := public.inv_compras_sincronizar('prueba-224m');
      o := o || jsonb_build_object('sync_nada', round((extract(epoch from clock_timestamp() - t0) * 1000)::numeric, 1));
      t0 := clock_timestamp();
      x := public.inv_linea_resolver('prueba-224m', v_regla.proveedor, v_regla.codigo_comercial, '2300000000000', 'x', 'Unid', 'producto',
                                     v_dst, 1, null);
      o := o || jsonb_build_object('resolver_regla', round((extract(epoch from clock_timestamp() - t0) * 1000)::numeric, 1));
      raise exception using errcode = 'P0224', message = o::text;
    exception when sqlstate 'P0224' then o := sqlerrm::jsonb;
    end;
    begin
      t0 := clock_timestamp(); x := public.inv_producto_reasignar(v_org, v_dst, false, null, false);
      o := o || jsonb_build_object('vista', round((extract(epoch from clock_timestamp() - t0) * 1000)::numeric, 1));
      t0 := clock_timestamp(); x := public.inv_producto_reasignar(v_org, v_dst, true, null, false);
      o := o || jsonb_build_object('reasignar', round((extract(epoch from clock_timestamp() - t0) * 1000)::numeric, 1),
                                   'reglas', (x ->> 'reglas')::int, 'compras_pasadas', (x ->> 'movimientos')::int);
      v_id := (x ->> 'id')::uuid;
      t0 := clock_timestamp(); x := public.inv_producto_reasignacion_deshacer(v_id, 'medición');
      o := o || jsonb_build_object('deshacer', round((extract(epoch from clock_timestamp() - t0) * 1000)::numeric, 1),
                                   'compras_devueltas', (x ->> 'movimientos')::int);
      raise exception using errcode = 'P0224', message = o::text;
    exception when sqlstate 'P0224' then o := sqlerrm::jsonb;
    end;
    v_res := v_res || jsonb_build_array(o);
  end loop;
  raise exception '%', jsonb_build_object('semilla', v_semilla,
    'md5_224', (select jsonb_object_agg(p.proname, md5(regexp_replace(p.prosrc, '\s', '', 'g'))) from pg_proc p
                 where p.proname in ('inv_producto_reasignar', 'inv_producto_reasignacion_deshacer', '_inv_regla_a_activo')),
    'mediana_ms', (select jsonb_object_agg(k, (select percentile_disc(0.5) within group (order by (e ->> k)::numeric) from jsonb_array_elements(v_res) e))
                   from unnest(array['sync_nada', 'resolver_regla', 'vista', 'reasignar', 'deshacer']) k),
    'rondas', v_res)::text;
end
$med224$;
"""


def medir(local: bool = False) -> str:
    mig = MIG.read_text()
    pre = 'begin;\n' + (PRELUDIO.read_text() + '\n' + PRELUDIO_211.read_text() + '\n' if local else '') + mig + '\n'
    return pre + compactar(MEDIR) + '\nrollback;\n'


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
            ratio = d / a if a else float('inf')
            bien = bien and ratio <= m['max_x']
            txt += f"; ×{ratio:.2f} de {m['contra']} {a} ms, meta ≤ ×{m['max_x']}"
        out.append(f"{'✓' if bien else '✗'} {txt})")
    return out


if __name__ == '__main__':
    a = sys.argv[1:]
    local = '--local' in a
    conn = a[a.index('--psql') + 1] if '--psql' in a else None
    if conn and 'yiczgdti' in conn:
        sys.exit('224_pruebas: nunca contra PROD')
    if '--lista' in a:
        for k, (_, caen) in MUTACIONES.items():
            print(f'{k}: caen {", ".join(sorted(caen))}')
        print('METAS (P2): ' + json.dumps(METAS, ensure_ascii=False))
        sys.exit(0)
    if '--staging-medir' in a:
        _, txt = api_staging(medir(False))
        res = json_del_error(txt)
        if res is None:
            sys.exit(txt[:1500])
        print(json.dumps(res, indent=1, ensure_ascii=False))
        lineas = contra_metas(res)
        print('\n'.join(lineas))
        sys.exit(1 if any(x.startswith('✗') for x in lineas) else 0)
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
    staging = '--staging' in a
    if not conn and not staging:
        sys.exit(__doc__)
    ejecutar = (lambda sql: correr_staging(sql)) if staging else (lambda sql: correr(conn, sql))
    if mutar is None:
        res, salida = ejecutar(armar(local))
        print(salida)
        sys.exit(0 if res and all(res.values()) else 1)
    nombres = list(MUTACIONES) if mutar == 'todas' else [mutar]
    malas = 0
    for nombre in nombres:
        res, salida = ejecutar(armar(local, nombre))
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
