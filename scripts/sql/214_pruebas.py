#!/usr/bin/env python3
"""
Arma y corre scripts/sql/214_pruebas.sql (cola de compras desde el corte: qué va a «grupos» y qué a «historico», bordes
del corte, la llave a los dos lados, forma, que nada más cambie, el SQL del anexo de la spec, permisos, guarda y vuelta
atrás) y la medición con volumen de prod (P2, R39). Todo termina en ROLLBACK: no deja nada.

  python3 scripts/sql/214_pruebas.py --armar [--local] [--mutar X]      # imprime la batería armada (psql)
  python3 scripts/sql/214_pruebas.py --psql "<conexión>" [--local] [--mutar todas | X]   # corre y dice si muerde
  python3 scripts/sql/214_pruebas.py --lista                             # mutaciones y casos que tienen que caer
  python3 scripts/sql/214_pruebas.py --medir [--psql "<conexión>"]       # P2: UN bloque DO (sirve para el conector de
                                                                         # STAGING); el resultado sale como ERROR JSON y,
                                                                         # con --psql, se compara contra METAS

--local: suma scripts/sql/207_preludio_local.sql y 211_preludio_local.sql (esquema REAL de staging/prod, R38) para un
  Postgres 16 armado con `HASTA=211 PGHOST=/tmp PGPORT=5499 PGUSER=pgv bash scripts/sql/local_armar_base.sh <base>`.
Necesita la 212 y NO la 214; si la base no tiene la 212 (staging al 2-dic), la batería y la medición la aplican ADENTRO
de su transacción descartada. Staging (ref hwiatgic…) o local. Nunca contra PROD (ref yiczgdti…).
"""
from __future__ import annotations
import hashlib, json, re, subprocess, sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from sql_compacto import compactar  # noqa: E402  (R37: respeta los cuerpos dollar-quoted)

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/214_inv_cola_desde_corte.sql'
MIG212 = RAIZ / 'supabase/migrations/212_fe_nc_referencia.sql'
ROLLBACK = RAIZ / 'scripts/sql/214_rollback.sql'
PRELUDIO = RAIZ / 'scripts/sql/207_preludio_local.sql'
PRELUDIO_211 = RAIZ / 'scripts/sql/211_preludio_local.sql'
BATERIA = RAIZ / 'scripts/sql/214_pruebas.sql'

# nombre → ([(texto, reemplazo)] sobre la migración, ids de casos que tienen que caer). Con cualquier mutación caen
# además 90, 90b y 93: la vuelta atrás exige el md5 de la 214 SIN mutar (es lo que tiene que pasar).
MUTACIONES: dict[str, tuple[list[tuple[str, str]], set[str]]] = {
    # grupos sin el filtro del corte: lo histórico vuelve a «pendientes»
    'grupos_sin_corte': ([("     where s.desde_corte   -- 214: solo las líneas desde el corte son pendientes\n", "")],
                         {'1a', '2a', '3a', '5b', '6a', '7a', '7b'}),
    # histórico con lo de después del corte
    'historico_todo': ([("     where not s.desde_corte and s.tipo in", "     where s.tipo in")], {'1b', '2a', '3a', '3b', '4c', '6b', '7a', '7b'}),
    # histórico con las notas de crédito
    'historico_con_nc': ([("     where not s.desde_corte and s.tipo in ('factura', 'tiquete', 'factura_compra')",
                           "     where not s.desde_corte")], {'1b', '5b', '6b', '7a'}),
    # el corte solo por fecha de emisión (una FE sin fecha legible se pierde de las dos listas)
    'corte_sin_llegada': ([("coalesce(c.fecha_emision, x.recibido_en) >= v_corte as desde_corte",
                            "c.fecha_emision >= v_corte as desde_corte")], {'1a', '1b', '2b', '5b', '6a', '6b', '7a'}),
    # corte estricto: la FE emitida justo en el corte pasa a histórico
    'corte_estricto': ([("coalesce(c.fecha_emision, x.recibido_en) >= v_corte as desde_corte",
                         "coalesce(c.fecha_emision, x.recibido_en) > v_corte as desde_corte")], {'1a', '1b', '2a', '6a', '6b', '7a'}),
    # histórico en orden viejo primero
    'historico_orden': ([("order by h.ultima_fecha desc nulls last, h.n desc", "order by h.ultima_fecha asc nulls last, h.n desc")], {'4c'}),
    # histórico sin la lista (la pantalla no tendría qué plegar)
    'sin_historico': ([("    'historico', coalesce(", "    'historico_x', coalesce(")], {'1b', '3a', '3b', '4a', '4c', '5a', '5b', '6b', '7a', '7b'}),
    # guarda
    'sin_guarda_md5': ([("    raise exception '214: public.inv_cola no es la de la 212 (md5 distinto): se para sin tocar nada';", "    null;")], {'91', '92'}),
}

