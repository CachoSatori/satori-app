-- 277_pruebas · X01 y B-1 también para el pago OPERATIVO (hallazgo 4 del verificador de la 276).
-- STAGING (ref hwiatgic…) en UNA transacción descartada: arma los casos con la 276 viva (foto «antes»), aplica la 277 tal
-- cual, corre X01–X07 + «lo que no es operativo no cambia» (R1) + I5, cada MUTACIÓN (en una subtransacción que se deshace),
-- la vuelta atrás y la P2; termina en un ERROR que descarta todo («277-OK …» o «277-FALLAN …»). Nunca contra PROD.
-- Se arma con scripts/sql/277_pruebas.py. Ayudantes: los de la batería de la 276 (todo ficticio, cédulas 3101276NNNNN).
begin;
set local check_function_bodies = off;
create temp table _r276 (n serial, caso text, ok boolean, detalle text) on commit drop;
create temp table _m276 (nombre text, caen integer, casos text) on commit drop;
create temp table _k276 (k text primary key, id uuid) on commit drop;
grant all on _r276, _k276 to public;
create function pg_temp.k(p text) returns uuid language sql stable as $f$ select id from _k276 where k = p $f$;
create function pg_temp.reg(p text, i uuid) returns uuid language sql as
$f$ insert into _k276 values (p, i) on conflict (k) do update set id = excluded.id returning id $f$;
create sequence pg_temp.s276 start 100;
insert into _k276 (k, id) values
  ('OW', (select p.id from public.profiles p where p.is_active and p.role::text = 'owner' order by p.id limit 1)),
  ('CO', '00000000-0000-4000-8276-0000000000c0'), ('MA', '00000000-0000-4000-8276-0000000000ba'),
  ('CA', '00000000-0000-4000-8276-0000000000ca');
insert into public.locations (id, name) values ('p276a', 'Local Ficticio 276A'), ('p276b', 'Local Ficticio 276B') on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data)
select id, json_build_object('full_name', 'Ficticio 276 ' || k)::jsonb from _k276 where k in ('CO', 'MA', 'CA');
update public.profiles p set role = x.rol::public.user_role, is_active = true
  from (values ('CO', 'contador'), ('MA', 'manager'), ('CA', 'cajero')) x(k, rol) where p.id = pg_temp.k(x.k);
insert into public.profile_locations (profile_id, location_id, principal) values
  (pg_temp.k('MA'), 'p276a', true), (pg_temp.k('CA'), 'p276a', true);
-- corte FE relativo a hoy (hace 40 días): la ventana de la cuenta y de la 272
update public.fe_ajustes set corte_historico = now() - interval '40 days';

-- ── ayudantes ──────────────────────────────────────────────────────────────────────────────────────────────────────
create function pg_temp.dd(n integer) returns timestamptz language sql stable as
$f$ select ((now() at time zone 'America/Costa_Rica')::date - n + time '10:00') at time zone 'America/Costa_Rica' $f$;
create function pg_temp.ced(n integer) returns text language sql immutable as $f$ select '3101276' || lpad(n::text, 5, '0') $f$;
create function pg_temp.clave(n integer) returns text language sql immutable as
$f$ select '506' || '171226' || '310127600000' || lpad(n::text, 20, '0') || '1' || '00000276' $f$;
-- proveedor (con o sin cédula) vinculado a su emisor (fe_emisor_proveedor, como usa la 272)
create function pg_temp.prov(n integer, con_cedula boolean default true) returns uuid language plpgsql as $f$
declare i uuid := ('00000000-0000-4000-8276-0000000c' || lpad(n::text, 4, '0'))::uuid;
begin
  perform set_config('satori.proveedor_231', 'si', true);
  insert into public.suppliers (id, name, cedula) values (i, 'Prueba 276 ' || n || ' SA', case when con_cedula then pg_temp.ced(n) end);
  perform set_config('satori.proveedor_231', '', true);
  -- sin cédula: sin vínculo de emisor (el vínculo le pondría la cédula al proveedor)
  if con_cedula then
    insert into public.fe_emisor_proveedor (cedula, supplier_id, activo, actualizado_en) values (pg_temp.ced(n), i, true, now())
      on conflict (cedula) do update set supplier_id = excluded.supplier_id, activo = true;
  end if;
  return pg_temp.reg('P' || n, i);
