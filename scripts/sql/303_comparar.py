#!/usr/bin/env python3
"""
303 · fe_conciliacion antes (273) y después (303), fila por fila, con volumen sintético. SOLO Postgres LOCAL: clona una base que
tenga hasta la 300 (y no la 303), siembra datos ficticios al azar, compara y borra el clon. SIEMBRA=0.303 cambia el azar.

  PGHOST=/tmp PGPORT=5499 PGUSER=postgres python3 scripts/sql/303_comparar.py <base plantilla>

Las parejas que la regla respeta se calculan aparte, desde la salida de la 273 y las tablas (t3.esperadas), no con la función nueva.
  B · Cambian exactamente esas facturas y esas fotos, y ninguna otra fila ni campo.
  C · Cada una queda como con la 273 si la factura no tuviera pago de grupo (misma foto, mismo estado).
  S · Lo que une, suelta y avisa sola la 300, idéntico leyendo un cruce o el otro.
  A · Sin esas parejas, la salida es IDÉNTICA (el jsonb entero).
  P · No es más lenta (mediana, alternando las dos).
La primera versión de este PR (cualquier foto sin pago vivo) tiene que caer en B.
"""
from __future__ import annotations
import os, re, statistics, subprocess, sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
if not (os.environ.get('PGHOST', '').startswith('/') or os.environ.get('PGHOST') in ('localhost', '127.0.0.1')):
    sys.exit('303_comparar: solo una base LOCAL (PGHOST con el socket o localhost)')
if len(sys.argv) != 2:
    sys.exit(__doc__)
PLANTILLA, DB, MALOS, SEM = sys.argv[1], f'c303_{os.getpid()}', [], float(os.environ.get('SIEMBRA', '0.303'))


def psql(sql: str, db: str = DB) -> str:
    r = subprocess.run(['psql', '-X', '-At', '-q', '-v', 'ON_ERROR_STOP=1', '-d', db], input=sql, capture_output=True, text=True)
    if r.returncode:
        raise RuntimeError(r.stderr[:1500])
    return r.stdout.strip()


def ok(caso: str, cond: bool, det: str = '') -> None:
    print(('ok    ' if cond else 'FALLA ') + caso + (f' · {det}' if det else ''), flush=True)
    if not cond:
        MALOS.append(caso)


def funcion(ruta: str, nombre: str) -> str:
    s = (RAIZ / ruta).read_text(); i = s.index('create or replace function public.fe_conciliacion('); j = s.index('$function$;', i) + len('$function$;')
    return s[i:j].replace('public.fe_conciliacion(', f't3.{nombre}(', 1)


OW = "select set_config('request.jwt.claims', json_build_object('sub', t3.ow(), 'role', 'authenticated')::text, false);\n"
# las parejas que la regla respeta: foto sin pago vivo y anterior a la unión, exacta (±1 / 0,01 y a 3 días o menos), sin otra factura ni otra foto que calce,
# y no la unió sola la app (300)
ESPERADAS = """create function t3.esperadas(p_loc text, p_dias integer) returns table (doc uuid, cid uuid) language sql as $e$
  with j as materialized (select t3.vieja(p_loc, p_dias) as j, t3.vieja(null, 400) as todo),
  c as materialized (select (x ->> 'id')::uuid as cid, x ->> 'emisor_cedula' as ced, x ->> 'moneda' as mon, (x ->> 'esperado')::numeric as esp, (x ->> 'margen')::numeric as mar, x ->> 'location_id' as loc,
                            (x ->> 'fecha_emision')::date as f, (x ->> 'vence')::date as vence from j, jsonb_array_elements(j.j -> 'comprobantes') x
                      where x ->> 'tipo' = 'factura' and x ->> 'estado' not in ('excluida', 'rechazada_hacienda', 'anulada_nc', 'descartada') and coalesce(x ->> 'metodo', '') not in ('clave', 'manual')),
  r as materialized (select d.id as doc, x ->> 'cedula' as ced, x ->> 'moneda' as mon, public.fe_num(d.raw_json ->> 'total') as total, x ->> 'location_id' as loc, (x ->> 'fecha')::date as f, d.created_at,
                            d.linked_movement_id as mov, d.linked_movement_id is null or m.status = 'rechazado' as sin_pago
                       from j, jsonb_array_elements(j.todo -> 'recepciones') x join public.documents d on d.id = (x ->> 'document_id')::uuid left join public.cash_movements m on m.id = d.linked_movement_id
                      where not exists (select 1 from public.fe_comprobantes k where k.clave = d.clave_fe)),
  a as (select r.*, c.cid, abs(r.total - c.esp) <= case when c.mon = 'CRC' then 1 else 0.01 end and abs(r.f - c.f) <= 3 as exacta,
               count(*) over (partition by r.doc) as facturas, count(*) over (partition by c.cid) as fotos
          from r join c on c.ced = r.ced and c.mon = r.mon and (r.loc is null or r.loc = c.loc) and abs(r.total - c.esp) <= c.mar and r.f between c.f - 15 and c.vence)
  select a.doc, a.cid from a join public.fe_pago_grupos g on g.vigente and g.comprobante_id = a.cid and g.cash_movement_id is distinct from a.mov
   where a.exacta and a.sin_pago and a.facturas = 1 and a.fotos = 1 and a.created_at <= g.confirmado_en and g.origen is distinct from 'exacta_auto' $e$;"""


