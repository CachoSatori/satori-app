-- 272_pruebas · La FE de un servicio marcado genera su transferencia pendiente en Caja.
-- STAGING en UNA transacción descartada: aplica la 272, corre los casos, cada MUTACIÓN (función rota a propósito en una
-- subtransacción que se deshace), mide P2, aplica el rollback y termina en un error que descarta todo. Nunca prod.
-- Se arma con scripts/sql/272_pruebas.py y se corre con el conector. Resultado: «272-OK …» o «272-FALLAN …».
--
-- MARCADORES: «-- @@272@@» → cuerpo de la 272 sin begin/commit; «-- @@272R@@» → cuerpo del rollback sin begin/commit.
--
-- Todo ficticio. Locales p272a y p272b. OW owner (el primero activo) · MA manager A · CA cajero A · CB cajero B ·
-- CO contador · SA salonero A. Proveedores S1 (marcado, ₡, Mensual), S2 (sin marca), S3 (marcado, $, sin ciclo),
-- S4 (marcado, ₡: dos FE iguales el mismo día), S5 (marcado, para «ya cargado a mano»).
begin;
-- foto de cash_movements ANTES de todo (para «cash solo crece en las filas esperadas»)
create temp table _cm0 on commit drop as select id, md5(to_jsonb(m)::text) as h from public.cash_movements m;
-- @@272@@   (aquí va el cuerpo de la 272 sin begin/commit)
create temp table _r272 (n serial, caso text, ok boolean, detalle text) on commit drop;
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r272 (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det) $f$;
create temp table _k272 (k text primary key, id uuid) on commit drop;
grant select on _k272 to anon, authenticated;
create function pg_temp.k(p_k text) returns uuid language sql stable as $f$ select id from _k272 where k = p_k $f$;
create sequence pg_temp.s272 start 100;
insert into _k272 (k, id) values
  ('OW', (select p.id from public.profiles p where p.is_active and p.role::text = 'owner' order by p.id limit 1)),
  ('MA', '00000000-0000-4000-8272-0000000000ba'), ('CA', '00000000-0000-4000-8272-0000000000ca'),
  ('CB', '00000000-0000-4000-8272-0000000000cb'), ('CO', '00000000-0000-4000-8272-0000000000c0'),
  ('SA', '00000000-0000-4000-8272-000000000a5a');
insert into public.locations (id, name) values ('p272a', 'Local Ficticio A'), ('p272b', 'Local Ficticio B') on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data)
select id, json_build_object('full_name', 'Ficticio ' || k)::jsonb from _k272 where k in ('MA', 'CA', 'CB', 'CO', 'SA');
update public.profiles p set role = x.rol::public.user_role, is_active = true
  from (values ('MA', 'manager'), ('CA', 'cajero'), ('CB', 'cajero'), ('CO', 'contador'), ('SA', 'salonero')) x(k, rol)
 where p.id = pg_temp.k(x.k);
insert into public.profile_locations (profile_id, location_id, principal) values
  (pg_temp.k('MA'), 'p272a', true), (pg_temp.k('CA'), 'p272a', true), (pg_temp.k('CB'), 'p272b', true), (pg_temp.k('SA'), 'p272a', true);

create function pg_temp.como(p_uid uuid, p_sql text) returns jsonb language plpgsql as $f$
declare r jsonb;
begin
  if p_uid is null then
    perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
    set local role anon;
  else
    perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
    set local role authenticated;
  end if;
  execute 'select to_jsonb((' || p_sql || '))' into r;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return r;
exception when others then
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return jsonb_build_object('error', sqlstate || ':' || sqlerrm);
end $f$;
-- DML con el rol (un WITH que escribe no puede ir dentro de una subconsulta): devuelve las filas tocadas o {error}
create function pg_temp.hacer(p_uid uuid, p_sql text) returns jsonb language plpgsql as $f$
declare n integer;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  set local role authenticated;
  execute p_sql;
  get diagnostics n = row_count;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return to_jsonb(n);
exception when others then
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return jsonb_build_object('error', sqlstate || ':' || sqlerrm);
end $f$;
create function pg_temp.err(p jsonb) returns text language sql as $f$ select coalesce(left(p->>'error', 5), 'ACEPTÓ') $f$;
create function pg_temp.ced(n integer) returns text language sql immutable as $$ select '3101000272' || lpad(n::text, 2, '0') $$;
create function pg_temp.clave(n integer) returns text language sql immutable as
$$ select '506' || '161226' || '310100027200' || lpad(n::text, 20, '0') || '1' || lpad(((n * 7919 + 13) % 100000000)::text, 8, '0') $$;
create function pg_temp.prov(k text, n integer, ciclo text) returns void language plpgsql as $$
declare i uuid := ('00000000-0000-4000-8272-0000000c' || lpad(n::text, 4, '0'))::uuid;
begin
  perform set_config('satori.proveedor_231', 'si', true);
  insert into public.suppliers (id, name, cedula, ciclo_pago) values (i, 'Servicio de prueba 272-' || n, pg_temp.ced(n), ciclo);
  perform set_config('satori.proveedor_231', '', true);
  insert into public.fe_emisor_proveedor (cedula, supplier_id, activo, actualizado_en) values (pg_temp.ced(n), i, true, now())
    on conflict (cedula) do update set supplier_id = excluded.supplier_id, activo = true;
  insert into _k272 values (k, i);
end $$;
-- FE `k` (n único) del emisor del proveedor `emisor`, emitida en `fecha`
create function pg_temp.fe(k text, emisor integer, fecha timestamptz, total numeric, moneda text default 'CRC', tc numeric default 1,
                           cond text default '02', plazo text default '30', tipo text default 'factura', loc text default 'p272a',
                           ref text default null, estado text default 'ok') returns uuid language plpgsql as $$
