#!/usr/bin/env python3
"""
Arma y corre scripts/sql/226_pruebas.sql (cruce «exacta»: guarda de emisor y moneda, método guardado, gemelas y 318) y
la medición con volumen de prod ×3 (P2, R39/R45). Todo termina en ROLLBACK (o en un ERROR con el resultado: no queda nada).

  python3 scripts/sql/226_pruebas.py --armar [--local] [--mutar X]          # imprime la batería armada (psql)
  python3 scripts/sql/226_pruebas.py --psql "<conexión>" [--local] [--mutar todas | X]   # corre y dice si muerde
  python3 scripts/sql/226_pruebas.py --bloque [--mutar X]                   # UN bloque SQL para el conector de STAGING: termina
                                                                            # en raise exception con el JSON del resultado
  python3 scripts/sql/226_pruebas.py --medir [--local] [--psql "<conexión>"]   # P2: UN bloque (sirve para el conector de
                                                                            # STAGING); con --psql compara contra METAS
  python3 scripts/sql/226_pruebas.py --lista                                # mutaciones y casos que tienen que caer

--local: suma scripts/sql/207_preludio_local.sql y 211_preludio_local.sql (esquema REAL de staging/prod, R38) para un
  Postgres 16 armado con `HASTA=224 PGHOST=… PGPORT=… PGUSER=… bash scripts/sql/local_armar_base.sh <base>`.
Necesita la 224 (y la 218, 216, 212) y NO la 226. Staging (ref hwiatgic…) o local. Nunca contra PROD (ref yiczgdti…).
"""
from __future__ import annotations
import json, re, subprocess, sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from sql_compacto import compactar  # noqa: E402  (R37: respeta los cuerpos dollar-quoted)

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/226_fe_cruce_exacta.sql'
ROLLBACK = RAIZ / 'scripts/sql/226_rollback.sql'
PRELUDIO = RAIZ / 'scripts/sql/207_preludio_local.sql'
PRELUDIO_211 = RAIZ / 'scripts/sql/211_preludio_local.sql'
BATERIA = RAIZ / 'scripts/sql/226_pruebas.sql'