def preparar() -> None:
    """Siembra confirmada en el esquema t3, y las dos versiones de la función una al lado de la otra."""
    s = (RAIZ / 'scripts/sql/264_pruebas.sql').read_text(); s = s[s.index('begin;') + 6:s.index('\n-- ── Datos ──')]
    s = s.replace('schema pg_temp', 'schema t3').replace('pg_temp.', 't3.').replace(' on commit drop', '').replace('create temp table ', 'create table t3.').replace('_r264_n_seq', 't3._r264_n_seq')
    s = re.sub(r'(?<![.\w])(_r264|_id264|_c264)\b(?!_n_seq)', r't3.\1', s)
    psql('create schema t3; grant usage on schema t3 to anon, authenticated; begin;\n' + s + '\ncommit;')
    psql(funcion('supabase/migrations/273_fe_cruce_monto_del_pago.sql', 'vieja')); psql(funcion('supabase/migrations/303_fe_grupo_conserva_foto.sql', 'nueva'))
    psql("""update public.fe_ajustes set corte_historico = t3.tt(110, 0), cruce_exacta_auto = false;
      insert into public.locations (id, name, is_active) values ('prueba-303b', 'Local de prueba 303b', false);
      select setseed({SEM}); select t3.prov('s' || n, n) from generate_series(1, 12) n;
      -- montos repetidos a propósito (pedidos fijos), dos locales, dólares, claves en la foto, rechazados, fotos sin pago, proformas
      create table t3.azar as select n, 1 + (random() * 11)::int as sup, 2 + (random() * 100)::int as dia, (array[5000, 7000, 7050, 9000, 12000, 12001, 30000, 30200])[1 + (random() * 7)::int] + case when random() < .5 then (random() * 40)::int * 1000 else 0 end as monto,
             random() as r1, random() as r2, random() as r3, random() as r4, random() as r5 from generate_series(1, 1500) n;
      select t3.fe('f' || n, n, sup, dia, monto) from t3.azar where n <= 1220;
      select t3.pago('p' || n, 's' || sup, greatest(1, dia - (r2 * 6)::int + 2), monto, case when r1 < .45 then 'factura' when r1 < .6 then 'proforma' end, 10,
                     case when r3 < .2 then 'rechazado' when r3 < .6 then 'aprobado' else 'pendiente' end, case when r4 < .06 then monto * 2 end) from t3.azar;
      update public.documents d set raw_json = d.raw_json || jsonb_build_object('proveedor_cedula', s.cedula), linked_movement_id = null, estado = 'nuevo'
        from public.cash_movements m join public.suppliers s on s.id = m.supplier_id where m.id = d.linked_movement_id and d.tipo = 'factura' and abs(hashtext(d.id::text)) % 5 = 0;
      update public.documents d set clave_fe = c.clave from public.cash_movements m, t3._id264 i, t3._id264 j, public.fe_comprobantes c
       where m.id = d.linked_movement_id and i.id = m.id and j.k = 'f' || substr(i.k, 2) and c.id = j.id and abs(hashtext(d.id::text)) % 7 = 1;
      update public.fe_comprobantes c set location_id = 'prueba-303b' from t3._id264 i join t3.azar a on i.k = 'f' || a.n where c.id = i.id and a.r5 < .15;
      update public.cash_movements c set location_id = 'prueba-303b' from t3._id264 i join t3.azar a on i.k = 'p' || a.n where c.id = i.id and a.r5 < .15;
      update public.fe_comprobantes c set moneda = 'USD', tipo_cambio = 500 from t3._id264 i join t3.azar a on i.k = 'f' || a.n where c.id = i.id and a.r5 > .95;
      update public.cash_movements c set amount_usd = amount_crc, amount_crc = 0 from t3._id264 i join t3.azar a on i.k = 'p' || a.n where c.id = i.id and a.r5 > .95;
      -- notas de crédito, y grupos: con su par o con cualquiera, de los cuatro orígenes
      insert into public.fe_comprobantes (location_id, clave, tipo, version_xml, consecutivo, fecha_emision, emisor_cedula, emisor_nombre, moneda, tipo_cambio, total_venta_neta, total_impuesto, total_comprobante, xml_path, xml_sha256, estado_parseo, fuente, recibido_en, ref_clave)
        select c.location_id, t3.clave(9000 + a.n), 'nota_credito', '4.4', lpad((9000 + a.n)::text, 20, '0'), c.fecha_emision + interval '1 day', c.emisor_cedula, c.emisor_nombre, c.moneda, 1, 1000, 0, 1000, 'p303/' || a.n, md5('a' || a.n) || md5('b' || a.n), 'ok', 'prueba-303', c.recibido_en, c.clave
          from t3.azar a join t3._id264 i on i.k = 'f' || a.n join public.fe_comprobantes c on c.id = i.id where a.n % 25 = 0;
      insert into public.fe_referencias (comprobante_id, orden, codigo, numero) select c.id, 1, '03', c.ref_clave from public.fe_comprobantes c where c.fuente = 'prueba-303';
      insert into public.fe_pago_grupos (cash_movement_id, comprobante_id, location_id, confirmado_por, confirmado_rol, origen)
        select p.id, f.id, c.location_id, case when a.n % 4 <> 3 then t3.ow() end, 'owner', (array[null, 'exacta_264', 'fe_servicio_272', 'exacta_auto'])[1 + a.n % 4]
          from t3.azar a join t3._id264 f on f.k = 'f' || a.n join t3._id264 p on p.k = 'p' || (case when a.r2 < .5 then a.n else 1 + (a.n * 7) % 1500 end) join public.fe_comprobantes c on c.id = f.id
         where a.r4 > .6;
      -- casos de la regla: 160 compras sueltas con su foto sin pago vivo y su pago nuevo unido, con y sin algo que la rompe
      select t3.prov('u' || n, 20 + n) from generate_series(1, 40) n;
      select t3.fe('uf' || n, 5000 + n, 21 + n % 40, 10 + (n / 40) * 22, 41000 + n * 211), t3.pago('up' || n, 'u' || (1 + n % 40), 10 + (n / 40) * 22, 41000 + n * 211),
             t3.pago('uv' || n, 'u' || (1 + n % 40), 10 + (n / 40) * 22 - (array[0, 0, 2, 3, 4])[1 + n % 5], 41000 + n * 211 + (array[0, 1, 0, 2])[1 + n % 4], 'factura', 10, 'rechazado') from generate_series(0, 159) n;
      select t3.fe('ug' || n, 6000 + n, 21 + n % 40, 9 + (n / 40) * 22, 41000 + n * 211) from generate_series(0, 159) n where n % 7 = 0;   -- otra factura igual
      insert into public.fe_pago_grupos (cash_movement_id, comprobante_id, location_id, confirmado_por, confirmado_rol, origen, confirmado_en)
        select t3.id('up' || n), t3.id('uf' || n), 'prueba-264a', case when n % 6 <> 5 then t3.ow() end, 'owner', case when n % 6 <> 5 then 'exacta_264' else 'exacta_auto' end,
               case when n % 9 = 4 then t3.tt(40 + (n / 40) * 22) else now() end from generate_series(0, 159) n;
      analyze;""".replace('{SEM}', str(SEM)))


