-- 218_pruebas · guarda ×3 del costo: la referencia ignora las compras que la corrida va a reemplazar (mig 218).
-- Transacción que termina en ROLLBACK: no deja nada. LOCAL FICTICIO 'prueba-218a', cédulas con patrón obvio
-- (3101000218NN), «Proveedor de prueba 218-N», usuario, sha y montos inventados. Necesita una base CON la 217 y SIN la 218:
-- staging (ledger 217 o más, sin la 218) o un Postgres 16 local armado con `HASTA=217 bash scripts/sql/local_armar_base.sh
-- <base>` (+ preludios con --local: R38). Se arma y se corre con scripts/sql/218_pruebas.py. Nunca contra PROD.
-- MARCADORES (los llena el .py): preludio · la migración (rota a propósito con --mutar) · la migración como texto (90–94) ·
-- la vuelta atrás como texto · los md5 esperados.
-- Esquema: el MISMO escenario corre dos veces, ANTES (cuerpos 212/209, se deshace con un savepoint; los números pasan por
-- secuencias, que no se deshacen) y DESPUÉS de la 218.
--   A · el caso del 2-dic: 4 facturas del mismo proveedor (cuesta 10 000 la caja, factor 1); se corrige la regla a factor 10.
--       Antes: 3 de las 4 quedan «a confirmar» (comparan contra la compra vieja más nueva, todavía «vigente»). Después: 0.
--   B · una compra que de verdad se aleja ×10 de la anterior (regla vigente): sigue «a confirmar» (la guarda sigue mordiendo).
--   C · la referencia es una factura que sus notas anulan en la misma corrida (anulada_nc): antes frena, después no.
--   D · la referencia es un comprobante que salió del P&L (Hacienda lo rechazó: «fuera» al final): antes frena, después no.
--   E · la referencia es un comprobante que se reclasificó a OTRO local (sigue en el P&L, pero de otro local): ídem.
-- Ronda 2 (verificador): E (multi-local), NC que no es referencia, desempates fijos, guarda md5 de inv_foto_confirmar y
-- inv_foto_confirmar de punta a punta (recibo sin FE de la Bandeja).
begin;
-- @@preludio@@
set local check_function_bodies = off;
do $esquema218$
begin
  if to_regprocedure('public._fe_notas(text,date)') is null or to_regclass('public.fe_emisor_gasto') is null then
    raise exception '218_pruebas: falta la 212 o la 217';
  end if;
  if to_regprocedure('public._inv_costo_referencia(uuid,jsonb)') is not null then
    raise exception '218_pruebas: la 218 ya está aplicada en esta base';
  end if;
end
$esquema218$;
create temp table _r218 (n serial, caso text, ok boolean, detalle text) on commit drop;
grant all on _r218 to public;
grant usage on sequence _r218_n_seq to public;
create temp table _id218 (k text primary key, id uuid) on commit drop;
grant all on _id218 to public;
-- resultados del ANTES: las secuencias no vuelven atrás con el savepoint
create temp sequence _s218_a_conf minvalue 0 start 0;
create temp sequence _s218_a_vig minvalue 0 start 0;
create temp sequence _s218_b_conf minvalue 0 start 0;
create temp sequence _s218_c_conf minvalue 0 start 0;
create temp sequence _s218_d_conf minvalue 0 start 0;
create temp sequence _s218_e_conf minvalue 0 start 0;

create temp table _c218 on commit drop as
select '00000000-0000-4000-8218-0000000000b1'::uuid as owner_id,
       '00000000-0000-4000-8218-0000000000a1'::uuid as mgr;
grant select on _c218 to public;
insert into public.locations (id, name, is_active) values ('prueba-218a', 'Local de prueba 218a', false),
  ('prueba-218b', 'Local de prueba 218b', false) on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data) select x, '{"full_name":"Ficticio 218"}'::jsonb from _c218 c, unnest(array[c.owner_id, c.mgr]) x;
update public.profiles p set role = 'owner'::public.user_role, is_active = true from _c218 c where p.id = c.owner_id;
update public.profiles p set role = 'manager'::public.user_role, is_active = true from _c218 c where p.id = c.mgr;
insert into public.profile_locations (profile_id, location_id) select mgr, 'prueba-218a' from _c218;

