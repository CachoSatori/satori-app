#!/usr/bin/env python3
"""
Arma y corre scripts/sql/218_pruebas.sql (guarda ×3 del costo: la referencia ignora las compras que la corrida va a dejar
«reemplazado»: regla cambiada, factura anulada por sus notas, comprobante fuera del P&L) y la medición con volumen de prod
(P2, R39). Todo termina en ROLLBACK.

  python3 scripts/sql/218_pruebas.py --armar [--local] [--mutar X]      # imprime la batería armada (psql)
  python3 scripts/sql/218_pruebas.py --psql "<conexión>" [--local] [--mutar todas | X]   # corre y dice si muerde
  python3 scripts/sql/218_pruebas.py --lista                             # mutaciones y casos que tienen que caer
  python3 scripts/sql/218_pruebas.py --medir [--local] [--psql "<conexión>"]   # P2: UN bloque DO (sirve para el conector de
                                                                         # STAGING); el resultado sale como ERROR JSON y,
                                                                         # con --psql, se compara contra METAS

--local: suma scripts/sql/207_preludio_local.sql y 211_preludio_local.sql (esquema REAL de staging/prod, R38) para un
  Postgres 16 armado con `HASTA=217 PGHOST=… PGPORT=… PGUSER=… bash scripts/sql/local_armar_base.sh <base>`.
Necesita la 217 (y la 212, 209) y NO la 218. Staging (ref hwiatgic…) o local. Nunca contra PROD (ref yiczgdti…).
"""
from __future__ import annotations
import hashlib, json, re, subprocess, sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from sql_compacto import compactar  # noqa: E402  (R37: respeta los cuerpos dollar-quoted)

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/218_inv_guarda_x3_referencia.sql'
ROLLBACK = RAIZ / 'scripts/sql/218_rollback.sql'
PRELUDIO = RAIZ / 'scripts/sql/207_preludio_local.sql'
PRELUDIO_211 = RAIZ / 'scripts/sql/211_preludio_local.sql'
BATERIA = RAIZ / 'scripts/sql/218_pruebas.sql'

_REGLA = "          or (exists (select 1 from public.inv_linea_producto rg where rg.id = m.regla_id and rg.vigente)\n"
_ANUL = "              and not (coalesce(p_anul, '{}'::jsonb) ? m.fe_comprobante_id::text)\n"
_PL = ("              and exists (select 1 from public.fe_comprobantes_pl c\n"
       "                           where c.id = m.fe_comprobante_id and c.location_id = m.location_id)))\n")
_LLAMADA = "      v_ult := public._inv_costo_referencia(r.producto_id, v_anul);\n"

