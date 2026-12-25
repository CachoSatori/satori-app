-- 276_pruebas · Servicios en la cuenta corriente (fase 1). Spec: docs/specs/SPEC-servicios-cuenta-corriente.md §4.2 y §10.
-- STAGING (ref hwiatgic…) en UNA transacción descartada: arma los casos con la 235 viva (foto «antes»), aplica la 276,
-- corre S01–S21 + invariantes I-1 a I-6 + «lo que no es servicio no cambia» (R1), cada MUTACIÓN (una función rota a
-- propósito en una subtransacción que se deshace), la vuelta atrás y la P2; termina en un ERROR que descarta todo
-- («276-OK …» o «276-FALLAN …»). Nunca contra PROD. Se arma con scripts/sql/276_pruebas.py.
--
-- Cómo se aplica la 276 acá (para que la batería entre en el conector): cada cuerpo nuevo se arma con `replace` sobre el
-- cuerpo VIVO de la 235 (pares que el .py saca del diff entre los dos archivos) y se compara su md5 con el del archivo de
-- la 276: el md5 igual prueba que es el mismo texto. La guarda y la huella van TAL CUAL del archivo. cc_servicios va entera.
--
-- MARCADORES (los llena el .py): @@GUARDA@@ · @@PARES@@ · @@SERVICIOS@@ · @@HUELLA@@ · @@MUTACIONES@@.
-- Todo ficticio: locales p276a / p276b, proveedores «Prueba 276 N SA» con cédula 3101276NNNNN, usuarios con uuid
-- 00000000-0000-4000-8276-…, montos inventados.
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