-- ── utilidades ─────────────────────────────────────────────────────────────────────────────────────────────────────
create function pg_temp.id(k text) returns uuid language sql as $$ select id from _id218 where _id218.k = $1 $$;
create function pg_temp.d(n integer) returns date language sql stable as $$ select (now() at time zone 'America/Costa_Rica')::date - n $$;
create function pg_temp.t() returns timestamptz language sql stable as $$ select (pg_temp.d(20) + time '00:00') at time zone 'America/Costa_Rica' $$;
create function pg_temp.tt(n integer) returns timestamptz language sql stable as
$$ select (pg_temp.d(20) + n + time '10:00') at time zone 'America/Costa_Rica' $$;
create function pg_temp.clave(n integer) returns text language sql immutable as
$$ select '506' || '031226' || '310100021800' || lpad(n::text, 20, '0') || '1' || '00000218' $$;
create function pg_temp.ced(n integer) returns text language sql immutable as $$ select '3101000218' || lpad(n::text, 2, '0') $$;
create function pg_temp.fe(k text, n integer, emisor integer, emision timestamptz, total numeric, tipo text default 'factura')
returns uuid language plpgsql as $$
declare i uuid;
begin
  insert into public.fe_comprobantes (location_id, clave, tipo, version_xml, consecutivo, fecha_emision, emisor_cedula, emisor_nombre,
                                      moneda, tipo_cambio, total_venta_neta, total_impuesto, total_comprobante,
                                      xml_path, xml_sha256, estado_parseo, fuente, recibido_en)
  values ('prueba-218a', pg_temp.clave(n), tipo, '4.4', lpad(n::text, 20, '0'), emision, pg_temp.ced(emisor),
          'Proveedor de prueba 218-' || emisor, 'CRC', 1, total, 0, total,
          'prueba-218/' || n || '.xml', md5('218-' || n) || md5('218b-' || n), 'ok', 'prueba-218', emision)
  returning id into i;
  insert into _id218 values (k, i) on conflict on constraint _id218_pkey do update set id = excluded.id;
  return i;
end $$;
-- una línea «CAJA» (la llave de la 208 sale del código y la unidad)
create function pg_temp.lin(k text, cant numeric, sub numeric) returns void language sql as $$
  insert into public.fe_lineas (comprobante_id, numero_linea, cabys, codigo_comercial, detalle, cantidad, unidad, unidad_comercial,
                                precio_unitario, monto_total, subtotal, impuesto_neto, total_linea)
  values (pg_temp.id(k), 1, '2300000000000', 'CAJA', 'Renglón de prueba 218', cant, 'Unid', null, sub / cant, sub, sub, 0, sub)
$$;
create function pg_temp.prod(k text) returns uuid language plpgsql as $$
declare i uuid;
begin
  insert into public.inv_productos (location_id, nombre, unidad, area, categoria, cuenta_pl, creado_por, creado_rol)
  select 'prueba-218a', 'Producto de prueba 218 ' || k, 'ud', 'cocina', 'alimentos', 'alimentos', c.owner_id, 'owner' from _c218 c
  returning id into i;
  insert into _id218 values (k, i) on conflict on constraint _id218_pkey do update set id = excluded.id;
  return i;
end $$;
create function pg_temp.regla(emisor integer, prod text, factor numeric) returns void language sql as $$
  insert into public.inv_linea_producto (location_id, proveedor, llave, codigo_comercial, cabys, detalle_norm, unidad, producto_id,
                                         factor, creado_por, creado_rol)
  select 'prueba-218a', pg_temp.ced(emisor), public._inv_llave('CAJA', '2300000000000', 'x', 'unid'), 'CAJA', '2300000000000', null,
         'unid', pg_temp.id(prod), factor, c.owner_id, 'owner' from _c218 c
$$;
create function pg_temp.ver(u uuid, q text) returns text language plpgsql as $$
declare r text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin execute q into r; exception when others then r := 'ERR ' || sqlstate || ' ' || sqlerrm; end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return r;
end $$;
create function pg_temp.anon(q text) returns text language plpgsql as $$
declare r text;
begin
  perform set_config('request.jwt.claims', '', true);
  set local role anon;
  begin execute q into r; exception when others then r := 'ERR ' || sqlstate; end;
  reset role;
  return r;