# nombre → ([(texto, reemplazo)] sobre la migración, ids de casos que tienen que caer). Toda mutación que cambia un cuerpo
# cambia su md5: cae además el 8 (y el 94 si es el de sincronizar), que se listan solo donde corresponde.
MUTACIONES: dict[str, tuple[list[tuple[str, str]], set[str]]] = {
    # la referencia no mira si la regla sigue vigente (el caso del 2-dic)
    'ref_sin_regla': ([(_REGLA, "          or (true\n")], {'1a', '5c'}),
    # la referencia no mira las facturas anuladas por sus notas en esta corrida
    'ref_sin_anuladas': ([(_ANUL, "")], {'3', '5b'}),
    # la referencia no mira si el comprobante sigue en el P&L (rechazado, reclasificado)
    'ref_sin_pl': ([(_PL, "              and true))\n")], {'4'}),
    # la referencia toma también las compras ya «reemplazado»
    'ref_con_reemplazadas': ([("   where m.producto_id = p_producto and m.tipo = 'compra' and m.estado = 'vigente'\n",
                               "   where m.producto_id = p_producto and m.tipo = 'compra' and m.estado <> 'a_confirmar'\n")], {'6'}),
    # la referencia deja afuera las compras de foto
    'ref_sin_foto': ([("     and (m.origen <> 'fe'\n", "     and (false\n")], {'5d'}),
    # sincronizar sigue con la consulta vieja (no usa la función nueva)
    'sync_consulta_vieja': ([(_LLAMADA, "      select m.costo_crc into v_ult from public.inv_movimientos m\n"
                                        "       where m.producto_id = r.producto_id and m.tipo = 'compra' and m.estado = 'vigente'\n"
                                        "       order by m.fecha desc, m.creado_en desc, m.id desc limit 1;\n")],
                            {'1a', '3', '4', '8', '94'}),
    # sincronizar no le pasa las anuladas a la función
    'sync_sin_anuladas': ([(_LLAMADA, "      v_ult := public._inv_costo_referencia(r.producto_id, '{}'::jsonb);\n")], {'3', '8', '94'}),
    # la función queda ejecutable por authenticated
    'ref_abierta': ([("revoke all on function public._inv_costo_referencia(uuid, jsonb) from public, anon, authenticated;\n",
                      "grant execute on function public._inv_costo_referencia(uuid, jsonb) to authenticated;\n")], {'7'}),
    # ronda 2 · el chequeo del P&L no mira el local (comprobante reclasificado a otro local)
    'pl_sin_local': ([("                           where c.id = m.fe_comprobante_id and c.location_id = m.location_id)))\n",
                       "                           where c.id = m.fe_comprobante_id)))\n")], {'4b'}),
    # ronda 2 · la referencia toma también las NC
    'ref_sin_tipo': ([("   where m.producto_id = p_producto and m.tipo = 'compra' and m.estado = 'vigente'\n",
                       "   where m.producto_id = p_producto and m.estado = 'vigente'\n")], {'5e'}),
    # ronda 2 · desempate invertido (creado_en, después id)
    'desempate_creado_invertido': ([("   order by m.fecha desc, m.creado_en desc, m.id desc\n", "   order by m.fecha desc, m.creado_en asc, m.id desc\n")],
                                   {'5f'}),
    'desempate_id_invertido': ([("   order by m.fecha desc, m.creado_en desc, m.id desc\n", "   order by m.fecha desc, m.creado_en desc, m.id asc\n")],
                               {'5g'}),
    # ronda 2 · inv_foto_confirmar sigue con la consulta vieja
    'foto_consulta_vieja': ([("  v_ult := public._inv_costo_referencia(p_producto, '{}'::jsonb);   -- 218: la misma referencia que inv_compras_sincronizar\n",
                              "  select m.costo_crc into v_ult from public.inv_movimientos m\n"
                              "   where m.producto_id = p_producto and m.tipo = 'compra' and m.estado = 'vigente'\n"
                              "   order by m.fecha desc, m.creado_en desc, m.id desc limit 1;\n")], {'8b', '8'}),
    # ronda 2 · sin la guarda md5 de inv_foto_confirmar
    'sin_guarda_md5_foto': ([("    raise exception '218: public.inv_foto_confirmar no es la de la 209 (md5 distinto): se para sin tocar nada';",
                              "    null;")], {'93b'}),
    # sin la guarda de md5 del cuerpo vivo
    'sin_guarda_md5': ([("    raise exception '218: public.inv_compras_sincronizar no es la de la 212 (md5 distinto): se para sin tocar nada';",
                         "    null;")], {'93'}),
}

# P2 (formato del runner de batería: max_ms y max_x contra el antes). El × es ×2 porque en la máquina local el testigo
# (sync_nada, que no pasa por el cambio) varió ×0,79–×1,33 entre corridas y una ronda suelta llegó a ×7 (2 núcleos); el techo absoluto es el que importa (8 s del rol). Prod (3-dic, solo lectura, conteos): ~1217 FE, ~5825
# líneas, 435 reglas a producto vigentes, ~4770 movimientos. La semilla queda en el mismo orden de magnitud.
METAS = {
    'sync_inicial': {'max_ms': 8000, 'max_x': 2.0},     # sincronizar con el ledger vacío (inserta ~4500 compras: la función
                                                        # nueva corre una vez por compra insertada)
    'sync_nada': {'max_ms': 3000, 'max_x': 2.0},        # sincronizar sin nada nuevo (no llama a la función nueva: testigo de ruido)
    'resolver_regla': {'max_ms': 3000, 'max_x': 2.0},   # corregir el factor de una regla con ~30 líneas (el caso del 2-dic)
}


def md5_cuerpo(texto: str, fn: str) -> str:
    m = re.search(r'create (?:or replace )?function public\.' + fn + r'\([\s\S]*?as \$function\$([\s\S]*?)\$function\$;', texto)
    assert m, fn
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
    assert '$rb218$' not in rb
    return '$rb218$' + rb + '$rb218$'


def armar(local: bool, mutar: str | None = None) -> str:
    s = BATERIA.read_text()
    mig = migracion(mutar)
    sano = MIG.read_text()
    assert '$mig218$' not in mig
    s = s.replace('-- @@preludio@@', PRELUDIO.read_text() + '\n' + PRELUDIO_211.read_text() if local else '-- (sin preludio: staging)')
    s = s.replace('-- @@218@@', mig)
    s = s.replace('@@218_texto@@', '$mig218$' + mig + '$mig218$')
    s = s.replace('@@218_rollback_texto@@', rollback_texto())
    # los md5 esperados salen de la migración SANA (una mutación de un cuerpo hace caer el 8)
    s = s.replace('@@md5_sync@@', md5_cuerpo(sano, 'inv_compras_sincronizar')).replace('@@md5_foto@@', md5_cuerpo(sano, 'inv_foto_confirmar'))
    assert not re.search(r'@@(preludio|218\w*|md5_\w+)@@', s)
    return s


