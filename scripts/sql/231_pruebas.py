#!/usr/bin/env python3
"""
Arma y corre scripts/sql/231_pruebas.sql (proveedor único, SPEC-flujo-compras-stock C-5) y la medición P2 con volumen de
prod ×3. Todo termina en ROLLBACK.

  python3 scripts/sql/231_pruebas.py --armar [--local] [--mutar X]      # imprime la batería armada (psql)
  python3 scripts/sql/231_pruebas.py --psql "<conexión>" [--local] [--mutar todas | X]   # corre y dice si muerde
  python3 scripts/sql/231_pruebas.py --staging [--mutar todas | X]       # STAGING por la Management API (ref FIJO; la
                                                                         # corre la sesión de CC del dueño)
  python3 scripts/sql/231_pruebas.py --staging-medir                     # P2 en STAGING (ídem)
  python3 scripts/sql/231_pruebas.py --lista                             # mutaciones y casos que tienen que caer
  python3 scripts/sql/231_pruebas.py --medir [--local] [--psql "<conexión>"]   # P2: UN bloque DO; el resultado sale como
                                                                         # ERROR JSON (antes_ms / despues_ms)

--local: suma los preludios 207, 211, 215 y 231 (esquema REAL de staging/prod, R38) y la 215 (la base local no la puede
  aplicar sola: R38) para un Postgres 16 armado con `HASTA=230 PGHOST=… PGPORT=… PGUSER=… bash scripts/sql/local_armar_base.sh <base>`.
Necesita la 215 y la 217 y NO la 231. Staging (ref hwiatgic…) o local. Nunca contra PROD (ref yiczgdti…).
"""
from __future__ import annotations
import json, os, re, subprocess, sys, urllib.error, urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from sql_compacto import compactar  # noqa: E402  (R37: respeta los cuerpos dollar-quoted)

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/231_proveedor_unico.sql'
ROLLBACK = RAIZ / 'scripts/sql/231_rollback.sql'
PRELUDIOS = [RAIZ / 'scripts/sql/207_preludio_local.sql', RAIZ / 'scripts/sql/211_preludio_local.sql',
             RAIZ / 'scripts/sql/215_preludio_local.sql', RAIZ / 'scripts/sql/231_preludio_local.sql']
MIG_215 = RAIZ / 'supabase/migrations/215_suppliers_datos_pago_owner.sql'
BATERIA = RAIZ / 'scripts/sql/231_pruebas.sql'
REF_STAGING = 'hwiatgicyyqyezqwldia'   # SOLO staging (regla 7): fijo, no se pasa por argumento

