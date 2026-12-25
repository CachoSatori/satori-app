#!/usr/bin/env python3
"""
Arma la batería de la 277 (X01 y B-1 también para el pago operativo) para correrla en STAGING con el conector. No conecta a
nada: imprime el SQL (y lo deja en scripts/sql/277_pruebas.sql). Todo termina en un ERROR que descarta la transacción
(«277-OK …» o «277-FALLAN …»).

  python3 scripts/sql/277_pruebas.py > /dev/null      # regenera scripts/sql/277_pruebas.sql

Reusa los ayudantes de la batería de la 276 (proveedores, marcas, FE, pagos y «ver como»: datos ficticios, uuid 8276…).
Para que entre en el conector, el cuerpo nuevo se arma con `replace` sobre el cuerpo VIVO de la 276 (los mismos pares con
los que scripts/sql/277_pruebas.py… y armar277 generan el archivo) y la HUELLA del archivo (tal cual) exige el md5 del
archivo: md5 igual = mismo texto. Guarda y huella van tal cual. La vuelta atrás, igual al revés (md5 = el de la 276).
"""
from __future__ import annotations
import re
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
B276 = (RAIZ / 'scripts/sql/276_pruebas.sql').read_text()
M277 = (RAIZ / 'supabase/migrations/277_cc_operativo_x01.sql').read_text()
R277 = (RAIZ / 'scripts/sql/277_rollback.sql').read_text()
SALIDA = RAIZ / 'scripts/sql/277_pruebas.sql'