# P2: metas contra el cuerpo de la 212 sobre la MISMA semilla (mediana de 18 muestras por versión, 6 rondas alternadas). «tiempo ≤ al de hoy» (spec §6 fila 2).
METAS: dict[str, float] = {
    'inv_cola': 1.00,            # owner, todos los locales: después / antes ≤ 1,00
    'inv_cola_local': 1.00,      # owner, un local
    'manager_inv_cola': 1.00,    # manager de un local
}


def md5_cuerpo(texto: str) -> str:
    m = re.search(r'create (?:or replace )?function public\.inv_cola\([\s\S]*?as \$function\$([\s\S]*?)\$function\$;', texto)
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


def si_falta_212() -> str:
    m = MIG212.read_text()
    assert '$mig212$' not in m
    return ("do $si212$\nbegin\n  if to_regprocedure('public._fe_notas(text,date)') is null then\n    execute $mig212$"
            + m + "$mig212$;\n  end if;\nend\n$si212$;")


def rollback_texto() -> str:
    rb = ROLLBACK.read_text()
    rb = re.sub(r'^begin;\n', '', rb, flags=re.M)
    rb = re.sub(r'^commit;\n', '', rb, flags=re.M)
    assert '$rb214$' not in rb
    return '$rb214$' + rb + '$rb214$'


def armar(local: bool, mutar: str | None = None) -> str:
    s = BATERIA.read_text()
    mig = migracion(mutar)
    assert '$mig214$' not in mig
    s = s.replace('-- @@preludio@@', PRELUDIO.read_text() + '\n' + PRELUDIO_211.read_text() if local else '-- (sin preludio: staging)')
    s = s.replace('-- @@212_si_falta@@', si_falta_212())
    s = s.replace('-- @@214@@', mig)
    s = s.replace('@@214_texto@@', '$mig214$' + mig + '$mig214$')
    s = s.replace('@@214_rollback_texto@@', rollback_texto())
    s = s.replace('@@md5_214@@', md5_cuerpo(mig))
    assert not re.search(r'@@(preludio|212_si_falta|214\w*|md5_214)@@', s)
    return s