declare i uuid; n integer := nextval('pg_temp.s272');
begin
  insert into public.fe_comprobantes (location_id, clave, tipo, version_xml, consecutivo, fecha_emision, emisor_cedula, emisor_nombre,
                                      moneda, tipo_cambio, condicion_venta, plazo_credito, total_venta_neta, total_impuesto,
                                      total_comprobante, ref_clave, xml_path, xml_sha256, estado_parseo, motivo, fuente, recibido_en)
  values (loc, pg_temp.clave(n), tipo, '4.4', lpad(n::text, 20, '0'), case when estado = 'ok' then fecha end, pg_temp.ced(emisor),
          'Servicio de prueba 272-' || emisor, moneda, tc, cond, plazo, total, 0, total, ref, 'prueba-272/' || n || '.xml',
          md5('272-' || n) || md5('272b-' || n), estado, case when estado <> 'ok' then 'fecha ilegible (prueba)' end, 'prueba-272', fecha)
  returning id into i;
  insert into _k272 as t values (k, i) on conflict on constraint _k272_pkey do update set id = excluded.id;
  return i;
end $$;
create function pg_temp.mov(fe text) returns public.cash_movements language sql as $$
  select m.* from public.caja_pendiente_fe p join public.cash_movements m on m.id = p.cash_movement_id where p.comprobante_id = pg_temp.k(fe) $$;
create function pg_temp.pend(fe text) returns public.caja_pendiente_fe language sql as $$
  select p.* from public.caja_pendiente_fe p where p.comprobante_id = pg_temp.k(fe) $$;
create function pg_temp.nmov(sup text) returns integer language sql as $$
  select count(*)::integer from public.cash_movements m where m.supplier_id = pg_temp.k(sup) $$;
create function pg_temp.emi(fe text) returns date language sql as $$
  select (fecha_emision at time zone 'America/Costa_Rica')::date from public.fe_comprobantes where id = pg_temp.k(fe) $$;

-- ── chequeos reutilizables (los casos y las mutaciones usan los mismos) ──────────────────────────────────────────────
-- moneda: una FE en $ genera el pendiente en $ (amount_usd, amount_crc 0, tipo de cambio de la FE)
create function pg_temp.chk_usd() returns boolean language plpgsql as $$
declare m public.cash_movements;
begin
  perform pg_temp.fe('U', 3, now() + interval '2 minutes', 250.50, 'USD', 510.25, '02', '60');
  m := pg_temp.mov('U');
  return m.amount_usd = 250.50 and m.amount_crc = 0 and m.exchange_rate = 510.25 and (pg_temp.pend('U')).moneda = 'USD';
end $$;
-- vencimiento: plazo de la FE; sin plazo, el ciclo (Mensual = 30); sin ciclo, 30 días (dueño 16-dic)
create function pg_temp.chk_vence() returns boolean language plpgsql as $$
begin
  perform pg_temp.fe('V1', 1, now() + interval '3 minutes', 11000, 'CRC', 1, '02', '15');
  perform pg_temp.fe('V2', 1, now() + interval '4 minutes', 12000, 'CRC', 1, '01', null);
  perform pg_temp.fe('V3', 3, now() + interval '5 minutes', 13, 'USD', 500, '01', '0');
  return (pg_temp.pend('V1')).vence = pg_temp.emi('V1') + 15 and (pg_temp.pend('V1')).vence_origen = 'factura'
     and (pg_temp.pend('V2')).vence = pg_temp.emi('V2') + 30 and (pg_temp.pend('V2')).vence_origen = 'ciclo'
     and (pg_temp.pend('V3')).vence = pg_temp.emi('V3') + 30 and (pg_temp.pend('V3')).vence_origen = 'defecto_30'
     and (pg_temp.mov('V1')).description like '% · vence ' || to_char(pg_temp.emi('V1') + 15, 'YYYY-MM-DD') || ' · fact ' || to_char(pg_temp.emi('V1'), 'YYYY-MM-DD');
end $$;
-- NC: no genera; la factura con pendiente pasa a «revisar», el pendiente sigue (mismo monto, pendiente) con el aviso
create function pg_temp.chk_nc() returns boolean language plpgsql as $$
declare n0 integer; m0 public.cash_movements;
begin
  perform pg_temp.fe('NF', 1, now() + interval '6 minutes', 40000);
  m0 := pg_temp.mov('NF'); n0 := pg_temp.nmov('S1');
  perform pg_temp.fe('NC', 1, now() + interval '7 minutes', 40000, 'CRC', 1, '01', null, 'nota_credito', 'p272a',
                     (select clave from public.fe_comprobantes where id = pg_temp.k('NF')));
  return pg_temp.nmov('S1') = n0 and (pg_temp.pend('NF')).estado = 'revisar' and (pg_temp.pend('NF')).nota_credito_id = pg_temp.k('NC')
     and pg_temp.pend('NC') is null and (pg_temp.mov('NF')).id = m0.id and (pg_temp.mov('NF')).amount_crc = 40000
     and (pg_temp.mov('NF')).status = 'pendiente' and (pg_temp.mov('NF')).description like '⚠ REVISAR: llegó una nota de crédito%';
end $$;
-- corte (guarda del dueño 16-dic): una FE emitida ANTES de la marca no genera, ni por el trigger ni llamando la función
create function pg_temp.chk_corte() returns boolean language plpgsql as $$
declare n0 integer;
begin
  n0 := pg_temp.nmov('S1');
  perform pg_temp.fe('OLD', 1, now() - interval '1 day', 7000);
  return pg_temp.nmov('S1') = n0 and pg_temp.pend('OLD') is null
     and public._fe_pendiente_generar(pg_temp.k('OLD')) ->> 'resultado' = 'antes_de_la_marca' and pg_temp.nmov('S1') = n0
     and to_regprocedure('public._fe_pendiente_generar(uuid,boolean)') is null;
end $$;
-- sin marca: nada
-- sin marca: nada (S2 nunca marcado · S6 marcado y desmarcado)
create function pg_temp.chk_sin_marca() returns boolean language plpgsql as $$
declare n2 integer := pg_temp.nmov('S2'); n6 integer := pg_temp.nmov('S6');
begin
  perform pg_temp.fe('SM', 2, now() + interval '8 minutes', 9000);
  perform pg_temp.fe('SM6', 6, now() + interval '8 minutes', 9100);
  return pg_temp.nmov('S2') = n2 and pg_temp.pend('SM') is null and pg_temp.nmov('S6') = n6 and pg_temp.pend('SM6') is null
     and public._fe_pendiente_generar(pg_temp.k('SM')) ->> 'resultado' = 'sin_marca'
     and public._fe_pendiente_generar(pg_temp.k('SM6')) ->> 'resultado' = 'sin_marca';