end $$;
create function pg_temp.sync() returns text language sql as
$$ select pg_temp.ver((select owner_id from _c218), 'select public.inv_compras_sincronizar(''prueba-218a'')::text') $$;
-- estado de las compras de un comprobante: «estado:motivo» (motivo recortado)
create function pg_temp.est(k text) returns text language sql as
$$ select coalesce(string_agg(m.estado || ':' || coalesce(split_part(m.motivo_estado, ':', 1), '-'), ',' order by m.creado_en, m.idem_key), '')
     from public.inv_movimientos m where m.fe_comprobante_id = pg_temp.id(k) $$;
create function pg_temp.nconf(prod text) returns bigint language sql as
$$ select count(*) from public.inv_movimientos m where m.producto_id = pg_temp.id(prod) and m.estado = 'a_confirmar' $$;
-- la consulta de referencia de la 212/209, tal cual (para comparar)
create function pg_temp.ref_vieja(p uuid) returns numeric language sql as
$$ select m.costo_crc from public.inv_movimientos m where m.producto_id = p and m.tipo = 'compra' and m.estado = 'vigente'
    order by m.fecha desc, m.creado_en desc, m.id desc limit 1 $$;
-- recepción de la Bandeja «procesado» enlazada a un pago de un proveedor que NO emite FE (recibo sin FE), con un ítem
create function pg_temp.recibo(k text, n integer, total numeric) returns uuid language plpgsql as $$
declare v_mov uuid; i uuid;
begin
  insert into public.cash_movements (created_by, movement_type, amount_crc, description, status, location_id, supplier_id)
  select c.owner_id, 'egreso_mercaderia', total, 'Prueba 218 ' || k, 'pendiente', 'prueba-218a', pg_temp.id('sup') from _c218 c
  returning id into v_mov;
  insert into public.documents (image_path, sha256, tipo, raw_json, estado, linked_movement_id, created_at)
  values ('prueba-218/' || n || '.jpg', md5('foto-218-' || n), 'factura',
          jsonb_build_object('tipo', 'factura', 'proveedor', 'Proveedor de prueba 218 foto', 'moneda', 'CRC', 'total', total,
                             'items', jsonb_build_array(jsonb_build_object('descripcion', 'Insumo de foto 218', 'cantidad', 1,
                                                                           'precio_unitario', total, 'total', total))),
          'procesado', v_mov, now() - interval '2 days')
  returning id into i;
  insert into _id218 values (k, i) on conflict on constraint _id218_pkey do update set id = excluded.id;
  return i;
end $$;
create function pg_temp.foto_confirmar(doc text, prod text, costo numeric) returns text language sql as
$$ select pg_temp.ver((select owner_id from _c218), format('select public.inv_foto_confirmar(%L, 0, 0, ''producto'', %L, 1, 1, %s, null, null)::text',
                                                            pg_temp.id(doc), pg_temp.id(prod), costo)) $$;
-- compra vigente de foto puesta a mano (sin documento) con fecha, creado_en e id fijos: para los desempates
create function pg_temp.mfoto(prod text, k text, costo numeric, fecha date, creado timestamptz, id uuid default gen_random_uuid(),
                              tipo text default 'compra') returns void language sql as $$
  insert into public.inv_movimientos (id, location_id, tipo, producto_id, cantidad, costo_unitario, moneda, tipo_cambio, fecha, proveedor,
                                      origen, origen_linea, idem_key, factor_usado, cantidad_original, estado, creado_en)
  values (id, 'prueba-218a', tipo, pg_temp.id(prod), case when tipo = 'nc' then -1 else 1 end, costo, 'CRC', 1, fecha, pg_temp.ced(9),
          'foto', 'foto:prueba-218:' || k, 'foto:prueba-218:' || k, 1, 1, 'vigente', creado)
$$;
create function pg_temp.js(t text) returns jsonb language sql immutable as $$ select case when t like '{%' then t::jsonb end $$;
create function pg_temp.ok(caso text, cond boolean, detalle text default null) returns void language sql as
$$ insert into _r218 (caso, ok, detalle) values (caso, coalesce(cond, false), detalle) $$;