def correr(conn: str, sql: str) -> tuple[dict[str, bool], str]:
    if 'yiczgdti' in conn:
        sys.exit('214_pruebas: nunca contra PROD')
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
# Prod (2-dic, solo lectura, agregados): ~1150 FE desde el 1-jun, ~5600 líneas, 460 reglas (427 a producto, 33 a
# cuenta), 862 líneas sin asociar en 510 llaves (67 / 62 desde el corte), 20 emisores de servicios.
MEDIR = r'''
do $med214$
declare
  v_owner uuid := '00000000-0000-4000-8214-00000000aa01';
  v_mgr   uuid := '00000000-0000-4000-8214-00000000aa02';
  v_antes jsonb;
  v_desp  jsonb;
  v_semilla jsonb;
begin
  -- muestras (ms) de q: n corridas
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
    declare j jsonb := '{}'; x jsonb;
    begin
      perform set_config('request.jwt.claims', json_build_object('sub', own, 'role', 'authenticated')::text, true);
      perform public.inv_cola(null);   -- calentar
      j := j || jsonb_build_object('inv_cola', pg_temp._ms($q$select public.inv_cola(null)$q$, 3));
      j := j || jsonb_build_object('inv_cola_local', pg_temp._ms($q$select public.inv_cola('prueba-214a')$q$, 3));
      x := public.inv_cola('prueba-214a');
      j := j || jsonb_build_object('grupos', jsonb_array_length(x -> 'grupos'), 'historico', coalesce(jsonb_array_length(x -> 'historico'), -1),
                                   'kb', round(length(x::text) / 1024.0));
      perform set_config('request.jwt.claims', json_build_object('sub', mgr, 'role', 'authenticated')::text, true);
      j := j || jsonb_build_object('manager_inv_cola', pg_temp._ms($q$select public.inv_cola(null)$q$, 3));
      perform set_config('request.jwt.claims', '', true);
      return j;
    end $b$$f$;
  -- junta las muestras de varias rondas y deja la mediana de cada medición
  execute $f$create function pg_temp._med(r jsonb) returns jsonb language sql as $b$
    select jsonb_object_agg(k, case when k in ('inv_cola', 'inv_cola_local', 'manager_inv_cola')
             then (select to_jsonb(percentile_disc(0.5) within group (order by u)) from (
                     select (jsonb_array_elements(e -> k))::numeric as u from jsonb_array_elements(r) e) z)
             else r -> 0 -> k end)
      from jsonb_object_keys(r -> 0) k
  $b$$f$;

  -- la 212, si la base no la tiene (staging al 2-dic)
  if to_regprocedure('public._fe_notas(text,date)') is null then
    execute @@212_texto@@;
  end if;

  -- ── semilla ficticia ──────────────────────────────────────────────────────────────────────────────
  insert into public.locations (id, name, is_active) values ('prueba-214a', 'Local de prueba 214a', false),
    ('prueba-214b', 'Local de prueba 214b', false) on conflict (id) do nothing;
  insert into auth.users (id, raw_user_meta_data) values (v_owner, '{"full_name":"Ficticio 214 medir"}'), (v_mgr, '{"full_name":"Ficticio 214 medir B"}');
  update public.profiles set role = 'owner', is_active = true where id = v_owner;
  update public.profiles set role = 'manager', is_active = true where id = v_mgr;
  insert into public.profile_locations (profile_id, location_id) values (v_mgr, 'prueba-214b');
  -- corte = hace 30 días: 900 FE antes, 300 después (prod: corte 1-nov, FE desde el 1-jun)
  update public.fe_ajustes set corte_historico = (((now() at time zone 'America/Costa_Rica')::date - 30) + time '00:00') at time zone 'America/Costa_Rica';
  insert into public.inv_productos (location_id, nombre, unidad, area, categoria, cuenta_pl, creado_por, creado_rol)
  select 'prueba-214a', 'Producto ficticio 214-' || lpad(n::text, 3, '0'), 'ud', 'cocina', 'alimentos', 'alimentos', v_owner, 'owner'
    from generate_series(1, 390) n;
  -- 1200 FE: n ≤ 200 de 20 emisores de servicios (1 línea), el resto de 30 de mercadería (5 líneas, 25 códigos por
  -- emisor → ~750 llaves); 1 de cada 24 en el local b
  create temp table _m214 on commit drop as
  select n,
         case when n <= 200 then 1 + n % 20 else 21 + n % 30 end as em,
         case when n % 24 = 0 then 'prueba-214b' else 'prueba-214a' end as loc,
         '9214' || lpad(n::text, 46, '0') as clave,
         case when n % 4 <> 0 then now() - interval '31 days' - (n % 150) * interval '1 day'
              else now() - interval '1 day' - (n % 28) * interval '1 day' end as fecha,
         (1000 + (n * 37) % 9000)::numeric as total
    from generate_series(1, 1200) n;
  insert into public.fe_comprobantes (location_id, clave, tipo, consecutivo, moneda, tipo_cambio, xml_path, xml_sha256, estado_parseo, fuente,
                                      emisor_cedula, emisor_nombre, fecha_emision, total_comprobante, recibido_en)
  select m.loc, m.clave, case when m.n % 50 = 7 then 'nota_credito' else 'factura' end, lpad(m.n::text, 20, '0'), 'CRC', 1,
         'prueba-214/' || m.clave || '.xml', md5(m.clave) || md5(m.clave || 'b'), 'ok', 'prueba-214',
         '3101000214' || lpad(m.em::text, 2, '0'), 'Proveedor ficticio 214-' || m.em, m.fecha, m.total, m.fecha
    from _m214 m;
  insert into public.fe_lineas (comprobante_id, numero_linea, codigo_comercial, cabys, detalle, cantidad, unidad, subtotal, monto_total, impuesto_neto)
  select f.id, k,
         case when m.n <= 200 then 'S' || lpad(m.em::text, 2, '0') else 'G' || lpad(((m.n * 7 + k * 13) % 25)::text, 2, '0') end,
         case when m.n <= 200 then (case when m.em % 2 = 0 then '6921000000000' else '8410000000000' end) else '2300000000000' end,
         'Artículo ficticio ' || k, (1 + (m.n + k) % 4)::numeric,
         case when m.n <= 200 then (case when m.em % 2 = 0 then 'm³' else 'Sp' end) else 'Unid' end,
         round(m.total / case when m.n <= 200 then 1 else 5 end, 2), round(m.total / case when m.n <= 200 then 1 else 5 end, 2), 0
    from _m214 m join public.fe_comprobantes f on f.clave = m.clave
    cross join generate_series(1, case when m.n <= 200 then 1 else 5 end) k;
  -- ~430 reglas a producto y ~30 a cuenta (local a): la mitad de las llaves de mercadería queda sin asociar
  insert into public.inv_linea_producto (location_id, proveedor, llave, codigo_comercial, cabys, unidad, producto_id, factor, creado_por, creado_rol)
  select 'prueba-214a', '3101000214' || lpad(e::text, 2, '0'), public._inv_llave('G' || lpad(g::text, 2, '0'), null, null, 'unid'),
         'G' || lpad(g::text, 2, '0'), '2300000000000', 'unid',
         (select p.id from public.inv_productos p where p.location_id = 'prueba-214a' and p.nombre = 'Producto ficticio 214-' || lpad((1 + (e * 25 + g) % 390)::text, 3, '0')),
         1, v_owner, 'owner'
    from generate_series(21, 50) e cross join generate_series(0, 24) g
   where (e + g) % 7 < 4;
  insert into public.fe_linea_cuenta (location_id, proveedor, llave, codigo_comercial, cabys, unidad, cuenta_pl, creado_por, creado_rol)
  select 'prueba-214a', '3101000214' || lpad(e::text, 2, '0'), public._inv_llave('G' || lpad(g::text, 2, '0'), null, null, 'unid'),
         'G' || lpad(g::text, 2, '0'), '2300000000000', 'unid', 'descartables', v_owner, 'owner'
    from generate_series(21, 50) e cross join generate_series(0, 24) g
   where (e + g) % 25 = 4;
  -- 300 fotos (200 antes del corte) y 600 egresos de Caja sin foto, como en la 212 (fe_conciliacion va adentro de inv_cola)
  create temp table _f214 on commit drop as
  select n, 1 + (n * 7) % 1200 as fe_n,
         case when n <= 200 then now() - interval '31 days' - (n % 120) * interval '1 day' else now() - (n % 29) * interval '1 day' end as cuando
    from generate_series(1, 300) n;
  insert into public.cash_movements (created_by, movement_type, amount_crc, description, status, location_id)
  select v_owner, 'egreso_mercaderia', m.total, 'Prueba 214 medir ' || f.n, 'pendiente', m.loc
    from _f214 f join _m214 m on m.n = f.fe_n;
  insert into public.documents (image_path, sha256, clave_fe, tipo, raw_json, estado, linked_movement_id, created_at)
  select 'prueba-214/medir-' || f.n || '.jpg', md5('foto-214m-' || f.n), case when f.n % 3 = 0 then m.clave end, 'factura',
         jsonb_build_object('tipo', 'factura', 'proveedor_cedula', '3101000214' || lpad(m.em::text, 2, '0'), 'moneda', 'CRC',
                            'total', m.total + (f.n % 5) * 10, 'clave_fe', case when f.n % 3 = 0 then m.clave end,
                            'items', jsonb_build_array(jsonb_build_object('descripcion', 'Insumo', 'cantidad', 1, 'total', m.total))),
         'procesado', cm.id, f.cuando
    from _f214 f join _m214 m on m.n = f.fe_n
    join public.cash_movements cm on cm.description = 'Prueba 214 medir ' || f.n;
  insert into public.cash_movements (created_by, movement_type, amount_crc, description, status, location_id, created_at)
  select v_owner, case when k % 3 = 0 then 'egreso_mercaderia' else 'egreso_operativo' end,
         (1000 + ((k % 300) * 37) % 9000)::numeric, 'Prueba 214 medir egreso ' || k, 'aprobado',
         case when k % 24 = 0 then 'prueba-214b' else 'prueba-214a' end, now() - (k % 200) * interval '1 day'
    from generate_series(1, 600) k;
  insert into public.fe_emisor_servicio (location_id, cedula, es_servicio, pago, cuenta_pl, por, rol)
  select 'prueba-214a', '3101000214' || lpad(e::text, 2, '0'), true, 'banco', 'servicios', v_owner, 'owner'
    from generate_series(1, 20) e;
  analyze public.fe_comprobantes; analyze public.fe_lineas; analyze public.documents; analyze public.cash_movements;
  analyze public.inv_linea_producto; analyze public.fe_linea_cuenta;
  v_semilla := jsonb_build_object(
    'fe', (select count(*) from public.fe_comprobantes where fuente = 'prueba-214'),
    'lineas', (select count(*) from public.fe_lineas l join public.fe_comprobantes c on c.id = l.comprobante_id where c.fuente = 'prueba-214'),
    'historicas', (select count(*) from public.fe_comprobantes where fuente = 'prueba-214' and fecha_emision < public.fe_corte_historico()),
    'reglas', (select count(*) from public.inv_linea_producto where creado_por = v_owner) + (select count(*) from public.fe_linea_cuenta where creado_por = v_owner));

  -- ── ANTES (212) y DESPUÉS (214) ALTERNADOS en 6 rondas (la caché no favorece a ninguno): 212 → 214 → vuelta atrás …
  v_antes := '[]'; v_desp := '[]';
  for i in 1..6 loop
    v_antes := v_antes || jsonb_build_array(pg_temp._esc(v_owner, v_mgr));
    execute @@214_texto@@;
    v_desp := v_desp || jsonb_build_array(pg_temp._esc(v_owner, v_mgr));
    execute @@214_rollback_texto@@;
  end loop;
  v_antes := pg_temp._med(v_antes);
  v_desp := pg_temp._med(v_desp);
  raise exception '%', jsonb_build_object('semilla', v_semilla, 'antes_ms', v_antes, 'despues_ms', v_desp)::text;
end
$med214$;
'''