# filas | FE que cambian | fotos que cambian | fuera de las esperadas | esperadas que no se respetaron | esperadas | resto igual | mismo orden
DIF = """with e as materialized (select * from t3.esperadas({a})), v as (select t3.vieja({a}) as j), n as (select t3.{f}({a}) as j),
  fv as (select 'fe' as q, x ->> 'id' as id, x from v, jsonb_array_elements(v.j -> 'comprobantes') x union all select 'foto', (x ->> 'document_id') || ':' || (x ->> 'indice'), x from v, jsonb_array_elements(v.j -> 'recepciones') x),
  fn as (select 'fe' as q, x ->> 'id' as id, x from n, jsonb_array_elements(n.j -> 'comprobantes') x union all select 'foto', (x ->> 'document_id') || ':' || (x ->> 'indice'), x from n, jsonb_array_elements(n.j -> 'recepciones') x),
  d as (select coalesce(fv.q, fn.q) as q, coalesce(fv.id, fn.id) as id, fv.x is null or fn.x is null as falta from fv full join fn using (q, id) where fv.x is distinct from fn.x)
  select (select count(*) from fv) || '|' || (select count(*) from d where q = 'fe') || '|' || (select count(*) from d where q = 'foto') || '|' ||
         (select count(*) from d where falta or (q = 'fe' and id::uuid not in (select cid from e)) or (q = 'foto' and split_part(id, ':', 1)::uuid not in (select doc from e))) || '|' ||
         (select count(*) from e where not exists (select 1 from fn where fn.q = 'fe' and fn.id = e.cid::text and fn.x ->> 'document_id' = e.doc::text)
                                    or not exists (select 1 from d where d.q = 'fe' and d.id = e.cid::text)) || '|' || (select count(*) from e) || '|' ||
         ((select j - 'comprobantes' - 'recepciones' from v) = (select j - 'comprobantes' - 'recepciones' from n)) || '|' ||
         ((select array_agg(id) from fv) = (select array_agg(id) from fn));"""