# nombre → ([(texto, reemplazo)] sobre la migración, ids de casos que tienen que caer)
MUTACIONES: dict[str, tuple[list[tuple[str, str]], set[str]]] = {
    # sin el índice único: dos activos con la misma cédula pasan
    'sin_indice': ([("create unique index suppliers_cedula_activa_uq on public.suppliers (cedula) where is_active and cedula is not null;\n", "")],
                   {'4', '4b', '5b'}),
    # el índice mira también los inactivos (la historia de un proveedor dado de baja frenaría)
    'indice_con_inactivos': ([("create unique index suppliers_cedula_activa_uq on public.suppliers (cedula) where is_active and cedula is not null;\n",
                               "create unique index suppliers_cedula_activa_uq on public.suppliers (cedula) where cedula is not null;\n")], {'5a'}),
    # sin normalizar la cédula
    'sin_normalizar': ([("  new.cedula := public._cedula_norm(new.cedula);\n  new.razon_social", "  new.razon_social")], {'4b'}),
    # cualquiera cambia la cédula
    'sin_guarda_rol': ([("  if not v_int and v_rol not in ('owner', 'sistema') then\n    raise exception 'SOLO_DUENO: solo el dueño puede cambiar la cédula",
                         "  if false then\n    raise exception 'SOLO_DUENO: solo el dueño puede cambiar la cédula")], {'6a', '7', '7b'}),
    # cualquiera da de alta con cédula
    'sin_guarda_alta': ([("       and not v_int and v_rol not in ('owner', 'sistema') then\n      raise exception 'SOLO_DUENO: la cédula de un proveedor la carga",
                          "       and false then\n      raise exception 'SOLO_DUENO: la cédula de un proveedor la carga")], {'6b'}),
    # el relleno pisa updated_at (cambia lo que ya existía)
    'relleno_toca_updated_at': ([("alter table public.suppliers disable trigger trg_suppliers_updated_at;\n", "")], {'2'}),
    # sin relleno
    # sin relleno (y sin su chequeo, que si no frena la migración entera)
    'sin_relleno': ([("  from public.fe_emisor_proveedor ep\n where ep.supplier_id = s.id and ep.activo;\n",
                      "  from public.fe_emisor_proveedor ep\n where ep.supplier_id = s.id and ep.activo and false;\n"),
                     ("    raise exception '231: un vínculo activo tiene una cédula que no queda normalizada igual en el proveedor: se para sin tocar nada';", "    null;")],
                    {'1a', '3b'}),
    # el vínculo no sigue al proveedor
    'sin_derivado': ([("create trigger trg_suppliers_vinculo_derivado after insert or update of cedula, is_active on public.suppliers\n  for each row execute function public._suppliers_vinculo_derivado();\n", "")],
                     {'8a', '8c', '8d', '8e', '15b', '16c', '16d', '17b', '17h'}),
    # desactivar el proveedor deja el vínculo activo
    'derivado_ignora_baja': ([("     and (old.cedula is distinct from new.cedula or not new.is_active) then\n",
                               "     and (old.cedula is distinct from new.cedula) then\n")], {'8d'}),
    # lo que escribe la pantalla de hoy no llega al proveedor
    'sin_a_supplier': ([("create trigger trg_fe_emisor_proveedor_a_supplier before insert or update on public.fe_emisor_proveedor\n  for each row execute function public._fe_emisor_proveedor_a_supplier();\n", "")],
                       {'9a', '9b', '10a', '10b', '11'}),
    # vincular a un proveedor con otra cédula pasa
    'sin_otra_cedula': ([("    if s.cedula is not null and s.cedula <> new.cedula then\n", "    if false then\n")], {'10a'}),
    # vincular a un inactivo pasa
    'sin_inactivo': ([("    if not found or not s.is_active then\n      raise exception 'PROVEEDOR_INACTIVO",
                       "    if false then\n      raise exception 'PROVEEDOR_INACTIVO")], {'10b'}),
    # la lista no descuenta los «no es proveedor»
    'lista_sin_destino': ([("         and not exists (select 1 from public.fe_emisor_destino d where d.cedula = fe.cedula and d.vigente)\n", "")],
                          {'14a'}),
    # la lista mira también antes del corte
    'lista_sin_corte': ([("         and k.fecha_emision >= public.fe_corte_historico()\n         and (p_local", "         and (p_local")], {'12a'}),
    # el manager lee la lista (ronda 2: solo owner y contador)
    'lista_manager': ([("  if v_rol is null or v_rol not in ('owner', 'contador') then\n    raise exception 'Lo ven el dueño y el contador' using errcode = '42501';\n  end if;\n  return coalesce((\n    with fe as",
                        "  if v_rol is null then\n    raise exception 'Lo ven el dueño y el contador' using errcode = '42501';\n  end if;\n  return coalesce((\n    with fe as")],
                      {'13b', '13c'}),
    # el manager lee las marcas y sus notas
    'destino_leer_manager': ([("  for select to authenticated using ((select public.get_my_role())::text in ('owner', 'contador'));",
                               "  for select to authenticated using ((select public.get_my_role())::text in ('owner', 'contador', 'manager'));")], {'14i'}),
    # el manager lee los marcados
    'marcados_manager': ([("  if v_rol is null or v_rol not in ('owner', 'contador') then\n    raise exception 'Lo ven el dueño y el contador' using errcode = '42501';\n  end if;\n  return coalesce((\n    select jsonb_agg",
                           "  if v_rol is null then\n    raise exception 'Lo ven el dueño y el contador' using errcode = '42501';\n  end if;\n  return coalesce((\n    select jsonb_agg")],
                         {'14j'}),
    # el trigger del vínculo directo no mira el rol primero (el manager recibe el 22023 que cuenta algo)
    'vinculo_rol_despues': ([("  if public._proveedor_rol() not in ('owner', 'sistema') then\n    raise exception 'SOLO_DUENO: el vínculo emisor",
                              "  if false then\n    raise exception 'SOLO_DUENO: el vínculo emisor")], {'10d', '10e'}),
    # el auto no respeta lo decidido a mano (V20, V21)
    'auto_ignora_a_mano': ([("  if p_modo = 'auto' and public._emisor_decidido_a_mano(v_ced) then\n", "  if false then\n")], {'16c', '17i', '17j'}),
    # sin desempate por clave: en la lista, en el alta y en el relleno
    'sin_desempate_lista': ([("(array_agg(k.emisor_nombre_comercial order by k.fecha_emision desc nulls last, k.clave desc))[1] as nc,",
                              "(array_agg(k.emisor_nombre_comercial order by k.fecha_emision desc nulls last, k.clave asc))[1] as nc,")], {'12d'}),
    'sin_desempate_alta': ([("   order by k.fecha_emision desc nulls last, k.clave desc\n", "   order by k.fecha_emision desc nulls last, k.clave asc\n")], {'15f'}),
    'sin_desempate_relleno': ([("       razon_social = (select left(btrim(c.emisor_nombre), 200) from public.fe_comprobantes c\n                        where c.emisor_cedula = ep.cedula and nullif(btrim(c.emisor_nombre), '') is not null\n                        order by c.fecha_emision desc nulls last, c.clave desc limit 1)",
                                "       razon_social = (select left(btrim(c.emisor_nombre), 200) from public.fe_comprobantes c\n                        where c.emisor_cedula = ep.cedula and nullif(btrim(c.emisor_nombre), '') is not null\n                        order by c.fecha_emision desc nulls last, c.clave asc limit 1)")],
                              {'1a'}),
    # «no es proveedor» sin nota
    'destino_sin_nota': ([("  if v_nota is null or length(v_nota) < 3 or length(v_nota) > 500 then\n    raise exception 'Escribí por qué no es proveedor",
                           "  if false then\n    raise exception 'Escribí por qué no es proveedor")], {'14b'}),
    # el manager marca
    'destino_manager': ([("  if v_rol is null or v_rol not in ('owner', 'contador') then\n    raise exception 'Marcar un emisor",
                          "  if v_rol is null then\n    raise exception 'Marcar un emisor")], {'14c'}),
    # la decisión se puede borrar
    'destino_borrable': ([("    raise exception 'fe_emisor_destino: las decisiones no se borran' using errcode = '42501';\n", "    return old;\n")],
                         {'14f'}),
    # el contador da de alta
    'alta_contador': ([("  if public._fe_rol_compras() is distinct from 'owner' then\n    raise exception 'Dar de alta",
                        "  if public._fe_rol_compras() not in ('owner', 'contador') then\n    raise exception 'Dar de alta")], {'15a'}),
    # el alta no mira si ya tenía proveedor: crea otro
    'alta_duplica': ([("  if exists (select 1 from public.fe_emisor_proveedor ep where ep.cedula = v_ced and ep.activo) then\n    return jsonb_build_object('cedula', v_ced, 'accion', 'ya_tenia_proveedor');\n",
                       "  if false then\n    return jsonb_build_object('cedula', v_ced, 'accion', 'ya_tenia_proveedor');\n")], {'15c'}),
    # ambiguo crea un tercero
    'ambiguo_crea': ([("    if cardinality(v_ids) > 1 then\n", "    if false then\n")], {'16c'}),
    # sin buscar por nombre: siempre alta (duplica)
    'sin_por_nombre': ([("  if p_modo = 'auto' then\n", "  if false then\n")], {'16c', '17c'}),
    # el trigger no mira el interruptor
    'auto_sin_interruptor': ([("  if not coalesce((select a.proveedor_alta_auto from public.fe_ajustes a where a.id), false) then\n",
                               "  if false then\n")], {'17a'}),
    # el trigger no mira el corte ni el parseo
    'auto_sin_filtros': ([("  if new.estado_parseo <> 'ok' or new.fecha_emision is null or new.fecha_emision < public.fe_corte_historico() then\n",
                           "  if false then\n")], {'17d'}),
    # si resolver falla, la ingesta se frena
    'auto_frena_ingesta': ([("  exception when others then\n    raise warning '231: el emisor de la FE % quedó sin resolver",
                             "  exception when division_by_zero then\n    raise warning '231: el emisor de la FE % quedó sin resolver")], {'17e'}),
    # candidatos a duplicado abiertos a cualquiera de compras
    'duplicados_abierto': ([("    raise exception 'Lo ve el dueño' using errcode = '42501';\n", "    null;\n")], {'18c'}),
    # sin la guarda de md5
    'sin_guarda_md5': ([("    raise exception '231: public._suppliers_guarda_pago no es la de la 215 (md5 distinto): se para sin tocar nada';", "    null;")],
                       {'91'}),
    # sin la guarda de dos cédulas por proveedor
    'sin_guarda_dos_cedulas': ([("    raise exception '231: hay un proveedor con dos cédulas vinculadas activas: lo decide el dueño antes (PASE-231 §6): se para sin tocar nada';", "    null;")],
                               {'92'}),
    # sin la guarda de «ya existe»
    'sin_guarda_existe': ([("    raise exception '231: algo de la 231 ya existe (¿corrió dos veces?): se para sin tocar nada';", "    null;")], {'90'}),
}