end $$;
-- idempotencia: releer (revisar → ok), llamar otra vez y el upsert de la ingesta no crean otro
create function pg_temp.chk_idem() returns boolean language plpgsql as $$
declare n0 integer; m0 uuid; r text;
begin
  perform pg_temp.fe('ID', 1, now() + interval '9 minutes', 23000);
  n0 := pg_temp.nmov('S1'); m0 := (pg_temp.mov('ID')).id;
  update public.fe_comprobantes set estado_parseo = 'revisar', motivo = 'releer', fecha_emision = null where id = pg_temp.k('ID');
  update public.fe_comprobantes set estado_parseo = 'ok', motivo = null, fecha_emision = now() + interval '9 minutes' where id = pg_temp.k('ID');
  r := public._fe_pendiente_generar(pg_temp.k('ID')) ->> 'resultado';
  insert into public.fe_comprobantes as t (clave, tipo, moneda, xml_path, xml_sha256, estado_parseo, fuente, location_id)
  select x.clave, x.tipo, x.moneda, x.xml_path, x.xml_sha256, 'ok', x.fuente, x.location_id from public.fe_comprobantes x where x.id = pg_temp.k('ID')
  on conflict (clave) do update set estado_parseo = 'ok', fecha_emision = t.fecha_emision;
  return r = 'ya_estaba' and pg_temp.nmov('S1') = n0 and (pg_temp.mov('ID')).id = m0
     and (select count(*) from public.fe_pago_grupos g where g.comprobante_id = pg_temp.k('ID') and g.vigente) = 1;
end $$;
-- 264: el pendiente generado y su FE no aparecen como «pareja exacta» (ya están unidos)
create function pg_temp.chk_264() returns boolean language plpgsql as $$
declare j jsonb;
begin
  perform pg_temp.fe('X', 1, now() + interval '10 minutes', 31000);
  j := pg_temp.como(pg_temp.k('OW'), $q$public.fe_pago_exactas('p272a', true)$q$);
  return j ? 'pares' and not exists (select 1 from jsonb_array_elements(j -> 'pares') e
                                      where (e ->> 'movimiento')::uuid in (select cash_movement_id from public.caja_pendiente_fe where cash_movement_id is not null)
                                         or (e ->> 'comprobante')::uuid in (select comprobante_id from public.caja_pendiente_fe where cash_movement_id is not null))
     and exists (select 1 from jsonb_array_elements(j -> 'cruce' -> 'comprobantes') e
                  where (e ->> 'id')::uuid = pg_temp.k('X') and e ->> 'pago_via' = 'grupo' and (e ->> 'pago_movimiento')::uuid = (pg_temp.mov('X')).id);
end $$;
-- 266: dos FE distintas del mismo proveedor, mismo monto y día → dos pendientes y NO salen como pago repetido
create function pg_temp.chk_266() returns boolean language plpgsql as $$
declare j jsonb; a uuid; b uuid;
begin
  perform pg_temp.fe('R1', 4, now() + interval '11 minutes', 18500);
  perform pg_temp.fe('R2', 4, now() + interval '12 minutes', 18500);
  a := (pg_temp.mov('R1')).id; b := (pg_temp.mov('R2')).id;
  j := pg_temp.como(pg_temp.k('CA'), $q$public.caja_pagos_repetidos('p272a', null)$q$);
  return a is not null and b is not null and a <> b and jsonb_typeof(j) = 'array'
     and not exists (select 1 from jsonb_array_elements(j) e where (e ->> 'mov_a')::uuid in (a, b) or (e ->> 'mov_b')::uuid in (a, b));
end $$;
-- campos: lo mismo que la app para una transferencia pendiente de proveedor, sin turno, en el local de la FE
create function pg_temp.chk_campos() returns boolean language plpgsql as $$
declare m public.cash_movements;
begin
  perform pg_temp.fe('F1', 1, now() + interval '1 minute', 45210.5, 'CRC', 1, '02', '30');
  m := pg_temp.mov('F1');
  return m.movement_type = 'egreso_operativo' and m.method = 'Transferencia' and m.caja_origen = 'Banco' and m.status = 'pendiente'
     and m.session_id is null and m.shift = '' and m.amount_crc = 45210.5 and m.amount_usd = 0 and m.currency::text = 'CRC'
     and m.location_id = 'p272a' and m.supplier_id = pg_temp.k('S1') and m.created_by = pg_temp.k('OW')
     and m.classification = 'operativa' and m.account_id = 'a7760' and m.subcategory = 'Operativo' and m.client_op_id = m.id
     and m.description like 'Servicio de prueba 272-1 · FE %' || ' · ' || public._fe_mes_texto(pg_temp.emi('F1')) || ' · vence %'
     and (m.created_at at time zone 'America/Costa_Rica')::date = (now() at time zone 'America/Costa_Rica')::date
     and exists (select 1 from public.fe_pago_grupos g where g.vigente and g.cash_movement_id = m.id and g.comprobante_id = pg_temp.k('F1')
                  and g.origen = 'fe_servicio_272');
end $$;

-- cuenta (D4): la de la marca; sin cuenta en la marca, la del «proveedor de servicios» de la 211; nunca costo de ventas
create function pg_temp.chk_cuenta() returns boolean language plpgsql as $$
begin
  perform pg_temp.fe('CT1', 1, now() + interval '24 minutes', 7100);
  perform pg_temp.fe('CT4', 4, now() + interval '24 minutes', 7400);
  return (pg_temp.mov('CT1')).account_id = 'a7760' and (pg_temp.mov('CT4')).account_id = 'repairs_and_maintenance'
     and (pg_temp.mov('CT4')).movement_type = 'egreso_operativo' and (pg_temp.pend('CT4')).account_id = 'repairs_and_maintenance'
     and pg_temp.err(pg_temp.como(pg_temp.k('OW'), format('public.proveedor_fe_pendiente_marcar(%L, true, null, %L)', pg_temp.k('S2'), 'a5200'))) = '22023';