end $f$;
-- marca de la 272 (bitácora: la vigente anterior queda reemplazada), con su «desde»
create function pg_temp.marca(n integer, p_desde timestamptz, p_activo boolean default true) returns void language plpgsql as $f$
begin
  update public.proveedor_fe_pendiente_marca x set vigente = false, reemplazada_en = p_desde
   where x.supplier_id = pg_temp.k('P' || n) and x.vigente;
  insert into public.proveedor_fe_pendiente_marca (supplier_id, activo, desde, por, rol, nota)
  values (pg_temp.k('P' || n), p_activo, p_desde, pg_temp.k('OW'), 'owner', 'marca de prueba 276');
end $f$;
-- comprobante leído «ok» del emisor n (la 272 genera su pendiente sola si corresponde)
create function pg_temp.fe(k text, n integer, emision timestamptz, total numeric, moneda text default 'CRC',
                           tipo text default 'factura', loc text default 'p276a', ref text default null, plazo text default '30')
returns uuid language plpgsql as $f$
declare i uuid; c integer := nextval('pg_temp.s276');
begin
  insert into public.fe_comprobantes (location_id, clave, tipo, version_xml, consecutivo, fecha_emision, emisor_cedula, emisor_nombre,
                                      moneda, tipo_cambio, condicion_venta, plazo_credito, total_venta_neta, total_impuesto,
                                      total_comprobante, ref_clave, xml_path, xml_sha256, estado_parseo, fuente, recibido_en)
  values (loc, pg_temp.clave(c), tipo, '4.4', lpad(c::text, 20, '0'), emision, pg_temp.ced(n), 'Emisor de prueba 276-' || n,
          moneda, case when moneda = 'USD' then 500 else 1 end, '02', plazo, total, 0, total, ref,
          'prueba-276/' || c || '.xml', md5('276-' || c) || md5('276b-' || c), 'ok', 'prueba-276', emision)
  returning id into i;
  if ref is not null then
    insert into public.fe_referencias (comprobante_id, orden, tipo_doc, codigo, numero) values (i, 1, '01', '03', ref);
  end if;
  return pg_temp.reg(k, i);
end $f$;
create function pg_temp.clv(k text) returns text language sql stable as $f$ select clave from public.fe_comprobantes where id = pg_temp.k(k) $f$;
-- NC unida a su factura con efecto (212)
create function pg_temp.nc(k text, n integer, emision timestamptz, total numeric, fact text, efecto text) returns void language plpgsql as $f$
begin
  perform pg_temp.fe(k, n, emision, total, 'CRC', 'nota_credito', 'p276a', pg_temp.clv(fact));
  insert into public.fe_nota_decisiones (comprobante_id, location_id, decision, factura_id, efecto, descontado, nota, por, rol)
  values (pg_temp.k(k), 'p276a', 'unir', pg_temp.k(fact), efecto, false, 'decisión de prueba 276', pg_temp.k('OW'), 'owner');
end $f$;
-- el pendiente de la 272 de una FE
create function pg_temp.pmov(fe text) returns uuid language sql stable as
$f$ select cash_movement_id from public.caja_pendiente_fe where comprobante_id = pg_temp.k(fe) $f$;
-- «✓ Pagado» (aprobado) del pendiente; con monto (colones) distinto si se pide
create function pg_temp.pagar(fe text, crc numeric default null, tc numeric default null) returns void language plpgsql as $f$
begin
  update public.cash_movements set status = 'aprobado', amount_crc = coalesce(crc, amount_crc), exchange_rate = coalesce(tc, exchange_rate)
   where id = pg_temp.pmov(fe);
  if not found then raise exception 'pagar: la FE % no tiene pendiente', fe; end if;
end $f$;
-- pago a mano en Caja
create function pg_temp.pago(k text, n integer, monto numeric, creado timestamptz, tipo text default 'egreso_operativo',
                             estado text default 'aprobado', con_prov boolean default true, loc text default 'p276a') returns uuid
language plpgsql as $f$
declare i uuid;
begin
  insert into public.cash_movements (created_by, movement_type, amount_crc, description, status, location_id, supplier_id, created_at,
                                     classification)
  values (pg_temp.k('OW'), tipo, monto, 'Prueba 276 ' || k, estado, loc, case when con_prov then pg_temp.k('P' || n) end, creado,
          case when tipo = 'egreso_operativo' then 'operativa' end)
  returning id into i;
  return pg_temp.reg(k, i);