ARGS = ['null, 120', 'null, 400', "'prueba-264a', 120", "'prueba-303b', 400"]


def main() -> None:
    psql(f'create database {DB} template {PLANTILLA};', 'postgres')
    try:
        preparar(); psql(ESPERADAS)
        print('siembra:', psql(OW + "select (select count(*) from public.fe_comprobantes) || ' FE, ' || (select count(*) from public.cash_movements) || ' pagos, ' || (select count(*) from public.documents) || ' fotos, ' || (select count(*) from public.fe_pago_grupos) || ' con grupo'").split('\n')[-1])
        print('estados:', psql(OW + "select string_agg(e || ' ' || n, ', ' order by n desc) from (select x ->> 'estado' as e, count(*) as n from jsonb_array_elements(t3.vieja(null, 400) -> 'comprobantes') x group by 1) y").split('\n')[-1])
        for a in ARGS:
            t, fe, foto, fuera, faltan, esp, resto, orden = psql(OW + DIF.format(a=a, f='nueva')).split('\n')[-1].split('|')
            # (el local b no tiene parejas de la regla sembradas: puede dar 0)
            ok(f'B ({a}) cambian exactamente las esperadas', fuera == faltan == '0' and fe == esp and resto == orden == 'true' and ('303b' in a or int(esp) > 20), f'{t} filas · esperadas {esp} · cambian {fe} FE y {foto} fotos · fuera: {fuera} · no respetadas: {faltan}')
        c = psql(OW + """begin; create temp table e on commit drop as select * from t3.esperadas(null, 400); create temp table n on commit drop as select x from jsonb_array_elements(t3.nueva(null, 400) -> 'comprobantes') x;
          update public.fe_pago_grupos set vigente = false, deshecho_en = now(), deshecho_por = t3.ow() where vigente and comprobante_id in (select cid from e);
          create temp table s on commit drop as select x from jsonb_array_elements(t3.vieja(null, 400) -> 'comprobantes') x;
          select count(*) || '|' || count(*) filter (where (n.x ->> 'document_id', n.x ->> 'estado', n.x ->> 'metodo', n.x ->> 'diferencia') is distinct from (s.x ->> 'document_id', s.x ->> 'estado', s.x ->> 'metodo', s.x ->> 'diferencia'))
            from e join n on n.x ->> 'id' = e.cid::text join s on s.x ->> 'id' = e.cid::text; rollback;""").split('\n')[-1].split('|')
        ok('C cruzada igual que si no tuviera pago', int(c[0]) > 20 and c[1] == '0', f'{c[0]} parejas · distintas: {c[1]}')
        for loc in ("'prueba-264a'", "'prueba-303b'"):
            s = psql(OW + f"""with v as materialized (select t3.vieja({loc}, 120) as j), n as materialized (select t3.nueva({loc}, 120) as j),
              u as (select 'v' as q, 'une' as k, to_jsonb(x) as x from v, lateral public._fe_exactas_por_unir({loc}, v.j) x union all select 'n', 'une', to_jsonb(x) from n, lateral public._fe_exactas_por_unir({loc}, n.j) x
                    union all select 'v', 'suelta', to_jsonb(x) from v, lateral public._fe_exactas_por_soltar({loc}, v.j) x union all select 'n', 'suelta', to_jsonb(x) from n, lateral public._fe_exactas_por_soltar({loc}, n.j) x
                    union all select 'v', 'avisa', public._fe_pago_exactas_json({loc}, v.j) from v union all select 'n', 'avisa', public._fe_pago_exactas_json({loc}, n.j) from n)
              select (select count(*) from u where q = 'v' and k = 'une') || '|' || (select count(*) from u where q = 'v' and k = 'suelta') || '|' ||
                     (select count(*) from ((select k, x from u where q = 'v' except all select k, x from u where q = 'n') union all (select k, x from u where q = 'n' except all select k, x from u where q = 'v')) z)""").split('\n')[-1].split('|')
            ok(f'S ({loc}) lo que hace sola la 300, idéntico', s[2] == '0' and int(s[0]) > 0, f'une {s[0]} · suelta {s[1]} · distintas {s[2]}')
        corte = "and l.created_at <= gv.confirmado_en\n                                  and l.exacta and l.n_facturas = 1 and l.n_fotos = 1)"
        f = funcion('supabase/migrations/303_fe_grupo_conserva_foto.sql', 'mutada'); assert f.count(corte) == 1
        psql(f.replace(corte, ')')); m = psql(OW + DIF.format(a='null, 120', f='mutada')).split('\n')[-1].split('|'); ok('M con la primera versión, B cae', m[3] != '0', f'fuera de las esperadas: {m[3]}')
        psql(OW + "delete from public.documents where id in (select doc from t3.esperadas(null, 400) union select doc from t3.esperadas('prueba-264a', 400) union select doc from t3.esperadas('prueba-303b', 400)); analyze;")
        # sacar una foto puede dejar a otra sin competencia: se repite hasta que no quede ninguna pareja de la regla
        while psql(OW + "with x as (delete from public.documents where id in (select doc from t3.esperadas(null, 400) union select doc from t3.esperadas('prueba-264a', 400) union select doc from t3.esperadas('prueba-303b', 400)) returning 1) select count(*) from x").split('\n')[-1] != '0':
            pass
        for a in ARGS:
            ok(f'A ({a}) sin esas parejas, idéntica', psql(OW + f"select t3.vieja({a}) = t3.nueva({a}) and t3.vieja({a})::text = t3.nueva({a})::text").split('\n')[-1] == 't')
        t: dict[str, list[float]] = {'vieja': [], 'nueva': []}
        for i in range(21):
            for f in ('vieja', 'nueva') if i % 2 else ('nueva', 'vieja'):
                t[f].append(float(re.search(r'Execution Time: ([\d.]+)', psql(OW + f'explain analyze select t3.{f}(null, 120)'))[1]))
        v, n = (statistics.median(t[f]) for f in ('vieja', 'nueva')); ok('P no es más lenta', n < v * 1.25, f'antes {v:.0f} ms · después {n:.0f} ms (mediana de 21; tope 25 %: abajo de eso es ruido de la máquina)')
    finally:
        subprocess.run(['psql', '-X', '-q', '-d', 'postgres', '-c', f'drop database if exists {DB} with (force)'])
    print('303-COMPARAR:', 'OK' if not MALOS else 'FALLAN ' + ', '.join(MALOS))
    sys.exit(1 if MALOS else 0)


main()