end $$;
-- pago a mano (verificador): UN pago tapa UNA factura; solo dentro de la ventana (−3 / +15 días de la emisión); no cuenta si
-- ya está unido a otra factura; queda visible con el enlace al pago
create function pg_temp.chk_mano() returns boolean language plpgsql as $$
declare m1 uuid; m2 uuid; m3 uuid; n0 integer;
begin
  insert into public.cash_movements (created_by, movement_type, amount_crc, description, status, location_id, supplier_id, method, caja_origen)
  values (pg_temp.k('CA'), 'egreso_operativo', 15400, 'Cargado a mano 272', 'pendiente', 'p272a', pg_temp.k('S5'), 'Transferencia', 'Banco')
  returning id into m1;
  -- pago igual cargado hace 20 días (fuera de la ventana)
  insert into public.cash_movements (created_by, movement_type, amount_crc, description, status, location_id, supplier_id, method, caja_origen, created_at)
  values (pg_temp.k('CA'), 'egreso_operativo', 16600, 'Cargado a mano 272 viejo', 'pendiente', 'p272a', pg_temp.k('S5'), 'Transferencia', 'Banco', now() - interval '20 days')
  returning id into m2;
  -- pago igual pero ya unido (grupo) a otra factura
  insert into public.cash_movements (created_by, movement_type, amount_crc, description, status, location_id, supplier_id, method, caja_origen)
  values (pg_temp.k('CA'), 'egreso_operativo', 17700, 'Cargado a mano 272 unido', 'pendiente', 'p272a', pg_temp.k('S5'), 'Transferencia', 'Banco')
  returning id into m3;
  perform pg_temp.fe('OTRA', 2, now() + interval '25 minutes', 17700);
  insert into public.fe_pago_grupos (cash_movement_id, comprobante_id, location_id, confirmado_por, confirmado_rol, origen)
  values (m3, pg_temp.k('OTRA'), 'p272a', pg_temp.k('OW'), 'owner', 'exacta_264');
  n0 := pg_temp.nmov('S5');
  perform pg_temp.fe('YC1', 5, now() + interval '26 minutes', 15400);   -- tapada por m1
  perform pg_temp.fe('YC2', 5, now() + interval '27 minutes', 15400);   -- m1 ya tapa otra: genera
  perform pg_temp.fe('YC3', 5, now() + interval '28 minutes', 16600);   -- m2 fuera de la ventana: genera
  perform pg_temp.fe('YC4', 5, now() + interval '29 minutes', 17700);   -- m3 unido a otra factura: genera
  return (pg_temp.pend('YC1')).estado = 'ya_cargado' and (pg_temp.pend('YC1')).pago_mano_id = m1 and (pg_temp.pend('YC1')).cash_movement_id is null
     and (pg_temp.pend('YC2')).estado = 'generada' and (pg_temp.pend('YC3')).estado = 'generada' and (pg_temp.pend('YC4')).estado = 'generada'
     and pg_temp.nmov('S5') = n0 + 3
     and pg_temp.como(pg_temp.k('CA'), format('select count(*) from public.caja_pendiente_fe where pago_mano_id = %L', m1)) = '1'::jsonb;
end $$;
-- (dueño, ronda 2) un pago APROBADO cargado antes de la emisión no tapa la factura nueva; uno PENDIENTE sí (hasta 3 días antes)
create function pg_temp.chk_aprob() returns boolean language plpgsql as $$
begin
  insert into public.cash_movements (created_by, movement_type, amount_crc, description, status, location_id, supplier_id, method, caja_origen, created_at)
  values (pg_temp.k('CA'), 'egreso_operativo', 18800, 'Cargado a mano 272 aprobado antes', 'aprobado', 'p272a', pg_temp.k('S5'), 'Transferencia', 'Banco', now() - interval '2 days'),
         (pg_temp.k('CA'), 'egreso_operativo', 19900, 'Cargado a mano 272 pendiente antes', 'pendiente', 'p272a', pg_temp.k('S5'), 'Transferencia', 'Banco', now() - interval '2 days');
  perform pg_temp.fe('YC5', 5, now() + interval '31 minutes', 18800);
  perform pg_temp.fe('YC6', 5, now() + interval '32 minutes', 19900);
  return (pg_temp.pend('YC5')).estado = 'generada' and (pg_temp.pend('YC6')).estado = 'ya_cargado';
end $$;
-- (dueño, ronda 2) se borra el pago a mano que tapaba la factura: queda «borrado» con aviso (no se queda «ya cargado» sin pago)
create function pg_temp.chk_borrado_mano() returns boolean language plpgsql as $$
declare m uuid;
begin
  insert into public.cash_movements (created_by, movement_type, amount_crc, description, status, location_id, supplier_id, method, caja_origen)
  values (pg_temp.k('CA'), 'egreso_operativo', 21000, 'Cargado a mano 272 que se borra', 'pendiente', 'p272a', pg_temp.k('S5'), 'Transferencia', 'Banco')
  returning id into m;
  perform pg_temp.fe('YC7', 5, now() + interval '33 minutes', 21000);
  if (pg_temp.pend('YC7')).estado is distinct from 'ya_cargado' then return false; end if;
  delete from public.cash_movements where id = m;
  return (pg_temp.pend('YC7')).estado = 'borrado' and (pg_temp.pend('YC7')).pago_mano_id is null
     and (pg_temp.pend('YC7')).motivo like 'se borró en Caja el pago cargado a mano%'
     and pg_temp.como(pg_temp.k('CA'), format('select count(*) from public.caja_pendiente_fe where estado = %L and comprobante_id = %L', 'borrado', pg_temp.k('YC7'))) = '1'::jsonb;
end $$;
-- borrar el pendiente en Caja: la fila queda «borrado» (aviso) y no se vuelve a generar
create function pg_temp.chk_borrado() returns boolean language plpgsql as $$
declare n0 integer; m uuid;
begin
  perform pg_temp.fe('BO', 1, now() + interval '30 minutes', 5500);
  m := (pg_temp.mov('BO')).id; n0 := pg_temp.nmov('S1');
  delete from public.cash_movements where id = m;
  update public.fe_comprobantes set fecha_emision = fecha_emision + interval '1 second' where id = pg_temp.k('BO');
  return m is not null and (pg_temp.pend('BO')).estado = 'borrado' and (pg_temp.pend('BO')).cash_movement_id is null
     and (pg_temp.pend('BO')).motivo like 'se borró en Caja%' and pg_temp.nmov('S1') = n0 - 1;