# P2 (R39): semilla ×3 de prod (5-dic, solo lectura: 91 proveedores, 21 vínculos, 55 emisores, 251 FE desde el corte, 1 129
# egresos de mercadería). Metas: insertar FE con la 231 (interruptor apagado) no más de ×1,5 que sin ella; la lista y
# los candidatos, techo holgado bajo el statement_timeout del rol (8 s).
METAS = {
    'insertar_fe': {'max_ms': 3000, 'max_x': 1.5},
    'insertar_fe_auto': {'max_ms': 8000},
    'sin_destino': {'max_ms': 1000},
    'duplicados': {'max_ms': 2000},
    'resolver_vista': {'max_ms': 2000},
}


def migracion(mutar: str | None) -> str:
    mig = MIG.read_text()
    if mutar:
        for viejo, nuevo in MUTACIONES[mutar][0]:
            if mig.count(viejo) != 1:
                sys.exit(f'mutación {mutar}: el texto calza {mig.count(viejo)} veces:\n{viejo}')
            mig = mig.replace(viejo, nuevo)
    return mig


def sin_tx(sql: str) -> str:
    sql = re.sub(r'^begin;\n', '', sql, flags=re.M)
    return re.sub(r'^commit;\n', '', sql, flags=re.M)


def rollback_texto() -> str:
    rb = sin_tx(ROLLBACK.read_text())
    assert '$rb231t$' not in rb
    return '$rb231t$' + rb + '$rb231t$'