-- ══════════════════════════════ CASOS (§4.2; montos ficticios) ══════════════════════════════════════════════════
-- Marca a los 20 días (D = hace N días, 10:00 CR). Los FE nacen después de la marca salvo que el caso diga otra cosa.
do $casos$
declare x uuid;
begin
  -- S01 FE 10 000 con pendiente pagado
  perform pg_temp.prov(1); perform pg_temp.marca(1, pg_temp.dd(20));
  perform pg_temp.fe('S01', 1, pg_temp.dd(10), 10000); perform pg_temp.pagar('S01');
  -- S02 FE y pago anteriores a la marca: fuera; FE de después pagada
  perform pg_temp.prov(2); perform pg_temp.marca(2, pg_temp.dd(20));
  perform pg_temp.fe('S02a', 2, pg_temp.dd(30), 7000); perform pg_temp.pago('S02p', 2, 7000, pg_temp.dd(25));
  perform pg_temp.fe('S02', 2, pg_temp.dd(10), 10000); perform pg_temp.pagar('S02');
  -- S03 marca (25 d) → desmarca (15 d) → re-marca (5 d); FE de entre medio (10 d): sin pendiente, en el debe
  perform pg_temp.prov(3); perform pg_temp.marca(3, pg_temp.dd(25)); perform pg_temp.marca(3, pg_temp.dd(15), false);
  perform pg_temp.marca(3, pg_temp.dd(5));
  perform pg_temp.fe('S03', 3, pg_temp.dd(10), 10000);
  -- S04 re-marcar sin cuenta contable: el arranque (20 d) no se mueve
  perform pg_temp.prov(4); perform pg_temp.marca(4, pg_temp.dd(20));
  perform pg_temp.fe('S04', 4, pg_temp.dd(10), 10000); perform pg_temp.pagar('S04');
  perform pg_temp.marca(4, pg_temp.dd(8), false); perform pg_temp.marca(4, pg_temp.dd(6));
  -- S05 FE reclasificada (otra empresa) con pendiente vivo, y se paga igual
  perform pg_temp.prov(5); perform pg_temp.marca(5, pg_temp.dd(20));
  perform pg_temp.fe('S05', 5, pg_temp.dd(10), 10000); perform pg_temp.clasif('S05', 'otra_empresa'); perform pg_temp.pagar('S05');
  -- S06 FE movida a otro local después de generar su pendiente (en el local A) y pagada
  perform pg_temp.prov(6); perform pg_temp.marca(6, pg_temp.dd(20));
  perform pg_temp.fe('S06', 6, pg_temp.dd(10), 10000); perform pg_temp.clasif('S06', 'otro_local', 'p276b'); perform pg_temp.pagar('S06');
  -- S07 Hacienda rechaza la FE y el pendiente se paga igual
  perform pg_temp.prov(7); perform pg_temp.marca(7, pg_temp.dd(20));
  perform pg_temp.fe('S07', 7, pg_temp.dd(10), 10000); perform pg_temp.rechazar('S07'); perform pg_temp.pagar('S07');
  -- S08 NC total (anula) y el pendiente rechazado
  perform pg_temp.prov(8); perform pg_temp.marca(8, pg_temp.dd(20));
  perform pg_temp.fe('S08', 8, pg_temp.dd(10), 10000); perform pg_temp.nc('S08n', 8, pg_temp.dd(9), 10000, 'S08', 'anula');
  update public.cash_movements set status = 'rechazado' where id = pg_temp.pmov('S08');
  -- S09 NC parcial 2 000 (ajuste de precio) y se paga la factura entera
  perform pg_temp.prov(9); perform pg_temp.marca(9, pg_temp.dd(20));
  perform pg_temp.fe('S09', 9, pg_temp.dd(10), 10000); perform pg_temp.nc('S09n', 9, pg_temp.dd(9), 2000, 'S09', 'ajuste_precio');
  perform pg_temp.pagar('S09');
  -- S10 NC parcial 2 000 y se paga el neto (8 000)
  perform pg_temp.prov(10); perform pg_temp.marca(10, pg_temp.dd(20));
  perform pg_temp.fe('S10', 10, pg_temp.dd(10), 10000); perform pg_temp.nc('S10n', 10, pg_temp.dd(9), 2000, 'S10', 'ajuste_precio');
  perform pg_temp.pagar('S10', 8000);
  -- S11 NC (después de la marca) de una factura anterior a la marca
  perform pg_temp.prov(11); perform pg_temp.marca(11, pg_temp.dd(20));
  perform pg_temp.fe('S11f', 11, pg_temp.dd(30), 10000); perform pg_temp.nc('S11', 11, pg_temp.dd(5), 2000, 'S11f', 'ajuste_precio');
  -- S12 ND de un servicio marcado (no genera pendiente)
  perform pg_temp.prov(12); perform pg_temp.marca(12, pg_temp.dd(20));
  perform pg_temp.fe('S12', 12, pg_temp.dd(5), 3000, 'CRC', 'nota_debito');
  -- S13 USD 50 pagado 50 (pendiente en $: amount_usd 50, amount_crc 0)
  perform pg_temp.prov(13); perform pg_temp.marca(13, pg_temp.dd(20));
  perform pg_temp.fe('S13', 13, pg_temp.dd(10), 50, 'USD'); perform pg_temp.pagar('S13');
  -- S14 USD 50 pagado en colones con las dos cifras que no calzan (30 000 con TC 500)
  perform pg_temp.prov(14); perform pg_temp.marca(14, pg_temp.dd(20));
  perform pg_temp.fe('S14', 14, pg_temp.dd(10), 50, 'USD'); perform pg_temp.pagar('S14', 30000, 500);
  -- S15 pendiente borrado en Caja
  perform pg_temp.prov(15); perform pg_temp.marca(15, pg_temp.dd(20));
  perform pg_temp.fe('S15', 15, pg_temp.dd(10), 10000);
  delete from public.cash_movements where id = pg_temp.pmov('S15');
  -- S16 pago a mano «ya_cargado» SIN proveedor (tapa la FE)
  perform pg_temp.prov(16); perform pg_temp.marca(16, pg_temp.dd(20));
  perform pg_temp.fe('S16', 16, pg_temp.dd(10), 10000);
  x := pg_temp.pmov('S16');
  perform pg_temp.pago('S16m', 16, 10000, pg_temp.dd(9), 'egreso_operativo', 'aprobado', false);
  update public.caja_pendiente_fe set estado = 'ya_cargado', cash_movement_id = null, pago_mano_id = pg_temp.k('S16m')
   where comprobante_id = pg_temp.k('S16');
  delete from public.cash_movements where id = x;
  -- S17 pendiente pagado + pago a mano (operativo, con proveedor)
  perform pg_temp.prov(17); perform pg_temp.marca(17, pg_temp.dd(20));
  perform pg_temp.fe('S17', 17, pg_temp.dd(10), 10000); perform pg_temp.pagar('S17');
  perform pg_temp.pago('S17m', 17, 10000, pg_temp.dd(2));
  -- S18 dos FE iguales el mismo día
  perform pg_temp.prov(18); perform pg_temp.marca(18, pg_temp.dd(20));
  perform pg_temp.fe('S18a', 18, pg_temp.dd(10), 10000); perform pg_temp.fe('S18b', 18, pg_temp.dd(10), 10000);
  perform pg_temp.pagar('S18a'); perform pg_temp.pagar('S18b');
  -- S19 FE releída con total nuevo (10 000 → 12 000), pendiente vivo
  perform pg_temp.prov(19); perform pg_temp.marca(19, pg_temp.dd(20));
  perform pg_temp.fe('S19', 19, pg_temp.dd(3), 10000);
  update public.fe_comprobantes set total_comprobante = 12000, total_venta_neta = 12000 where id = pg_temp.k('S19');
  -- S20 marcado sin cédula: su pago (operativo, aprobado) queda «sin cuenta · sin cédula»
  perform pg_temp.prov(20, false); perform pg_temp.marca(20, pg_temp.dd(20));
  perform pg_temp.pago('S20p', 20, 10000, pg_temp.dd(9));
  -- S21 marcado que además es «servicio por banco» (211) → gana la marca · S22 por banco SIN marca → sin cuenta
  perform pg_temp.prov(21); perform pg_temp.prov(22);
  insert into public.fe_emisor_servicio (location_id, cedula, es_servicio, pago, cuenta_pl, nota, por, rol)
  select 'p276a', pg_temp.ced(n), true, 'banco', (select c.id from public.pl_cuentas c order by c.id limit 1), 'servicio de prueba 276',
         pg_temp.k('OW'), 'owner' from unnest(array[21, 22]) n;
  perform pg_temp.marca(21, pg_temp.dd(20));
  perform pg_temp.fe('S21', 21, pg_temp.dd(10), 10000); perform pg_temp.pagar('S21');
  perform pg_temp.fe('S22', 22, pg_temp.dd(10), 10000);
  -- S23 vencido (plazo 5 días, emitida hace 10) + ND sin pago: gana «vencido» (prioridad)
  perform pg_temp.prov(23); perform pg_temp.marca(23, pg_temp.dd(20));
  perform pg_temp.fe('S23', 23, pg_temp.dd(10), 10000, 'CRC', 'factura', 'p276a', null, '5');
  perform pg_temp.fe('S23d', 23, pg_temp.dd(4), 3000, 'CRC', 'nota_debito');
  -- S24 NO servicio (sin marca): FE 10 000 pagada con un egreso operativo (D1) · S25 operativo sin factura (R2)
  perform pg_temp.prov(24); perform pg_temp.fe('S24', 24, pg_temp.dd(10), 10000);
  perform pg_temp.pago('S24p', 24, 10000, pg_temp.dd(9));
  perform pg_temp.prov(25); perform pg_temp.pago('S25p', 25, 10000, pg_temp.dd(9));
  perform pg_temp.fe('S25', 25, pg_temp.dd(10), 600);
  -- S26 NO servicio pagado como mercadería (la cuenta de la 235, sin cambios)
  perform pg_temp.prov(26); perform pg_temp.fe('S26', 26, pg_temp.dd(10), 10000);
  perform pg_temp.pago('S26p', 26, 10000, pg_temp.dd(9), 'egreso_mercaderia');
  -- S28 servicio: FE impaga (pendiente borrado) + NC EN DUDA del mismo monto (sin factura unida) → sigue «factura sin pago»
  perform pg_temp.prov(28); perform pg_temp.marca(28, pg_temp.dd(20));
  perform pg_temp.fe('S28', 28, pg_temp.dd(10), 10000);
  delete from public.cash_movements where id = pg_temp.pmov('S28');
  perform pg_temp.fe('S28n', 28, pg_temp.dd(5), 10000, 'CRC', 'nota_credito');
  -- S27 NO servicio sin pagar (le debemos; la 235 sin cambios)
  perform pg_temp.prov(27); perform pg_temp.fe('S27', 27, pg_temp.dd(10), 5000);