-- ── el escenario (el mismo antes y después) ─────────────────────────────────────────────────────────────────────────
create function pg_temp.escenario() returns void language plpgsql as $$
declare v_r text;
begin
  update public.fe_ajustes set corte_historico = pg_temp.t();
  -- A · 4 facturas, 1 caja de 10 000 cada una, regla factor 1 → 4 compras de 10 000 (vigente)
  perform pg_temp.prod('pa');
  perform pg_temp.regla(1, 'pa', 1);
  for i in 1..4 loop
    perform pg_temp.fe('fa' || i, i, 1, pg_temp.tt(i), 10000);
    perform pg_temp.lin('fa' || i, 1, 10000);
  end loop;
  -- B · 3 compras de 1000 y una cuarta de 10 000 (×10 de verdad)
  perform pg_temp.prod('pb');
  perform pg_temp.regla(2, 'pb', 1);
  for i in 1..4 loop
    perform pg_temp.fe('fb' || i, 10 + i, 2, pg_temp.tt(i), case when i = 4 then 10000 else 1000 end);
    perform pg_temp.lin('fb' || i, 1, case when i = 4 then 10000 else 1000 end);
  end loop;
  -- C · primero solo la factura nueva de 10 000 (queda vigente: no hay referencia)
  perform pg_temp.prod('pc');
  perform pg_temp.regla(3, 'pc', 1);
  perform pg_temp.fe('fc2', 22, 3, pg_temp.tt(5), 10000);
  perform pg_temp.lin('fc2', 1, 10000);
  -- D · primero solo el comprobante nuevo de 10 000
  perform pg_temp.prod('pd');
  perform pg_temp.regla(4, 'pd', 1);
  perform pg_temp.fe('fd2', 32, 4, pg_temp.tt(5), 10000);
  perform pg_temp.lin('fd2', 1, 10000);
  -- E · primero solo el comprobante nuevo de 10 000 (local a)
  perform pg_temp.prod('pg');
  perform pg_temp.regla(8, 'pg', 1);
  perform pg_temp.fe('fg2', 52, 8, pg_temp.tt(5), 10000);
  perform pg_temp.lin('fg2', 1, 10000);
  v_r := pg_temp.sync();
  if v_r not like '{%' then raise exception 'escenario: primera sincronización: %', v_r; end if;

  -- A · el dueño corrige la regla: la caja trae 10 unidades (factor 10 → 1000 c/u)
  v_r := pg_temp.ver((select owner_id from _c218),
           format('select public.inv_linea_resolver(%L, %L, %L, %L, %L, %L, %L, %L, %s, null)::text', 'prueba-218a', pg_temp.ced(1),
                  'CAJA', '2300000000000', 'Renglón de prueba 218', 'Unid', 'producto', pg_temp.id('pa'), 10));
  if v_r not like '{%' then raise exception 'escenario: resolver A: %', v_r; end if;
  -- C · llega una factura MÁS VIEJA de 1000 y la nota que anula del todo a la de 10 000 (código 01, mismo total)
  perform pg_temp.fe('fc1', 21, 3, pg_temp.tt(1), 1000);
  perform pg_temp.lin('fc1', 1, 1000);
  perform pg_temp.fe('nc2', 23, 3, pg_temp.tt(6), 10000, 'nota_credito');
  perform pg_temp.lin('nc2', 1, 10000);
  update public.fe_comprobantes set ref_tipo_doc = '01', ref_clave = pg_temp.clave(22), ref_codigo = '01' where id = pg_temp.id('nc2');
  insert into public.fe_referencias (comprobante_id, orden, tipo_doc, codigo, numero) values (pg_temp.id('nc2'), 1, '01', '01', pg_temp.clave(22));
  -- D · Hacienda rechaza el de 10 000 y llega uno MÁS VIEJO de 1000
  insert into public.fe_respuestas (clave, mensaje, fuente, huella) values (pg_temp.clave(32), 'rechazado', 'prueba-218', md5('r218') || md5('r218b'));
  perform pg_temp.fe('fd1', 31, 4, pg_temp.tt(1), 1000);
  perform pg_temp.lin('fd1', 1, 1000);
  -- E · el de 10 000 se reclasifica al local b (sigue en el P&L, de OTRO local) y llega uno MÁS VIEJO de 1000 al local a
  insert into public.fe_clasificaciones (comprobante_id, clase, location_origen, location_destino, nota, por, rol)
  select pg_temp.id('fg2'), 'otro_local', 'prueba-218a', 'prueba-218b', 'Prueba 218', c.owner_id, 'owner' from _c218 c;
  perform pg_temp.fe('fg1', 51, 8, pg_temp.tt(1), 1000);
  perform pg_temp.lin('fg1', 1, 1000);
  v_r := pg_temp.sync();
  if v_r not like '{%' then raise exception 'escenario: segunda sincronización: %', v_r; end if;
