#!/usr/bin/env python3
"""
Arma la batería de la 286 (menores de #570: el par de Caja de una FE de servicio busca su pago en la cuenta, y
cc_servicios trae las facturas de cada servicio) para correrla en STAGING con el conector. No conecta a nada: deja el SQL
en scripts/sql/286_pruebas.sql. Todo termina en un ERROR que descarta la transacción («286-OK …» o «286-FALLAN …»).

  python3 scripts/sql/286_pruebas.py      # regenera scripts/sql/286_pruebas.sql

Reusa los ayudantes de la batería de la 276 (proveedores, marcas, FE, pagos y «ver como»: datos ficticios, uuid 8276…).
Como la 277: para que entre en el conector, cada cuerpo nuevo se arma con `replace` sobre el cuerpo VIVO (la 277 para
_cc_movimientos, la 276 para cc_servicios) y la HUELLA del archivo, tal cual, exige el md5 del archivo: md5 igual = mismo
texto. Guarda y huella van tal cual. La vuelta atrás, igual al revés (md5 = 277 y 276).
"""
from __future__ import annotations
import difflib
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
B276 = (RAIZ / 'scripts/sql/276_pruebas.sql').read_text()
M286 = (RAIZ / 'supabase/migrations/286_cc_par_pago_mano.sql').read_text()
R286 = (RAIZ / 'scripts/sql/286_rollback.sql').read_text()
SALIDA = RAIZ / 'scripts/sql/286_pruebas.sql'


def funcion(t: str, cab: str) -> tuple[str, str]:
    i = t.index(cab)
    a = t.index('$function$', i) + len('$function$')
    return t[i:a], t[a:t.index('$function$', a)]


CABM, M_NUEVO = funcion(M286, 'create or replace function public._cc_movimientos()')
_, M_VIEJO = funcion(R286, 'create or replace function public._cc_movimientos()')
CABS, S_NUEVO = funcion(M286, 'create or replace function public.cc_servicios(text)'.replace('(text)', '(p_local text default null)'))
_, S_VIEJO = funcion(R286, 'create or replace function public.cc_servicios(p_local text default null)')


def pares(viejo: str, nuevo: str) -> list[tuple[str, str]]:
    out, cur = [], viejo
    while cur != nuevo:
        a, b = cur.splitlines(keepends=True), nuevo.splitlines(keepends=True)
        op = next(o for o in difflib.SequenceMatcher(None, a, b, autojunk=False).get_opcodes() if o[0] != 'equal')
        _, i1, i2, j1, j2 = op
        for k in range(1, 60):
            v = ''.join(a[max(0, i1 - k):i2 + k])
            if v and cur.count(v) == 1:
                break
        n = ''.join(a[max(0, i1 - k):i1] + b[j1:j2] + a[i2:i2 + k])
        out.append((v, n))
        cur = cur.replace(v, n)
    return out


def lit(t: str) -> str:
    return "'" + t.replace("'", "''") + "'"


def arreglo(prs: list[tuple[str, str]]) -> str:
    return 'array[' + ', '.join(f'array[{lit(v)}, {lit(n)}]' for v, n in prs) + ']::text[]'


def bloque(t: str, tag: str) -> str:
    i = t.index(f'do ${tag}$')
    return t[i:t.index(f'${tag}$;', i + 10) + len(f'${tag}$;')]


# nombre → (función m|s, viejo, nuevo, casos que tienen que caer)
MUTACIONES = [
    ('sin_emparejar', 'm', "'estado', case when pm.fe is not null then 'pagada_mano' else par1.pe end,", "'estado', par1.pe,", 'Y01'),
    ('sin_ventana', 'm', ' between -3 and 60', ' between -100000 and 60', 'Y05'),
    ('sin_tope', 'm', ' between -3 and 60', ' between -3 and 100000', 'Y09'),
    ('sin_uno_a_uno', 'm', ' and c.fe <> all (w.usadas)', '', 'Y10'),
    ('sin_monto', 'm', ' and s.moneda = p.moneda and s.mk = p.mk', ' and s.moneda = p.moneda', 'Y03'),
    # el emparejamiento viejo (la factura más vieja primero, aunque el pago sea de la nueva)
    ('por_orden', 'm', "order by abs((p.registrado at time zone 'America/Costa_Rica')::date - (s.fem at time zone 'America/Costa_Rica')::date),\n                                       s.fem desc, s.fe desc) as r", 'order by s.fem, s.fe) as r', 'Y04,Y07'),
    ('empate_vieja', 'm', 's.fem desc, s.fe desc) as r', 's.fem, s.fe) as r', 'Y07'),
    ('sin_vinculo_directo', 'm',
     "        or exists (select 1 from public.documents d where d.linked_movement_id = p.mov and d.clave_fe = s.clave)\n", '', 'Y06'),
    ('pfe_libre', 'm', "     where p.mov not in (select pfe.mov from pfe where pfe.mov is not null)\n       and p.mov not in",
     '     where p.mov not in', 'Y08'),
    ('servicios_sin_facturas', 's', "t.extra ? 'par' and", 'false and', 'S1'),
]