end
$casos$;

-- ── foto «antes» (la 235 viva) y foto de Caja ──────────────────────────────────────────────────────────────────────
create temp table _antes on commit drop as select * from public._cc_cuentas(null);
create temp table _cm0 on commit drop as select count(*) as n, md5(string_agg(md5(to_jsonb(m)::text), '' order by m.id)) as h from public.cash_movements m;

-- ══════════════════════════════ APLICAR LA 276 ══════════════════════════════════════════════════════════════════
-- @@GUARDA@@
create temp table _b276 (f text primary key, sig text, hdr text, cuerpo text, antes text, despues text, def_antes text) on commit drop;
create temp table _p276 (f text, n integer, viejo text, nuevo text) on commit drop;
create temp table _s276 (sql text, despues text) on commit drop;
-- @@PARES@@
-- @@SERVICIOS@@
do $armar$
declare r record; p record; b text; c integer; d text;
begin
  for r in select * from _b276 order by f loop
    select prosrc, pg_get_functiondef(oid) into b, d from pg_proc where oid = to_regprocedure(r.sig);
    if md5(b) is distinct from r.antes then raise exception 'armar: % no es el de la 235', r.f; end if;
    for p in select * from _p276 where f = r.f order by n loop
      c := (length(b) - length(replace(b, p.viejo, ''))) / length(p.viejo);
      if c <> 1 then raise exception 'armar: ancla %/% aparece % veces', r.f, p.n, c; end if;
      b := replace(b, p.viejo, p.nuevo);
    end loop;
    if md5(b) is distinct from r.despues then raise exception 'armar: % no da el cuerpo del archivo de la 276 (md5)', r.f; end if;
    update _b276 set cuerpo = b, def_antes = d where f = r.f;
  end loop;
end
$armar$;
-- instala la 276 (con una mutación opcional: en la función f, viejo → nuevo, que tiene que estar una sola vez)
create function pg_temp.instalar(mf text default null, mviejo text default null, mnuevo text default null) returns void
language plpgsql as $f$
declare r record; b text; s text := (select sql from _s276);
begin
  if mf is not null and (select count(*) from _b276 where f = mf) + (case when mf = 'srv' then 1 else 0 end) <> 1 then
    raise exception 'mutación: función % desconocida', mf;
  end if;
  if mf = 'srv' then
    if (length(s) - length(replace(s, mviejo, ''))) / length(mviejo) <> 1 then raise exception 'mutación: ancla srv'; end if;
    s := replace(s, mviejo, mnuevo);
  end if;
  execute 'drop function if exists public._cc_cuentas(text, jsonb)';
  execute 'drop function if exists public.cc_servicios(text)';
  for r in select * from _b276 order by case f when 'mov' then 1 when 'cue' then 2 else 3 end loop
    b := r.cuerpo;
    if r.f = mf then
      if (length(b) - length(replace(b, mviejo, ''))) / length(mviejo) <> 1 then raise exception 'mutación: ancla % repetida o ausente', mf; end if;
      b := replace(b, mviejo, mnuevo);
    end if;
    execute r.hdr || b || '$function$';
  end loop;
  execute s;
  execute 'revoke all on function public._cc_movimientos() from public, anon, authenticated';
  execute 'revoke all on function public._cc_cuentas(text, jsonb) from public, anon, authenticated';
  execute 'revoke all on function public.cc_proveedores_saldos(text) from public, anon';
  execute 'revoke all on function public.cc_proveedor_cuenta(uuid, text, text) from public, anon';
  execute 'revoke all on function public.cc_servicios(text) from public, anon';
  execute 'grant execute on function public.cc_proveedores_saldos(text) to authenticated';
  execute 'grant execute on function public.cc_proveedor_cuenta(uuid, text, text) to authenticated';
  execute 'grant execute on function public.cc_servicios(text) to authenticated';