end $$;
grant execute on all functions in schema pg_temp to public;

-- ── ANTES (cuerpos 212 / 209): se corre, se guardan los números y se deshace ──────────────────────────────────────
savepoint antes218;
select pg_temp.escenario();
select setval('_s218_a_conf', pg_temp.nconf('pa'), true), setval('_s218_b_conf', pg_temp.nconf('pb'), true),
       setval('_s218_c_conf', pg_temp.nconf('pc'), true), setval('_s218_d_conf', pg_temp.nconf('pd'), true),
       setval('_s218_e_conf', pg_temp.nconf('pg'), true),
       setval('_s218_a_vig', (select count(*) from public.inv_movimientos m where m.producto_id = pg_temp.id('pa') and m.estado = 'vigente'), true);
rollback to savepoint antes218;
select pg_temp.ok('00 antes de la 218 el escenario reproduce el 2-dic: A 3 de 4 frenadas, C, D y E frenadas, B frenada',
       currval('_s218_a_conf') = 3 and currval('_s218_c_conf') = 1 and currval('_s218_d_conf') = 1 and currval('_s218_b_conf') = 1
       and currval('_s218_e_conf') = 1,
       format('A %s · B %s · C %s · D %s · E %s', currval('_s218_a_conf'), currval('_s218_b_conf'), currval('_s218_c_conf'),
              currval('_s218_d_conf'), currval('_s218_e_conf')));

-- ── la 218 ─────────────────────────────────────────────────────────────────────────────────────────────────────────
-- @@218@@

-- ── DESPUÉS ────────────────────────────────────────────────────────────────────────────────────────────────────────
select pg_temp.escenario();
select pg_temp.ok('1a A: corregir la regla ya no frena ninguna de las 4 compras (las 4 vigentes a 1000)',
       pg_temp.nconf('pa') = 0
       and (select count(*) from public.inv_movimientos m where m.producto_id = pg_temp.id('pa') and m.estado = 'vigente' and m.costo_crc = 1000) = 4,
       format('a confirmar %s', pg_temp.nconf('pa')));
select pg_temp.ok('1b A: las 4 compras viejas quedan «reemplazado» (regla_nueva), como antes',
       (select count(*) from public.inv_movimientos m where m.producto_id = pg_temp.id('pa') and m.estado = 'reemplazado'
           and m.motivo_estado = 'regla_nueva' and m.costo_crc = 10000) = 4);
select pg_temp.ok('2 B: una compra que de verdad se aleja ×10 de la anterior sigue «a confirmar» (la guarda muerde)',
       pg_temp.nconf('pb') = 1 and pg_temp.est('fb4') = 'a_confirmar:factor', pg_temp.est('fb4'));
select pg_temp.ok('3 C: la factura anulada por su nota no es referencia: la vieja de 1000 entra vigente; la anulada sale (anulada_nc)',
       pg_temp.est('fc1') = 'vigente:-' and pg_temp.est('fc2') = 'reemplazado:anulada_nc', pg_temp.est('fc1') || ' / ' || pg_temp.est('fc2'));
select pg_temp.ok('4 D: el comprobante rechazado no es referencia: el de 1000 entra vigente; el rechazado sale («fuera»)',
       pg_temp.est('fd1') = 'vigente:-' and pg_temp.est('fd2') = 'reemplazado:fuera', pg_temp.est('fd1') || ' / ' || pg_temp.est('fd2'));

select pg_temp.ok('4b E: el comprobante reclasificado a OTRO local no es referencia: el de 1000 entra vigente; el otro sale («fuera»)',
       pg_temp.est('fg1') = 'vigente:-' and pg_temp.est('fg2') = 'reemplazado:fuera', pg_temp.est('fg1') || ' / ' || pg_temp.est('fg2'));