def medir() -> str:
    mig = MIG.read_text()
    m212 = MIG212.read_text()
    assert '$mig214$' not in mig and '$mig212$' not in m212
    return compactar(MEDIR.replace('@@214_texto@@', '$mig214$' + mig + '$mig214$').replace('@@212_texto@@', '$mig212$' + m212 + '$mig212$')
                     .replace('@@214_rollback_texto@@', rollback_texto()))


# Ruido de la medición (local, 2-dic: la 212 contra sí misma —A/A, mismo armado— dio ×0,91 a ×1,02). Entre la meta y la meta
# + RUIDO el veredicto es «≈» (empate: no demuestra ≤ ni lo contrario); solo ✗ hace fallar la corrida.
RUIDO = 0.05


def contra_metas(r: dict) -> list[str]:
    out = []
    for k, tope in METAS.items():
        a, d = r['antes_ms'][k], r['despues_ms'][k]
        ratio = d / a if a else float('inf')
        marca = '✓' if ratio <= tope else '≈' if ratio <= tope + RUIDO else '✗'
        out.append(f"{marca} {k}: {a} → {d} ms (×{ratio:.2f}, meta ≤ ×{tope:.2f}; ≈ hasta ×{tope + RUIDO:.2f})")
    return out


if __name__ == '__main__':
    a = sys.argv[1:]
    local = '--local' in a
    conn = a[a.index('--psql') + 1] if '--psql' in a else None
    if conn and 'yiczgdti' in conn:
        sys.exit('214_pruebas: nunca contra PROD')
    if '--lista' in a:
        for k, (_, caen) in MUTACIONES.items():
            print(f'{k}: caen {", ".join(sorted(caen))}')
        print('METAS (P2, después / antes): ' + ', '.join(f'{k} ≤ ×{v:.2f}' for k, v in METAS.items()))
        sys.exit(0)
    if '--medir' in a:
        sql = medir()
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