ayud = B276[B276.index('begin;'):B276.index('-- ══════════════════════════════ CASOS (§4.2')]

partes = ["""-- 286_pruebas · Menores de #570 (PASE-277 «Cola»): (a) el par de Caja de una FE de servicio «sin_pago» busca su pago en
-- la cuenta; (b) cc_servicios trae las facturas de cada servicio (una sola consulta para la sección).
-- STAGING (ref hwiatgic…) en UNA transacción descartada: arma los casos con la 277 viva (foto «antes»), aplica la 286 tal
-- cual (cuerpos por pares + huella del archivo), corre Y01–Y10, S1–S3, R1, R1b e I5, cada MUTACIÓN (subtransacción que se
-- deshace), la vuelta atrás y la P2; termina en un ERROR que descarta todo («286-OK …» o «286-FALLAN …»). Nunca contra PROD.
-- Se arma con scripts/sql/286_pruebas.py. Ayudantes: los de la batería de la 276 (todo ficticio, cédulas 3101276NNNNN).
""", ayud, """
-- redefine _cc_movimientos (m) o cc_servicios (s) con pares (viejo → nuevo) sobre su cuerpo VIVO; cada «viejo» UNA vez
create function pg_temp.redefinir(fn text, p text[]) returns void language plpgsql as $f$
declare
  o regprocedure := case fn when 'm' then 'public._cc_movimientos()'::regprocedure else 'public.cc_servicios(text)'::regprocedure end;
  b text := (select prosrc from pg_proc where oid = o); i integer;
begin
  for i in 1..coalesce(array_length(p, 1), 0) loop
    if (length(b) - length(replace(b, p[i][1], ''))) / greatest(length(p[i][1]), 1) <> 1 then
      raise exception 'redefinir %: el par % no está una sola vez', fn, i;
    end if;
    b := replace(b, p[i][1], p[i][2]);
  end loop;
  perform pg_temp.poner(fn, b);
end $f$;
create function pg_temp.poner(fn text, b text) returns void language plpgsql as $f$
begin
  execute case fn when 'm' then """ + lit(CABM.replace('$function$', '$fn286$')) + """
                  else """ + lit(CABS.replace('$function$', '$fn286$')) + """ end || b || '$fn286$';
end $f$;

-- ══════════════════════════════ CASOS (montos ficticios; corte = hace 120 días; marca a los 30, Y09 a los 110) ════════
create function pg_temp.borrar(fe text) returns void language plpgsql as $f$
begin
  delete from public.cash_movements where id = pg_temp.pmov(fe);
  if not found then raise exception 'borrar: la FE % no tiene pendiente', fe; end if;
end $f$;
create function pg_temp.foto_fe(k text, mov text, fe text) returns void language sql as $f$
  insert into public.documents (image_path, sha256, tipo, raw_json, estado, linked_movement_id, clave_fe)
  values ('prueba-286/' || k || '.jpg', md5('foto-286-' || k), 'factura', '{"tipo": "factura"}'::jsonb, 'vinculado', pg_temp.k(mov),
          pg_temp.clv(fe)) $f$;
do $casos$
declare n integer;
begin
  -- corte más atrás (120 días) para el tope de 60 días después de la emisión (Y09); las fotos «antes» se toman después
  update public.fe_ajustes set corte_historico = now() - interval '120 days';
  for n in 961..970 loop perform pg_temp.prov(n); perform pg_temp.marca(n, pg_temp.dd(case when n = 969 then 110 else 30 end)); end loop;
  -- Y01 FE 10 000 con su pendiente borrado y pagada a mano SIN vínculo (mismo monto, después); otra FE 7 000 por pagar
  perform pg_temp.fe('Y01a', 961, pg_temp.dd(12), 10000); perform pg_temp.borrar('Y01a');
  perform pg_temp.pago('Y01p', 961, 10000, pg_temp.dd(8));
  perform pg_temp.fe('Y01b', 961, pg_temp.dd(5), 7000);
  -- Y02 FE 10 000 con el pendiente borrado y SIN pago: sigue «factura sin pago»
  perform pg_temp.fe('Y02a', 962, pg_temp.dd(12), 10000); perform pg_temp.borrar('Y02a');
  -- Y03 FE 10 000 borrada, pago de 9 000: otro monto, no la tapa
  perform pg_temp.fe('Y03a', 963, pg_temp.dd(12), 10000); perform pg_temp.borrar('Y03a');
  perform pg_temp.pago('Y03p', 963, 9000, pg_temp.dd(8));
  -- Y04 dos FE de 10 000 borradas y UN pago de 10 000: tapa una sola, la MÁS CERCANA al pago (la nueva), no la más vieja
  perform pg_temp.fe('Y04a', 964, pg_temp.dd(14), 10000); perform pg_temp.borrar('Y04a');
  perform pg_temp.fe('Y04b', 964, pg_temp.dd(12), 10000); perform pg_temp.borrar('Y04b');
  perform pg_temp.pago('Y04p', 964, 10000, pg_temp.dd(8));
  -- Y05 pago de 10 000 diez días ANTES de la emisión (fuera de la ventana de 3 días): no la tapa
  perform pg_temp.pago('Y05p', 965, 10000, pg_temp.dd(20));
  perform pg_temp.fe('Y05a', 965, pg_temp.dd(10), 10000); perform pg_temp.borrar('Y05a');
  -- Y06 FE borrada, pago de 10 000 con la foto de ESA factura (clave): vínculo directo, sin aviso
  perform pg_temp.fe('Y06a', 966, pg_temp.dd(12), 10000); perform pg_temp.borrar('Y06a');
  perform pg_temp.pago('Y06p', 966, 10000, pg_temp.dd(8)); perform pg_temp.foto_fe('Y06', 'Y06p', 'Y06a');
  -- Y08 un pago a mano que la 272 ya enlazó a una FE (pago_mano_id) no tapa otra FE del mismo monto
  perform pg_temp.pago('Y08p', 968, 5000, pg_temp.dd(11));
  perform pg_temp.fe('Y08a', 968, pg_temp.dd(11), 5000);
  perform pg_temp.fe('Y08b', 968, pg_temp.dd(10), 5000); perform pg_temp.borrar('Y08b');
  -- Y07 empate: FE a los 14 y a los 10 días, UN pago a los 12: misma distancia (2 días) → tapa la más nueva
  perform pg_temp.fe('Y07a', 967, pg_temp.dd(14), 10000); perform pg_temp.borrar('Y07a');
  perform pg_temp.fe('Y07b', 967, pg_temp.dd(10), 10000); perform pg_temp.borrar('Y07b');
  perform pg_temp.pago('Y07p', 967, 10000, pg_temp.dd(12));
  -- Y09 tope: FE de hace 90 días y pago del mismo monto 70 días después (más de 60): no la tapa
  perform pg_temp.fe('Y09a', 969, pg_temp.dd(90), 10000); perform pg_temp.borrar('Y09a');
  perform pg_temp.pago('Y09p', 969, 10000, pg_temp.dd(20));
  -- Y10 uno a uno: FE a los 20 y a los 12, pagos a los 11 y a los 10: el primero toma la de 12 (más cercana), el segundo
  -- la de 20 (la de 12 ya está tomada): las dos pagadas
  perform pg_temp.fe('Y10a', 970, pg_temp.dd(20), 10000); perform pg_temp.borrar('Y10a');
  perform pg_temp.fe('Y10b', 970, pg_temp.dd(12), 10000); perform pg_temp.borrar('Y10b');
  perform pg_temp.pago('Y10p', 970, 10000, pg_temp.dd(11)); perform pg_temp.pago('Y10q', 970, 10000, pg_temp.dd(10));
end
$casos$;

-- foto «antes» (277 viva): movimientos, cuentas, servicios (como owner) y cash_movements
create temp table _mov0 on commit drop as select * from public._cc_movimientos();
create temp table _cu0 on commit drop as select * from public._cc_cuentas(null);
create temp table _sv0 on commit drop as select pg_temp.ver(pg_temp.k('OW'), 'select public.cc_servicios(''p276a'')::text')::jsonb as j;
create temp table _cm0 on commit drop as select count(*) as n, md5(string_agg(md5(to_jsonb(m)::text), '' order by m.id)) as h from public.cash_movements m;

create function pg_temp.par(fe text) returns text language sql stable as $f$
  select coalesce(m.extra -> 'par' ->> 'estado', '-') || '/' || coalesce(m.extra -> 'par' ->> 'aviso', '-')
    from public._cc_movimientos() m where m.hecho_id = pg_temp.k(fe) $f$;
create function pg_temp.esv(n integer) returns text language sql stable as $f$
  select coalesce((select c.estado_servicio from public._cc_cuentas('p276a') c where c.supplier_id = pg_temp.k('P' || n)), 'sin cuenta') $f$;
create function pg_temp.svj() returns jsonb language sql as $f$
  select pg_temp.ver(pg_temp.k('OW'), 'select public.cc_servicios(''p276a'')::text')::jsonb $f$;
-- las filas de servicio de un proveedor en una respuesta de cc_servicios
create function pg_temp.fila(j jsonb, n integer) returns jsonb language sql immutable as $f$
  select x from jsonb_array_elements(j -> 'marcados') x where x ->> 'supplier_id' = pg_temp.k('P' || n)::text $f$;
create function pg_temp.chequeos() returns table (caso text, ok boolean, detalle text) language sql as $f$
  with sv as materialized (select pg_temp.svj() as j)
  select 'Y01 pagada a mano sin vínculo → «pagada_mano» con aviso pago_sin_vinculo; la cuenta queda «por_pagar»',
         pg_temp.par('Y01a') = 'pagada_mano/pago_sin_vinculo' and pg_temp.esv(961) = 'por_pagar',
         pg_temp.par('Y01a') || ' ' || pg_temp.esv(961)
  union all
  select 'Y02 sin pago → sigue «sin_pago» y «factura_sin_pago»', pg_temp.par('Y02a') = 'sin_pago/-' and pg_temp.esv(962) = 'factura_sin_pago',
         pg_temp.par('Y02a') || ' ' || pg_temp.esv(962)
  union all
  select 'Y03 pago de otro monto → sigue «sin_pago»', pg_temp.par('Y03a') = 'sin_pago/-' and pg_temp.esv(963) = 'factura_sin_pago',
         pg_temp.par('Y03a') || ' ' || pg_temp.esv(963)
  union all
  select 'Y04 dos FE iguales y un pago → tapa solo la más cercana al pago (la nueva)', pg_temp.par('Y04b') = 'pagada_mano/pago_sin_vinculo'
         and pg_temp.par('Y04a') = 'sin_pago/-' and pg_temp.esv(964) = 'factura_sin_pago',
         pg_temp.par('Y04a') || ' ' || pg_temp.par('Y04b') || ' ' || pg_temp.esv(964)
  union all
  select 'Y05 pago anterior a la ventana (−3 días) → sigue «sin_pago»', pg_temp.par('Y05a') = 'sin_pago/-', pg_temp.par('Y05a')
  union all
  select 'Y06 pago con la foto de ESA factura → «pagada_mano» sin aviso', pg_temp.par('Y06a') = 'pagada_mano/-', pg_temp.par('Y06a')
  union all
  select 'Y08 el pago a mano de otra FE (272) no la tapa', pg_temp.par('Y08a') = 'pagada_mano/-' and pg_temp.par('Y08b') = 'sin_pago/-',
         pg_temp.par('Y08a') || ' ' || pg_temp.par('Y08b')
  union all
  select 'Y07 empate de distancia → la más nueva', pg_temp.par('Y07b') = 'pagada_mano/pago_sin_vinculo' and pg_temp.par('Y07a') = 'sin_pago/-',
         pg_temp.par('Y07a') || ' ' || pg_temp.par('Y07b')
  union all
  select 'Y09 pago más de 60 días después de la emisión → sigue «sin_pago»', pg_temp.par('Y09a') = 'sin_pago/-', pg_temp.par('Y09a')
  union all
  select 'Y10 dos FE y dos pagos del mismo monto → uno a uno, las dos pagadas',
         pg_temp.par('Y10a') = 'pagada_mano/pago_sin_vinculo' and pg_temp.par('Y10b') = 'pagada_mano/pago_sin_vinculo',
         pg_temp.par('Y10a') || ' ' || pg_temp.par('Y10b')
  union all
  select 'S1 cc_servicios trae las facturas de cada servicio con su par (Y01: pagada_mano y por_pagar)',
         (select string_agg(f -> 'par' ->> 'estado', ',' order by f -> 'par' ->> 'estado')
            from sv, jsonb_array_elements(pg_temp.fila(sv.j, 961) -> 'facturas') f) = 'pagada_mano,por_pagar',
         (select (pg_temp.fila(sv.j, 961) -> 'facturas')::text from sv)
  union all
  select 'S2 cc_servicios: el resto de cada fila igual a la 277 (salvo el estado de servicio de Y01) y las mismas filas',
         (select count(*) from sv, jsonb_array_elements(sv.j -> 'marcados')) = (select count(*) from _sv0, jsonb_array_elements(_sv0.j -> 'marcados'))
         and not exists (
           select 1 from _sv0, jsonb_array_elements(_sv0.j -> 'marcados') a, sv
            where (a - 'estado_servicio') is distinct from (
                    (select x from jsonb_array_elements(sv.j -> 'marcados') x
                      where x ->> 'supplier_id' = a ->> 'supplier_id' and x ->> 'moneda' = a ->> 'moneda'
                        and x ->> 'location_id' = a ->> 'location_id') - 'facturas' - 'estado_servicio'))
         and (select (sv.j - 'marcados') = (_sv0.j - 'marcados') from sv, _sv0),
         (select count(*)::text from sv, jsonb_array_elements(sv.j -> 'marcados')) || ' filas'
  union all
  select 'S3 cc_servicios: las facturas = las del estado de cuenta (cc_proveedor_cuenta) de cada servicio de los casos',
         not exists (
           select 1 from generate_series(961, 970) n, sv
            where (select coalesce(jsonb_agg(f -> 'par' order by f -> 'par' ->> 'estado', f ->> 'monto'), '[]') from jsonb_array_elements(pg_temp.fila(sv.j, n) -> 'facturas') f)
                  is distinct from
                  (select coalesce(jsonb_agg(m -> 'extra' -> 'par' order by m -> 'extra' -> 'par' ->> 'estado', m ->> 'monto'), '[]')
                     from jsonb_array_elements(pg_temp.ver(pg_temp.k('OW'), 'select public.cc_proveedor_cuenta(''' || pg_temp.k('P' || n)
                                                           || ''', ''p276a'', ''CRC'')::text')::jsonb -> 'movimientos') m
                    where (m ->> 'dentro')::boolean and m ->> 'clase' in ('FE', 'ND') and m -> 'extra' ? 'par')),
         null
  union all
  select 'S4 cc_servicios para manager y cajero: 42501 (igual que antes)',
         pg_temp.ver(pg_temp.k('MA'), 'select public.cc_servicios(''p276a'')::text') = 'ERR 42501'
         and pg_temp.ver(pg_temp.k('CA'), 'select public.cc_servicios(''p276a'')::text') = 'ERR 42501', null
  union all
  select 'R1 todo lo que no es el par de una FE de los casos queda idéntico a la 277 (staging entero + casos)',
         (select md5(string_agg(md5(to_jsonb(m)::text), '' order by m.hecho, m.hecho_id::text collate "C"))
            from public._cc_movimientos() m where not (m.hecho = 'fe' and m.supplier_id in (select pg_temp.k('P' || n) from generate_series(961, 970) n)))
         = (select md5(string_agg(md5(to_jsonb(m)::text), '' order by m.hecho, m.hecho_id::text collate "C"))
              from _mov0 m where not (m.hecho = 'fe' and m.supplier_id in (select pg_temp.k('P' || n) from generate_series(961, 970) n)))
         and (select md5(string_agg(md5((to_jsonb(m) - 'extra')::text || (m.extra - 'par')::text), '' order by m.hecho_id::text collate "C"))
                from public._cc_movimientos() m where m.hecho = 'fe')
           = (select md5(string_agg(md5((to_jsonb(m) - 'extra')::text || (m.extra - 'par')::text), '' order by m.hecho_id::text collate "C"))
                from _mov0 m where m.hecho = 'fe'),
         (select count(*) from _mov0)::text || ' filas antes'
  union all
  select 'R1b debe, pagado, neto, estado y motivos de cada cuenta iguales a la 277; estado de servicio igual salvo Y01 y Y10',
         not exists (select 1 from public._cc_cuentas(null) c join _cu0 a using (supplier_id, location_id, moneda)
                      where (c.debe, c.pagado, c.neto, c.estado, c.motivos) is distinct from (a.debe, a.pagado, a.neto, a.estado, a.motivos)
                         or (c.estado_servicio is distinct from a.estado_servicio and c.supplier_id not in (pg_temp.k('P961'), pg_temp.k('P970'))))
         and (select count(*) from public._cc_cuentas(null)) = (select count(*) from _cu0), null
  union all
  select 'I5 cash_movements igual (cantidad y contenido)',
         (select (count(*), md5(string_agg(md5(to_jsonb(m)::text), '' order by m.id))) from public.cash_movements m)
           = (select (n, h) from _cm0), null
$f$;
create temp table _r286 (n serial, caso text, ok boolean, detalle text) on commit drop;
create temp table _m286 (nombre text, caen text) on commit drop;

-- «antes» (277): Y01 da «sin_pago» y la cuenta «factura_sin_pago» (lo que arregla la 286); cc_servicios sin «facturas»
insert into _r286 (caso, ok, detalle)
select 'antes (277): Y01 «sin_pago» y la cuenta «factura_sin_pago»; cc_servicios sin facturas',
       pg_temp.par('Y01a') = 'sin_pago/-' and pg_temp.esv(961) = 'factura_sin_pago' and not (pg_temp.fila((select j from _sv0), 961) ? 'facturas'),
       pg_temp.par('Y01a') || ' ' || pg_temp.esv(961);

-- los cuerpos vivos (277 y 276) para la vuelta atrás
create temp table _pros0 on commit drop as
  select (select prosrc from pg_proc where oid = 'public._cc_movimientos()'::regprocedure) as m,
         (select prosrc from pg_proc where oid = 'public.cc_servicios(text)'::regprocedure) as s;

-- ══════════════════════════════ APLICAR LA 286 (tal cual del archivo) ═════════════════════════════════════════════
-- guarda tal cual (sin la parte del ledger: staging puede tener otra fila 286 en otra prueba; acá la 277 está viva)
""" + bloque(M286, 'guarda286').replace("""  if exists (select 1 from supabase_migrations.schema_migrations where version = '286') then
    raise exception '286: la 286 ya está en el ledger: se para sin tocar nada';
  end if;
""", '') + """
-- los cuerpos de la 286 = pares sobre los cuerpos vivos (la huella de abajo exige el md5 del archivo)
do $ap$ begin
  perform pg_temp.redefinir('m', """ + arreglo(pares(M_VIEJO, M_NUEVO)) + """);
  perform pg_temp.redefinir('s', """ + arreglo(pares(S_VIEJO, S_NUEVO)) + """);
end $ap$;
""" + M286[M286.index('revoke all on function public._cc_movimientos()'):M286.index('do $huella286$')] + bloque(M286, 'huella286') + """
insert into _r286 (caso, ok, detalle) select * from pg_temp.chequeos();

-- ══════════════════════════════ MUTACIONES (cada una en su subtransacción) ═════════════════════════════════════════
create function pg_temp.mutar(nombre text, fn text, viejo text, nuevo text, esperan text) returns void language plpgsql as $f$
declare c text;
begin
  begin
    perform pg_temp.redefinir(fn, array[array[viejo, nuevo]]::text[]);
    select string_agg(left(caso, 3), ',' order by caso) into c from pg_temp.chequeos() where ok is not true;
    raise exception using errcode = 'P0001', message = 'MUT:' || coalesce(c, '');
  exception when sqlstate 'P0001' then
    insert into _m286 values (mutar.nombre, replace(sqlerrm, 'MUT:', ''));
  end;
  insert into _r286 (caso, ok, detalle)
  select 'mutación ' || mutar.nombre || ' → caen ' || esperan,
         (select bool_and(position(x in m.caen) > 0) from unnest(string_to_array(esperan, ',')) x), 'cayeron: ' || m.caen
    from _m286 m where m.nombre = mutar.nombre;
end $f$;
"""]
for nombre, fn, viejo, nuevo, casos in MUTACIONES:
    assert (M_NUEVO if fn == 'm' else S_NUEVO).count(viejo) == 1, nombre
    partes.append(f"select pg_temp.mutar('{nombre}', '{fn}', {lit(viejo)}, {lit(nuevo)}, '{casos}');\n")