-- 5 · la función de referencia, directo
do $c5$
declare v_p uuid := pg_temp.prod('pe'); v_f uuid := pg_temp.prod('pf'); v_vieja numeric; v_nueva numeric;
begin
  perform pg_temp.regla(5, 'pe', 1);
  perform pg_temp.fe('fe1', 41, 5, pg_temp.tt(2), 2000);
  perform pg_temp.lin('fe1', 1, 2000);
  perform pg_temp.sync();
  perform pg_temp.ok('5a la compra de FE con regla vigente es referencia (= consulta de siempre)',
          public._inv_costo_referencia(v_p) = 2000 and pg_temp.ref_vieja(v_p) = 2000);
  perform pg_temp.ok('5b con la factura en «anuladas» (p_anul) no es referencia',
          public._inv_costo_referencia(v_p, jsonb_build_object(pg_temp.id('fe1')::text, 'x')) is null);
  -- la regla se da de baja SIN sincronizar (lo que ve la corrida a mitad de camino)
  update public.inv_linea_producto set vigente = false, reemplazado_en = now() where location_id = 'prueba-218a' and proveedor = pg_temp.ced(5) and vigente;
  v_vieja := pg_temp.ref_vieja(v_p);
  v_nueva := public._inv_costo_referencia(v_p);
  perform pg_temp.ok('5c con la regla dada de baja la compra ya no es referencia (la consulta vieja la seguía tomando)',
          v_nueva is null and v_vieja = 2000, format('vieja %s · nueva %s', v_vieja, v_nueva));
  -- una compra de foto cuenta siempre (no tiene regla de FE ni comprobante)
  insert into public.inv_movimientos (location_id, tipo, producto_id, cantidad, costo_unitario, moneda, tipo_cambio, fecha, proveedor,
                                      origen, origen_linea, idem_key, factor_usado, cantidad_original, estado)
  values ('prueba-218a', 'compra', v_f, 1, 500, 'CRC', 1, pg_temp.d(3), pg_temp.ced(6), 'foto', 'foto:prueba-218:0:0', 'foto:prueba-218:0:0',
          1, 1, 'vigente');
  perform pg_temp.ok('5d una compra de foto vigente es referencia (no cambia)', public._inv_costo_referencia(v_f) = 500);
  -- una NC vigente MÁS NUEVA del mismo artículo no es referencia (solo compras)
  perform pg_temp.mfoto('pf', 'nc1', 9999, pg_temp.d(1), now(), tipo => 'nc');
  perform pg_temp.ok('5e una NC vigente más nueva no es referencia (solo tipo compra)', public._inv_costo_referencia(v_f) = 500,
          public._inv_costo_referencia(v_f)::text);
  -- desempates: misma fecha → la de creado_en más nuevo; misma fecha y creado_en → el id mayor
  perform pg_temp.prod('pt');
  perform pg_temp.mfoto('pt', 't1', 700, pg_temp.d(3), now() - interval '1 hour');
  perform pg_temp.mfoto('pt', 't2', 800, pg_temp.d(3), now() - interval '2 hours');
  perform pg_temp.mfoto('pt', 't0', 900, pg_temp.d(4), now());
  perform pg_temp.ok('5f empate de fecha: gana el creado_en más nuevo (no la fecha más vieja ni el creado más viejo)',
          public._inv_costo_referencia(pg_temp.id('pt')) = 700 and pg_temp.ref_vieja(pg_temp.id('pt')) = 700,
          public._inv_costo_referencia(pg_temp.id('pt'))::text);
  perform pg_temp.prod('pu');
  perform pg_temp.mfoto('pu', 'u1', 300, pg_temp.d(3), timestamptz '2026-01-01 10:00-06', '00000000-0000-4000-8218-0000000000f1');
  perform pg_temp.mfoto('pu', 'u2', 400, pg_temp.d(3), timestamptz '2026-01-01 10:00-06', '00000000-0000-4000-8218-0000000000f2');
  perform pg_temp.ok('5g empate de fecha y creado_en: gana el id mayor (= consulta de siempre)',
          public._inv_costo_referencia(pg_temp.id('pu')) = 400 and pg_temp.ref_vieja(pg_temp.id('pu')) = 400,
          public._inv_costo_referencia(pg_temp.id('pu'))::text);
