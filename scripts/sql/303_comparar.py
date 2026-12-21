#!/usr/bin/env python3
"""
303 · fe_conciliacion antes (273) y después (303), fila por fila, con volumen sintético. SOLO Postgres LOCAL: clona una base que
tenga hasta la 300 (y no la 303), siembra datos ficticios al azar, compara y borra el clon.

  PGHOST=/tmp PGPORT=5499 PGUSER=postgres python3 scripts/sql/303_comparar.py <base plantilla>

Qué exige:
  A · Sin ninguna foto sin pago vivo que le calce a una factura con grupo: la salida es IDÉNTICA (el jsonb entero).
  B · Con esas fotos: solo cambian esas facturas, esas fotos y las facturas que compiten por ellas. Ninguna otra fila, ningún otro campo.
  C · Con esas fotos: cada factura con grupo queda cruzada igual que si no tuviera grupo.
  P · No es más lenta (mediana, alternando las dos).
La mutación (la 303 sin «otro pago vivo») tiene que caer en B.
"""
from __future__ import annotations
import os, re, statistics, subprocess, sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
if not (os.environ.get('PGHOST', '').startswith('/') or os.environ.get('PGHOST') in ('localhost', '127.0.0.1')):
    sys.exit('303_comparar: solo una base LOCAL (PGHOST con el socket o localhost)')
if len(sys.argv) != 2:
    sys.exit(__doc__)
PLANTILLA, DB, MALOS = sys.argv[1], f'c303_{os.getpid()}', []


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
# «ese caso»: factura con grupo + foto sin pago vivo que le calza con los datos del propio cruce (cédula, moneda, monto esperado, margen,
# ventana, local); y lo que está enganchado a ellas, de foto en factura, porque compite por las mismas
SUELTAS = OW + """create table t3.arcos as
  with j as materialized (select t3.vieja(null, 400) as j),
  c as materialized (select (x ->> 'id')::uuid as cid, x ->> 'emisor_cedula' as ced, x ->> 'moneda' as mon, (x ->> 'esperado')::numeric as esp, (x ->> 'margen')::numeric as mar, x ->> 'location_id' as loc,
                            (x ->> 'fecha_emision')::date as f, (x ->> 'vence')::date as vence from j, jsonb_array_elements(j.j -> 'comprobantes') x where x ->> 'tipo' = 'factura'),
  r as materialized (select (x ->> 'document_id')::uuid as doc, x ->> 'cedula' as ced, x ->> 'moneda' as mon, (x ->> 'total')::numeric as total, x ->> 'location_id' as loc, (x ->> 'fecha')::date as f,
                            x ->> 'movimiento' is null or x ->> 'pago_estado' = 'rechazado' as sin_pago, (x ->> 'comprobante_id')::uuid as cid,
                            (select abs(m.amount_crc) from public.cash_movements m where m.id = (x ->> 'movimiento')::uuid) as pago
                       from j, jsonb_array_elements(j.j -> 'recepciones') x)
  select r.doc, c.cid, r.sin_pago, exists (select 1 from public.fe_pago_grupos g where g.vigente and g.comprobante_id = c.cid) as grupo
    from r join c on c.cid = r.cid or (c.ced = r.ced and c.mon = r.mon and (r.loc is null or r.loc = c.loc) and least(abs(r.total - c.esp), abs(r.pago - c.esp)) <= c.mar and r.f between c.f - 15 and c.vence);
create table t3.caso as select distinct doc, cid from t3.arcos where sin_pago and grupo;
create table t3.tocadas as with recursive t(doc, cid) as (select doc, cid from t3.caso union select a.doc, a.cid from t join t3.arcos a on a.doc = t.doc or a.cid = t.cid) select * from t;"""


def preparar() -> None:
    """Siembra confirmada en el esquema t3, y las dos versiones de la función una al lado de la otra."""
    s = (RAIZ / 'scripts/sql/264_pruebas.sql').read_text(); s = s[s.index('begin;') + 6:s.index('\n-- ── Datos ──')]
    s = s.replace('schema pg_temp', 'schema t3').replace('pg_temp.', 't3.').replace(' on commit drop', '').replace('create temp table ', 'create table t3.').replace('_r264_n_seq', 't3._r264_n_seq')
    s = re.sub(r'(?<![.\w])(_r264|_id264|_c264)\b(?!_n_seq)', r't3.\1', s)
    psql('create schema t3; grant usage on schema t3 to anon, authenticated; begin;\n' + s + '\ncommit;')
    psql(funcion('supabase/migrations/273_fe_cruce_monto_del_pago.sql', 'vieja')); psql(funcion('supabase/migrations/303_fe_grupo_conserva_foto.sql', 'nueva'))
    psql("""update public.fe_ajustes set corte_historico = t3.tt(110, 0), cruce_exacta_auto = false;
      insert into public.locations (id, name, is_active) values ('prueba-303b', 'Local de prueba 303b', false);
      select setseed(0.303); select t3.prov('s' || n, n) from generate_series(1, 12) n;
      -- montos repetidos a propósito (pedidos fijos), dos locales, dólares, claves en la foto, rechazados, fotos sin pago, proformas
      create table t3.azar as select n, 1 + (random() * 11)::int as sup, 2 + (random() * 100)::int as dia, (array[5000, 7000, 7050, 9000, 12000, 12001, 30000, 30200])[1 + (random() * 7)::int] + case when random() < .5 then (random() * 40)::int * 1000 else 0 end as monto,
             random() as r1, random() as r2, random() as r3, random() as r4, random() as r5 from generate_series(1, 1500) n;
      select t3.fe('f' || n, n, sup, dia, monto) from t3.azar where n <= 1200;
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
      analyze;""")