def preludio() -> str:
    return '\n'.join(p.read_text() for p in PRELUDIOS) + '\n' + sin_tx(MIG_215.read_text())


def armar(local: bool, mutar: str | None = None) -> str:
    s = BATERIA.read_text()
    mig = migracion(mutar)
    assert '$mig231$' not in mig
    s = s.replace('-- @@preludio@@', preludio() if local else '-- (sin preludio: staging)')
    assert s.count('@@231_texto@@') == 1 and s.count('@@231_rollback_texto@@') == 1
    s = s.replace('@@231_texto@@', '$mig231$' + mig + '$mig231$')
    s = s.replace('@@231_rollback_texto@@', rollback_texto())
    assert not re.search(r'@@(preludio|231\w*)@@', s)
    return s


_COLA = re.compile(r"\nselect n, case when ok[\s\S]*\nrollback;\n?$")
_FIN = ("\ndo $fin231$ begin raise exception '231-RESULTADO %', (select jsonb_build_object('total', count(*), 'ok', count(*) filter (where ok),"
        " 'fallan', coalesce(jsonb_agg(split_part(caso, ' ', 1)) filter (where ok is not true), '[]'::jsonb)) from _r231)::text; end $fin231$;\n")


def para_staging(sql: str) -> str:
    out, n = _COLA.subn(lambda _: _FIN, sql)
    assert n == 1, 'no encontré la cola de la batería'
    out = compactar(out)
    assert len(out.encode()) < 100_000, f'el bloque para staging pesa {len(out.encode())} bytes (tope 100 KB)'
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
    m = re.search(r'231-RESULTADO (\{.*?\})(?:"|\\n|$)', txt.replace('\\"', '"'))
    if not m:
        return {}, txt[:1500]
    r = json.loads(m.group(1))
    res = {f'caso{i}': True for i in range(r['ok'])}
    for c in r['fallan']:
        res[c] = False
    return res, json.dumps(r, ensure_ascii=False)