end
$c5$;
select pg_temp.ok('6 en régimen (después de sincronizar) la referencia nueva = la vieja en todos los artículos del local (salvo 5c)',
       not exists (select 1 from public.inv_productos p where p.location_id = 'prueba-218a' and p.id <> pg_temp.id('pe')
                    and public._inv_costo_referencia(p.id) is distinct from pg_temp.ref_vieja(p.id)),
       (select string_agg(p.nombre || ' ' || coalesce(public._inv_costo_referencia(p.id)::text, '∅') || '≠' || coalesce(pg_temp.ref_vieja(p.id)::text, '∅'), '; ')
          from public.inv_productos p where p.location_id = 'prueba-218a' and p.id <> pg_temp.id('pe')
           and public._inv_costo_referencia(p.id) is distinct from pg_temp.ref_vieja(p.id)));
select pg_temp.ok('7 _inv_costo_referencia: ni authenticated (manager) ni anon la ejecutan',
       pg_temp.ver((select mgr from _c218), format('select public._inv_costo_referencia(%L)::text', pg_temp.id('pa'))) like 'ERR 42501%'
       and pg_temp.anon(format('select public._inv_costo_referencia(%L)::text', pg_temp.id('pa'))) = 'ERR 42501');
-- 8b/8c · inv_foto_confirmar de punta a punta (recibo sin FE de la Bandeja)
insert into public.suppliers (name) values ('Proveedor de prueba 218 foto');
insert into _id218 select 'sup', s.id from public.suppliers s where s.name = 'Proveedor de prueba 218 foto';
insert into public.proveedor_compras_config (supplier_id, location_id, emite_fe) select pg_temp.id('sup'), 'prueba-218a', false;
do $c8$
declare v_r text;
begin
  -- ph: una compra de FE de 10 000 cuya regla se dio de baja sin sincronizar (referencia vieja)
  perform pg_temp.prod('ph');
  perform pg_temp.regla(7, 'ph', 1);
  perform pg_temp.fe('fh1', 71, 7, pg_temp.tt(3), 10000);
  perform pg_temp.lin('fh1', 1, 10000);
  perform pg_temp.sync();
  update public.inv_linea_producto set vigente = false, reemplazado_en = now() where location_id = 'prueba-218a' and proveedor = pg_temp.ced(7) and vigente;
  perform pg_temp.recibo('dh1', 801, 1000);
  v_r := pg_temp.foto_confirmar('dh1', 'ph', 1000);
  perform pg_temp.ok('8b foto de punta a punta: la compra de 1000 entra vigente (la de 10 000 con la regla dada de baja no es referencia)',
          pg_temp.js(v_r) ->> 'estado' = 'vigente', v_r);
  -- pb: la última compra que cuenta es de 1000 (regla vigente): una foto de 20 000 sigue frenada
  perform pg_temp.recibo('dh2', 802, 20000);
  v_r := pg_temp.foto_confirmar('dh2', 'pb', 20000);
  perform pg_temp.ok('8c foto de punta a punta: una compra que de verdad se aleja ×20 queda «a confirmar»',
          pg_temp.js(v_r) ->> 'estado' = 'a_confirmar', v_r);
end
$c8$;
select pg_temp.ok('8 los cuerpos nuevos: sincronizar y foto llaman a la referencia nueva y no traen la consulta vieja',
       (select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc where oid = 'public.inv_compras_sincronizar(text)'::regprocedure) = '@@md5_sync@@'
       and (select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc
             where oid = 'public.inv_foto_confirmar(uuid,integer,integer,text,uuid,numeric,numeric,numeric,text,numeric)'::regprocedure) = '@@md5_foto@@'
       and (select count(*) from pg_proc where proname in ('inv_compras_sincronizar', 'inv_foto_confirmar')
             and prosrc like '%_inv_costo_referencia(%' and prosrc not like '%select m.costo_crc into v_ult%') = 2);

-- ── 90–94 · guarda, vuelta atrás y reaplicar ───────────────────────────────────────────────────────────────────────
do $g90$
begin
  begin
    execute @@218_texto@@;
    insert into _r218 (caso, ok, detalle) values ('90 la guarda frena una segunda corrida', false, 'corrió igual');
  exception when others then
    insert into _r218 (caso, ok, detalle) values ('90 la guarda frena una segunda corrida', sqlerrm like '218: public._inv_costo_referencia ya existe%', sqlerrm);
  end;