end $$;

-- ── datos ──────────────────────────────────────────────────────────────────────────────────────────────────────────
select pg_temp.prov('S1', 1, 'Mensual'), pg_temp.prov('S2', 2, 'Mensual'), pg_temp.prov('S3', 3, null),
       pg_temp.prov('S4', 4, 'Mensual'), pg_temp.prov('S5', 5, 'Mensual'), pg_temp.prov('S6', 6, 'Mensual');
-- S4: «proveedor de servicios» de la 211 con cuenta Mantenimiento (sin cuenta en la marca)
insert into public.fe_emisor_servicio (location_id, cedula, es_servicio, pago, cuenta_pl, por, rol, vigente)
values ('p272a', pg_temp.ced(4), true, 'banco', 'mantenimiento', pg_temp.k('OW'), 'owner', true);

-- ── marca: solo el owner ───────────────────────────────────────────────────────────────────────────────────────────
select pg_temp.r('C01 owner marca S1 (con su cuenta de agua)', pg_temp.como(pg_temp.k('OW'), format('public.proveedor_fe_pendiente_marcar(%L, true, %L, %L)', pg_temp.k('S1'), 'agua', 'a7760')) ->> 'resultado' = 'marcado');
select pg_temp.r('C02 manager no marca', pg_temp.err(pg_temp.como(pg_temp.k('MA'), format('public.proveedor_fe_pendiente_marcar(%L, true)', pg_temp.k('S2')))) = '42501');
select pg_temp.r('C03 cajero no marca', pg_temp.err(pg_temp.como(pg_temp.k('CA'), format('public.proveedor_fe_pendiente_marcar(%L, true)', pg_temp.k('S2')))) = '42501');
select pg_temp.r('C04 contador no marca', pg_temp.err(pg_temp.como(pg_temp.k('CO'), format('public.proveedor_fe_pendiente_marcar(%L, true)', pg_temp.k('S2')))) = '42501');
select pg_temp.r('C05 anon no marca', pg_temp.como(null, format('public.proveedor_fe_pendiente_marcar(%L, true)', pg_temp.k('S2'))) ? 'error');
select pg_temp.r('C06 insert directo en la marca: no (ni el owner)', pg_temp.err(pg_temp.hacer(pg_temp.k('OW'), format($q$insert into public.proveedor_fe_pendiente_marca (supplier_id, activo, por, rol) values (%L, true, %L, 'owner')$q$, pg_temp.k('S2'), pg_temp.k('OW')))) = '42501');
select pg_temp.r('C07 bitácora: suppliers_bitacora con quién y rol', exists (select 1 from public.suppliers_bitacora b where b.supplier_id = pg_temp.k('S1')
  and b.columna = 'fe_genera_pendiente' and b.antes = 'no' and b.despues = 'si · a7760' and b.por = pg_temp.k('OW') and b.rol = 'owner'));
select pg_temp.r('C08 marcar otra vez = sin_cambio', pg_temp.como(pg_temp.k('OW'), format('public.proveedor_fe_pendiente_marcar(%L, true, null, %L)', pg_temp.k('S1'), 'a7760')) ->> 'resultado' = 'sin_cambio');
select pg_temp.r('C09 el cajero lee la marca; el salonero no', pg_temp.como(pg_temp.k('CA'), format('select count(*) from public.proveedor_fe_pendiente_marca where supplier_id = %L', pg_temp.k('S1'))) = '1'::jsonb
  and pg_temp.como(pg_temp.k('SA'), format('select count(*) from public.proveedor_fe_pendiente_marca where supplier_id = %L', pg_temp.k('S1'))) = '0'::jsonb);
select pg_temp.como(pg_temp.k('OW'), format('public.proveedor_fe_pendiente_marcar(%L, true)', pg_temp.k(x))) from unnest(array['S3', 'S4', 'S5', 'S6']) x;
select pg_temp.como(pg_temp.k('OW'), format('public.proveedor_fe_pendiente_marcar(%L, false)', pg_temp.k('S6')));