def correr(conn: str, sql: str) -> tuple[dict[str, bool], str]:
    if 'yiczgdti' in conn:
        sys.exit('218_pruebas: nunca contra PROD')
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
MEDIR = r"""
do $med218$
declare
  v_owner uuid := '00000000-0000-4000-8218-00000000aa01';
  v_cuenta text;
  v_antes jsonb := '[]';
  v_desp  jsonb := '[]';
  v_semilla jsonb;
  v_regla record;
  t0 timestamptz;
  o  jsonb;
  x  jsonb;
begin
  -- ── semilla ficticia ──────────────────────────────────────────────────────────────────────────────
  insert into public.locations (id, name, is_active) values ('prueba-218m', 'Local de prueba 218 medir', false) on conflict (id) do nothing;
  insert into auth.users (id, raw_user_meta_data) values (v_owner, '{"full_name":"Ficticio 218 medir"}');
  update public.profiles set role = 'owner', is_active = true where id = v_owner;
  select c.id into v_cuenta from public.pl_cuentas c where c.activo order by c.orden limit 1;
  insert into public.inv_productos (location_id, nombre, unidad, area, categoria, cuenta_pl, creado_por, creado_rol)
  select 'prueba-218m', 'Producto ficticio 218-' || lpad(n::text, 3, '0'), 'ud', 'cocina', 'alimentos', v_cuenta, v_owner, 'owner'
    from generate_series(1, 390) n;
  -- 1200 FE: n 1..580 = emisor 1 (5 líneas, 100 códigos); el resto, 59 emisores más (4 líneas, 9 códigos c/u)
  create temp table _c218m on commit drop as
  select n, case when n <= 580 then 1 else 2 + n % 59 end as em,
         'Z218' || lpad(n::text, 46, '0') as clave,
         timestamptz '2025-06-01 10:00:00-06' + n * interval '8 hours' as fecha
    from generate_series(1, 1200) n;
  insert into public.fe_comprobantes (location_id, clave, tipo, moneda, tipo_cambio, xml_path, xml_sha256, estado_parseo, fuente,
                                      emisor_cedula, emisor_nombre, fecha_emision)
  select 'prueba-218m', c.clave, 'factura', 'CRC', 1, 'prueba-218m/' || c.clave || '.xml', md5(c.clave) || md5(c.clave || 'b'), 'ok',
         'prueba-218m', '31010002' || lpad(c.em::text, 4, '0'), 'Proveedor ficticio 218-' || c.em, c.fecha
    from _c218m c;
  insert into public.fe_lineas (comprobante_id, numero_linea, codigo_comercial, cabys, detalle, cantidad, unidad, unidad_comercial,
                                subtotal, monto_total, impuesto_neto)
  select f.id, k, case when c.em = 1 then 'P' || lpad(((c.n * 7 + k) % 100)::text, 2, '0') else 'X' || lpad(((c.n + k) % 9)::text, 2, '0') end,
         '2300000000000', 'Artículo ficticio ' || k, (1 + (c.n + k) % 4)::numeric, 'Unid', 'Unid',
         (1 + (c.n + k) % 4) * (1000 + ((c.n * 7 + k) % 100) * 10) * case when c.n % 97 = 0 and k = 1 then 10 else 1 end, null, 0
    from _c218m c join public.fe_comprobantes f on f.clave = c.clave
    cross join generate_series(1, case when c.em = 1 then 5 else 4 end) k;
  -- 435 reglas: 100 del emisor 1 (P00..P99) + 59 × 9 = 531 posibles de los demás → se toman 335
  insert into public.inv_linea_producto (location_id, proveedor, llave, codigo_comercial, cabys, detalle_norm, unidad, producto_id, factor,
                                         creado_por, creado_rol)
  select 'prueba-218m', r.prov, public._inv_llave(r.cod, '2300000000000', 'x', 'unid'), r.cod, '2300000000000', null, 'unid',
         (select p.id from public.inv_productos p where p.location_id = 'prueba-218m' and p.nombre = 'Producto ficticio 218-' || lpad(r.prod::text, 3, '0')),
         r.factor, v_owner, 'owner'
    from (select '310100020001' as prov, 'P' || lpad(g::text, 2, '0') as cod, 1 + g as prod, case when g % 5 = 0 then 12 else 1 end::numeric as factor
            from generate_series(0, 99) g
          union all
          select * from (select '31010002' || lpad(e::text, 4, '0'), 'X' || lpad(g::text, 2, '0'), 101 + ((e * 9 + g) % 289), 1::numeric
                           from generate_series(2, 60) e cross join generate_series(0, 8) g order by e, g limit 335) z) r;
  analyze public.fe_comprobantes; analyze public.fe_lineas; analyze public.inv_linea_producto;
  perform set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  v_semilla := jsonb_build_object('fe', (select count(*) from public.fe_comprobantes where fuente = 'prueba-218m'),
    'lineas', (select count(*) from public.fe_lineas l join public.fe_comprobantes c on c.id = l.comprobante_id where c.fuente = 'prueba-218m'),
    'reglas', (select count(*) from public.inv_linea_producto where location_id = 'prueba-218m' and vigente));
  -- la regla del emisor 1 con más líneas (la que se corrige)
  select r.proveedor, r.codigo_comercial, r.producto_id, r.factor into v_regla from public.inv_linea_producto r
   where r.location_id = 'prueba-218m' and r.vigente and r.proveedor = '310100020001' and r.factor = 1 order by r.codigo_comercial limit 1;

  -- ── ANTES (212/209) y DESPUÉS (218) alternados en 3 rondas; cada operación se deshace ───────────────
  for i in 1..6 loop
    if i % 2 = 0 then execute @@218_texto@@; end if;
    o := '{}';
    begin
      t0 := clock_timestamp(); x := public.inv_compras_sincronizar('prueba-218m');
      o := o || jsonb_build_object('sync_inicial', round((extract(epoch from clock_timestamp() - t0) * 1000)::numeric, 1),
                                   'movimientos', (x ->> 'insertados')::int, 'a_confirmar', (x ->> 'a_confirmar')::int);
      t0 := clock_timestamp(); x := public.inv_compras_sincronizar('prueba-218m');
      o := o || jsonb_build_object('sync_nada', round((extract(epoch from clock_timestamp() - t0) * 1000)::numeric, 1));
      t0 := clock_timestamp();
      x := public.inv_linea_resolver('prueba-218m', v_regla.proveedor, v_regla.codigo_comercial, '2300000000000', 'x', 'Unid', 'producto',
                                     v_regla.producto_id, 10, null);
      o := o || jsonb_build_object('resolver_regla', round((extract(epoch from clock_timestamp() - t0) * 1000)::numeric, 1),
                                   'resolver_insertados', (x #>> '{sincronizado,insertados}')::int,
                                   'resolver_a_confirmar', (x #>> '{sincronizado,a_confirmar}')::int);
      raise exception using errcode = 'P0218', message = o::text;
    exception when sqlstate 'P0218' then o := sqlerrm::jsonb;
    end;
    if i % 2 = 0 then
      v_desp := v_desp || jsonb_build_array(o);
      execute @@218_rollback_texto@@;
    else
      v_antes := v_antes || jsonb_build_array(o);
    end if;
  end loop;
  raise exception '%', jsonb_build_object('semilla', v_semilla,
    'antes_ms', (select jsonb_object_agg(k, (select percentile_disc(0.5) within group (order by (e ->> k)::numeric) from jsonb_array_elements(v_antes) e))
                   from unnest(array['sync_inicial', 'sync_nada', 'resolver_regla']) k),
    'despues_ms', (select jsonb_object_agg(k, (select percentile_disc(0.5) within group (order by (e ->> k)::numeric) from jsonb_array_elements(v_desp) e))
                   from unnest(array['sync_inicial', 'sync_nada', 'resolver_regla']) k),
    'antes', v_antes, 'despues', v_desp)::text;
end
$med218$;
"""