end
$g90$;
do $g91$
begin
  execute @@218_rollback_texto@@;
  insert into _r218 (caso, ok, detalle) values ('91 la vuelta atrás deja los cuerpos de la 212 y la 209 y saca la función nueva',
    (select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc where oid = 'public.inv_compras_sincronizar(text)'::regprocedure) = '4a3afc496874782d19c5d8d9b095d0be'
    and (select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc
          where oid = 'public.inv_foto_confirmar(uuid,integer,integer,text,uuid,numeric,numeric,numeric,text,numeric)'::regprocedure) = 'ed8ecefa53818cf39125ba87694443d2'
    and to_regprocedure('public._inv_costo_referencia(uuid,jsonb)') is null, null);
exception when others then
  insert into _r218 (caso, ok, detalle) values ('91 la vuelta atrás deja los cuerpos de la 212 y la 209 y saca la función nueva', false, sqlerrm);
end
$g91$;
do $g92$
begin
  begin
    execute @@218_rollback_texto@@;
    insert into _r218 (caso, ok, detalle) values ('92 la vuelta atrás frena si la 218 no está', false, 'corrió igual');
  exception when others then
    insert into _r218 (caso, ok, detalle) values ('92 la vuelta atrás frena si la 218 no está', sqlerrm like '218_rollback: la 218 no está%', sqlerrm);
  end;
end
$g92$;
do $g93$
begin
  begin
    execute replace(pg_get_functiondef('public.inv_compras_sincronizar(text)'::regprocedure), 'v_anu  int := 0;', 'v_anu  int := 0; -- otra versión');
    execute @@218_texto@@;
    insert into _r218 (caso, ok, detalle) values ('93 la guarda md5 frena si el cuerpo vivo es otra versión', false, 'corrió igual');
  exception when others then
    insert into _r218 (caso, ok, detalle) values ('93 la guarda md5 frena si el cuerpo vivo es otra versión',
                                                  sqlerrm like '218: public.inv_compras_sincronizar no es la de la 212%', sqlerrm);
  end;
end
$g93$;
do $g93b$
begin
  begin
    -- (acá la 218 ya no está: la sacó el 91; el 93 se deshizo solo)
    execute replace(pg_get_functiondef('public.inv_foto_confirmar(uuid,integer,integer,text,uuid,numeric,numeric,numeric,text,numeric)'::regprocedure),
                    'v_prov text;', 'v_prov text; -- otra versión');
    execute @@218_texto@@;
    insert into _r218 (caso, ok, detalle) values ('93b la guarda md5 frena si inv_foto_confirmar viva es otra versión', false, 'corrió igual');
  exception when others then
    insert into _r218 (caso, ok, detalle) values ('93b la guarda md5 frena si inv_foto_confirmar viva es otra versión',
                                                  sqlerrm like '218: public.inv_foto_confirmar no es la de la 209%', sqlerrm);
  end;
end
$g93b$;
do $g94$
begin
  execute @@218_texto@@;
  insert into _r218 (caso, ok, detalle) values ('94 reaplicar después de la vuelta atrás deja los cuerpos de la 218',
    (select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc where oid = 'public.inv_compras_sincronizar(text)'::regprocedure) = '@@md5_sync@@'
    and to_regprocedure('public._inv_costo_referencia(uuid,jsonb)') is not null, null);
exception when others then
  insert into _r218 (caso, ok, detalle) values ('94 reaplicar después de la vuelta atrás deja los cuerpos de la 218', false, sqlerrm);
end
$g94$;

do $g95$
begin
  begin
    execute replace(pg_get_functiondef('public.inv_compras_sincronizar(text)'::regprocedure), 'v_anu  int := 0;', 'v_anu  int := 0; -- otra versión');
    execute @@218_rollback_texto@@;
    insert into _r218 (caso, ok, detalle) values ('95 la vuelta atrás frena si un cuerpo vivo ya no es el de la 218', false, 'corrió igual');
  exception when others then
    insert into _r218 (caso, ok, detalle) values ('95 la vuelta atrás frena si un cuerpo vivo ya no es el de la 218',
                                                  sqlerrm like '218_rollback: los cuerpos vivos no son los de la 218%', sqlerrm);
  end;
end
$g95$;

select n, case when ok then 'ok  ' else 'FALLA' end as r, caso, case when not ok then left(detalle, 600) end as detalle from _r218 order by n;
select 'RESUMEN ' || count(*) filter (where ok) || '/' || count(*) || case when bool_and(ok) then ' TODO OK' else ' HAY FALLAS' end from _r218;
rollback;