-- ── generación ─────────────────────────────────────────────────────────────────────────────────────────────────────
select pg_temp.r('C10 campos = transferencia pendiente de proveedor, sin turno, unida a su FE', pg_temp.chk_campos());
select pg_temp.r('C11 idempotencia (releer, llamar otra vez, upsert de la ingesta)', pg_temp.chk_idem());
select pg_temp.r('C12 proveedor sin marca: nada', pg_temp.chk_sin_marca());
select pg_temp.r('C13 moneda USD', pg_temp.chk_usd());
select pg_temp.r('C14 vencimiento (plazo · ciclo · 30 días) y descripción', pg_temp.chk_vence());
select pg_temp.r('C15 nota de crédito: no genera, la factura a revisar', pg_temp.chk_nc());
select pg_temp.r('C16 fecha de corte: nunca antes de la marca', pg_temp.chk_corte());
select pg_temp.r('C17 no duplica con el cruce exacto (264); el cruce la ve unida', pg_temp.chk_264());
select pg_temp.r('C18 dos FE iguales el mismo día: no es pago repetido (266)', pg_temp.chk_266());
-- NC que llegó ANTES que su factura
select pg_temp.fe('NC0', 1, now() + interval '13 minutes', 500, 'CRC', 1, '01', null, 'nota_credito', 'p272a', lpad('9999'::text, 20, '0'));
select pg_temp.fe('NF0', 1, now() + interval '14 minutes', 8800, 'CRC', 1, '02', '30', 'factura', 'p272a', null, 'revisar');
update public.fe_comprobantes set consecutivo = lpad('9999'::text, 20, '0') where id = pg_temp.k('NF0');
update public.fe_comprobantes set estado_parseo = 'ok', motivo = null, fecha_emision = now() + interval '14 minutes' where id = pg_temp.k('NF0');
select pg_temp.r('C19 NC llegada antes: la factura nace en revisar', (pg_temp.pend('NF0')).estado = 'revisar' and (pg_temp.mov('NF0')).description like '⚠ REVISAR:%');
-- tiquete sí; nota de débito y factura de compra no
select pg_temp.fe('TQ', 1, now() + interval '15 minutes', 3300, 'CRC', 1, '01', null, 'tiquete');
select pg_temp.fe('ND', 1, now() + interval '16 minutes', 3300, 'CRC', 1, '01', null, 'nota_debito');
select pg_temp.r('C20 tiquete genera; nota de débito no', (pg_temp.mov('TQ')).id is not null and pg_temp.pend('ND') is null);
-- multi-local: va al local de la factura; «otro local» va al destino; «otra empresa» no genera
select pg_temp.fe('LB', 1, now() + interval '17 minutes', 6100, 'CRC', 1, '02', '30', 'factura', 'p272b');
select pg_temp.fe('OL', 1, now() + interval '18 minutes', 6200, 'CRC', 1, '02', '30', 'factura', 'p272a', null, 'revisar');
insert into public.fe_clasificaciones (comprobante_id, clase, location_origen, location_destino, por, rol)
values (pg_temp.k('OL'), 'otro_local', 'p272a', 'p272b', pg_temp.k('OW'), 'owner');
update public.fe_comprobantes set estado_parseo = 'ok', motivo = null, fecha_emision = now() + interval '18 minutes' where id = pg_temp.k('OL');
select pg_temp.fe('OE', 1, now() + interval '19 minutes', 6300, 'CRC', 1, '02', '30', 'factura', 'p272a', null, 'revisar');
insert into public.fe_clasificaciones (comprobante_id, clase, location_origen, por, rol)
values (pg_temp.k('OE'), 'otra_empresa', 'p272a', pg_temp.k('OW'), 'owner');
update public.fe_comprobantes set estado_parseo = 'ok', motivo = null, fecha_emision = now() + interval '19 minutes' where id = pg_temp.k('OE');
select pg_temp.r('C21 multi-local: local de la FE, destino de «otro local», «otra empresa» no', (pg_temp.mov('LB')).location_id = 'p272b'
  and (pg_temp.mov('OL')).location_id = 'p272b' and pg_temp.pend('OE') is null);
-- ya cargado a mano: un pago igual de hoy (pendiente) → no se duplica
select pg_temp.r('C22 pago a mano: uno tapa una, ventana corta, no si ya está unido, visible', pg_temp.chk_mano());
select pg_temp.r('C22b cuenta de servicios (marca · 211), nunca costo de ventas', pg_temp.chk_cuenta());
select pg_temp.r('C22c pendiente borrado en Caja: aviso y no se regenera', pg_temp.chk_borrado());
select pg_temp.r('C22e pago aprobado anterior a la emisión no tapa; pendiente sí', pg_temp.chk_aprob());
select pg_temp.r('C22f se borra el pago a mano: la factura queda «borrado» con aviso', pg_temp.chk_borrado_mano());
select pg_temp.r('C22d anon no ejecuta las puras', not has_function_privilege('anon', 'public._fe_pendiente_vence(date,text,text)', 'execute')
  and not has_function_privilege('anon', 'public._fe_mes_texto(date)', 'execute'));
-- total cambiado al releer → revisar
update public.fe_comprobantes set total_comprobante = 46000 where id = pg_temp.k('F1');
select pg_temp.r('C23 total cambiado al releer: a revisar, el monto no cambia', (pg_temp.pend('F1')).estado = 'revisar' and (pg_temp.mov('F1')).amount_crc = 45210.5);
-- lectura no ok o sin fecha: nada (la arregla otro agente; al quedar ok genera)
select pg_temp.fe('RV', 1, now() + interval '21 minutes', 5100, 'CRC', 1, '02', '30', 'factura', 'p272a', null, 'revisar');
select pg_temp.r('C24 FE en revisar (sin fecha): nada', pg_temp.pend('RV') is null);
update public.fe_comprobantes set estado_parseo = 'ok', motivo = null, fecha_emision = now() + interval '21 minutes' where id = pg_temp.k('RV');
select pg_temp.r('C25 al releer ok genera una', (pg_temp.pend('RV')).estado = 'generada');
-- RLS de los pendientes generados
select pg_temp.r('C26 cajero A ve los de A y no los de B', pg_temp.como(pg_temp.k('CA'), 'select count(*) from public.caja_pendiente_fe where location_id = ''p272a''')::integer > 0
  and pg_temp.como(pg_temp.k('CA'), 'select count(*) from public.caja_pendiente_fe where location_id = ''p272b''') = '0'::jsonb
  and pg_temp.como(pg_temp.k('CB'), 'select count(*) from public.caja_pendiente_fe where location_id = ''p272b''')::integer > 0);
select pg_temp.r('C27 salonero y anon no leen pendientes', pg_temp.como(pg_temp.k('SA'), 'select count(*) from public.caja_pendiente_fe') = '0'::jsonb
  and pg_temp.como(null, 'select count(*) from public.caja_pendiente_fe') ? 'error');
select pg_temp.r('C28 nadie escribe directo en caja_pendiente_fe (owner)', pg_temp.err(pg_temp.hacer(pg_temp.k('OW'), format($q$update public.caja_pendiente_fe set estado = 'error' where comprobante_id = %L$q$, pg_temp.k('F1')))) = '42501');
select pg_temp.r('C29 la app no llama la interna', pg_temp.como(pg_temp.k('OW'), format('public._fe_pendiente_generar(%L)', pg_temp.k('SM'))) ? 'error');
-- pagar con el mismo botón (el cajero aprueba como hace Pendientes)
select pg_temp.r('C30 el cajero lo paga con el update de siempre', pg_temp.hacer(pg_temp.k('CA'), format($q$update public.cash_movements set status = 'aprobado' where id = %L$q$, (pg_temp.mov('TQ')).id)) = '1'::jsonb
  and (pg_temp.mov('TQ')).status = 'aprobado');