partes.append("""
-- ══════════════════════════════ VUELTA ATRÁS (subtransacción) ═════════════════════════════════════════════════════
-- los cuerpos de scripts/sql/286_rollback.sql son los de la 277 y la 276 tal cual (su huella exige esos md5): se reponen
-- los cuerpos guardados antes de aplicar (_pros0) y se comparan md5 y salidas
create function pg_temp.reponer() returns void language plpgsql as $f$
begin
  perform pg_temp.poner('m', (select m from _pros0)); perform pg_temp.poner('s', (select s from _pros0));
end $f$;
do $vuelta$
declare c text;
begin
  begin
    perform pg_temp.reponer();
    select case when (select md5(prosrc) from pg_proc where oid = 'public._cc_movimientos()'::regprocedure) = '6532852d057b426e154e1dd0a82d54db'
                 and (select md5(prosrc) from pg_proc where oid = 'public.cc_servicios(text)'::regprocedure) = '0439a4c5a9fbd5762e05549804ab0f7c'
                 and (select md5(string_agg(md5(to_jsonb(m)::text), '' order by m.hecho, m.hecho_id::text collate "C")) from public._cc_movimientos() m)
                   = (select md5(string_agg(md5(to_jsonb(m)::text), '' order by m.hecho, m.hecho_id::text collate "C")) from _mov0 m)
                 and pg_temp.svj() = (select j from _sv0)
                then 'si' else 'no' end into c;
    raise exception using errcode = 'P0001', message = 'VA:' || c;
  exception when sqlstate 'P0001' then
    insert into _r286 (caso, ok, detalle) values ('vuelta atrás: cuerpos y salidas exactos de la 277 y la 276', sqlerrm = 'VA:si', sqlerrm);
  end;
end
$vuelta$;

-- ══════════════════════════════ P2 (volumen de prod ×3, como la 276/277; con pendientes borrados y pagos a mano) ═══
do $p2$
declare i integer; t0 timestamptz; l numeric[] := '{}'; d numeric[] := '{}'; s numeric[] := '{}';
        l0 numeric[] := '{}'; d0 numeric[] := '{}'; s0 numeric[] := '{}'; u uuid := pg_temp.k('OW'); x text; y text;
begin
  for i in 101..160 loop perform pg_temp.prov(i); end loop;
  for i in 101..112 loop perform pg_temp.marca(i, pg_temp.dd(35)); end loop;
  for i in 1..1000 loop perform pg_temp.fe('P2f' || i, 101 + (i % 60), pg_temp.dd(1 + (i % 30)), 1000 + (i % 40)); end loop;
  for i in 1..1020 loop
    perform pg_temp.pago('P2p' || i, 101 + (i % 60), 1000 + (i % 40), pg_temp.dd(1 + (i % 30)),
                         case when i % 17 < 4 then 'egreso_operativo' else 'egreso_mercaderia' end);
  end loop;
  -- la mitad de los pendientes de los servicios: borrados (sus FE quedan «sin_pago» y buscan pago); del resto, 60 % pagados
  delete from public.cash_movements
   where id in (select cash_movement_id from public.caja_pendiente_fe p where p.supplier_id in (select pg_temp.k('P' || j) from generate_series(101, 112) j))
     and random() < 0.5;
  update public.cash_movements set status = 'aprobado'
   where id in (select cash_movement_id from public.caja_pendiente_fe p where p.supplier_id in (select pg_temp.k('P' || j) from generate_series(101, 112) j))
     and random() < 0.6;
  for i in 1..5 loop
    t0 := clock_timestamp(); x := pg_temp.ver(u, 'select public.cc_proveedores_saldos(null)::text'); l := l || extract(epoch from clock_timestamp() - t0) * 1000;
    t0 := clock_timestamp(); x := pg_temp.ver(u, 'select public.cc_proveedor_cuenta(''' || pg_temp.k('P105') || ''', ''p276a'', ''CRC'')::text');
    d := d || extract(epoch from clock_timestamp() - t0) * 1000;
    t0 := clock_timestamp(); y := pg_temp.ver(u, 'select public.cc_servicios(null)::text'); s := s || extract(epoch from clock_timestamp() - t0) * 1000;
  end loop;
  -- línea de base: 277 + 276 sobre los mismos datos (cuerpos repuestos)
  perform pg_temp.reponer();
  for i in 1..5 loop
    t0 := clock_timestamp(); x := pg_temp.ver(u, 'select public.cc_proveedores_saldos(null)::text'); l0 := l0 || extract(epoch from clock_timestamp() - t0) * 1000;
    t0 := clock_timestamp(); x := pg_temp.ver(u, 'select public.cc_proveedor_cuenta(''' || pg_temp.k('P105') || ''', ''p276a'', ''CRC'')::text');
    d0 := d0 || extract(epoch from clock_timestamp() - t0) * 1000;
    t0 := clock_timestamp(); x := pg_temp.ver(u, 'select public.cc_servicios(null)::text'); s0 := s0 || extract(epoch from clock_timestamp() - t0) * 1000;
  end loop;
  insert into _r286 (caso, ok, detalle)
  select 'P2 lista < 400 ms, detalle < 200 ms, servicios < 400 ms (mediana de 5)',
         (select percentile_cont(0.5) within group (order by z) from unnest(l) z) < 400
         and (select percentile_cont(0.5) within group (order by z) from unnest(d) z) < 200
         and (select percentile_cont(0.5) within group (order by z) from unnest(s) z) < 400 and y not like 'ERR%',
         'lista ' || round((select percentile_cont(0.5) within group (order by z) from unnest(l) z)::numeric)
         || ' · detalle ' || round((select percentile_cont(0.5) within group (order by z) from unnest(d) z)::numeric)
         || ' · servicios ' || round((select percentile_cont(0.5) within group (order by z) from unnest(s) z)::numeric)
         || ' ms · con 277/276: lista ' || round((select percentile_cont(0.5) within group (order by z) from unnest(l0) z)::numeric)
         || ', detalle ' || round((select percentile_cont(0.5) within group (order by z) from unnest(d0) z)::numeric)
         || ', servicios ' || round((select percentile_cont(0.5) within group (order by z) from unnest(s0) z)::numeric)
         || ' ms · FE ventana ' || (select count(*) from public.fe_comprobantes where fecha_emision >= public.fe_corte_historico())
         || ' · egresos ' || (select count(*) from public.cash_movements where created_at >= public.fe_corte_historico()
                                and movement_type in ('egreso_mercaderia', 'egreso_operativo'))
         || ' · pendientes 272 ' || (select count(*) from public.caja_pendiente_fe)
         || ' (borrados ' || (select count(*) from public.caja_pendiente_fe where estado = 'borrado') || ')'
         || ' · facturas en servicios ' || (select sum(jsonb_array_length(e -> 'facturas')) from jsonb_array_elements(y::jsonb -> 'marcados') e);
end
$p2$;

-- ══════════════════════════════ RESULTADO (y todo se descarta) ═══════════════════════════════════════════════════
do $fin$
declare v_n integer; v_m integer; v_t text;
begin
  select count(*), count(*) filter (where ok is not true) into v_n, v_m from _r286;
  select string_agg(case when ok then '✓ ' else '✗ ' end || caso || coalesce(' — ' || detalle, ''), E'\\n' order by n) into v_t from _r286;
  raise exception '%', case when v_m = 0 then '286-OK ' else '286-FALLAN ' || v_m || ' de ' end || v_n || E'\\n' || v_t;
end
$fin$;
""")
SALIDA.write_text(''.join(partes))
print(f'{SALIDA.relative_to(RAIZ)}: {SALIDA.stat().st_size} bytes')