def sin_tx(t: str) -> str:
    return '\n'.join(l for l in t.splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


def funcion(t: str) -> str:
    i = t.index('create or replace function public._cc_movimientos()')
    return t[i:t.index('$function$;', i) + len('$function$;')]


F277 = funcion(M277)
CAB = F277[:F277.index('$function$') + len('$function$')]
C276 = funcion(R277)
CUERPO277 = F277[len(CAB):-len('$function$;')]
CUERPO276 = C276[len(CAB):-len('$function$;')]


def pares(viejo: str, nuevo: str) -> list[tuple[str, str]]:
    import difflib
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


def redefinir(prs: list[tuple[str, str]]) -> str:
    return f"perform pg_temp.redefinir({arreglo(prs)});"


def bloque(t: str, tag: str) -> str:
    i = t.index(f'do ${tag}$')
    return t[i:t.index(f'${tag}$;', i + 10) + len(f'${tag}$;')]
# nombre → (viejo, nuevo, casos que tienen que caer)
MUTACIONES = [
    ('fotos_solo_mercaderia', "mv.movement_type in ('egreso_mercaderia', 'egreso_operativo')", "mv.movement_type = 'egreso_mercaderia'", 'X02,X04'),
    ('pendiente_272_sin_fecha', ' or mv1.id in (select pfe.mov from pfe)', '', 'X03'),
    ('operativo_siempre_con_fecha',
     "when mv1.movement_type = 'egreso_operativo' then mv1.id in (select cfec.mov from cfec) or mv1.id in (select pfe.mov from pfe)",
     "when mv1.movement_type = 'egreso_operativo' then true", 'X01,X06'),
    ('pfe_en_b1', ' and mv1.id not in (select pfe.mov from pfe)', '', 'X07'),
    ('mercaderia_cambia', "when mv1.movement_type = 'egreso_mercaderia' then mv1.id in (select cfec.mov from cfec)",
     "when mv1.movement_type = 'egreso_mercaderia' then true", 'R1 ,X05'),
]

ayud = B276[B276.index('begin;'):B276.index('-- ══════════════════════════════ CASOS (§4.2')]

partes = ["""-- 277_pruebas · X01 y B-1 también para el pago OPERATIVO (hallazgo 4 del verificador de la 276).
-- STAGING (ref hwiatgic…) en UNA transacción descartada: arma los casos con la 276 viva (foto «antes»), aplica la 277 tal
-- cual, corre X01–X07 + «lo que no es operativo no cambia» (R1) + I5, cada MUTACIÓN (en una subtransacción que se deshace),
-- la vuelta atrás y la P2; termina en un ERROR que descarta todo («277-OK …» o «277-FALLAN …»). Nunca contra PROD.
-- Se arma con scripts/sql/277_pruebas.py. Ayudantes: los de la batería de la 276 (todo ficticio, cédulas 3101276NNNNN).
""", ayud, """
-- redefine _cc_movimientos con pares (viejo → nuevo) sobre su cuerpo VIVO; cada «viejo» tiene que estar UNA vez
create function pg_temp.redefinir(p text[]) returns void language plpgsql as $f$
declare b text := (select prosrc from pg_proc where oid = 'public._cc_movimientos()'::regprocedure); i integer;
begin
  for i in 1..coalesce(array_length(p, 1), 0) loop
    if (length(b) - length(replace(b, p[i][1], ''))) / greatest(length(p[i][1]), 1) <> 1 then
      raise exception 'redefinir: el par % no está una sola vez', i;
    end if;
    b := replace(b, p[i][1], p[i][2]);
  end loop;
  execute """ + lit(CAB.replace('$function$', '$fn277$')) + """ || b || '$fn277$';
end $f$;

-- ══════════════════════════════ CASOS (montos ficticios; corte = hace 40 días) ══════════════════════════════════════
create function pg_temp.foto(k text, mov text, fecha date, tipo text default 'factura') returns void language sql as $f$
  insert into public.documents (image_path, sha256, tipo, raw_json, estado, linked_movement_id)
  values ('prueba-277/' || k || '.jpg', md5('foto-277-' || k), tipo, jsonb_build_object('tipo', tipo, 'fecha', fecha::text), 'vinculado',
          pg_temp.k(mov)) $f$;
do $casos$
begin
  -- X01 operativo SIN foto a un proveedor que no es servicio: sin fecha de factura → X01
  perform pg_temp.prov(901); perform pg_temp.fe('X01f', 901, pg_temp.dd(10), 10000);
  perform pg_temp.pago('X01p', 901, 10000, pg_temp.dd(9));
  -- X02 operativo con foto de factura fechada desde el corte → con fecha
  perform pg_temp.prov(902); perform pg_temp.fe('X02f', 902, pg_temp.dd(10), 10000);
  perform pg_temp.pago('X02p', 902, 10000, pg_temp.dd(9)); perform pg_temp.foto('X02', 'X02p', (pg_temp.dd(10) at time zone 'America/Costa_Rica')::date);
  -- X03 servicio marcado: el pendiente de la 272, pagado, sin foto → con fecha (su FE se conoce)
  perform pg_temp.prov(903); perform pg_temp.marca(903, pg_temp.dd(20));
  perform pg_temp.fe('X03f', 903, pg_temp.dd(10), 10000); perform pg_temp.pagar('X03f');
  perform pg_temp.reg('X03p', pg_temp.pmov('X03f'));
  -- X04 operativo con foto de una factura de ANTES del corte (45 días) a ≤ 60 días del registro → sale por B-1
  perform pg_temp.prov(904); perform pg_temp.fe('X04f', 904, pg_temp.dd(10), 10000);
  perform pg_temp.pago('X04p', 904, 10000, pg_temp.dd(9)); perform pg_temp.foto('X04', 'X04p', (pg_temp.dd(45) at time zone 'America/Costa_Rica')::date);
  -- X05 mercadería sin foto: X01 como siempre (no cambia)
  perform pg_temp.prov(905); perform pg_temp.fe('X05f', 905, pg_temp.dd(10), 10000);
  perform pg_temp.pago('X05p', 905, 10000, pg_temp.dd(9), 'egreso_mercaderia');
  -- X06 operativo con una PROFORMA fechada (no dice la fecha de una factura) → sin fecha
  perform pg_temp.prov(906); perform pg_temp.fe('X06f', 906, pg_temp.dd(10), 10000);
  perform pg_temp.pago('X06p', 906, 10000, pg_temp.dd(9)); perform pg_temp.foto('X06', 'X06p', (pg_temp.dd(10) at time zone 'America/Costa_Rica')::date, 'proforma');
  -- X07 (ronda 3) servicio: el pendiente de la 272 pagado con una foto de una factura de antes del corte → sigue siendo pago
  perform pg_temp.prov(907); perform pg_temp.marca(907, pg_temp.dd(20));
  perform pg_temp.fe('X07f', 907, pg_temp.dd(10), 5000); perform pg_temp.pagar('X07f');
  perform pg_temp.reg('X07p', pg_temp.pmov('X07f'));
  perform pg_temp.foto('X07', 'X07p', (pg_temp.dd(45) at time zone 'America/Costa_Rica')::date);
end
$casos$;

-- foto «antes» (276 viva): movimientos, cuentas y cash_movements
create temp table _mov0 on commit drop as select * from public._cc_movimientos();
create temp table _cu0 on commit drop as select * from public._cc_cuentas(null);
create temp table _cm0 on commit drop as select count(*) as n, md5(string_agg(md5(to_jsonb(m)::text), '' order by m.id)) as h from public.cash_movements m;

-- chequeos: (caso, ok, detalle). «antes» = con la 276 (para ver que la 277 es la que cambia)
create function pg_temp.cf(mov text) returns boolean language sql stable as $f$
  select (m.extra ->> 'con_fecha_factura')::boolean from public._cc_movimientos() m where m.hecho_id = pg_temp.k(mov) $f$;
create function pg_temp.mot(mov text) returns text language sql stable as $f$
  select coalesce(m.motivo, '-') from public._cc_movimientos() m where m.hecho_id = pg_temp.k(mov) $f$;
create function pg_temp.dudas(n integer) returns text[] language sql stable as $f$
  select coalesce((select c.dudas from public._cc_cuentas('p276a') c where c.supplier_id = pg_temp.k('P' || n)), array[]::text[]) $f$;
create function pg_temp.huella_resto() returns text language sql stable as $f$
  select md5(string_agg(md5(to_jsonb(m)::text), '' order by m.hecho, m.hecho_id::text collate "C"))
    from public._cc_movimientos() m where coalesce(m.extra ->> 'operativo', 'false') <> 'true' $f$;
create function pg_temp.chequeos() returns table (caso text, ok boolean, detalle text) language sql as $f$
  select 'X01 operativo sin foto (no servicio) → sin fecha y la cuenta trae la duda pago_sin_fecha_factura',
         pg_temp.cf('X01p') = false and 'pago_sin_fecha_factura' = any(pg_temp.dudas(901)),
         pg_temp.cf('X01p')::text || ' ' || pg_temp.dudas(901)::text
  union all
  select 'X02 operativo con foto de factura desde el corte → con fecha, sin la duda',
         pg_temp.cf('X02p') = true and not ('pago_sin_fecha_factura' = any(pg_temp.dudas(902))) and pg_temp.mot('X02p') = '-',
         pg_temp.cf('X02p')::text || ' ' || pg_temp.dudas(902)::text
  union all
  select 'X03 pendiente de la 272 pagado, sin foto → con fecha',
         pg_temp.cf('X03p') = true and not ('pago_sin_fecha_factura' = any(pg_temp.dudas(903))), coalesce(pg_temp.cf('X03p')::text, 'null')
  union all
  select 'X04 operativo con foto de factura de antes del corte (≤ 60 d) → sale por B-1 (factura_anterior_corte)',
         pg_temp.mot('X04p') = 'factura_anterior_corte', pg_temp.mot('X04p')
  union all
  select 'X07 pendiente de la 272 pagado con foto de antes del corte → cuenta como pago (no sale por B-1): al día',
         pg_temp.mot('X07p') = '-' and (select c.pagado = 5000 and c.estado = 'al_dia' from public._cc_cuentas('p276a') c where c.supplier_id = pg_temp.k('P907')),
         pg_temp.mot('X07p') || ' ' || coalesce((select c.pagado || ' ' || c.estado from public._cc_cuentas('p276a') c where c.supplier_id = pg_temp.k('P907')), 'sin cuenta')
  union all
  select 'X05 mercadería sin foto → sin fecha (igual que con la 276)', pg_temp.cf('X05p') = false, pg_temp.cf('X05p')::text
  union all
  select 'X06 operativo con proforma fechada → sin fecha', pg_temp.cf('X06p') = false, pg_temp.cf('X06p')::text
  union all
  select 'R1 lo que no es pago operativo queda idéntico a la 276 (staging entero + casos)',
         pg_temp.huella_resto() = (select md5(string_agg(md5(to_jsonb(m)::text), '' order by m.hecho, m.hecho_id::text collate "C"))
                                     from _mov0 m where coalesce(m.extra ->> 'operativo', 'false') <> 'true'),
         (select count(*) from _mov0)::text || ' filas antes'
  union all
  select 'R1b saldos: debe, pagado, neto y estado de cada cuenta iguales a la 276 (X01 no mueve plata; B-1 solo saca X04)',
         not exists (select 1 from public._cc_cuentas(null) c join _cu0 a using (supplier_id, location_id, moneda)
                      where c.supplier_id <> pg_temp.k('P904')
                        and (c.debe, c.pagado, c.neto, c.estado) is distinct from (a.debe, a.pagado, a.neto, a.estado))
         and (select count(*) from public._cc_cuentas(null)) = (select count(*) from _cu0), null
  union all
  select 'I5 cash_movements igual (cantidad y contenido)',
         (select (count(*), md5(string_agg(md5(to_jsonb(m)::text), '' order by m.id))) from public.cash_movements m)
           = (select (n, h) from _cm0), null
$f$;
create temp table _r277 (n serial, caso text, ok boolean, detalle text) on commit drop;
create temp table _m277 (nombre text, caen text) on commit drop;

-- «antes» (276): X01, X02, X03, X04 y X06 tienen que dar como la 276 (operativo siempre «con fecha», sin B-1)
insert into _r277 (caso, ok, detalle)
select 'antes (276): el operativo entra siempre con fecha y sin B-1 (lo que arregla la 277)',
       pg_temp.cf('X01p') and pg_temp.cf('X02p') and pg_temp.cf('X04p') and pg_temp.cf('X06p') and pg_temp.mot('X04p') = '-'
       and not pg_temp.cf('X05p'), null;

-- ══════════════════════════════ APLICAR LA 277 (tal cual del archivo) ═════════════════════════════════════════════
-- guarda tal cual del archivo
""" + bloque(M277, 'guarda277') + """
-- el cuerpo de la 277 = pares sobre el cuerpo vivo de la 276 (la huella de abajo exige el md5 del archivo)
do $ap$ begin """ + redefinir(pares(CUERPO276, CUERPO277)) + """ end $ap$;
""" + M277[M277.index('comment on function public._cc_movimientos()'):M277.index("do $huella277$")] + bloque(M277, 'huella277') + """
insert into _r277 (caso, ok, detalle) select * from pg_temp.chequeos();

-- ══════════════════════════════ MUTACIONES (cada una en su subtransacción) ═════════════════════════════════════════
"""]
partes.append("""create function pg_temp.mutar(nombre text, viejo text, nuevo text, esperan text) returns void language plpgsql as $f$
declare c text;
begin
  begin
    perform pg_temp.redefinir(array[array[viejo, nuevo]]::text[]);
    select string_agg(left(caso, 3), ',' order by caso) into c from pg_temp.chequeos() where ok is not true;
    raise exception using errcode = 'P0001', message = 'MUT:' || coalesce(c, '');
  exception when sqlstate 'P0001' then
    insert into _m277 values (mutar.nombre, replace(sqlerrm, 'MUT:', ''));
  end;
  insert into _r277 (caso, ok, detalle)
  select 'mutación ' || mutar.nombre || ' → caen ' || esperan,
         (select bool_and(position(x in m.caen) > 0) from unnest(string_to_array(esperan, ',')) x), 'cayeron: ' || m.caen
    from _m277 m where m.nombre = mutar.nombre;
end $f$;
""")
for nombre, viejo, nuevo, casos in MUTACIONES:
    assert F277.count(viejo) == 1, nombre
    partes.append(f"select pg_temp.mutar('{nombre}', {lit(viejo)}, {lit(nuevo)}, '{casos}');\n")
partes.append("""
-- ══════════════════════════════ VUELTA ATRÁS (subtransacción) ═════════════════════════════════════════════════════
-- pares 277 → 276 (los mismos del archivo de vuelta atrás: su huella exige el md5 de la 276)
create temp table _va277 on commit drop as select """ + arreglo(pares(CUERPO277, CUERPO276)) + """ as p;
do $vuelta$
declare c text;
begin
  begin
    perform pg_temp.redefinir((select p from _va277));
    select case when (select md5(prosrc) from pg_proc where oid = 'public._cc_movimientos()'::regprocedure) = 'f268035abbd41b01364ca4d860175412'
                 and (select md5(string_agg(md5(to_jsonb(m)::text), '' order by m.hecho, m.hecho_id::text collate "C")) from public._cc_movimientos() m)
                   = (select md5(string_agg(md5(to_jsonb(m)::text), '' order by m.hecho, m.hecho_id::text collate "C")) from _mov0 m)
                then 'si' else 'no' end into c;
    raise exception using errcode = 'P0001', message = 'VA:' || c;
  exception when sqlstate 'P0001' then
    insert into _r277 (caso, ok, detalle) values ('vuelta atrás: cuerpo y salida exactos de la 276', sqlerrm = 'VA:si', sqlerrm);
  end;
end
$vuelta$;

-- ══════════════════════════════ P2 (volumen de prod ×3, como la 276) ══════════════════════════════════════════════
do $p2$
declare i integer; t0 timestamptz; l numeric[] := '{}'; d numeric[] := '{}'; l0 numeric[] := '{}'; d0 numeric[] := '{}';
        u uuid := pg_temp.k('OW'); x text;
begin
  for i in 101..160 loop perform pg_temp.prov(i); end loop;
  for i in 101..109 loop perform pg_temp.marca(i, pg_temp.dd(35)); end loop;
  for i in 1..1000 loop perform pg_temp.fe('P2f' || i, 101 + (i % 60), pg_temp.dd(1 + (i % 30)), 1000 + i); end loop;
  for i in 1..1020 loop
    perform pg_temp.pago('P2p' || i, 101 + (i % 60), 900 + i, pg_temp.dd(1 + (i % 30)),
                         case when i % 17 < 4 then 'egreso_operativo' else 'egreso_mercaderia' end);
    if i % 3 = 0 then perform pg_temp.foto('P2d' || i, 'P2p' || i, (pg_temp.dd(1 + (i % 30)) at time zone 'America/Costa_Rica')::date); end if;
  end loop;
  update public.cash_movements set status = 'aprobado'
   where id in (select cash_movement_id from public.caja_pendiente_fe p where p.supplier_id in (select pg_temp.k('P' || j) from generate_series(101, 109) j))
     and random() < 0.6;
  for i in 1..5 loop
    t0 := clock_timestamp(); x := pg_temp.ver(u, 'select public.cc_proveedores_saldos(null)::text');
    l := l || extract(epoch from clock_timestamp() - t0) * 1000;
    t0 := clock_timestamp(); x := pg_temp.ver(u, 'select public.cc_proveedor_cuenta(''' || pg_temp.k('P105') || ''', ''p276a'', ''CRC'')::text');
    d := d || extract(epoch from clock_timestamp() - t0) * 1000;
  end loop;
  -- línea de base: la 276 sobre los mismos datos
  perform pg_temp.redefinir((select p from _va277));
  for i in 1..5 loop
    t0 := clock_timestamp(); x := pg_temp.ver(u, 'select public.cc_proveedores_saldos(null)::text');
    l0 := l0 || extract(epoch from clock_timestamp() - t0) * 1000;
    t0 := clock_timestamp(); x := pg_temp.ver(u, 'select public.cc_proveedor_cuenta(''' || pg_temp.k('P105') || ''', ''p276a'', ''CRC'')::text');
    d0 := d0 || extract(epoch from clock_timestamp() - t0) * 1000;
  end loop;
  insert into _r277 (caso, ok, detalle)
  select 'P2 lista < 400 ms, detalle < 200 ms (mediana de 5)',
         (select percentile_cont(0.5) within group (order by z) from unnest(l) z) < 400
         and (select percentile_cont(0.5) within group (order by z) from unnest(d) z) < 200 and x not like 'ERR%',
         'lista ' || round((select percentile_cont(0.5) within group (order by z) from unnest(l) z)::numeric)
         || ' ms · detalle ' || round((select percentile_cont(0.5) within group (order by z) from unnest(d) z)::numeric)
         || ' ms · con la 276: lista ' || round((select percentile_cont(0.5) within group (order by z) from unnest(l0) z)::numeric)
         || ' ms, detalle ' || round((select percentile_cont(0.5) within group (order by z) from unnest(d0) z)::numeric)
         || ' ms · FE ventana ' || (select count(*) from public.fe_comprobantes where fecha_emision >= public.fe_corte_historico())
         || ' · egresos ' || (select count(*) from public.cash_movements where created_at >= public.fe_corte_historico()
                                and movement_type in ('egreso_mercaderia', 'egreso_operativo'))
         || ' · fotos ' || (select count(*) from public.documents where image_path like 'prueba-277/%')
         || ' · pendientes 272 ' || (select count(*) from public.caja_pendiente_fe);
end
$p2$;

-- ══════════════════════════════ RESULTADO (y todo se descarta) ═══════════════════════════════════════════════════
do $fin$
declare v_n integer; v_m integer; v_t text;
begin
  select count(*), count(*) filter (where ok is not true) into v_n, v_m from _r277;
  select string_agg(case when ok then '✓ ' else '✗ ' end || caso || coalesce(' — ' || detalle, ''), E'\\n' order by n) into v_t from _r277;
  raise exception '%', case when v_m = 0 then '277-OK ' else '277-FALLAN ' || v_m || ' de ' end || v_n || E'\\n' || v_t;
end
$fin$;
""")
sql = ''.join(partes)
SALIDA.write_text(sql)
print(sql)