def correr(conn: str, sql: str) -> tuple[dict[str, bool], str]:
    if 'yiczgdti' in conn:
        sys.exit('231_pruebas: nunca contra PROD')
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
# Semilla: 273 proveedores (63 con cédula vinculada), 165 emisores, 753 FE desde el corte (+ 300 anteriores), 3 387
# egresos de mercadería. «antes» = sin la 231 (insertar 150 FE); «después» = con la 231: lo mismo con el interruptor
# apagado y encendido, la lista, la vista previa del resolver y los candidatos a duplicado.
SEMILLA = r"""
  insert into public.locations (id, name, is_active) values ('prueba-231m', 'Local de prueba 231 medir', false) on conflict (id) do nothing;
  insert into auth.users (id, raw_user_meta_data) values (v_owner, '{"full_name":"Ficticio 231 medir"}');
  update public.profiles set role = 'owner', is_active = true where id = v_owner;
  update public.fe_ajustes set corte_historico = now() - interval '60 days';
  insert into public.suppliers (name, is_active, aliases)
  select 'Proveedor ficticio 231m-' || lpad(n::text, 4, '0'), n % 10 <> 0, case when n % 7 = 0 then array['Alias ficticio 231m-' || n] end
    from generate_series(1, 273) n;
  insert into public.fe_emisor_proveedor (cedula, supplier_id)
  select '310100231' || lpad(n::text, 3, '0'), s.id
    from generate_series(1, 63) n join public.suppliers s on s.name = 'Proveedor ficticio 231m-' || lpad((n * 4)::text, 4, '0') and s.is_active;
  insert into public.fe_comprobantes (location_id, clave, tipo, moneda, tipo_cambio, xml_path, xml_sha256, estado_parseo, fuente,
                                      emisor_cedula, emisor_tipo_id, emisor_nombre, emisor_nombre_comercial, fecha_emision)
  select 'prueba-231m', 'Y231' || lpad(n::text, 46, '0'), 'factura', 'CRC', 1, 'prueba-231m/' || n || '.xml', md5('m' || n) || md5('mb' || n), 'ok',
         'prueba-231m', '310100231' || lpad((1 + n % 165)::text, 3, '0'), '02', 'Razón social ficticia 231m-' || (1 + n % 165),
         case when n % 3 = 0 then 'Proveedor ficticio 231m-' || lpad((1 + n % 165)::text, 4, '0') end,
         now() - (n % 120) * interval '1 day'
    from generate_series(1, 1053) n;
  insert into public.cash_movements (created_by, movement_type, amount_crc, description, status, location_id, supplier_id, supplier_name)
  select v_owner, 'egreso_mercaderia', 1000 + n, 'Prueba 231m', case when n % 35 = 0 then 'pendiente' else 'aprobado' end, 'prueba-231m',
         (select s.id from public.suppliers s where s.name = 'Proveedor ficticio 231m-' || lpad((1 + n % 273)::text, 4, '0')), ''
    from generate_series(1, 3387) n;
  analyze public.suppliers; analyze public.fe_comprobantes; analyze public.cash_movements; analyze public.fe_emisor_proveedor;
"""

INSERTAR = r"""
      t0 := clock_timestamp();
      insert into public.fe_comprobantes (location_id, clave, tipo, moneda, tipo_cambio, xml_path, xml_sha256, estado_parseo, fuente,
                                          emisor_cedula, emisor_tipo_id, emisor_nombre, fecha_emision)
      select 'prueba-231m', 'W231' || lpad((i * 1000 + n)::text, 46, '0'), 'factura', 'CRC', 1, 'prueba-231m/w' || n || '.xml',
             md5('w' || i || '-' || n) || md5('wb' || i || '-' || n), 'ok', 'prueba-231m', '310200231' || lpad(n::text, 3, '0'), '02',
             'Emisor ficticio nuevo 231m-' || n, now() - interval '1 day'
        from generate_series(1, 150) n;
"""