-- desmarcar: las nuevas no generan
create temp table _dm (r jsonb) on commit drop;
insert into _dm select pg_temp.como(pg_temp.k('OW'), format('public.proveedor_fe_pendiente_marcar(%L, false, %L)', pg_temp.k('S1'), 'prueba'));
select pg_temp.fe('DM', 1, now() + interval '22 minutes', 4400);
select pg_temp.r('C31 owner desmarca: bitácora y las nuevas no generan', (select r ->> 'resultado' from _dm) = 'desmarcado'
  and pg_temp.pend('DM') is null and public._fe_pendiente_generar(pg_temp.k('DM')) ->> 'resultado' = 'sin_marca'
  and (select count(*) from public.proveedor_fe_pendiente_marca where supplier_id = pg_temp.k('S1')) = 2
  and exists (select 1 from public.suppliers_bitacora b where b.supplier_id = pg_temp.k('S1') and b.columna = 'fe_genera_pendiente' and b.despues = 'no'));
-- error en la generación: la ingesta NO se frena; queda «error» y se reintenta al releer
do $e$
declare v_def text := pg_get_functiondef('public._fe_pendiente_generar(uuid)'::regprocedure); v_ok boolean;
begin
  begin
    execute replace(v_def, 'select * into c from public.fe_comprobantes k where k.id = p_comprobante;',
                    'raise exception ''falla de prueba 272''; select * into c from public.fe_comprobantes k where k.id = p_comprobante;');
    perform pg_temp.fe('ER', 3, now() + interval '23 minutes', 99, 'USD', 500, '02', '30');
    v_ok := (pg_temp.pend('ER')).estado = 'error' and (pg_temp.pend('ER')).motivo like '%falla de prueba 272%';
    execute v_def;   -- arreglada: la relectura reintenta
    update public.fe_comprobantes set fecha_emision = fecha_emision + interval '1 second' where id = pg_temp.k('ER');
    v_ok := v_ok and (pg_temp.pend('ER')).estado = 'generada' and (pg_temp.mov('ER')).amount_usd = 99;
    perform pg_temp.r('C32 un error no frena la ingesta; al releer se genera', v_ok);
  end;
end $e$;
-- cash: solo crecen las filas esperadas (las de caja_pendiente_fe + las 2 a mano de la prueba); nada viejo cambió
select pg_temp.r('C33 cash solo crece en las filas esperadas', (
  select count(*) from public.cash_movements m where not exists (select 1 from _cm0 o where o.id = m.id)
     and not exists (select 1 from public.caja_pendiente_fe p where p.cash_movement_id = m.id)
     and m.description not like 'Cargado a mano 272%') = 0
  and not exists (select 1 from _cm0 o join public.cash_movements m on m.id = o.id where md5(to_jsonb(m)::text) <> o.h)
  and not exists (select 1 from _cm0 o where not exists (select 1 from public.cash_movements m where m.id = o.id)),
  (select count(*)::text from public.caja_pendiente_fe where cash_movement_id is not null));
select pg_temp.r('C34 ningún pendiente generado tiene turno ni es efectivo', not exists (select 1 from public.caja_pendiente_fe p
  join public.cash_movements m on m.id = p.cash_movement_id where m.session_id is not null or m.method <> 'Transferencia' or m.caja_origen <> 'Banco'));

-- ── mutaciones ─────────────────────────────────────────────────────────────────────────────────────────────────────
create temp table _m272 (mut text, cae boolean) on commit drop;
create temp table _nada (cash_movement_id uuid, comprobante_id uuid, location_id text, confirmado_por uuid, confirmado_rol text, nota text, origen text) on commit drop;
create temp table _nada2 (mov_a uuid, mov_b uuid, location_id text, confirmado_por uuid, confirmado_rol text, nota text, primary key (mov_a, mov_b)) on commit drop;
create function pg_temp.mutar(p_nombre text, p_fn text, p_de text, p_a text, p_chequeo text) returns void language plpgsql as $f$
declare v_def text; v_ok boolean;
begin
  begin
    select pg_get_functiondef(p_fn::regprocedure) into v_def;
    if position(p_de in v_def) = 0 then raise exception 'ancla no encontrada'; end if;
    execute replace(v_def, p_de, p_a);
    execute 'select (' || p_chequeo || ')' into v_ok;
    raise exception '%', case when v_ok then 'MUT:se_cumple' else 'MUT:cae' end;
  exception when others then
    insert into _m272 values (p_nombre, case sqlerrm when 'MUT:cae' then true when 'MUT:se_cumple' then false end);
  end;
end $f$;
-- vuelvo a marcar S1 (lo desmarcó C31) para las mutaciones
select pg_temp.como(pg_temp.k('OW'), format('public.proveedor_fe_pendiente_marcar(%L, true, null, %L)', pg_temp.k('S1'), 'a7760'));
select pg_temp.mutar('m1 sin idempotencia', 'public._fe_pendiente_generar(uuid)', 'if found and v_prev.estado <> ''error'' then', 'if false then', 'pg_temp.chk_idem()');
select pg_temp.mutar('m2 una marca sacada cuenta', 'public._fe_pendiente_generar(uuid)', 'and m.vigente and m.activo;', 'and m.vigente;', 'pg_temp.chk_sin_marca()');
select pg_temp.mutar('m3 $ como ₡', 'public._fe_pendiente_generar(uuid)', 'v_crc := case when c.moneda = ''USD'' then 0 else c.total_comprobante end;', 'v_crc := c.total_comprobante;', 'pg_temp.chk_usd()');
select pg_temp.mutar('m4 sin plazo de la FE', 'public._fe_pendiente_vence(date,text,text)', 'then p_emision + n.d', 'then p_emision', 'pg_temp.chk_vence()');
select pg_temp.mutar('m4b sin ciclo vence el día de emisión', 'public._fe_pendiente_vence(date,text,text)', 'else p_emision + 30 end', 'else p_emision end', 'pg_temp.chk_vence()');
select pg_temp.mutar('m5 la NC no pasa a revisar', 'public._fe_pendiente_generar(uuid)', 'if c.estado_parseo = ''ok'' then', 'if false then', 'pg_temp.chk_nc()');
select pg_temp.mutar('m6 sin fecha de corte', 'public._fe_pendiente_generar(uuid)', 'if c.fecha_emision < v_marca.desde or', 'if false or', 'pg_temp.chk_corte()');
select pg_temp.mutar('m7 el manager también marca', 'public.proveedor_fe_pendiente_marcar(uuid,boolean,text,text)', 'v_rol is distinct from ''owner''', 'v_rol not in (''owner'', ''manager'')',
  $$pg_temp.err(pg_temp.como(pg_temp.k('MA'), format('public.proveedor_fe_pendiente_marcar(%L, true)', pg_temp.k('S2')))) = '42501'$$);