end $f$;
create function pg_temp.clasif(fe text, clase text, destino text default null) returns void language sql as $f$
  insert into public.fe_clasificaciones (comprobante_id, clase, location_origen, location_destino, nota, por, rol)
  select pg_temp.k(fe), clase, f.location_id, destino, 'clasificación de prueba 276', pg_temp.k('OW'), 'owner'
    from public.fe_comprobantes f where f.id = pg_temp.k(fe) $f$;
create function pg_temp.rechazar(fe text) returns void language sql as $f$
  insert into public.fe_respuestas (clave, mensaje, fuente, huella)
  select f.clave, 'rechazado', 'prueba-276', md5(f.clave) || md5(f.clave || 'x') from public.fe_comprobantes f where f.id = pg_temp.k(fe) $f$;
-- leer como un rol (JWT): texto o «ERR <sqlstate>»
create function pg_temp.ver(u uuid, q text) returns text language plpgsql as $f$
declare r text;
begin
  if u is null then
    perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
    set local role anon;
  else
    perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
    set local role authenticated;
  end if;
  begin execute q into r; exception when others then r := 'ERR ' || sqlstate; end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return r;
end $f$;
grant execute on all functions in schema pg_temp to public;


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
  execute 'create or replace function public._cc_movimientos()
returns table (hecho text, hecho_id uuid, clase text, lado text, supplier_id uuid, location_id text, moneda text,
               monto numeric, monto_hecho numeric, fecha timestamptz, registrado timestamptz, nc text, dentro boolean,
               motivo text, duda text, ref text, extra jsonb)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $fn277$' || b || '$fn277$';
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
do $guarda277$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '277') then
    raise exception '277: la 277 ya está en el ledger: se para sin tocar nada';
  end if;
  if not exists (select 1 from supabase_migrations.schema_migrations where version = '276') then
    raise exception '277: falta la 276 en el ledger: se para sin tocar nada';
  end if;
  if (select md5(prosrc) from pg_proc where oid = to_regprocedure('public._cc_movimientos()')) is distinct from 'f268035abbd41b01364ca4d860175412' then
    raise exception '277: _cc_movimientos no es la esperada (md5): se para sin tocar nada';
  end if;
  if to_regclass('public.caja_pendiente_fe') is null or to_regprocedure('public.cc_servicios(text)') is null then
    raise exception '277: falta la 272 o la 276: se para sin tocar nada';
  end if;
