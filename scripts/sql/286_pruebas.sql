-- 286_pruebas · Menores de #570 (PASE-277 «Cola»): (a) el par de Caja de una FE de servicio «sin_pago» busca su pago en
-- la cuenta; (b) cc_servicios trae las facturas de cada servicio (una sola consulta para la sección).
-- STAGING (ref hwiatgic…) en UNA transacción descartada: arma los casos con la 277 viva (foto «antes»), aplica la 286 tal
-- cual (cuerpos por pares + huella del archivo), corre Y01–Y10, S1–S3, R1, R1b e I5, cada MUTACIÓN (subtransacción que se
-- deshace), la vuelta atrás y la P2; termina en un ERROR que descarta todo («286-OK …» o «286-FALLAN …»). Nunca contra PROD.
-- Se arma con scripts/sql/286_pruebas.py. Ayudantes: los de la batería de la 276 (todo ficticio, cédulas 3101276NNNNN).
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
  execute case fn when 'm' then 'create or replace function public._cc_movimientos()
returns table (hecho text, hecho_id uuid, clase text, lado text, supplier_id uuid, location_id text, moneda text,
               monto numeric, monto_hecho numeric, fecha timestamptz, registrado timestamptz, nc text, dentro boolean,
               motivo text, duda text, ref text, extra jsonb)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $fn286$'
                  else 'create or replace function public.cc_servicios(p_local text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $fn286$' end || b || '$fn286$';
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
do $guarda286$
begin
  if not exists (select 1 from supabase_migrations.schema_migrations where version = '277') then
    raise exception '286: falta la 277 en el ledger: se para sin tocar nada';
  end if;
  if (select md5(prosrc) from pg_proc where oid = to_regprocedure('public._cc_movimientos()')) is distinct from '6532852d057b426e154e1dd0a82d54db' then
    raise exception '286: _cc_movimientos no es la esperada (md5): se para sin tocar nada';
  end if;
  if (select md5(prosrc) from pg_proc where oid = to_regprocedure('public.cc_servicios(text)')) is distinct from '0439a4c5a9fbd5762e05549804ab0f7c' then
    raise exception '286: cc_servicios no es la esperada (md5): se para sin tocar nada';
  end if;
  if (select md5(prosrc) from pg_proc where oid = to_regprocedure('public._cc_cuentas(text,jsonb)')) is distinct from '00120307f62b82c6ea79a60e574dcb81' then
    raise exception '286: _cc_cuentas no es la esperada (md5): se para sin tocar nada';
  end if;
end
$guarda286$;
-- los cuerpos de la 286 = pares sobre los cuerpos vivos (la huella de abajo exige el md5 del archivo)
do $ap$ begin
  perform pg_temp.redefinir('m', array[array['  return query
  with
  -- proveedor con cédula ACTIVO: la cuenta (231: 1 proveedor = 1 cédula, única entre activos)
', '  return query
  -- 286: «recursive» solo por el emparejamiento uno a uno de los pagos libres (pemp); lo demás no cambia
  with recursive
  -- proveedor con cédula ACTIVO: la cuenta (231: 1 proveedor = 1 cédula, única entre activos)
'], array['      from par
  ),
  fe_rows as (
    select ''fe''::text as hecho, c1.id as hecho_id,
           case when c1.tipo = ''nota_credito'' then ''NC'' when c1.tipo = ''nota_debito'' then ''ND'' else ''FE'' end as clase,
           case when c1.tipo = ''nota_credito'' then ''haber'' else ''debe'' end as lado,
           c1.sup, c1.el, c1.moneda, coalesce(c1.total, 0) as monto_hecho, c1.fem, c1.recibido_en,
           case when c1.tipo <> ''nota_credito'' or c1.fuera is not null then null
                when na.descontado or na.sin_efecto then null
                when na.firme then ''firme'' else ''en_duda'' end as nc,
           case when c1.fuera is not null then c1.fuera
                when c1.tipo = ''nota_credito'' and na.descontado then ''nc_descontada''
                when c1.tipo = ''nota_credito'' and na.sin_efecto then ''nc_sin_efecto''
           end as motivo,
           case when c1.fuera in (''total_nulo'', ''fe_sin_local'') then c1.fuera end as duda,
           ''…'' || right(c1.clave, 10) as ref,
           jsonb_build_object(''tipo'', c1.tipo, ''consecutivo'', c1.consecutivo, ''estado_parseo'', c1.estado_parseo,
                              ''pago_anterior_corte'', c1.clave in (select pant.clave from pant))
           -- 276: el par de Caja, solo en las FE con pendiente de la 272 o de un proveedor de servicio (las demás, igual que antes)
           || case when par1.fe is not null then
                     jsonb_build_object(''par'', jsonb_build_object(
                       ''estado'', par1.pe, ''vence'', par1.vence, ''monto'', par1.pmonto, ''revisar'', par1.pest = ''revisar'',
                       ''dias_vencida'', case when par1.pe = ''vencida'' then v_hoy - par1.vence end,
                       ''pagado_en'', par1.pagado_en,
                       ''aviso'', case when par1.mano_sin_prov then ''pago_sin_proveedor'' end))
                   when c1.tipo in (''factura'', ''tiquete'', ''factura_compra'', ''nota_debito'')
                        and exists (select 1 from mar where mar.sup = c1.sup) then
                     jsonb_build_object(''par'', jsonb_build_object(''estado'', ''sin_pago''))
                   else ''{}''::jsonb end as extra
      from c1 left join na on na.id = c1.id left join par1 on par1.fe = c1.id
  ),
', '      from par
  ),
'], array['      left join ed on ed.mov = mv1.id
  )