def medir(local: bool = False) -> str:
    mig = MIG.read_text()
    assert '$mig218$' not in mig
    pre = 'begin;\n' + PRELUDIO.read_text() + '\n' + PRELUDIO_211.read_text() + '\n' if local else ''
    return pre + compactar(MEDIR.replace('@@218_texto@@', '$mig218$' + mig + '$mig218$')
                           .replace('@@218_rollback_texto@@', rollback_texto()))


def contra_metas(r: dict) -> list[str]:
    out = []
    for k, m in METAS.items():
        a, d = r['antes_ms'].get(k), r['despues_ms'].get(k)
        ratio = d / a if a else float('inf')
        bien = d < m['max_ms'] and ratio <= m['max_x']
        out.append(f"{'✓' if bien else '✗'} {k}: {a} → {d} ms (×{ratio:.2f}; meta < {m['max_ms']} ms y ≤ ×{m['max_x']})")
    return out


if __name__ == '__main__':
    a = sys.argv[1:]
    local = '--local' in a
    conn = a[a.index('--psql') + 1] if '--psql' in a else None
    if conn and 'yiczgdti' in conn:
        sys.exit('218_pruebas: nunca contra PROD')
    if '--lista' in a:
        for k, (_, caen) in MUTACIONES.items():
            print(f'{k}: caen {", ".join(sorted(caen))}')
        print('METAS (P2): ' + ', '.join(f"{k} < {v['max_ms']} ms y ≤ ×{v['max_x']}" for k, v in METAS.items()))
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