end
$guarda277$;
-- el cuerpo de la 277 = pares sobre el cuerpo vivo de la 276 (la huella de abajo exige el md5 del archivo)
do $ap$ begin perform pg_temp.redefinir(array[array['      from public.documents d
      join mv on mv.id = d.linked_movement_id and mv.movement_type = ''egreso_mercaderia''
     cross join lateral jsonb_array_elements(case when jsonb_typeof(d.raw_json -> ''documentos'') = ''array'' then d.raw_json -> ''documentos''
', '      from public.documents d
      -- 277: también las fotos de un pago OPERATIVO (un pago es un pago: X01 y B-1 lo miran igual que a la mercadería)
      join mv on mv.id = d.linked_movement_id and mv.movement_type in (''egreso_mercaderia'', ''egreso_operativo'')
     cross join lateral jsonb_array_elements(case when jsonb_typeof(d.raw_json -> ''documentos'') = ''array'' then d.raw_json -> ''documentos''
'], array['  b1 as (select fpp.mov from fpp where fpp.b1),
  cfec as (select fpp.mov from fpp where fpp.con_fecha),
', '  b1 as (select fpp.mov from fpp where fpp.b1),
  -- 277: pagos que son el pendiente de una FE de la 272 (o el pago a mano que la tapa): su factura y su fecha se conocen
  pfe as materialized (
    select p.cash_movement_id as mov from public.caja_pendiente_fe p where p.cash_movement_id is not null
    union
    select p.pago_mano_id from public.caja_pendiente_fe p where p.pago_mano_id is not null
  ),
  cfec as (select fpp.mov from fpp where fpp.con_fecha),
'], array['                when exists (select 1 from nofe where nofe.sup = mv1.msup and nofe.loc = mv1.loc) then ''no_emite_fe''
                when mv1.id in (select b1.mov from b1) then ''factura_anterior_corte''
                when mv1.created_at > now() then ''pago_fecha_futura''
', '                when exists (select 1 from nofe where nofe.sup = mv1.msup and nofe.loc = mv1.loc) then ''no_emite_fe''
                -- 277 (ronda 3 del verificador): el pendiente de una FE de la 272 (o el pago a mano que la tapa) conoce su
                -- factura: una foto vieja no lo saca por B-1
                when mv1.id in (select b1.mov from b1) and mv1.id not in (select pfe.mov from pfe) then ''factura_anterior_corte''
                when mv1.created_at > now() then ''pago_fecha_futura''
'], array['           mv1.mixto, mv1.usd, apl.monto as aplicado, ed.en as aprobado_en, mv1.description, mv1.movement_type as mtipo,
           (mv1.movement_type <> ''egreso_mercaderia'' or mv1.id in (select cfec.mov from cfec)) as con_fecha
      from mv1
', '           mv1.mixto, mv1.usd, apl.monto as aplicado, ed.en as aprobado_en, mv1.description, mv1.movement_type as mtipo,
           -- 277 (hallazgo 4 del verificador de la 276): X01 también para el pago OPERATIVO: tiene fecha si su foto la
           -- tiene (como la mercadería) o si es el pendiente de una FE de la 272 (o el pago a mano que la tapa)
           case when mv1.movement_type = ''egreso_mercaderia'' then mv1.id in (select cfec.mov from cfec)
                when mv1.movement_type = ''egreso_operativo'' then mv1.id in (select cfec.mov from cfec) or mv1.id in (select pfe.mov from pfe)
                else true end as con_fecha
      from mv1
']]::text[]); end $ap$;
comment on function public._cc_movimientos() is
  'Mig 235 + 276 + 277 (servicios: operativo con proveedor = pago, arranque por la primera marca de la 272, la marca le gana a «servicio por banco», USD puro, par de Caja por FE en extra.par; 277: X01 y B-1 también miran las fotos del pago operativo, y el pendiente de una FE de la 272 tiene fecha). Cuenta corriente por proveedor: una fila por hecho de la ventana (FE, ND, NC, pago, devolución) con su cuenta (proveedor con cédula, local, moneda), lado, monto y fecha; si no entra, el motivo (fuera de cuenta). Interna: la llaman _cc_cuentas y las dos públicas. No usa fe_cruces ni fe_pago_grupos.';

revoke all on function public._cc_movimientos() from public, anon, authenticated;

do $huella277$
begin
  if (select md5(prosrc) from pg_proc where oid = 'public._cc_movimientos()'::regprocedure) is distinct from '6532852d057b426e154e1dd0a82d54db'
     or (select p.provolatile = 's' and p.prosecdef from pg_proc p where p.oid = 'public._cc_movimientos()'::regprocedure) is not true
     or has_function_privilege('authenticated', 'public._cc_movimientos()', 'execute')
     or has_function_privilege('anon', 'public._cc_movimientos()', 'execute') then
    raise exception '277: no quedó como se esperaba';
  end if;
end
$huella277$;
insert into _r277 (caso, ok, detalle) select * from pg_temp.chequeos();

-- ══════════════════════════════ MUTACIONES (cada una en su subtransacción) ═════════════════════════════════════════
create function pg_temp.mutar(nombre text, viejo text, nuevo text, esperan text) returns void language plpgsql as $f$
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
select pg_temp.mutar('fotos_solo_mercaderia', 'mv.movement_type in (''egreso_mercaderia'', ''egreso_operativo'')', 'mv.movement_type = ''egreso_mercaderia''', 'X02,X04');
select pg_temp.mutar('pendiente_272_sin_fecha', ' or mv1.id in (select pfe.mov from pfe)', '', 'X03');
select pg_temp.mutar('operativo_siempre_con_fecha', 'when mv1.movement_type = ''egreso_operativo'' then mv1.id in (select cfec.mov from cfec) or mv1.id in (select pfe.mov from pfe)', 'when mv1.movement_type = ''egreso_operativo'' then true', 'X01,X06');
select pg_temp.mutar('pfe_en_b1', ' and mv1.id not in (select pfe.mov from pfe)', '', 'X07');
select pg_temp.mutar('mercaderia_cambia', 'when mv1.movement_type = ''egreso_mercaderia'' then mv1.id in (select cfec.mov from cfec)', 'when mv1.movement_type = ''egreso_mercaderia'' then true', 'R1 ,X05');

-- ══════════════════════════════ VUELTA ATRÁS (subtransacción) ═════════════════════════════════════════════════════
-- pares 277 → 276 (los mismos del archivo de vuelta atrás: su huella exige el md5 de la 276)
create temp table _va277 on commit drop as select array[array['      from public.documents d
      -- 277: también las fotos de un pago OPERATIVO (un pago es un pago: X01 y B-1 lo miran igual que a la mercadería)
      join mv on mv.id = d.linked_movement_id and mv.movement_type in (''egreso_mercaderia'', ''egreso_operativo'')
     cross join lateral jsonb_array_elements(case when jsonb_typeof(d.raw_json -> ''documentos'') = ''array'' then d.raw_json -> ''documentos''
', '      from public.documents d
      join mv on mv.id = d.linked_movement_id and mv.movement_type = ''egreso_mercaderia''
     cross join lateral jsonb_array_elements(case when jsonb_typeof(d.raw_json -> ''documentos'') = ''array'' then d.raw_json -> ''documentos''
'], array['  b1 as (select fpp.mov from fpp where fpp.b1),
  -- 277: pagos que son el pendiente de una FE de la 272 (o el pago a mano que la tapa): su factura y su fecha se conocen
  pfe as materialized (
    select p.cash_movement_id as mov from public.caja_pendiente_fe p where p.cash_movement_id is not null
    union
    select p.pago_mano_id from public.caja_pendiente_fe p where p.pago_mano_id is not null
  ),
  cfec as (select fpp.mov from fpp where fpp.con_fecha),
', '  b1 as (select fpp.mov from fpp where fpp.b1),
  cfec as (select fpp.mov from fpp where fpp.con_fecha),
'], array['                when exists (select 1 from nofe where nofe.sup = mv1.msup and nofe.loc = mv1.loc) then ''no_emite_fe''
                -- 277 (ronda 3 del verificador): el pendiente de una FE de la 272 (o el pago a mano que la tapa) conoce su
                -- factura: una foto vieja no lo saca por B-1
                when mv1.id in (select b1.mov from b1) and mv1.id not in (select pfe.mov from pfe) then ''factura_anterior_corte''
                when mv1.created_at > now() then ''pago_fecha_futura''
', '                when exists (select 1 from nofe where nofe.sup = mv1.msup and nofe.loc = mv1.loc) then ''no_emite_fe''
                when mv1.id in (select b1.mov from b1) then ''factura_anterior_corte''
                when mv1.created_at > now() then ''pago_fecha_futura''
'], array['           mv1.mixto, mv1.usd, apl.monto as aplicado, ed.en as aprobado_en, mv1.description, mv1.movement_type as mtipo,
           -- 277 (hallazgo 4 del verificador de la 276): X01 también para el pago OPERATIVO: tiene fecha si su foto la
           -- tiene (como la mercadería) o si es el pendiente de una FE de la 272 (o el pago a mano que la tapa)
           case when mv1.movement_type = ''egreso_mercaderia'' then mv1.id in (select cfec.mov from cfec)
                when mv1.movement_type = ''egreso_operativo'' then mv1.id in (select cfec.mov from cfec) or mv1.id in (select pfe.mov from pfe)
                else true end as con_fecha
      from mv1
', '           mv1.mixto, mv1.usd, apl.monto as aplicado, ed.en as aprobado_en, mv1.description, mv1.movement_type as mtipo,
           (mv1.movement_type <> ''egreso_mercaderia'' or mv1.id in (select cfec.mov from cfec)) as con_fecha
      from mv1
']]::text[] as p;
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
  select string_agg(case when ok then '✓ ' else '✗ ' end || caso || coalesce(' — ' || detalle, ''), E'\n' order by n) into v_t from _r277;
  raise exception '%', case when v_m = 0 then '277-OK ' else '277-FALLAN ' || v_m || ' de ' end || v_n || E'\n' || v_t;
end
$fin$;