end $f$;
select pg_temp.instalar();
-- @@HUELLA@@
create temp table _cm1 on commit drop as select count(*) as n, md5(string_agg(md5(to_jsonb(m)::text), '' order by m.id)) as h from public.cash_movements m;

-- ══════════════════════════════ LECTURAS ═════════════════════════════════════════════════════════════════════════
-- arranque leído del estado de cuenta (para S03), como el owner
create function pg_temp.arranque(n integer) returns date language sql as $f$
  select (pg_temp.ver(pg_temp.k('OW'), 'select public.cc_proveedor_cuenta(''' || pg_temp.k('P' || n) || ''', ''p276a'', ''CRC'')::text')::jsonb ->> 'arranque')::date $f$;
-- la cuenta de un proveedor: «estado_servicio|estado|debe|pagado|exceso|neto|firme|motivos»
create function pg_temp.cta(n integer, loc text default 'p276a', mon text default 'CRC') returns text language sql as $f$
  select coalesce((select coalesce(c.estado_servicio, '-') || '|' || c.estado || '|' || trim_scale(c.debe) || '|' || trim_scale(c.pagado)
                          || '|' || trim_scale(c.exceso) || '|' || trim_scale(c.neto) || '|' || trim_scale(c.firme) || '|'
                          || array_to_string(c.motivos, '+')
                     from _cu c where c.supplier_id = pg_temp.k('P' || n) and c.location_id = loc and c.moneda = mon), 'AUSENTE') $f$;
-- un hecho: «dentro|motivo|nc» (todas sus filas)
create function pg_temp.hecho(k text) returns text language sql as $f$
  select coalesce((select string_agg(m.dentro::text || '|' || coalesce(m.motivo, '-') || '|' || coalesce(m.nc, '-'), ',')
                     from _mo m where m.hecho_id = pg_temp.k(k)), 'AUSENTE') $f$;
create function pg_temp.par(k text) returns jsonb language sql as $f$
  select m.extra -> 'par' from _mo m where m.hecho_id = pg_temp.k(k) $f$;
create function pg_temp.es(p_caso text, p_real text, p_esp text) returns table (caso text, ok boolean, detalle text) language sql as
$f$ select p_caso, coalesce(p_real = p_esp, false), 'esperado ' || p_esp || ' · real ' || coalesce(p_real, 'null') $f$;
create function pg_temp.si(p_caso text, p_cond boolean, p_det text default null) returns table (caso text, ok boolean, detalle text)
language sql as $f$ select p_caso, coalesce(p_cond, false), p_det $f$;

create function pg_temp.casos() returns table (caso text, ok boolean, detalle text) language plpgsql as $f$
declare v_o text; v_c text; v_s jsonb;
begin
  drop table if exists _cu; drop table if exists _mo;
  create temp table _cu as select * from public._cc_cuentas(null);
  create temp table _mo as select * from public._cc_movimientos();
  return query select * from pg_temp.es('S01 pendiente pagado → al día', pg_temp.cta(1), 'al_dia|al_dia|10000|10000|0|0|0|');
  return query select * from pg_temp.es('S02 FE anterior a la marca → fuera', pg_temp.hecho('S02a'), 'false|anterior_a_la_marca|-');
  return query select * from pg_temp.es('S02 pago anterior a la marca → fuera', pg_temp.hecho('S02p'), 'false|anterior_a_la_marca|-');
  return query select * from pg_temp.es('S02 cuenta solo desde la marca', pg_temp.cta(2), 'al_dia|al_dia|10000|10000|0|0|0|');
  return query select * from pg_temp.es('S03 re-marcar: FE de entre medio sin pendiente → factura sin pago', pg_temp.cta(3),
                                        'factura_sin_pago|le_debemos|10000|0|-10000|-10000|-10000|');
  return query select * from pg_temp.es('S03 arranque = primera marca',
                                        (pg_temp.arranque(3))::text, to_char(pg_temp.dd(25) at time zone 'America/Costa_Rica', 'YYYY-MM-DD'));
  return query select * from pg_temp.es('S04 re-marcar sin cuenta contable: saldo igual', pg_temp.cta(4), 'al_dia|al_dia|10000|10000|0|0|0|');
  return query select * from pg_temp.es('S05 reclasificada: sale del debe', pg_temp.hecho('S05'), 'false|reclasificada|-');
  return query select * from pg_temp.es('S05 pagada igual → a revisar (pago de más)', pg_temp.cta(5), 'a_revisar|a_revisar|0|10000|10000|10000|0|pago_de_mas');
  return query select * from pg_temp.si('S06 otro local: lo dicen las dos cuentas',
    pg_temp.cta(6, 'p276a') like '%otro_local%' and pg_temp.cta(6, 'p276b') like '%otro_local%', pg_temp.cta(6, 'p276a') || ' / ' || pg_temp.cta(6, 'p276b'));
  return query select * from pg_temp.es('S07 rechazada por Hacienda: sale del debe', pg_temp.hecho('S07'), 'false|rechazada_hacienda|-');
  return query select * from pg_temp.es('S07 pagada igual → a revisar', pg_temp.cta(7), 'a_revisar|a_revisar|0|10000|10000|10000|0|pago_de_mas');
  return query select * from pg_temp.es('S08 NC total y pendiente rechazado → al día', pg_temp.cta(8), 'al_dia|al_dia|10000|0|-10000|0|0|');
  return query select * from pg_temp.es('S09 NC parcial pagada entera → confiable te debe 2000', pg_temp.cta(9), 'confiable|confiable|10000|10000|0|2000|2000|');
  return query select * from pg_temp.es('S10 NC parcial y se paga el neto → al día', pg_temp.cta(10), 'al_dia|al_dia|10000|8000|-2000|0|0|');
  return query select * from pg_temp.es('S11 NC de factura anterior a la marca → en duda', pg_temp.hecho('S11'), 'true|-|en_duda');
  return query select * from pg_temp.es('S11 → a revisar', pg_temp.cta(11), 'a_revisar|a_revisar|0|0|0|2000|0|nc_en_duda');
  return query select * from pg_temp.es('S12 ND de servicio → factura sin pago', pg_temp.cta(12), 'factura_sin_pago|le_debemos|3000|0|-3000|-3000|-3000|');
  return query select * from pg_temp.es('S13 USD 50 pagado 50 → al día', pg_temp.cta(13, 'p276a', 'USD'), 'al_dia|al_dia|50|50|0|0|0|moneda_usd');
  return query select * from pg_temp.si('S14 USD pagado en colones que no calzan → pago_mixto a revisar',
    pg_temp.cta(14) like 'a_revisar|a_revisar|0|30000|%' and pg_temp.cta(14) like '%pago_mixto%', pg_temp.cta(14));
  return query select * from pg_temp.es('S15 pendiente borrado → factura sin pago', pg_temp.cta(15), 'factura_sin_pago|le_debemos|10000|0|-10000|-10000|-10000|');
  return query select * from pg_temp.es('S15 par sin pago', pg_temp.par('S15') ->> 'estado', 'sin_pago');
  return query select * from pg_temp.es('S16 pago a mano sin proveedor → fuera', pg_temp.hecho('S16m'), 'false|sin_proveedor|-');
  return query select * from pg_temp.es('S16 par «pagada a mano» con aviso', (pg_temp.par('S16') ->> 'estado') || '/' || (pg_temp.par('S16') ->> 'aviso'),
                                        'pagada_mano/pago_sin_proveedor');
  return query select * from pg_temp.es('S17 pendiente + pago a mano → pago de más', pg_temp.cta(17), 'a_revisar|a_revisar|10000|20000|10000|10000|0|pago_de_mas');
  return query select * from pg_temp.es('S18 dos FE iguales: dos debe', pg_temp.cta(18), 'al_dia|al_dia|20000|20000|0|0|0|');
  return query select * from pg_temp.es('S18 dos pendientes', (select count(*)::text from public.caja_pendiente_fe where supplier_id = pg_temp.k('P18')), '2');
  return query select * from pg_temp.es('S19 releída: debe = total nuevo, par con el monto viejo y revisar', pg_temp.cta(19) || ' · ' ||
    (pg_temp.par('S19') ->> 'estado') || '/' || (pg_temp.par('S19') ->> 'monto') || '/' || (pg_temp.par('S19') ->> 'revisar'),
    'por_pagar|le_debemos|12000|0|-12000|-12000|-12000| · por_pagar/10000/true');
  return query select * from pg_temp.es('S20 marcado sin cédula: sin cuenta', pg_temp.cta(20), 'AUSENTE');
  return query select * from pg_temp.es('S20 su pago → sin cédula', pg_temp.hecho('S20p'), 'false|sin_cedula|-');
  return query select * from pg_temp.es('S21 marcado y por banco: gana la marca', pg_temp.cta(21), 'al_dia|al_dia|10000|10000|0|0|0|');
  return query select * from pg_temp.es('S22 por banco sin marca: sigue sin cuenta', pg_temp.hecho('S22'), 'false|servicio_banco|-');
  return query select * from pg_temp.es('S23 vencida le gana a factura sin pago', pg_temp.cta(23) || ' · ' || (pg_temp.par('S23') ->> 'dias_vencida'),
                                        'vencido|le_debemos|13000|0|-13000|-13000|-13000| · 5');
  return query select * from pg_temp.es('S24 no servicio pagado con operativo (D1) → al día, sin estado de servicio', pg_temp.cta(24), '-|al_dia|10000|10000|0|0|0|');
  return query select * from pg_temp.es('S25 operativo sin factura → a revisar (R2), nunca confiable', pg_temp.cta(25), '-|a_revisar|600|10000|9400|9400|0|pago_de_mas');
  return query select * from pg_temp.es('S26 no servicio pagado como mercadería: sin cambios', pg_temp.cta(26), '-|al_dia|10000|10000|0|0|0|pago_sin_fecha_factura');
  return query select * from pg_temp.es('S28 NC en duda no tapa una factura impaga', pg_temp.cta(28) || ' · ' || pg_temp.hecho('S28n'),
                                        'factura_sin_pago|al_dia|10000|0|-10000|0|-10000|nc_en_duda · true|-|en_duda');
  return query select * from pg_temp.es('S27 no servicio sin pagar: sin cambios', pg_temp.cta(27), '-|le_debemos|5000|0|-5000|-5000|-5000|');
  -- R1: lo que no es servicio ni tiene pagos operativos queda IGUAL que con la 235 (mismas cuentas, mismas cifras y estado)
  return query select * from pg_temp.si('R1 cuentas que no son de servicio ni tienen operativo: igual que la 235',
    not exists ((select a.supplier_id, a.location_id, a.moneda, a.debe, a.pagado, a.exceso, a.nc_firme, a.nc_duda, a.neto, a.firme, a.estado, a.motivos, a.dudas
                   from _antes a where a.supplier_id not in (select x.supplier_id from public.proveedor_fe_pendiente_marca x)
                     and a.supplier_id not in (select m.supplier_id from public.cash_movements m where m.movement_type = 'egreso_operativo' and m.supplier_id is not null))
                except
                (select a.supplier_id, a.location_id, a.moneda, a.debe, a.pagado, a.exceso, a.nc_firme, a.nc_duda, a.neto, a.firme, a.estado, a.motivos, a.dudas
                   from _cu a))
    and (select count(*) from _antes) > 0);
  -- I-1: cada hecho una sola vez, dentro ⇔ sin motivo
  return query select * from pg_temp.si('I-1 partición: un hecho una vez; dentro = sin motivo',
    not exists (select 1 from _mo group by hecho, hecho_id having count(*) > 1) and not exists (select 1 from _mo where dentro <> (motivo is null)));
  -- I-3: fórmulas de la 235
  return query select * from pg_temp.si('I-3 exceso, neto y firme como la 235',
    not exists (select 1 from _cu c where c.exceso <> c.pagado - c.debe or c.neto <> c.exceso + c.nc_firme + c.nc_duda
                                        or c.firme <> c.nc_firme + least(0, c.exceso)));
  -- I-4: confiable solo con NC firmes, sin pago de más y sin dudas
  return query select * from pg_temp.si('I-4 confiable = firme ≥ U, exceso ≤ U, sin dudas',
    not exists (select 1 from _cu c where c.estado = 'confiable' and (c.firme < 500 or c.exceso > 500 or cardinality(c.dudas) > 0)));
  -- I-5: la cuenta de un local = la misma sin filtro
  return query select * from pg_temp.si('I-5 _cc_cuentas(local) = la de todos filtrada',
    not exists ((select * from public._cc_cuentas('p276a')) except (select * from _cu where location_id = 'p276a'))
    and not exists ((select * from _cu where location_id = 'p276a') except (select * from public._cc_cuentas('p276a'))));
  -- estado_servicio solo en servicios y el de la 235 manda en confiable / a revisar
  return query select * from pg_temp.si('estado_servicio: null si no es servicio; confiable y a revisar = la 235',
    not exists (select 1 from _cu c where (c.estado_servicio is null) = c.es_servicio
                                       or (c.estado in ('confiable', 'a_revisar') and c.es_servicio and c.estado_servicio <> c.estado)));
  -- I-6: permisos (owner y contador leen lo mismo; manager, cajero y anon 42501)
  v_o := pg_temp.ver(pg_temp.k('OW'), 'select public.cc_servicios(''p276a'')::text');
  v_c := pg_temp.ver(pg_temp.k('CO'), 'select public.cc_servicios(''p276a'')::text');
  return query select * from pg_temp.si('I-6 cc_servicios: owner = contador', v_o = v_c and v_o not like 'ERR%', left(v_o, 80));
  return query select * from pg_temp.es('I-6 cc_servicios: manager 42501', pg_temp.ver(pg_temp.k('MA'), 'select public.cc_servicios(''p276a'')::text'), 'ERR 42501');
  return query select * from pg_temp.es('I-6 cc_servicios: cajero 42501', pg_temp.ver(pg_temp.k('CA'), 'select public.cc_servicios(null)::text'), 'ERR 42501');
  return query select * from pg_temp.es('I-6 cc_servicios: anon sin permiso', pg_temp.ver(null, 'select public.cc_servicios(null)::text'), 'ERR 42501');
  return query select * from pg_temp.es('I-6 saldos: manager 42501', pg_temp.ver(pg_temp.k('MA'), 'select public.cc_proveedores_saldos(''p276a'')::text'), 'ERR 42501');
  return query select * from pg_temp.es('I-6 interna cerrada', pg_temp.ver(pg_temp.k('OW'), 'select count(*)::text from public._cc_cuentas(null)'), 'ERR 42501');
  v_s := v_o::jsonb;
  return query select * from pg_temp.si('cc_servicios: marcados con S01 y S21; por banco sin marca con S22 y sin S21',
    v_s -> 'marcados' @> jsonb_build_array(jsonb_build_object('supplier_id', pg_temp.k('P1'), 'estado_servicio', 'al_dia'))
    and v_s -> 'marcados' @> jsonb_build_array(jsonb_build_object('supplier_id', pg_temp.k('P21')))
    and v_s -> 'por_banco_sin_marca' @> jsonb_build_array(jsonb_build_object('supplier_id', pg_temp.k('P22'), 'fe_desde_corte', 1))
    and not (v_s -> 'por_banco_sin_marca' @> jsonb_build_array(jsonb_build_object('supplier_id', pg_temp.k('P21')))), left(v_o, 300));
  v_s := pg_temp.ver(pg_temp.k('OW'), 'select public.cc_proveedores_saldos(null)::text')::jsonb;
  return query select * from pg_temp.si('saldos: la sección servicios trae S23 vencido y S09 en cuentas con es_servicio',
    v_s -> 'servicios' @> jsonb_build_array(jsonb_build_object('supplier_id', pg_temp.k('P23'), 'estado_servicio', 'vencido'))
    and v_s -> 'cuentas' @> jsonb_build_array(jsonb_build_object('supplier_id', pg_temp.k('P9'), 'es_servicio', true, 'estado_servicio', 'confiable'))
    and (v_s -> 'fuera' ->> 'anterior_a_la_marca')::integer >= 3, left(v_s::text, 200));
  v_s := pg_temp.ver(pg_temp.k('CO'), 'select public.cc_proveedor_cuenta(''' || pg_temp.k('P19') || ''', ''p276a'', ''CRC'')::text')::jsonb;
  return query select * from pg_temp.si('estado de cuenta: es_servicio, arranque, par en el movimiento y estado_servicio en la cuenta',
    (v_s ->> 'es_servicio')::boolean and v_s ->> 'arranque' = to_char(pg_temp.dd(20) at time zone 'America/Costa_Rica', 'YYYY-MM-DD')
    and v_s -> 'cuenta' ->> 'estado_servicio' = 'por_pagar'
    and v_s -> 'movimientos' @> jsonb_build_array(jsonb_build_object('extra', jsonb_build_object('par', jsonb_build_object('estado', 'por_pagar')))),
    left(v_s::text, 200));
end $f$;

insert into _r276 (caso, ok, detalle) select * from pg_temp.casos();
insert into _r276 (caso, ok, detalle) values
  ('I5 aplicar la 276 no cambia cash_movements', (select n || h from _cm0) = (select n || h from _cm1), (select n || '→' || (select n from _cm1) from _cm0));

-- ══════════════════════════════ MUTACIONES ════════════════════════════════════════════════════════════════════════
create function pg_temp.mutar(nombre text, mf text, mviejo text, mnuevo text, esperan text) returns void language plpgsql as $f$
declare n integer; l text;
begin
  begin
    perform pg_temp.instalar(mf, mviejo, mnuevo);
    select count(*) filter (where x.ok is not true), string_agg(left(x.caso, 3), ',') filter (where x.ok is not true) into n, l from pg_temp.casos() x;
    raise exception using message = 'MUT|' || n || '|' || coalesce(l, '');
  exception when others then
    if sqlerrm like 'MUT|%' then
      insert into _m276 values (nombre, split_part(sqlerrm, '|', 2)::integer, split_part(sqlerrm, '|', 3));
    else
      insert into _m276 values (nombre, -1, left(sqlerrm, 200));
    end if;
  end;
  -- muerde si cae al menos lo esperado
  insert into _r276 (caso, ok, detalle)
  select 'MUT ' || mutar.nombre, m.caen > 0 and not exists (select 1 from unnest(string_to_array(esperan, ',')) e
                                                       where not (e = any (string_to_array(m.casos, ',')))),
         'caen ' || m.caen || ': ' || m.casos || ' (se esperaban ' || esperan || ')'
    from _m276 m where m.nombre = mutar.nombre;
end $f$;
-- @@MUTACIONES@@

-- ══════════════════════════════ VUELTA ATRÁS ═════════════════════════════════════════════════════════════════════
-- se aplica el CUERPO del rollback: cada función vuelve a su definición de antes (guardada) y sale cc_servicios; los md5
-- tienen que ser los «antes» (= la huella de 276_rollback.sql) y el catálogo de permisos el de la 235
do $vuelta$
declare r record; ok boolean;
begin
  execute 'drop function public.cc_servicios(text)';
  execute 'drop function public._cc_cuentas(text, jsonb)';
  for r in select * from _b276 order by f loop execute r.def_antes; end loop;
  execute 'revoke all on function public._cc_movimientos() from public, anon, authenticated';
  execute 'revoke all on function public._cc_cuentas(text, jsonb) from public, anon, authenticated';
  execute 'revoke all on function public.cc_proveedores_saldos(text) from public, anon';
  execute 'revoke all on function public.cc_proveedor_cuenta(uuid, text, text) from public, anon';
  execute 'grant execute on function public.cc_proveedores_saldos(text) to authenticated';
  execute 'grant execute on function public.cc_proveedor_cuenta(uuid, text, text) to authenticated';
  ok := not exists (select 1 from _b276 b join pg_proc p on p.oid = to_regprocedure(b.sig) where md5(p.prosrc) <> b.antes)
        and to_regprocedure('public.cc_servicios(text)') is null
        and not exists ((select * from _antes) except (select * from public._cc_cuentas(null)))
        and not exists ((select * from public._cc_cuentas(null)) except (select * from _antes));
  insert into _r276 (caso, ok, detalle) values ('VA vuelta atrás: cuerpos de la 235 (md5) y la cuenta = la foto «antes»', ok, null);
end
$vuelta$;
select pg_temp.instalar();

-- ══════════════════════════════ P2 (volumen de prod ×3) ═══════════════════════════════════════════════════════════
-- Prod 17-dic (solo conteos): 331 FE desde el corte, 340 egresos, 96 proveedores, 3 servicios marcados → ×3: 1 000 FE
-- (90 de 9 servicios marcados que generan su pendiente), 1 020 egresos (240 operativos con proveedor), 60 proveedores.
do $p2$
declare i integer; t0 timestamptz; l numeric[] := '{}'; d numeric[] := '{}'; v numeric[] := '{}'; l0 numeric[] := '{}'; d0 numeric[] := '{}'; mm numeric[] := '{}'; m0 numeric[] := '{}';
        u uuid := pg_temp.k('OW'); x text; r record;
begin
  for i in 101..160 loop perform pg_temp.prov(i); end loop;
  for i in 101..109 loop perform pg_temp.marca(i, pg_temp.dd(35)); end loop;
  for i in 1..1000 loop
    perform pg_temp.fe('P2f' || i, 101 + (i % 60), pg_temp.dd(1 + (i % 30)), 1000 + i);
  end loop;
  for i in 1..1020 loop
    perform pg_temp.pago('P2p' || i, 101 + (i % 60), 900 + i, pg_temp.dd(1 + (i % 30)),
                         case when i % 17 < 4 then 'egreso_operativo' else 'egreso_mercaderia' end);
  end loop;
  update public.cash_movements set status = 'aprobado'
   where id in (select cash_movement_id from public.caja_pendiente_fe p where p.supplier_id in (select pg_temp.k('P' || j) from generate_series(101, 109) j))
     and random() < 0.6;
  for i in 1..5 loop
    t0 := clock_timestamp(); x := pg_temp.ver(u, 'select public.cc_proveedores_saldos(null)::text');
    l := l || extract(epoch from clock_timestamp() - t0) * 1000;
    t0 := clock_timestamp(); x := pg_temp.ver(u, 'select public.cc_proveedor_cuenta(''' || pg_temp.k('P105') || ''', ''p276a'', ''CRC'')::text');
    d := d || extract(epoch from clock_timestamp() - t0) * 1000;
    t0 := clock_timestamp(); x := pg_temp.ver(u, 'select public.cc_servicios(null)::text');
    v := v || extract(epoch from clock_timestamp() - t0) * 1000;
    t0 := clock_timestamp(); perform count(*) from public._cc_movimientos();
    mm := mm || extract(epoch from clock_timestamp() - t0) * 1000;
  end loop;
  -- línea de base: la 235 sobre los mismos datos (mismas lecturas)
  execute 'drop function public.cc_servicios(text)';
  execute 'drop function public._cc_cuentas(text, jsonb)';
  for r in select * from _b276 order by f loop execute r.def_antes; end loop;
  for i in 1..5 loop
    t0 := clock_timestamp(); x := pg_temp.ver(u, 'select public.cc_proveedores_saldos(null)::text');
    l0 := l0 || extract(epoch from clock_timestamp() - t0) * 1000;
    t0 := clock_timestamp(); x := pg_temp.ver(u, 'select public.cc_proveedor_cuenta(''' || pg_temp.k('P105') || ''', ''p276a'', ''CRC'')::text');
    d0 := d0 || extract(epoch from clock_timestamp() - t0) * 1000;
    t0 := clock_timestamp(); perform count(*) from public._cc_movimientos();
    m0 := m0 || extract(epoch from clock_timestamp() - t0) * 1000;
  end loop;
  insert into _r276 (caso, ok, detalle)
  select 'P2 lista < 400 ms, detalle < 200 ms (mediana de 5)',
         (select percentile_cont(0.5) within group (order by z) from unnest(l) z) < 400
         and (select percentile_cont(0.5) within group (order by z) from unnest(d) z) < 200,
         'lista ' || round((select percentile_cont(0.5) within group (order by z) from unnest(l) z)::numeric)
         || ' ms · detalle ' || round((select percentile_cont(0.5) within group (order by z) from unnest(d) z)::numeric)
         || ' ms · servicios ' || round((select percentile_cont(0.5) within group (order by z) from unnest(v) z)::numeric)
         || ' ms · con la 235: lista ' || round((select percentile_cont(0.5) within group (order by z) from unnest(l0) z)::numeric)
         || ' ms, detalle ' || round((select percentile_cont(0.5) within group (order by z) from unnest(d0) z)::numeric)
         || ' ms · _cc_movimientos 276 ' || round((select percentile_cont(0.5) within group (order by z) from unnest(mm) z)::numeric)
         || ' ms / 235 ' || round((select percentile_cont(0.5) within group (order by z) from unnest(m0) z)::numeric)
         || ' ms · FE ventana ' || (select count(*) from public.fe_comprobantes where fecha_emision >= public.fe_corte_historico())
         || ' · egresos ' || (select count(*) from public.cash_movements where created_at >= public.fe_corte_historico()
                                and movement_type in ('egreso_mercaderia', 'egreso_operativo'))
         || ' · pendientes 272 ' || (select count(*) from public.caja_pendiente_fe) || ' · ' || (x like 'ERR%')::text;
end
$p2$;

-- ══════════════════════════════ RESULTADO (y todo se descarta) ═══════════════════════════════════════════════════
do $fin$
declare v_n integer; v_m integer; v_t text;
begin
  select count(*), count(*) filter (where ok is not true) into v_n, v_m from _r276;
  select string_agg(case when ok then '✓ ' else '✗ ' end || caso || coalesce(' — ' || detalle, ''), E'\n' order by n) into v_t from _r276;
  raise exception '%', case when v_m = 0 then '276-OK ' else '276-FALLAN ' || v_m || ' de ' end || v_n || E'\n' || v_t;
end
$fin$;