', '      left join ed on ed.mov = mv1.id
  ),
  -- ── 286 (menor de #570; hallazgo 4 del verificador de la 276, PASE-277 «Cola») ─────────────────────────────────────
  -- El par de Caja de una FE de servicio sin pendiente vivo ni pago a mano enlazado de la 272 («sin_pago») busca su
  -- pago EN LA CUENTA. Solo cambia el par (se muestra; NO suma): ningún debe, pagado, neto ni estado de la 235 cambia;
  -- cambia el estado de servicio cuando la única «factura sin pago» estaba pagada (deja de decir «factura sin pago»).
  --   (1) vínculo directo: un pago que cuenta, unido a ESA factura por grupo (207/211/264), por foto con su clave o por
  --       cruce vigente → «pagada_mano».
  --   (2) si no: un pago LIBRE de la misma cuenta y el mismo monto (₡ al colón, $ al centavo; bruto, antes de créditos),
  --       registrado entre 3 días ANTES y 60 días DESPUÉS de la emisión (día CR). Libre = como la 272: sin pendiente ni
  --       pago a mano de la 272, sin grupo vigente, sin foto con clave FE ni cruce vigente. UN pago tapa UNA factura: los
  --       pagos, del más viejo al más nuevo, toman cada uno la factura libre MÁS CERCANA a su registro (en días; empate →
  --       la más nueva). Sin factura en su ventana, el pago no tapa nada y la factura queda «sin_pago» (lado seguro).
  --       Queda «pagada_mano» con el aviso «pago_sin_vinculo», a la vista.
  psp as materialized (
    select c1.id as fe, c1.clave, c1.sup, c1.el, c1.moneda, c1.total, c1.fem
      from c1 left join par1 on par1.fe = c1.id
     where c1.fuera is null and c1.tipo in (''factura'', ''tiquete'', ''factura_compra'', ''nota_debito'')
       and exists (select 1 from mar where mar.sup = c1.sup)
       and (par1.fe is null or par1.pe = ''sin_pago'')
  ),
  pdi as materialized (
    select r.hecho_id as mov, r.sup, r.el, r.moneda, r.fecha, r.registrado, r.monto_real + coalesce(r.aplicado, 0) as bruto
      from caja_rows r
     where r.clase = ''pago'' and r.motivo is null and r.sup in (select psp.sup from psp)
  ),
  vdir as materialized (
    select distinct on (s.fe) s.fe, p.mov, p.fecha
      from psp s join pdi p on p.sup = s.sup and p.el = s.el and p.moneda = s.moneda
     where exists (select 1 from public.fe_pago_grupos g where g.vigente and g.comprobante_id = s.fe and g.cash_movement_id = p.mov)
        or exists (select 1 from public.documents d where d.linked_movement_id = p.mov and d.clave_fe = s.clave)
        or exists (select 1 from public.fe_cruces x join public.documents d on d.id = x.document_id
                    where x.vigente and x.comprobante_id = s.fe and d.linked_movement_id = p.mov)
     order by s.fe, p.fecha desc, p.mov
  ),
  slib as (
    select s.fe, s.sup, s.el, s.moneda, s.fem, round(s.total, case when s.moneda = ''USD'' then 2 else 0 end) as mk
      from psp s where s.total is not null and s.fe not in (select vdir.fe from vdir)
  ),
  plib as (
    select p.mov, p.sup, p.el, p.moneda, p.fecha, p.registrado, round(p.bruto, case when p.moneda = ''USD'' then 2 else 0 end) as mk
      from pdi p
     where p.mov not in (select pfe.mov from pfe where pfe.mov is not null)
       and p.mov not in (select vdir.mov from vdir)
       and not exists (select 1 from public.fe_pago_grupos g where g.vigente and g.cash_movement_id = p.mov)
       and not exists (select 1 from public.documents d where d.linked_movement_id = p.mov
                        and (nullif(btrim(d.clave_fe), '''') is not null
                             or exists (select 1 from public.fe_cruces x where x.document_id = d.id and x.vigente)))
  ),
  -- candidatos de cada pago libre: misma cuenta y mismo monto, registrado entre 3 días antes y 60 días después de la
  -- emisión (día CR; tope: un servicio factura por mes, y a más de 60 días un pago del mismo monto es de otra factura,
  -- como el tope de B-1). r = 1 la más cercana al registro del pago; en empate, la más nueva.
  pcan as materialized (
    select p.mov, p.sup, p.el, p.moneda, p.mk, p.fecha, p.registrado, s.fe,
           row_number() over (partition by p.mov
                              order by abs((p.registrado at time zone ''America/Costa_Rica'')::date - (s.fem at time zone ''America/Costa_Rica'')::date),
                                       s.fem desc, s.fe desc) as r
      from plib p join slib s on s.sup = p.sup and s.el = p.el and s.moneda = p.moneda and s.mk = p.mk
     where (p.registrado at time zone ''America/Costa_Rica'')::date - (s.fem at time zone ''America/Costa_Rica'')::date between -3 and 60
  ),
  pord as materialized (
    select q.mov, q.sup, q.el, q.moneda, q.mk, q.fecha,
           row_number() over (partition by q.sup, q.el, q.moneda, q.mk order by q.registrado, q.mov) as n
      from (select distinct c.mov, c.sup, c.el, c.moneda, c.mk, c.fecha, c.registrado from pcan c) q
  ),
  -- uno a uno: los pagos de cada cuenta y monto, en orden de registro, toman su candidata más cercana que siga libre
  pemp (sup, el, moneda, mk, n, mov, fecha, fe, usadas) as (
    select distinct o.sup, o.el, o.moneda, o.mk, 0::bigint, null::uuid, null::timestamptz, null::uuid, ''{}''::uuid[] from pord o
    union all
    select o.sup, o.el, o.moneda, o.mk, o.n, o.mov, o.fecha, e.fe,
           case when e.fe is null then w.usadas else w.usadas || e.fe end
      from pemp w
      join pord o on o.sup = w.sup and o.el = w.el and o.moneda = w.moneda and o.mk = w.mk and o.n = w.n + 1
      left join lateral (select c.fe from pcan c where c.mov = o.mov and c.fe <> all (w.usadas) order by c.r limit 1) e on true
  ),
  vmon as materialized (
    select pemp.fe, pemp.mov, pemp.fecha from pemp where pemp.fe is not null
  ),
  pmano as (
    select vdir.fe, vdir.fecha, null::text as aviso from vdir
    union all
    select vmon.fe, vmon.fecha, ''pago_sin_vinculo'' from vmon
  ),
  fe_rows as (
    select ''fe''::text as hecho, c1.id as hecho_id,
           case when c1.tipo = ''nota_credito'' then ''NC'' when c1.tipo = ''nota_debito'' then ''ND'' else ''FE'' end as clase,
           case when c1.tipo = ''nota_credito'' then ''haber'' else ''debe'' end as lado,
           c1.sup, c1.el, c1.moneda, coalesce(c1.total, 0) as monto_hecho, c1.fem, c1.recibido_en,
           case when c1.tipo <> ''nota_credito'' or c1.fuera is not null then null
                when na.descontado or na.sin_efecto then null
                when na.firme then ''firme'' else ''en_duda'' end as nc,
           case when c1.fuera is not null then c1.fuera
                when c1.tipo = ''nota_credito'' and na.descontado then ''nc_descontada''
                when c1.tipo = ''nota_credito'' and na.sin_efecto then ''nc_sin_efecto''
           end as motivo,
           case when c1.fuera in (''total_nulo'', ''fe_sin_local'') then c1.fuera end as duda,
           ''…'' || right(c1.clave, 10) as ref,
           jsonb_build_object(''tipo'', c1.tipo, ''consecutivo'', c1.consecutivo, ''estado_parseo'', c1.estado_parseo,
                              ''pago_anterior_corte'', c1.clave in (select pant.clave from pant))
           -- 276: el par de Caja, solo en las FE con pendiente de la 272 o de un proveedor de servicio (las demás, igual que antes)
           || case when par1.fe is not null then
                     jsonb_build_object(''par'', jsonb_build_object(
                       ''estado'', case when pm.fe is not null then ''pagada_mano'' else par1.pe end, ''vence'', par1.vence,
                       ''monto'', par1.pmonto, ''revisar'', par1.pest = ''revisar'',
                       ''dias_vencida'', case when par1.pe = ''vencida'' then v_hoy - par1.vence end,
                       ''pagado_en'', case when pm.fe is not null then pm.fecha else par1.pagado_en end,
                       ''aviso'', case when pm.fe is not null then pm.aviso when par1.mano_sin_prov then ''pago_sin_proveedor'' end))
                   when c1.tipo in (''factura'', ''tiquete'', ''factura_compra'', ''nota_debito'')
                        and exists (select 1 from mar where mar.sup = c1.sup) then
                     -- 286: su pago en la cuenta (pmano), si lo tiene
                     jsonb_build_object(''par'', case when pm.fe is not null
                                                    then jsonb_build_object(''estado'', ''pagada_mano'', ''pagado_en'', pm.fecha, ''aviso'', pm.aviso)
                                                    else jsonb_build_object(''estado'', ''sin_pago'') end)
                   else ''{}''::jsonb end as extra
      from c1 left join na on na.id = c1.id left join par1 on par1.fe = c1.id left join pmano pm on pm.fe = c1.id
  )
']]::text[]);
  perform pg_temp.redefinir('s', array[array['    -- cuentas de servicio (marca 272 alguna vez activa) con su estado de la spec §4 y el día de arranque
    ''marcados'', coalesce((
', '    -- cuentas de servicio (marca 272 alguna vez activa) con su estado de la spec §4 y el día de arranque
    -- 286 (consulta por fila, PASE-277 «Cola»): los movimientos se calculan UNA vez y cada cuenta trae sus facturas con su
    -- par de Caja («facturas»): la pantalla arma los textos de §3.1 y §3.2 sin leer el estado de cuenta de cada servicio
    ''marcados'', coalesce((
'], array['    ''marcados'', coalesce((
       select jsonb_agg(jsonb_build_object(
', '    ''marcados'', coalesce((
       with todo as materialized (select * from public._cc_movimientos()),
       cu as materialized (
         select c.* from public._cc_cuentas(p_local, (select jsonb_agg(jsonb_build_object(''clase'', m.clase, ''lado'', m.lado, ''supplier_id'', m.supplier_id, ''location_id'', m.location_id,
                                                ''moneda'', m.moneda, ''monto'', m.monto, ''nc'', m.nc, ''dentro'', m.dentro, ''motivo'', m.motivo, ''duda'', m.duda,
                                                ''con_fecha'', coalesce((m.extra ->> ''con_fecha_factura'')::boolean, true),
                                                ''par'', m.extra -> ''par'' ->> ''estado'')) from todo m)) c
          where c.es_servicio)
       select jsonb_agg(jsonb_build_object(
'], array['                ''arranque'', (select (min(k.desde) at time zone ''America/Costa_Rica'')::date from public.proveedor_fe_pendiente_marca k
                              where k.supplier_id = cu.supplier_id and k.activo))
              order by s.name, cu.location_id, cu.moneda)
', '                ''arranque'', (select (min(k.desde) at time zone ''America/Costa_Rica'')::date from public.proveedor_fe_pendiente_marca k
                              where k.supplier_id = cu.supplier_id and k.activo),
                ''facturas'', coalesce((select jsonb_agg(jsonb_build_object(''clase'', t.clase, ''monto'', t.monto, ''par'', t.extra -> ''par'')
                                                       order by t.fecha, t.hecho_id)
                                        from todo t
                                       where t.dentro and t.clase in (''FE'', ''ND'') and t.extra ? ''par'' and t.supplier_id = cu.supplier_id
                                         and t.location_id = cu.location_id and t.moneda = cu.moneda), ''[]''::jsonb))
              order by s.name, cu.location_id, cu.moneda)
'], array['              order by s.name, cu.location_id, cu.moneda)
         from public._cc_cuentas(p_local) cu join public.suppliers s on s.id = cu.supplier_id where cu.es_servicio), ''[]''::jsonb),
    -- servicios por banco de la 211 SIN la marca: siguen «sin cuenta» (se pagan fuera de Caja), listados para decidir
', '              order by s.name, cu.location_id, cu.moneda)
         from cu join public.suppliers s on s.id = cu.supplier_id), ''[]''::jsonb),
    -- servicios por banco de la 211 SIN la marca: siguen «sin cuenta» (se pagan fuera de Caja), listados para decidir
']]::text[]);
end $ap$;
revoke all on function public._cc_movimientos() from public, anon, authenticated;
revoke all on function public.cc_servicios(text) from public, anon;
grant execute on function public.cc_servicios(text) to authenticated;

do $huella286$
begin
  if (select md5(prosrc) from pg_proc where oid = 'public._cc_movimientos()'::regprocedure) is distinct from 'fae3e6ce587160f265b3d7df3957f578'
     or (select md5(prosrc) from pg_proc where oid = 'public.cc_servicios(text)'::regprocedure) is distinct from 'a9cd9af582bdb20ca921663d3a44c513'
     or (select md5(prosrc) from pg_proc where oid = 'public._cc_cuentas(text,jsonb)'::regprocedure) is distinct from '00120307f62b82c6ea79a60e574dcb81'
     or (select count(*) from pg_proc p where p.oid in ('public._cc_movimientos()'::regprocedure, 'public.cc_servicios(text)'::regprocedure)
           and p.provolatile = 's' and p.prosecdef) <> 2
     or has_function_privilege('authenticated', 'public._cc_movimientos()', 'execute')
     or has_function_privilege('anon', 'public._cc_movimientos()', 'execute')
     or has_function_privilege('anon', 'public.cc_servicios(text)', 'execute')
     or not has_function_privilege('authenticated', 'public.cc_servicios(text)', 'execute') then
    raise exception '286: no quedó como se esperaba';
  end if;
end
$huella286$;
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
select pg_temp.mutar('sin_emparejar', 'm', '''estado'', case when pm.fe is not null then ''pagada_mano'' else par1.pe end,', '''estado'', par1.pe,', 'Y01');
select pg_temp.mutar('sin_ventana', 'm', ' between -3 and 60', ' between -100000 and 60', 'Y05');
select pg_temp.mutar('sin_tope', 'm', ' between -3 and 60', ' between -3 and 100000', 'Y09');
select pg_temp.mutar('sin_uno_a_uno', 'm', ' and c.fe <> all (w.usadas)', '', 'Y10');
select pg_temp.mutar('sin_monto', 'm', ' and s.moneda = p.moneda and s.mk = p.mk', ' and s.moneda = p.moneda', 'Y03');
select pg_temp.mutar('por_orden', 'm', 'order by abs((p.registrado at time zone ''America/Costa_Rica'')::date - (s.fem at time zone ''America/Costa_Rica'')::date),
                                       s.fem desc, s.fe desc) as r', 'order by s.fem, s.fe) as r', 'Y04,Y07');
select pg_temp.mutar('empate_vieja', 'm', 's.fem desc, s.fe desc) as r', 's.fem, s.fe) as r', 'Y07');
select pg_temp.mutar('sin_vinculo_directo', 'm', '        or exists (select 1 from public.documents d where d.linked_movement_id = p.mov and d.clave_fe = s.clave)
', '', 'Y06');
select pg_temp.mutar('pfe_libre', 'm', '     where p.mov not in (select pfe.mov from pfe where pfe.mov is not null)
       and p.mov not in', '     where p.mov not in', 'Y08');
select pg_temp.mutar('servicios_sin_facturas', 's', 't.extra ? ''par'' and', 'false and', 'S1');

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
  select string_agg(case when ok then '✓ ' else '✗ ' end || caso || coalesce(' — ' || detalle, ''), E'\n' order by n) into v_t from _r286;
  raise exception '%', case when v_m = 0 then '286-OK ' else '286-FALLAN ' || v_m || ' de ' end || v_n || E'\n' || v_t;
end
$fin$;