select pg_temp.mutar('m8 sin unir a la FE (264 la ofrecería)', 'public._fe_pendiente_generar(uuid)', 'insert into public.fe_pago_grupos (', 'insert into pg_temp._nada (', 'pg_temp.chk_264()');
select pg_temp.mutar('m9 sin «es otro pago» (266)', 'public._fe_pendiente_generar(uuid)', 'insert into public.caja_pago_repetido_ok (', 'insert into pg_temp._nada2 (', 'pg_temp.chk_266()');
select pg_temp.mutar('m11 un pago a mano tapa varias', 'public._fe_pendiente_generar(uuid)', ' or p.pago_mano_id = m.id)', ')', 'pg_temp.chk_mano()');
select pg_temp.mutar('m12 sin ventana del pago a mano', 'public._fe_pendiente_generar(uuid)', 'between v_emi - 3 and v_emi + 15', 'between v_emi - 400 and v_emi + 400', 'pg_temp.chk_mano()');
select pg_temp.mutar('m13 un pago unido a otra FE cuenta', 'public._fe_pendiente_generar(uuid)', 'and not exists (select 1 from public.fe_pago_grupos g where g.vigente and g.cash_movement_id = m.id)', '', 'pg_temp.chk_mano()');
select pg_temp.mutar('m14 como mercadería (Food Cost)', 'public._fe_pendiente_generar(uuid)', 'v_marca.por, ''egreso_operativo''', 'v_marca.por, ''egreso_mercaderia''', 'pg_temp.chk_campos()');
select pg_temp.mutar('m15 sin la cuenta de la 211', 'public._fe_pendiente_generar(uuid)', 'join public.pl_cuentas p on p.id = x.cuenta_pl', 'join public.pl_cuentas p on false', 'pg_temp.chk_cuenta()');
select pg_temp.mutar('m16 borrado sin aviso', 'public._caja_pendiente_fe_borrado()', 'new.estado := ''borrado'';', 'null;', 'pg_temp.chk_borrado()');
select pg_temp.mutar('m17 aprobado anterior tapa', 'public._fe_pendiente_generar(uuid)', 'date between v_emi and v_emi + 15 end', 'date between v_emi - 3 and v_emi + 15 end', 'pg_temp.chk_aprob()');
select pg_temp.mutar('m18 pago a mano borrado sin aviso', 'public._caja_pendiente_fe_borrado()', 'if old.pago_mano_id is not null and new.pago_mano_id is null and new.estado = ''ya_cargado'' then', 'if false then', 'pg_temp.chk_borrado_mano()');
select pg_temp.mutar('m10 con turno / efectivo', 'public._fe_pendiente_generar(uuid)', '''Transferencia'',', '''Efectivo'',', 'pg_temp.chk_campos()');

-- ── P2: 600 FE (300 de un proveedor marcado, 300 sin marca) con y sin el trigger ─────────────────────────────────────
create temp table _p2 (que text, ms numeric) on commit drop;
do $p2$
declare t0 timestamptz; i integer;
begin
  t0 := clock_timestamp();
  for i in 1..300 loop perform pg_temp.fe('P2a' || i, 2, now() + interval '30 minutes', 1000 + i); end loop;
  for i in 1..300 loop perform pg_temp.fe('P2b' || i, 4, now() + interval '30 minutes', 2000 + i); end loop;
  insert into _p2 values ('con_trigger_600', extract(epoch from clock_timestamp() - t0) * 1000);
  alter table public.fe_comprobantes disable trigger trg_fe_comprobante_genera_pendiente;
  t0 := clock_timestamp();
  for i in 1..300 loop perform pg_temp.fe('P2c' || i, 2, now() + interval '31 minutes', 3000 + i); end loop;
  for i in 1..300 loop perform pg_temp.fe('P2d' || i, 4, now() + interval '31 minutes', 4000 + i); end loop;
  insert into _p2 values ('sin_trigger_600', extract(epoch from clock_timestamp() - t0) * 1000);
  alter table public.fe_comprobantes enable trigger trg_fe_comprobante_genera_pendiente;
end $p2$;
select pg_temp.r('C35 P2: los 300 del marcado generaron 300 pendientes', (select count(*) from _k272 k join public.caja_pendiente_fe p on p.comprobante_id = k.id
  where k.k like 'P2b%' and p.estado = 'generada') = 300);

-- ── vuelta atrás (con pendientes generados: queda APAGADA y conserva datos) ───────────────────────────────────────
-- @@272R@@   (aquí va el cuerpo del rollback sin begin/commit)
select pg_temp.r('R1 rollback con actividad: sin trigger, conserva tablas', not exists (select 1 from pg_trigger where tgname = 'trg_fe_comprobante_genera_pendiente')
  and to_regclass('public.caja_pendiente_fe') is not null);

do $fin$
declare v_ok int; v_esp int; v_mal text; v_mut text; v_mut_mal int; v_p2 text;
begin
  select count(*) filter (where ok), count(*), string_agg(caso || coalesce(' [' || detalle || ']', ''), ' | ') filter (where not ok)
    into v_ok, v_esp, v_mal from _r272;
  select string_agg(mut || '=' || case when cae is null then 'ERROR' when cae then 'muerde' else 'NO muerde' end, ', '), count(*) filter (where cae is not true)
    into v_mut, v_mut_mal from _m272;
  select string_agg(que || '=' || round(ms) || 'ms', ' ') into v_p2 from _p2;
  if v_ok < v_esp or v_esp <> 41 or v_mut_mal > 0 then
    raise exception '272-FALLAN: pasaron % de % (esperados 41) · fallan: % · mutaciones: % · P2: %', v_ok, v_esp, v_mal, v_mut, v_p2;
  end if;
  raise exception '272-OK: pasaron % de % · mutaciones: % · P2: % · rollback ok', v_ok, v_esp, v_mut, v_p2;
end
$fin$;