# nombre → ([(texto, reemplazo)] sobre la migración, ids de casos que tienen que caer)
MUTACIONES: dict[str, tuple[list[tuple[str, str]], set[str]]] = {
    # I10: sin la guarda de emisor
    'sin_emisor': ([("      raise exception 'Esa recepción es de otro proveedor (otra cédula): no se une a esta factura' using errcode = '22023';\n",
                     "      null;\n")], {'2a', '2c'}),
    # I10: la cédula del proveedor del pago no cuenta (solo la leída)
    'sin_cedula_del_pago': ([("                          where ep.activo and ep.supplier_id = (select m.supplier_id from public.cash_movements m where m.id = v_doc.linked_movement_id)\n",
                              "                          where false and ep.supplier_id = (select m.supplier_id from public.cash_movements m where m.id = v_doc.linked_movement_id)\n")],
                            {'2c'}),
    # ── ronda 2 (verificador) ──
    # (a) «exacta» sin mirar qué recepción se eligió
    'exacta_sin_documento': ([("      if v_fx ->> 'estado' = 'exacta_por_confirmar' and v_fx ->> 'document_id' = p_document_id::text\n",
                               "      if v_fx ->> 'estado' = 'exacta_por_confirmar'\n")], {'1f'}),
    # (b) el resolver sin la guarda de local
    'resolver_sin_local': ([("  if not public._fe_puede_local(v_el) or (v_el is null and v_rol = 'manager') then\n    raise exception 'Ese comprobante no es de tu local' using errcode = '42501';\n  end if;\n  if v_c.tipo not in",
                             "  if false then\n    raise exception 'Ese comprobante no es de tu local' using errcode = '42501';\n  end if;\n  if v_c.tipo not in")], {'1l'}),
    # (c) gemelas entre locales
    'gemelas_entre_locales': ([(" and y.el is not distinct from x.el", "")], {'5l'}),
    # (d) gemelas en otra moneda
    'gemelas_otra_moneda': ([(" and y.mon = x.mon\n", "\n")], {'5a'}),
    # (e) gemelas aunque una mencione a la otra
    'gemelas_con_referencia': ([("     where not exists (select 1 from public.fe_referencias r join public.fe_comprobantes g on g.id in (p0.a, p0.b)",
                                 "     where true or not exists (select 1 from public.fe_referencias r join public.fe_comprobantes g on g.id in (p0.a, p0.b)")],
                               {'5r'}),
    # (f) el resolver sin el freno del corte FE
    'resolver_sin_corte': ([("  if coalesce(v_c.fecha_emision, v_c.recibido_en) < public.fe_corte_historico() then\n",
                             "  if false then\n")], {'1h'}),
    # I10: sin la guarda de moneda
    'sin_moneda': ([("      raise exception 'Esa recepción está en otra moneda (%): no se une a esta factura (%)', v_mon_d, v_c.moneda using errcode = '22023';\n",
                     "      null;\n")], {'3'}),
    # el esperado no mira las notas de _fe_notas (vuelve a «solo la factura»)
    'esperado_sin_notas': ([("     where x.factura_id = v_c.id and x.vinculo = 'unida';\n", "     where false;\n")], {'4'}),
    # 317: el toque sobre la exacta guarda «manual»
    'metodo_manual': ([("        v_met := 'exacta';\n", "        v_met := 'manual';\n")], {'1a', '1b', '1d', '92b'}),
    # 317: cualquier elección es «exacta» (no mira la pareja propuesta)
    'metodo_siempre_exacta': ([("  v_met   text := 'manual';   -- 226\n", "  v_met   text := 'exacta';   -- 226\n")], {'1c', '2b'}),
    # D-G21-1: la exacta de una gemela se puede elegir sola
    'gemela_sola': ([("        raise exception 'Es un pedido repetido: esta factura tiene una gemela (mismo total y mismas líneas). Se cruzan las dos juntas con «Cruzar las dos»' using errcode = '22023';\n",
                      "        null;\n")], {'5s'}),
    # D-G21-1: «Cruzar las dos» no valida el par contra el cruce
    'lote_sin_validar': ([("    raise exception 'Ya no son gemelas con su recepción exacta cada una: actualizá y decidí de a una' using errcode = '22023';\n",
                           "    null;\n")], {'5b', '5d'}),
    # D-G21-1: tres iguales también (no «de a pares»)
    'sin_de_a_pares': ([("    join gn na on na.a = g.a and na.n = 1          -- de a pares: sin una tercera igual\n    join gn nb on nb.a = g.b and nb.n = 1\n",
                         "    join gn na on na.a = g.a\n    join gn nb on nb.a = g.b\n")], {'5a', '5t'}),
    # D-G21-1: la exacta no tiene que ser exclusiva
    'sin_exclusiva': ([("    join exd da on da.doc = ea.doc and da.idx = ea.idx and da.n = 1   -- …y exacta solo de ella\n    join exd db on db.doc = eb.doc and db.idx = eb.idx and db.n = 1\n",
                        "    join exd da on da.doc = ea.doc and da.idx = ea.idx\n    join exd db on db.doc = eb.doc and db.idx = eb.idx\n")],
                      {'5a', '5y'}),
    # D-G21-1: gemela = mismo total aunque las líneas sean otras
    'sin_lineas': ([("      from p0 join firma fa on fa.cid = p0.a join firma fb on fb.cid = p0.b and fb.firma = fa.firma\n",
                     "      from p0 join firma fa on fa.cid = p0.a join firma fb on fb.cid = p0.b\n")], set()),
    # ↑ informativa: hoy es redundante con la 216 (sin las mismas líneas no hay refacturación y la exacta ya se propone sola
    #   como «exacta por confirmar», no queda «para revisar»); queda como segunda llave por si cambia la regla de la 216
    # el manager de otro local cruza gemelas
    'lote_sin_local': ([("  if not public._fe_puede_local(v_el) or (v_el is null and v_rol = 'manager') then\n    raise exception 'Ese comprobante no es de tu local' using errcode = '42501';\n  end if;\n  v_conc := public.fe_conciliacion(v_el, v_dias);\n",
                         "  v_conc := public.fe_conciliacion(null, v_dias);\n")], {'5m'}),
    # 318: «exacta por confirmar» no cuenta como cruzada (la foto con líneas sigue vigente)
    'sync_sin_exacta': ([("c ->> 'estado' in ('conciliada', 'montos_distintos', 'exacta_por_confirmar')",
                          "c ->> 'estado' in ('conciliada', 'montos_distintos')")], {'6a'}),
    # la interna queda abierta a authenticated
    'interna_abierta': ([("revoke all on function public._fe_cruce_aplicar(uuid, text, uuid, integer, text, text) from public, anon, authenticated;\n",
                          "grant execute on function public._fe_cruce_aplicar(uuid, text, uuid, integer, text, text) to authenticated;\n")], {'P1'}),
    # sin la guarda md5 del resolver
    'sin_guarda_resolver': ([("    raise exception '226: public.fe_cruce_resolver no es la de la 209 (md5 distinto): se para sin tocar nada';", "    null;")],
                            {'91'}),
    # sin la guarda md5 de sincronizar
    'sin_guarda_sync': ([("    raise exception '226: public.inv_compras_sincronizar no es la de la 218 (md5 distinto): se para sin tocar nada';", "    null;")],
                        {'91c'}),
    # sin la guarda de «ya existe»
    'sin_guarda_existe': ([("    raise exception '226: algo de la 226 ya existe (¿corrió dos veces?): se para sin tocar nada';", "    null;")], {'90'}),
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
    assert '$rb226t$' not in rb
    return '$rb226t$' + rb + '$rb226t$'


def md5_cuerpos() -> tuple[str, str]:
    """md5 sin espacios de los cuerpos del resolver y de sincronizar tal como quedan con la 226 (los lee el caso 93)."""
    import hashlib
    mig = MIG.read_text()
    def cuerpo(fn: str) -> str:
        m = re.search(r'create or replace function public\.' + fn + r'\(.*?\$function\$(.*?)\$function\$', mig, flags=re.S)
        assert m, fn
        return hashlib.md5(re.sub(r'\s', '', m.group(1)).encode()).hexdigest()
    return cuerpo('fe_cruce_resolver'), cuerpo('inv_compras_sincronizar')


def armar(local: bool, mutar: str | None = None) -> str:
    s = BATERIA.read_text()
    mig = migracion(mutar)
    assert '$mig226$' not in mig
    res, syn = md5_cuerpos()
    s = s.replace('-- @@preludio@@', PRELUDIO.read_text() + '\n' + PRELUDIO_211.read_text() if local else '-- (sin preludio: staging)')
    s = s.replace('-- @@226@@', mig)
    s = s.replace('@@226_texto@@', '$mig226$' + mig + '$mig226$')   # la misma (rota con --mutar): así muerden las guardas
    s = s.replace('@@226_rollback_texto@@', rollback_texto())
    s = s.replace('@@md5_res@@', res).replace('@@md5_sync@@', syn)
    assert not re.search(r'@@(preludio|226\w*|md5_\w+)@@', s)
    return s


# Para el conector de STAGING (no hay psql): la cola de la batería se cambia por un ERROR con el resultado en JSON (la
# transacción nunca llega a commit: el error la aborta) y se lee del mensaje.
_COLA = re.compile(r"\nselect n, case when ok[\s\S]*\nrollback;\n?$")
_FIN = ("\ndo $fin226$ begin raise exception '226-RESULTADO %', (select jsonb_build_object('total', count(*), 'ok', count(*) filter (where ok),"
        " 'fallan', coalesce(jsonb_agg(split_part(caso, ' ', 1)) filter (where ok is not true), '[]'::jsonb)) from _r226)::text; end $fin226$;\n")


def bloque(sql: str) -> str:
    out, n = _COLA.subn(lambda _: _FIN, sql)
    assert n == 1, 'no encontré la cola de la batería'
    return compactar(out)


def correr(conn: str, sql: str) -> tuple[dict[str, bool], str]:
    if 'yiczgdti' in conn:
        sys.exit('226_pruebas: nunca contra PROD')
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
# Prod (5-dic, solo lectura, ledger 224): 1243 FE (264 desde el corte), 5957 líneas, 948 fotos, 4852 movimientos, 67
# referencias, 1 local; cruce: 61 conciliadas, 14 exactas por confirmar, 21 para revisar. Semilla ×3 DENTRO de la
# transacción (R45: staging no tiene ese volumen): 800 FE desde el corte (4 líneas c/u), 2800 fotos, 40 «exacta por
# confirmar», 12 pares de gemelas. Lo que se mide (mediana de 5 rondas): la conciliación de la pantalla (la de siempre:
# «antes»), el toque con la 226 (resolver = conciliación + guardas), la lista de gemelas y «Cruzar las dos».
# Metas: techo del rol (statement_timeout 8 s) y el toque ≤ conciliación ×1,5 + 300 ms (paga UNA conciliación más).
METAS = {
    'conciliacion': {'max_ms': 3000, 'contra': None},
    'toque_exacta': {'max_ms': 8000, 'contra': 'conciliacion', 'max_x': 1.5, 'mas_ms': 300},
    'toque_manual': {'max_ms': 8000, 'contra': 'conciliacion', 'max_x': 1.5, 'mas_ms': 300},
    'gemelas_lista': {'max_ms': 8000, 'contra': 'conciliacion', 'max_x': 1.5, 'mas_ms': 300},
    'gemelas_cruzar': {'max_ms': 8000, 'contra': 'conciliacion', 'max_x': 1.5, 'mas_ms': 300},
}

MEDIR = r"""
do $med226$
declare
  v_owner uuid := '00000000-0000-4000-8226-00000000aa01';
  v_res jsonb := '[]';
  v_semilla jsonb;
  t0 timestamptz;
  o  jsonb;
  x  jsonb;
  g  jsonb;
  v_ex record;
  v_man record;
begin
  insert into public.locations (id, name, is_active) values ('prueba-226m', 'Local de prueba 226 medir', false) on conflict (id) do nothing;
  insert into auth.users (id, raw_user_meta_data) values (v_owner, '{"full_name":"Ficticio 226 medir"}');
  update public.profiles set role = 'owner', is_active = true where id = v_owner;
  update public.fe_ajustes set corte_historico = ((now() at time zone 'America/Costa_Rica')::date - 110)::timestamp at time zone 'America/Costa_Rica',
                               cruce_exacta_auto = false;
  -- 800 FE en 100 días, 80 emisores; total distinto por FE salvo los pares de gemelas (n 1..24) y las exactas (n 25..64)
  create temp table _s226 on commit drop as
  select n, 1 + n % 80 as em, 'Z226' || lpad(n::text, 46, '0') as clave,
         ((now() at time zone 'America/Costa_Rica')::date - 100 + (n * 100 / 800))::timestamp at time zone 'America/Costa_Rica' + interval '10 hours' as fecha,
         case when n <= 24 then 5000 + ((n + 1) / 2) * 10 else 10000 + n * 37 end::numeric as total
    from generate_series(1, 800) n;
  -- gemelas: el par (2k−1, 2k) mismo emisor, mismo total y mismas líneas, a 5 días
  update _s226 s set em = 81 + (s.n + 1) / 2, fecha = fecha + case when s.n % 2 = 0 then interval '5 days' else interval '0' end where s.n <= 24;
  insert into public.fe_comprobantes (location_id, clave, tipo, version_xml, consecutivo, moneda, tipo_cambio, xml_path, xml_sha256, estado_parseo, fuente,
                                      emisor_cedula, emisor_nombre, fecha_emision, recibido_en, total_comprobante, total_venta_neta, total_impuesto)
  select 'prueba-226m', s.clave, 'factura', '4.4', lpad(s.n::text, 20, '0'), 'CRC', 1, 'prueba-226m/' || s.n || '.xml', md5(s.clave) || md5(s.clave || 'b'), 'ok',
         'prueba-226m', '31010226' || lpad(s.em::text, 4, '0'), 'Proveedor ficticio 226-' || s.em, s.fecha, s.fecha, s.total, s.total, 0
    from _s226 s;
  insert into public.fe_lineas (comprobante_id, numero_linea, codigo_comercial, cabys, detalle, cantidad, unidad, subtotal, monto_total, impuesto_neto, total_linea)
  select f.id, k, case when s.n <= 24 then 'G' || k else 'X' || ((s.n + k) % 50) end, '2300000000000', 'Artículo ficticio ' || k, 1, 'Unid',
         s.total / 4, s.total / 4, 0, s.total / 4
    from _s226 s join public.fe_comprobantes f on f.clave = s.clave cross join generate_series(1, 4) k;
  -- 2800 fotos: una por FE (mismo día y total; las FE 65..84 con +₡50 y una segunda foto +₡60 → «para revisar» sin
  -- exacta) + 1980 sin pareja; las FE 25..64 llevan una rival aparente (otra FE del mismo emisor, total +₡40, 10 días
  -- después) → «exacta por confirmar»
  insert into public.fe_comprobantes (location_id, clave, tipo, version_xml, consecutivo, moneda, tipo_cambio, xml_path, xml_sha256, estado_parseo, fuente,
                                      emisor_cedula, emisor_nombre, fecha_emision, recibido_en, total_comprobante, total_venta_neta, total_impuesto)
  select 'prueba-226m', 'R226' || lpad(s.n::text, 46, '0'), 'factura', '4.4', lpad((10000 + s.n)::text, 20, '0'), 'CRC', 1, 'prueba-226m/r' || s.n || '.xml',
         md5('r' || s.clave) || md5('r' || s.clave || 'b'), 'ok', 'prueba-226m', '31010226' || lpad(s.em::text, 4, '0'), 'Proveedor ficticio 226-' || s.em,
         s.fecha + interval '10 days', s.fecha + interval '10 days', s.total + 40, s.total + 40, 0
    from _s226 s where s.n between 25 and 64;
  create temp table _f226 on commit drop as
  select q.i, s.em, coalesce(s.total + case when s.n between 65 and 84 then 50 else 0 end, s2.total + 60, 3000 + q.i * 13) as total,
         coalesce(s.fecha, s2.fecha, now() - (q.i % 100) * interval '1 day') as cuando, coalesce(s.em, s2.em) as ced
    from generate_series(1, 2800) q(i) left join _s226 s on s.n = q.i left join _s226 s2 on s2.n = q.i - 736 and q.i between 801 and 820;
  with m as (
    insert into public.cash_movements (created_by, movement_type, amount_crc, description, status, location_id, created_at)
    select v_owner, 'egreso_mercaderia', f.total, 'Prueba 226 medir ' || f.i, 'pendiente', 'prueba-226m', f.cuando from _f226 f
    returning id, amount_crc, created_at, description
  )
  insert into public.documents (image_path, sha256, clave_fe, tipo, raw_json, estado, linked_movement_id, created_at)
  select 'prueba-226m/' || m.id || '.jpg', md5('226m' || m.id), null, 'factura',
         jsonb_build_object('tipo', 'factura', 'moneda', 'CRC', 'total', m.amount_crc,
                            'proveedor_cedula', case when f.ced is not null then '31010226' || lpad(f.ced::text, 4, '0') end),
         'procesado', m.id, m.created_at
    from m join _f226 f on 'Prueba 226 medir ' || f.i = m.description;
  analyze public.fe_comprobantes; analyze public.fe_lineas; analyze public.documents; analyze public.cash_movements;
  perform set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  x := public.fe_conciliacion('prueba-226m', 120);
  v_semilla := jsonb_build_object('fe', (select count(*) from public.fe_comprobantes where fuente = 'prueba-226m'),
    'fotos', (select count(*) from public.documents where image_path like 'prueba-226m/%'),
    'por_estado', (select jsonb_object_agg(e, n) from (select c ->> 'estado' as e, count(*) as n from jsonb_array_elements(x -> 'comprobantes') c group by 1) z),
    'gemelas', jsonb_array_length(public.fe_cruce_gemelas('prueba-226m') -> 'pares'));
  for i in 1..5 loop
    o := '{}';
    begin
      t0 := clock_timestamp(); x := public.fe_conciliacion('prueba-226m', 120);
      o := o || jsonb_build_object('conciliacion', round((extract(epoch from clock_timestamp() - t0) * 1000)::numeric, 1));
      select (c ->> 'id')::uuid as id, (c ->> 'document_id')::uuid as doc into v_ex
        from jsonb_array_elements(x -> 'comprobantes') c where c ->> 'estado' = 'exacta_por_confirmar' order by c ->> 'id' offset i limit 1;
      select (c ->> 'id')::uuid as id, (c -> 'candidatos' -> 0 ->> 'document_id')::uuid as doc into v_man
        from jsonb_array_elements(x -> 'comprobantes') c
       where c ->> 'estado' = 'para_revisar' and jsonb_array_length(c -> 'candidatos') > 0
         and not exists (select 1 from jsonb_array_elements(c -> 'candidatos') k where (k ->> 'exacta')::boolean)
       order by c ->> 'id' offset i limit 1;
      if v_ex.id is not null then
        t0 := clock_timestamp(); x := public.fe_cruce_resolver(v_ex.id, 'elegir', v_ex.doc, 0, null);
        o := o || jsonb_build_object('toque_exacta', round((extract(epoch from clock_timestamp() - t0) * 1000)::numeric, 1), 'metodo_exacta', x ->> 'metodo');
      end if;
      if v_man.id is not null then
        t0 := clock_timestamp(); x := public.fe_cruce_resolver(v_man.id, 'elegir', v_man.doc, 0, null);
        o := o || jsonb_build_object('toque_manual', round((extract(epoch from clock_timestamp() - t0) * 1000)::numeric, 1));
      end if;
      t0 := clock_timestamp(); g := public.fe_cruce_gemelas('prueba-226m');
      o := o || jsonb_build_object('gemelas_lista', round((extract(epoch from clock_timestamp() - t0) * 1000)::numeric, 1));
      g := g -> 'pares' -> (i - 1);
      if g is not null then
        t0 := clock_timestamp();
        x := public.fe_cruce_gemelas_confirmar((g ->> 'a')::uuid, (g ->> 'documento_a')::uuid, (g ->> 'indice_a')::int,
                                               (g ->> 'b')::uuid, (g ->> 'documento_b')::uuid, (g ->> 'indice_b')::int);
        o := o || jsonb_build_object('gemelas_cruzar', round((extract(epoch from clock_timestamp() - t0) * 1000)::numeric, 1));
      end if;
      raise exception using errcode = 'P0226', message = o::text;
    exception when sqlstate 'P0226' then o := sqlerrm::jsonb;
    end;
    v_res := v_res || jsonb_build_array(o);
  end loop;
  raise exception '%', jsonb_build_object('semilla', v_semilla,
    'md5_226', (select jsonb_object_agg(p.proname, md5(regexp_replace(p.prosrc, '\s', '', 'g'))) from pg_proc p
                 where p.proname in ('fe_cruce_resolver', '_fe_cruce_aplicar', '_fe_gemelas', 'inv_compras_sincronizar')),
    'mediana_ms', (select jsonb_object_agg(k, (select percentile_disc(0.5) within group (order by (e ->> k)::numeric) from jsonb_array_elements(v_res) e
                                               where e ? k))
                   from unnest(array['conciliacion', 'toque_exacta', 'toque_manual', 'gemelas_lista', 'gemelas_cruzar']) k),
    'rondas', v_res)::text;
end
$med226$;
"""


def medir(local: bool = False) -> str:
    pre = 'begin;\n' + (PRELUDIO.read_text() + '\n' + PRELUDIO_211.read_text() + '\n' if local else '') + MIG.read_text() + '\n'
    return pre + compactar(MEDIR) + '\nrollback;\n'


def contra_metas(r: dict) -> list[str]:
    out = []
    med = r['mediana_ms']
    for k, m in METAS.items():
        d = med.get(k)
        bien = d is not None and d < m['max_ms']
        txt = f"{k}: {d} ms (meta < {m['max_ms']} ms"
        if m['contra'] and d is not None:
            a = med.get(m['contra']) or 0
            tope = a * m['max_x'] + m['mas_ms']
            bien = bien and d <= tope
            txt += f"; ≤ {m['contra']} {a} ms ×{m['max_x']} + {m['mas_ms']} = {tope:.0f} ms"
        out.append(f"{'✓' if bien else '✗'} {txt})")
    return out


if __name__ == '__main__':
    a = sys.argv[1:]
    local = '--local' in a
    conn = a[a.index('--psql') + 1] if '--psql' in a else None
    mutar = a[a.index('--mutar') + 1] if '--mutar' in a else None
    if conn and 'yiczgdti' in conn:
        sys.exit('226_pruebas: nunca contra PROD')
    if '--lista' in a:
        for k, (_, caen) in MUTACIONES.items():
            print(f'{k}: caen {", ".join(sorted(caen)) or "(informativa)"}')
        print('METAS (P2): ' + json.dumps(METAS, ensure_ascii=False))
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
    if '--bloque' in a:
        print(bloque(armar(False, mutar if mutar != 'todas' else None)))
        sys.exit(0)
    if '--armar' in a:
        print(armar(local, mutar))
        sys.exit(0)
    if not conn:
        sys.exit(__doc__)
    if mutar == 'todas':
        malas = []
        for k, (_, caen) in MUTACIONES.items():
            res, txt = correr(conn, armar(local, k))
            if not res:
                malas.append(f'{k}: la batería no corrió\n{txt[-1500:]}')
                continue
            cayeron = {c for c, v in res.items() if not v}
            if not caen:
                print(f'· {k} (informativa): caen {sorted(cayeron) or "ninguno"}')
                continue
            if not (caen <= cayeron):
                malas.append(f'{k}: tenían que caer {sorted(caen)} y cayeron {sorted(cayeron)}')
            else:
                print(f'✓ {k}: muerde (caen {sorted(cayeron)})')
        if malas:
            print('\n'.join('✗ ' + m for m in malas))
            sys.exit(1)
        sys.exit(0)
    res, txt = correr(conn, armar(local, mutar))
    print('\n'.join(l for l in txt.splitlines() if re.match(r'^\d+\t(ok|FALLA)', l) or 'RESUMEN' in l or 'ERROR' in l))
    sys.exit(0 if res and all(res.values()) else 1)