# diferencias campo por campo: (qué, id, campo)
DIF = """with v as (select t3.vieja({a}) as j), n as (select t3.{f}({a}) as j),
  fv as (select 'fe' as q, x ->> 'id' as id, x from v, jsonb_array_elements(v.j -> 'comprobantes') x union all select 'foto', (x ->> 'document_id') || ':' || (x ->> 'indice'), x from v, jsonb_array_elements(v.j -> 'recepciones') x),
  fn as (select 'fe' as q, x ->> 'id' as id, x from n, jsonb_array_elements(n.j -> 'comprobantes') x union all select 'foto', (x ->> 'document_id') || ':' || (x ->> 'indice'), x from n, jsonb_array_elements(n.j -> 'recepciones') x),
  d as (select coalesce(fv.q, fn.q) as q, coalesce(fv.id, fn.id) as id, fv.x is null or fn.x is null as falta from fv full join fn using (q, id) where fv.x is distinct from fn.x)
  select (select count(*) from fv) || '|' || (select count(*) from d where q = 'fe') || '|' || (select count(*) from d where q = 'foto') || '|' ||
         (select count(*) from d where falta or (q = 'fe' and id::uuid not in (select cid from t3.tocadas)) or (q = 'foto' and split_part(id, ':', 1)::uuid not in (select doc from t3.tocadas))) || '|' ||
         ((select j - 'comprobantes' - 'recepciones' from v) = (select j - 'comprobantes' - 'recepciones' from n)) || '|' ||
         ((select array_agg(id) from fv) = (select array_agg(id) from fn));"""
ARGS = ['null, 120', 'null, 400', "'prueba-264a', 120", "'prueba-303b', 400"]


def main() -> None:
    psql(f'create database {DB} template {PLANTILLA};', 'postgres')
    try:
        preparar(); psql(SUELTAS)
        print('siembra:', psql("select (select count(*) from public.fe_comprobantes) || ' FE, ' || (select count(*) from public.cash_movements) || ' pagos, ' || (select count(*) from public.documents) || ' fotos, ' || (select count(*) from public.fe_pago_grupos) || ' con grupo; con foto sin pago vivo que les calza: ' || (select count(distinct cid) from t3.caso)"))
        print('estados:', psql(OW + "select string_agg(e || ' ' || n, ', ' order by n desc) from (select x ->> 'estado' as e, count(*) as n from jsonb_array_elements(t3.vieja(null, 400) -> 'comprobantes') x group by 1) y").split('\n')[-1])
        for a in ARGS:
            t, fe, foto, fuera, resto, orden = psql(OW + DIF.format(a=a, f='nueva')).split('\n')[-1].split('|')
            ok(f'B ({a}) solo cambia lo que tiene que cambiar', fuera == '0' and resto == orden == 'true' and int(fe) + int(foto) > 0, f'{t} filas · cambian {fe} FE y {foto} fotos · fuera de ese caso: {fuera}')
        # C · oráculo: la función VIEJA con los grupos apagados
        cruces = "(select x ->> 'id' as id, x ->> 'document_id' as doc, x ->> 'estado' as e from jsonb_array_elements({j} -> 'comprobantes') x where x ->> 'tipo' = 'factura')"
        # sin fotos de pagos vivos el grupo ya no puede excluir nada: la nueva con grupos = la vieja sin grupos
        c = psql(OW + f"""begin; delete from public.documents d using public.cash_movements m where m.id = d.linked_movement_id and m.status is distinct from 'rechazado';
          create temp table n on commit drop as select t3.nueva(null, 400) as j, t3.vieja(null, 400) as con; update public.fe_pago_grupos set vigente = false, deshecho_en = now() where vigente;
          create temp table s on commit drop as select t3.vieja(null, 400) as j;
          select (select count(*) from n, lateral {cruces.format(j='n.j')} a join (select b.* from s, lateral {cruces.format(j='s.j')} b) b using (id) where (a.doc, a.e) is distinct from (b.doc, b.e)) || '|' ||
                 (select count(*) from n, lateral {cruces.format(j='n.con')} a join (select b.* from s, lateral {cruces.format(j='s.j')} b) b using (id) where (a.doc, a.e) is distinct from (b.doc, b.e));
          rollback;""").split('\n')[-1].split('|')
        ok('C con grupo se cruza igual que sin grupo', c[0] == '0' and int(c[1]) > 0, f'distintas: {c[0]} (con la 273: {c[1]})')
        psql(funcion('supabase/migrations/303_fe_grupo_conserva_foto.sql', 'mutada').replace("and d2.mov is not null and d2.pstatus is distinct from 'rechazado')", 'and false)'))
        m = psql(OW + DIF.format(a='null, 120', f='mutada')).split('\n')[-1].split('|'); ok('M sin «otro pago vivo», B cae', m[3] != '0', f'fuera del caso: {m[3]}')
        psql("delete from public.documents where id in (select doc from t3.caso); analyze;")
        for a in ARGS:
            ok(f'A ({a}) sin ese caso, idéntica', psql(OW + f"select t3.vieja({a}) = t3.nueva({a}) and t3.vieja({a})::text = t3.nueva({a})::text").split('\n')[-1] == 't')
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