MEDIR = r"""
do $med231$
declare
  v_owner uuid := '00000000-0000-4000-8231-00000000aa01';
  v_res jsonb := '[]';
  v_ant jsonb := '[]';
  t0 timestamptz;
  o  jsonb;
  x  jsonb;
begin
@@semilla@@
  perform set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  -- antes: sin la 231
  for i in 1..3 loop
    begin
@@insertar@@
      raise exception using errcode = 'P0231', message = jsonb_build_object('insertar_fe', round((extract(epoch from clock_timestamp() - t0) * 1000)::numeric, 1))::text;
    exception when sqlstate 'P0231' then v_ant := v_ant || jsonb_build_array(sqlerrm::jsonb);
    end;
  end loop;
  execute $m231$@@231_texto@@$m231$;
  analyze public.suppliers;
  for i in 4..6 loop
    o := '{}';
    begin
@@insertar@@
      o := o || jsonb_build_object('insertar_fe', round((extract(epoch from clock_timestamp() - t0) * 1000)::numeric, 1));
      raise exception using errcode = 'P0231', message = o::text;
    exception when sqlstate 'P0231' then o := sqlerrm::jsonb;
    end;
    begin
      update public.fe_ajustes set proveedor_alta_auto = true;
@@insertar@@
      o := o || jsonb_build_object('insertar_fe_auto', round((extract(epoch from clock_timestamp() - t0) * 1000)::numeric, 1),
                                   'altas', (select count(*) from public.suppliers where cedula_origen = 'fe_alta'));
      raise exception using errcode = 'P0231', message = o::text;
    exception when sqlstate 'P0231' then o := sqlerrm::jsonb;
    end;
    t0 := clock_timestamp(); x := public.fe_emisores_sin_destino(null);
    o := o || jsonb_build_object('sin_destino', round((extract(epoch from clock_timestamp() - t0) * 1000)::numeric, 1), 'emisores', jsonb_array_length(x));
    t0 := clock_timestamp(); x := public.fe_emisores_resolver(false);
    o := o || jsonb_build_object('resolver_vista', round((extract(epoch from clock_timestamp() - t0) * 1000)::numeric, 1));
    t0 := clock_timestamp(); x := public.proveedores_duplicados();
    o := o || jsonb_build_object('duplicados', round((extract(epoch from clock_timestamp() - t0) * 1000)::numeric, 1), 'pares', jsonb_array_length(x));
    v_res := v_res || jsonb_build_array(o);
  end loop;
  raise exception '%', jsonb_build_object(
    'semilla', jsonb_build_object('proveedores', (select count(*) from public.suppliers), 'fe', (select count(*) from public.fe_comprobantes where fuente = 'prueba-231m'),
                                  'egresos', (select count(*) from public.cash_movements where location_id = 'prueba-231m')),
    'antes_ms', (select jsonb_object_agg(k, (select percentile_disc(0.5) within group (order by (e ->> k)::numeric) from jsonb_array_elements(v_ant) e))
                   from unnest(array['insertar_fe']) k),
    'despues_ms', (select jsonb_object_agg(k, (select percentile_disc(0.5) within group (order by (e ->> k)::numeric) from jsonb_array_elements(v_res) e))
                     from unnest(array['insertar_fe', 'insertar_fe_auto', 'sin_destino', 'resolver_vista', 'duplicados']) k),
    'rondas', v_res)::text;
end
$med231$;
"""


def medir(local: bool = False) -> str:
    mig = MIG.read_text()
    assert '$m231$' not in mig
    cuerpo = MEDIR.replace('@@semilla@@', SEMILLA).replace('@@insertar@@', INSERTAR).replace('@@231_texto@@', mig)
    pre = 'begin;\n' + (preludio() + '\n' if local else '')
    out = pre + compactar(cuerpo) + '\nrollback;\n'
    assert local or len(out.encode()) < 100_000, 'la medición para staging pesa 100 KB o más'
    return out


def json_del_error(txt: str) -> dict | None:
    t = txt.replace('\\"', '"')
    i = t.find('{"')
    while i != -1:
        try:
            return json.JSONDecoder().raw_decode(t, i)[0]
        except json.JSONDecodeError:
            i = t.find('{"', i + 1)
    return None


def contra_metas(r: dict) -> list[str]:
    out = []
    a, d = r.get('antes_ms', {}), r.get('despues_ms', {})
    for k, m in METAS.items():
        v = d.get(k)
        bien = v is not None and v < m['max_ms']
        txt = f"{k}: {v} ms (meta < {m['max_ms']} ms"
        if m.get('max_x') and a.get(k):
            ratio = v / a[k] if v is not None else float('inf')
            piso = abs(v - a[k]) < 100   # mismo piso relativo del runner del CI
            bien = bien and (ratio <= m['max_x'] or piso)
            txt += f"; ×{ratio:.2f} de antes {a[k]} ms, meta ≤ ×{m['max_x']} o < 100 ms de diferencia"
        out.append(f"{'✓' if bien else '✗'} {txt})")
    return out


if __name__ == '__main__':
    a = sys.argv[1:]
    local = '--local' in a
    conn = a[a.index('--psql') + 1] if '--psql' in a else None
    if conn and 'yiczgdti' in conn:
        sys.exit('231_pruebas: nunca contra PROD')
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
