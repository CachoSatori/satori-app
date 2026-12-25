-- 226_pruebas · cruce «exacta» con guarda de emisor y moneda, método guardado, gemelas y 318 (mig 226). Transacción que
-- termina en ROLLBACK: no deja nada.
-- LOCALES FICTICIOS 'prueba-226a' y 'prueba-226b', cédulas con patrón obvio (3101000226NN), «Proveedor de prueba 226-N»,
-- usuarios, sha y montos inventados. Necesita una base CON la 224 y SIN la 226 (staging o un Postgres 16 local armado con
-- `HASTA=224 bash scripts/sql/local_armar_base.sh <base>` + preludios con --local: R38).
-- Se arma y se corre con scripts/sql/226_pruebas.py (--armar [--local] | --psql "<conexión>" [--local] [--mutar todas | X]).
-- Nunca contra PROD. MARCADORES (los llena el .py): preludio · la 226 (rota a propósito con --mutar) · la 226 y su vuelta
-- atrás como texto · el md5 de los cuerpos de la 226 armada.
-- Corte RELATIVO a hoy (T = hace 40 días, 00:00 CR), moviendo fe_ajustes (como la 209 a la 216).
-- Casos: C contrato de igualdad · 1 toque sobre la exacta guarda «exacta» · 2 emisor (I10) · 3 moneda (I10) · 4 esperado
-- con _fe_notas · 5 gemelas (D-G21-1) · 6 318 (D-G21-3, I3) · P permisos · I5 nada escribe cash_movements · 90–93 guarda
-- y vuelta atrás.
begin;
-- @@preludio@@
set local check_function_bodies = off;
do $esquema226$
begin
  if to_regprocedure('public._fe_notas(text,date)') is null or to_regprocedure('public._inv_costo_referencia(uuid,jsonb)') is null then
    raise exception '226_pruebas: falta la 212 o la 218';
  end if;
  if to_regprocedure('public._fe_cruce_aplicar(uuid,text,uuid,integer,text,text)') is not null then
    raise exception '226_pruebas: la 226 ya está aplicada';
  end if;
end
$esquema226$;
create temp table _r226 (n serial, caso text, ok boolean, detalle text) on commit drop;
grant all on _r226 to public;
grant usage on sequence _r226_n_seq to public;
create temp table _j226 (k text primary key, v jsonb) on commit drop;
grant all on _j226 to public;
create temp table _id226 (k text primary key, id uuid) on commit drop;
grant all on _id226 to public;
create temp table _t226 (k text primary key, v text) on commit drop;   -- respuestas de las funciones (texto o «ERR …»)
grant all on _t226 to public;

create temp table _c226 on commit drop as
select '00000000-0000-4000-8226-0000000000b1'::uuid as owner_id,
       '00000000-0000-4000-8226-0000000000a1'::uuid as mgr,      -- manager del local a
       '00000000-0000-4000-8226-0000000000a3'::uuid as mgrb,     -- manager del local b
       '00000000-0000-4000-8226-0000000000e2'::uuid as cajero;   -- cajero del local a
grant select on _c226 to public;
insert into public.locations (id, name, is_active) values ('prueba-226a', 'Local de prueba 226a', false),
  ('prueba-226b', 'Local de prueba 226b', false) on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data)
select x, '{"full_name":"Ficticio 226"}'::jsonb from _c226 c, unnest(array[c.owner_id, c.mgr, c.mgrb, c.cajero]) x;
update public.profiles p set role = r.rol::public.user_role, is_active = true
  from _c226 c, (values (1, 'owner'), (2, 'manager'), (3, 'manager'), (4, 'cajero')) r(i, rol)
 where p.id = (array[c.owner_id, c.mgr, c.mgrb, c.cajero])[r.i];
insert into public.profile_locations (profile_id, location_id) select mgr, 'prueba-226a' from _c226;
insert into public.profile_locations (profile_id, location_id) select mgrb, 'prueba-226b' from _c226;
insert into public.profile_locations (profile_id, location_id) select cajero, 'prueba-226a' from _c226;

-- ── utilidades ─────────────────────────────────────────────────────────────────────────────────────────────────────
create function pg_temp.id(k text) returns uuid language sql as $$ select id from _id226 where _id226.k = $1 $$;
create function pg_temp.d(n integer) returns date language sql stable as $$ select (now() at time zone 'America/Costa_Rica')::date - n $$;
create function pg_temp.t() returns timestamptz language sql stable as $$ select (pg_temp.d(40) + time '00:00') at time zone 'America/Costa_Rica' $$;
create function pg_temp.tt(n integer) returns timestamptz language sql stable as
$$ select (pg_temp.d(40) + n + time '10:00') at time zone 'America/Costa_Rica' $$;
create function pg_temp.clave(n integer) returns text language sql immutable as
$$ select '506' || '011226' || '310100022600' || lpad(n::text, 20, '0') || '1' || lpad(((n * 7919 + 13) % 100000000)::text, 8, '0') $$;
create function pg_temp.ced(n integer) returns text language sql immutable as $$ select '3101000226' || lpad(n::text, 2, '0') $$;
-- comprobante leído «ok» con UNA línea (código, cantidad)
create function pg_temp.fe(k text, n integer, emisor integer, emision timestamptz, total numeric, codigo text default 'CAJA',
                           cant numeric default 1, loc text default 'prueba-226a', tipo text default 'factura',
                           moneda text default 'CRC') returns uuid language plpgsql as $$
declare i uuid;
begin
  insert into public.fe_comprobantes (location_id, clave, tipo, version_xml, consecutivo, fecha_emision, emisor_cedula, emisor_nombre,
                                      moneda, tipo_cambio, total_venta_neta, total_impuesto, total_comprobante, xml_path, xml_sha256,
                                      estado_parseo, fuente, recibido_en)
  values (loc, pg_temp.clave(n), tipo, '4.4', lpad(n::text, 20, '0'), emision, pg_temp.ced(emisor), 'Proveedor de prueba 226-' || emisor,
          moneda, case when moneda = 'CRC' then 1 else 500 end, total, 0, total, 'prueba-226/' || n || '.xml',
          md5('226-' || n) || md5('226b-' || n), 'ok', 'prueba-226', emision)
  returning id into i;
  insert into public.fe_lineas (comprobante_id, numero_linea, cabys, codigo_comercial, detalle, cantidad, unidad, unidad_comercial,
                                precio_unitario, monto_total, subtotal, impuesto_neto, total_linea)
  values (i, 1, '2300000000000', codigo, 'Renglón de prueba 226', cant, 'Unid', null, total / cant, total, total, 0, total);
  insert into _id226 values (k, i);
  return i;
end $$;
-- recepción de la Bandeja: pago PENDIENTE en Caja + foto con cédula (o sin), total y moneda
create function pg_temp.foto(k text, emisor integer, total numeric, cuando timestamptz, loc text default 'prueba-226a',
                             moneda text default 'CRC', sup uuid default null) returns uuid language plpgsql as $$
declare m uuid; d uuid;
begin
  insert into public.cash_movements (created_by, movement_type, amount_crc, description, status, location_id, created_at, supplier_id)
  select c.owner_id, 'egreso_mercaderia', total, 'Prueba 226 ' || k, 'pendiente', loc, cuando, sup from _c226 c returning id into m;
  insert into public.documents (image_path, sha256, clave_fe, tipo, raw_json, estado, linked_movement_id, created_at)
  values ('prueba-226/' || k || '.jpg', md5('foto-226-' || k), null, 'factura',
          jsonb_build_object('tipo', 'factura', 'proveedor_cedula', case when emisor is not null then pg_temp.ced(emisor) end,
                             'moneda', moneda, 'total', total),
          'procesado', m, cuando)
  returning id into d;
  insert into _id226 values (k, d);
  return d;
end $$;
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
create function pg_temp.leer(k text, u uuid default null, loc text default 'prueba-226a') returns text language plpgsql as $$
declare t text := pg_temp.ver(coalesce(u, (select owner_id from _c226)), format('select public.fe_conciliacion(%L, 120)::text', loc));
begin
  insert into _j226 values (k, case when t like '{%' then t::jsonb end) on conflict on constraint _j226_pkey do update set v = excluded.v;
  return t;
end $$;
create function pg_temp.j(k text) returns jsonb language sql as $$ select v from _j226 where _j226.k = $1 $$;
create function pg_temp.cj(k text, comp text) returns jsonb language sql as
$$ select x from jsonb_array_elements(pg_temp.j(k) -> 'comprobantes') x where x ->> 'id' = pg_temp.id(comp)::text $$;
create function pg_temp.e(k text, comp text) returns text language sql as $$ select coalesce(pg_temp.cj(k, comp) ->> 'estado', 'AUSENTE') $$;
-- elegir (resolver) como el usuario u; guarda la respuesta en _t226
create function pg_temp.elegir(k text, comp text, doc text, u uuid default null) returns text language plpgsql as $$
declare r text := pg_temp.ver(coalesce(u, (select owner_id from _c226)),
                              format('select public.fe_cruce_resolver(%L, ''elegir'', %L, 0, null)::text', pg_temp.id(comp), pg_temp.id(doc)));
begin
  insert into _t226 values (k, r) on conflict on constraint _t226_pkey do update set v = excluded.v;
  return r;
end $$;
create function pg_temp.r(k text) returns text language sql as $$ select v from _t226 where _t226.k = $1 $$;
create function pg_temp.rj(k text) returns jsonb language sql as $$ select case when v like '{%' then v::jsonb end from _t226 where _t226.k = $1 $$;
-- decisión vigente guardada de una factura: «metodo/estado/documento» o «-»
create function pg_temp.dec(comp text) returns text language sql as
$$ select coalesce((select x.metodo || '/' || x.estado || '/' || coalesce((select i.k from _id226 i where i.id = x.document_id), '-')
                      from public.fe_cruces x where x.comprobante_id = pg_temp.id(comp) and x.vigente), '-') $$;
create function pg_temp.ok(caso text, cond boolean, detalle text default null) returns void language sql as
$$ insert into _r226 (caso, ok, detalle) values (caso, coalesce(cond, false), detalle) $$;
grant execute on all functions in schema pg_temp to public;

-- ── Datos ──────────────────────────────────────────────────────────────────────────────────────────────────────────
update public.fe_ajustes set corte_historico = pg_temp.t(), cruce_exacta_auto = false;
-- 1 · exacta e inequívoca con rival aparente (el caso del dueño, 216) → «exacta por confirmar»
select pg_temp.fe('f1', 1, 1, pg_temp.tt(30), 10000);
select pg_temp.fe('f1r', 2, 1, pg_temp.tt(11), 10050);
select pg_temp.foto('r1', 1, 10000, pg_temp.tt(30));
-- 1m · otra exacta por confirmar, para el manager del local a
select pg_temp.fe('f1m', 3, 7, pg_temp.tt(30), 7000);
select pg_temp.fe('f1mr', 4, 7, pg_temp.tt(11), 7040);
select pg_temp.foto('r1m', 7, 7000, pg_temp.tt(30));
-- 1c · DOS recepciones exactas de una factura (competencia real): elegir una es «manual»
select pg_temp.fe('f3x', 5, 3, pg_temp.tt(20), 7000);
select pg_temp.foto('r3a', 3, 7000, pg_temp.tt(20));
select pg_temp.foto('r3b', 3, 7000, pg_temp.tt(21));
-- 2 · I10 emisor: recepción con la cédula de OTRO emisor · sin cédula · cédula por el proveedor del pago
select pg_temp.fe('f2', 6, 2, pg_temp.tt(20), 5000);
select pg_temp.foto('r2x', 99, 5000, pg_temp.tt(20));
select pg_temp.fe('f2n', 7, 8, pg_temp.tt(20), 5100);
select pg_temp.foto('r2n', null, 5100, pg_temp.tt(20));
insert into public.suppliers (id, name) values ('00000000-0000-4000-8226-00000000c001', 'Proveedor de prueba 226-98');
insert into public.fe_emisor_proveedor (cedula, supplier_id, activo, actualizado_en)
values (pg_temp.ced(98), '00000000-0000-4000-8226-00000000c001', true, now());
select pg_temp.fe('f2s', 8, 9, pg_temp.tt(20), 5200);
select pg_temp.foto('r2s', null, 5200, pg_temp.tt(20), 'prueba-226a', 'CRC', '00000000-0000-4000-8226-00000000c001');
-- 3 · I10 moneda: misma cédula, la foto en USD
select pg_temp.fe('f3', 9, 4, pg_temp.tt(20), 4000);
select pg_temp.foto('r3u', 4, 4000, pg_temp.tt(20), 'prueba-226a', 'USD');
-- 4 · esperado con _fe_notas: NC que referencia a la factura por CONSECUTIVO (sin ref_clave) → esperado 18 000
select pg_temp.fe('f4', 10, 5, pg_temp.tt(20), 20000);
select pg_temp.fe('n4', 11, 5, pg_temp.tt(21), 2000, 'AJUSTE', 1, 'prueba-226a', 'nota_credito');
insert into public.fe_referencias (comprobante_id, orden, tipo_doc, codigo, numero) values (pg_temp.id('n4'), 1, '01', '02', lpad('10', 20, '0'));
select pg_temp.foto('r4', 5, 18000, pg_temp.tt(22));
-- 5 · gemelas (pedido fijo): mismo total y mismas líneas a 5 días, una foto exacta de cada una
select pg_temp.fe('ga', 20, 50, pg_temp.tt(20), 3000, 'G50', 2);
select pg_temp.fe('gb', 21, 50, pg_temp.tt(25), 3000, 'G50', 2);
select pg_temp.foto('pga', 50, 3000, pg_temp.tt(20));
select pg_temp.foto('pgb', 50, 3000, pg_temp.tt(25));
-- 5t · tres iguales (a 6 días una de otra): no son «de a pares»
select pg_temp.fe('ta', 22, 51, pg_temp.tt(10), 3100, 'T51', 2);
select pg_temp.fe('tb', 23, 51, pg_temp.tt(16), 3100, 'T51', 2);
select pg_temp.fe('tc', 24, 51, pg_temp.tt(22), 3100, 'T51', 2);
select pg_temp.foto('pta', 51, 3100, pg_temp.tt(10));
select pg_temp.foto('ptb', 51, 3100, pg_temp.tt(16));
select pg_temp.foto('ptc', 51, 3100, pg_temp.tt(22));
-- 5x · gemelas a 2 días: cada foto es exacta de las DOS → no es exclusiva, no se proponen
select pg_temp.fe('xa', 25, 52, pg_temp.tt(20), 3200, 'X52', 2);
select pg_temp.fe('xb', 26, 52, pg_temp.tt(22), 3200, 'X52', 2);
select pg_temp.foto('pxa', 52, 3200, pg_temp.tt(20));
select pg_temp.foto('pxb', 52, 3200, pg_temp.tt(22));
-- 5y · gemelas a 5 días, pero la foto de una es exacta TAMBIÉN de otra factura del mismo emisor (otras líneas, 1 día
--      después) → no es exclusiva, no se proponen
select pg_temp.fe('ya', 32, 54, pg_temp.tt(20), 3400, 'Y54', 2);
select pg_temp.fe('yb', 33, 54, pg_temp.tt(25), 3400, 'Y54', 2);
select pg_temp.fe('yc', 34, 54, pg_temp.tt(21), 3400, 'Q54', 2);
select pg_temp.foto('pya', 54, 3400, pg_temp.tt(20));
select pg_temp.foto('pyb', 54, 3400, pg_temp.tt(25));
-- 5b · gemelas del local b (para el permiso del manager)
select pg_temp.fe('bga', 27, 53, pg_temp.tt(20), 3300, 'B53', 2, 'prueba-226b');
select pg_temp.fe('bgb', 28, 53, pg_temp.tt(25), 3300, 'B53', 2, 'prueba-226b');
select pg_temp.foto('pbga', 53, 3300, pg_temp.tt(20), 'prueba-226b');
select pg_temp.foto('pbgb', 53, 3300, pg_temp.tt(25), 'prueba-226b');
-- 6 · 318: exacta por confirmar (con rival aparente) cuya foto ya tiene líneas en inventario
select pg_temp.fe('f6', 30, 60, pg_temp.tt(30), 6000, 'I60', 3);
select pg_temp.fe('f6r', 31, 60, pg_temp.tt(11), 6050, 'Z60', 3);
select pg_temp.foto('r6', 60, 6000, pg_temp.tt(30));
insert into public.inv_productos (location_id, nombre, unidad, area, categoria, cuenta_pl, creado_por, creado_rol)
select 'prueba-226a', 'Producto ficticio 226', 'ud', 'cocina', 'alimentos', (select c.id from public.pl_cuentas c where c.activo order by c.orden limit 1),
       owner_id, 'owner' from _c226;
insert into _id226 select 'p6', p.id from public.inv_productos p where p.location_id = 'prueba-226a' and p.nombre = 'Producto ficticio 226';
insert into public.inv_linea_producto (location_id, proveedor, llave, codigo_comercial, cabys, detalle_norm, unidad, producto_id, factor, creado_por, creado_rol)
select 'prueba-226a', pg_temp.ced(60), public._inv_llave('I60', '2300000000000', 'x', 'unid'), 'I60', '2300000000000', null, 'unid',
       pg_temp.id('p6'), 1, owner_id, 'owner' from _c226;
insert into public.inv_movimientos (location_id, tipo, producto_id, cantidad, costo_unitario, moneda, tipo_cambio, fecha, proveedor,
                                    origen, origen_linea, idem_key, factor_usado, cantidad_original, estado)
values ('prueba-226a', 'compra', pg_temp.id('p6'), 3, 2000, 'CRC', 1, pg_temp.d(10), pg_temp.ced(60), 'foto', 'foto:' || pg_temp.id('r6') || ':0:0',
        'foto:' || pg_temp.id('r6') || ':0:0', 1, 3, 'vigente');
insert into _id226 select 'm6', m.id from public.inv_movimientos m where m.origen_linea = 'foto:' || pg_temp.id('r6') || ':0:0';
insert into public.inv_foto_lineas (location_id, document_id, indice, item, destino, producto_id, factor, cantidad, costo_unitario, movimiento_id, por, rol)
select 'prueba-226a', pg_temp.id('r6'), 0, 0, 'producto', pg_temp.id('p6'), 1, 3, 2000, pg_temp.id('m6'), owner_id, 'owner' from _c226;
-- ronda 2 · (a) exacta por confirmar con OTRA recepción posible (no exacta): elegir la otra es «manual»
select pg_temp.fe('fa1', 50, 11, pg_temp.tt(30), 9000);
select pg_temp.fe('fa1r', 51, 11, pg_temp.tt(11), 9050);
select pg_temp.foto('ra1', 11, 9000, pg_temp.tt(30));
select pg_temp.foto('ra1z', 11, 9040, pg_temp.tt(25));
-- ronda 2 · (b) factura del local a sin foto (el manager del local b no la descarta)
select pg_temp.fe('fl', 52, 12, pg_temp.tt(20), 4400);
-- ronda 2 · (c) una tercera igual a ga/gb en el LOCAL B y (d) una en USD: no son gemelas de ga/gb
select pg_temp.fe('gx', 53, 50, pg_temp.tt(22), 3000, 'G50', 2, 'prueba-226b');
select pg_temp.fe('gy', 54, 50, pg_temp.tt(23), 3000, 'G50', 2, 'prueba-226a', 'factura', 'USD');
-- ronda 2 · (e) iguales a 5 días con su exacta cada una, pero una MENCIONA a la otra (refacturación, no pedido fijo)
select pg_temp.fe('ra', 55, 56, pg_temp.tt(20), 3500, 'R56', 2);
select pg_temp.fe('rb', 56, 56, pg_temp.tt(25), 3500, 'R56', 2);
insert into public.fe_referencias (comprobante_id, orden, tipo_doc, codigo, numero) values (pg_temp.id('rb'), 1, '01', '04', pg_temp.clave(55));
select pg_temp.foto('pra', 56, 3500, pg_temp.tt(20));
select pg_temp.foto('prb', 56, 3500, pg_temp.tt(25));
-- ronda 2 · (f) factura histórica (antes del corte) con su foto
select pg_temp.fe('h1', 57, 57, pg_temp.tt(-5), 2200);
select pg_temp.foto('rh1', 57, 2200, pg_temp.tt(-5));
-- C · una decisión a mano de ANTES de la 226 (fe_cruce_resolver de la 209): tiene que quedar «manual»
select pg_temp.fe('fv', 40, 70, pg_temp.tt(20), 8000);
select pg_temp.fe('fvr', 41, 70, pg_temp.tt(22), 8020);
select pg_temp.foto('rv', 70, 8000, pg_temp.tt(20));
select pg_temp.foto('rv2', 70, 8010, pg_temp.tt(22));
select pg_temp.elegir('antes_fv', 'fv', 'rv');

-- ── antes (209 / 216 / 218) ──
select pg_temp.leer('antes');
select pg_temp.leer('antes_todos', null, null);
select pg_temp.ver(owner_id, 'select public.inv_compras_sincronizar(''prueba-226a'')::text') from _c226;
create temp table _m226 on commit drop as
select 'antes'::text as k, (select count(*) from public.inv_movimientos m where m.producto_id = pg_temp.id('p6') and m.estado = 'vigente') as vig;
grant all on _m226 to public;

-- ── la 226 ──
-- @@226@@

select pg_temp.leer('o1');
select pg_temp.leer('o1_todos', null, null);

-- ═══ C. Contrato de igualdad ═══════════════════════════════════════════════════════════════════════════════════════
select pg_temp.ok('C1 la conciliación sale IDÉNTICA antes y después de la 226 (no se toca fe_conciliacion: ninguna conciliada cambia de pareja)',
  pg_temp.j('antes') = pg_temp.j('o1') and pg_temp.j('antes_todos') = pg_temp.j('o1_todos')
  and (select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc where oid = 'public.fe_conciliacion(text,integer)'::regprocedure) = '1d361f8a4ca16ba4135749c265276678');
select pg_temp.ok('C2 la decisión a mano de antes queda «manual» (filas viejas de fe_cruces) y el check admite exacta y exacta_lote',
  pg_temp.dec('fv') = 'manual/conciliada/rv'
  and (select pg_get_constraintdef(oid) like '%exacta_lote%' from pg_constraint where conname = 'fe_cruces_metodo_check'),
  pg_temp.dec('fv'));
select pg_temp.ok('C3 los escenarios están como se armaron (exacta por confirmar, gemelas para revisar)',
  pg_temp.e('o1', 'f1') = 'exacta_por_confirmar' and pg_temp.e('o1', 'f1m') = 'exacta_por_confirmar' and pg_temp.e('o1', 'f6') = 'exacta_por_confirmar'
  and pg_temp.e('o1', 'ga') = 'para_revisar' and pg_temp.e('o1', 'gb') = 'para_revisar' and pg_temp.e('o1', 'f3x') = 'para_revisar'
  and (pg_temp.cj('o1', 'f4') ->> 'esperado')::numeric = 18000,
  concat_ws(' ', pg_temp.e('o1', 'f1'), pg_temp.e('o1', 'f6'), pg_temp.e('o1', 'ga'), pg_temp.e('o1', 'gb'), pg_temp.cj('o1', 'f4') ->> 'esperado'));

-- ═══ 6. 318 (D-G21-3, I3): «exacta por confirmar» + foto con líneas → un solo movimiento vigente ═════════════════════
select pg_temp.ver(owner_id, 'select public.inv_compras_sincronizar(''prueba-226a'')::text') from _c226;
insert into _m226 select 'despues', (select count(*) from public.inv_movimientos m where m.producto_id = pg_temp.id('p6') and m.estado = 'vigente');
select pg_temp.ok('6a antes de la 226 la misma compra contaba DOS veces (foto + FE); con la 226 la foto queda reemplazada (fe_llego) y cuenta solo la FE',
  (select vig from _m226 where k = 'antes') = 2 and (select vig from _m226 where k = 'despues') = 1
  and (select m.estado || '/' || m.motivo_estado from public.inv_movimientos m where m.id = pg_temp.id('m6')) = 'reemplazado/fe_llego'
  and exists (select 1 from public.inv_movimientos m where m.producto_id = pg_temp.id('p6') and m.origen = 'fe' and m.estado = 'vigente'
                and m.fe_comprobante_id = pg_temp.id('f6')),
  (select string_agg(k || '=' || vig, ' ') from _m226) || ' foto=' || (select m.estado || '/' || coalesce(m.motivo_estado, '') from public.inv_movimientos m where m.id = pg_temp.id('m6')));
-- f6 descartada: la foto pasa a calzar sola con la rival (regla 2) → sigue reemplazada; f6r descartada también → vuelve
select pg_temp.ver(owner_id, format('select public.fe_cruce_resolver(%L, ''descartar'', null, 0, ''prueba 226: no era esa'')::text', pg_temp.id('f6'))) from _c226;
select pg_temp.ver(owner_id, format('select public.fe_cruce_resolver(%L, ''descartar'', null, 0, ''prueba 226: tampoco'')::text', pg_temp.id('f6r'))) from _c226;
select pg_temp.ver(owner_id, 'select public.inv_compras_sincronizar(''prueba-226a'')::text') from _c226;
select pg_temp.ok('6b si ninguna factura queda cruzada con esa foto (las dos descartadas), la foto vuelve sola (fe_descruzada)',
  (select m.estado || '/' || m.motivo_estado from public.inv_movimientos m where m.id = pg_temp.id('m6')) = 'vigente/fe_descruzada',
  (select m.estado || '/' || coalesce(m.motivo_estado, '') from public.inv_movimientos m where m.id = pg_temp.id('m6')));

-- ═══ 1. 317: toda confirmación guarda su método ════════════════════════════════════════════════════════════════════
select pg_temp.elegir('t1', 'f1', 'r1');
select pg_temp.ok('1a el toque sobre la «exacta por confirmar» guarda método exacta (lo decide la base) y queda conciliada',
  pg_temp.dec('f1') = 'exacta/conciliada/r1' and pg_temp.rj('t1') ->> 'metodo' = 'exacta' and pg_temp.rj('t1') ->> 'resultado' = 'elegida',
  pg_temp.dec('f1') || ' ' || coalesce(pg_temp.r('t1'), ''));
select pg_temp.elegir('t1b', 'f1', 'r1');
select pg_temp.ok('1b repetir el toque no duplica: «ya_estaba», con su método',
  pg_temp.rj('t1b') ->> 'resultado' = 'ya_estaba' and pg_temp.rj('t1b') ->> 'metodo' = 'exacta'
  and (select count(*) from public.fe_cruces where comprobante_id = pg_temp.id('f1')) = 1, pg_temp.r('t1b'));
select pg_temp.elegir('t1c', 'f3x', 'r3a');
select pg_temp.ok('1c elegir entre dos recepciones exactas (competencia real) es «manual»',
  pg_temp.dec('f3x') = 'manual/conciliada/r3a' and pg_temp.rj('t1c') ->> 'metodo' = 'manual', pg_temp.dec('f3x'));
select pg_temp.elegir('t1m', 'f1m', 'r1m', mgr) from _c226;
select pg_temp.ok('1d el manager de su local también confirma la exacta (método exacta, rol manager)',
  pg_temp.dec('f1m') = 'exacta/conciliada/r1m'
  and (select resuelto_rol from public.fe_cruces where comprobante_id = pg_temp.id('f1m') and vigente) = 'manager',
  pg_temp.dec('f1m') || ' ' || coalesce(pg_temp.r('t1m'), ''));
select pg_temp.leer('o2');
select pg_temp.ok('1e después del toque el cruce la muestra conciliada con su recepción (la salida de fe_conciliacion no cambia de forma: «manual»)',
  pg_temp.e('o2', 'f1') = 'conciliada' and pg_temp.cj('o2', 'f1') ->> 'document_id' = pg_temp.id('r1')::text
  and pg_temp.cj('o2', 'f1') ->> 'metodo' = 'manual', pg_temp.cj('o2', 'f1')::text);

select pg_temp.elegir('t1f', 'fa1', 'ra1z');
select pg_temp.ok('1f (ronda 2) en una «exacta por confirmar», elegir OTRA recepción (no la exacta) es «manual», no «exacta»',
  pg_temp.e('o1', 'fa1') = 'exacta_por_confirmar' and pg_temp.dec('fa1') = 'manual/conciliada/ra1z',
  pg_temp.e('o1', 'fa1') || ' ' || pg_temp.dec('fa1') || ' ' || coalesce(pg_temp.r('t1f'), ''));
insert into _t226 select 't1h', pg_temp.ver(owner_id, format('select public.fe_cruce_resolver(%L, ''elegir'', %L, 0, null)::text',
  pg_temp.id('h1'), pg_temp.id('rh1'))) from _c226;
select pg_temp.ok('1h (ronda 2) una factura histórica (antes del corte FE) no se cruza a mano y no guarda nada',
  pg_temp.r('t1h') like 'ERR 22023 Ese comprobante es histórico%' and pg_temp.dec('h1') = '-', pg_temp.r('t1h'));
insert into _t226 select 't1l', pg_temp.ver(mgrb, format('select public.fe_cruce_resolver(%L, ''descartar'', null, 0, ''prueba 226: de otro local'')::text',
  pg_temp.id('fl'))) from _c226;
select pg_temp.ok('1l (ronda 2) el manager de OTRO local no decide sobre la factura (descartar: 42501) y no guarda nada',
  pg_temp.r('t1l') like 'ERR 42501%' and pg_temp.dec('fl') = '-', pg_temp.r('t1l'));

-- ═══ 2–3. I10: mismo emisor y misma moneda ═════════════════════════════════════════════════════════════════════════
select pg_temp.elegir('t2x', 'f2', 'r2x');
select pg_temp.ok('2a una recepción con la cédula de OTRO emisor se rechaza y no guarda nada',
  pg_temp.r('t2x') like 'ERR 22023 Esa recepción es de otro proveedor%' and pg_temp.dec('f2') = '-', pg_temp.r('t2x'));
select pg_temp.elegir('t2n', 'f2n', 'r2n');
select pg_temp.ok('2b una recepción SIN cédula conocida no es «de otro emisor»: se puede elegir (manual, como hoy)',
  pg_temp.dec('f2n') = 'manual/conciliada/r2n', coalesce(pg_temp.r('t2n'), ''));
select pg_temp.elegir('t2s', 'f2s', 'r2s');
select pg_temp.ok('2c sin cédula en la foto, cuenta la del proveedor del pago (vinculado a otro emisor) → rechazo',
  pg_temp.r('t2s') like 'ERR 22023 Esa recepción es de otro proveedor%' and pg_temp.dec('f2s') = '-', pg_temp.r('t2s'));
select pg_temp.elegir('t3', 'f3', 'r3u');
select pg_temp.ok('3 una recepción en otra moneda se rechaza y no guarda nada',
  pg_temp.r('t3') like 'ERR 22023 Esa recepción está en otra moneda%' and pg_temp.dec('f3') = '-', pg_temp.r('t3'));

-- ═══ 4. El esperado es el del cruce (_fe_notas) ════════════════════════════════════════════════════════════════════
select pg_temp.elegir('t4', 'f4', 'r4');
select pg_temp.ok('4 la NC unida por consecutivo descuenta: 20 000 − 2 000 = 18 000 = la foto → conciliada, diferencia 0 (antes: montos distintos)',
  pg_temp.dec('f4') like '%/conciliada/r4' and (pg_temp.rj('t4') ->> 'diferencia')::numeric = 0, coalesce(pg_temp.r('t4'), ''));

-- ═══ 5. Gemelas (D-G21-1): de a pares, con un toque, nunca solas ═══════════════════════════════════════════════════
insert into _t226 select 'g_lista', pg_temp.ver(owner_id, 'select public.fe_cruce_gemelas(''prueba-226a'')::text') from _c226;
select pg_temp.ok('5a la lista trae SOLO el par de gemelas, cada una con su recepción exacta (no las tres iguales ni las de exacta compartida)',
  jsonb_array_length(pg_temp.rj('g_lista') -> 'pares') = 1
  and (select (p ->> 'a', p ->> 'documento_a', p ->> 'b', p ->> 'documento_b') =
              (pg_temp.id('ga')::text, pg_temp.id('pga')::text, pg_temp.id('gb')::text, pg_temp.id('pgb')::text)
            or (p ->> 'a', p ->> 'documento_a', p ->> 'b', p ->> 'documento_b') =
              (pg_temp.id('gb')::text, pg_temp.id('pgb')::text, pg_temp.id('ga')::text, pg_temp.id('pga')::text)
         from jsonb_array_elements(pg_temp.rj('g_lista') -> 'pares') p),
  pg_temp.r('g_lista'));
select pg_temp.ok('5t tres iguales no se proponen (de a pares)',
  not exists (select 1 from jsonb_array_elements(pg_temp.rj('g_lista') -> 'pares') p
               where p ->> 'a' in (pg_temp.id('ta')::text, pg_temp.id('tb')::text, pg_temp.id('tc')::text)
                  or p ->> 'b' in (pg_temp.id('ta')::text, pg_temp.id('tb')::text, pg_temp.id('tc')::text)), pg_temp.r('g_lista'));
select pg_temp.ok('5x gemelas cuya foto es exacta de las dos (a 2 días) no se proponen (exacta exclusiva)',
  not exists (select 1 from jsonb_array_elements(pg_temp.rj('g_lista') -> 'pares') p
               where p ->> 'a' in (pg_temp.id('xa')::text, pg_temp.id('xb')::text) or p ->> 'b' in (pg_temp.id('xa')::text, pg_temp.id('xb')::text)),
  pg_temp.r('g_lista'));
select pg_temp.ok('5y gemelas cuya foto también es exacta de una tercera factura (otras líneas) no se proponen (exacta exclusiva)',
  not exists (select 1 from jsonb_array_elements(pg_temp.rj('g_lista') -> 'pares') p
               where p ->> 'a' in (pg_temp.id('ya')::text, pg_temp.id('yb')::text) or p ->> 'b' in (pg_temp.id('ya')::text, pg_temp.id('yb')::text))
  and pg_temp.e('o1', 'ya') = 'para_revisar' and pg_temp.e('o1', 'yb') = 'para_revisar',
  pg_temp.r('g_lista'));
insert into _t226 select 'g_todos', pg_temp.ver(owner_id, 'select public.fe_cruce_gemelas(null)::text') from _c226;
select pg_temp.ok('5l (ronda 2) con los dos locales a la vista, una tercera igual en OTRO local no rompe el par (gemelas solo del mismo local)',
  exists (select 1 from jsonb_array_elements(pg_temp.rj('g_todos') -> 'pares') p
           where (p ->> 'a', p ->> 'b') in ((pg_temp.id('ga')::text, pg_temp.id('gb')::text), (pg_temp.id('gb')::text, pg_temp.id('ga')::text)))
  and jsonb_array_length(pg_temp.rj('g_todos') -> 'pares') = 2, pg_temp.r('g_todos'));
select pg_temp.ok('5r (ronda 2) iguales con su exacta cada una pero que se mencionan (refacturación) no se proponen',
  pg_temp.e('o1', 'ra') = 'para_revisar' and pg_temp.e('o1', 'rb') = 'para_revisar'
  and not exists (select 1 from jsonb_array_elements(pg_temp.rj('g_lista') -> 'pares') p
                   where p ->> 'a' in (pg_temp.id('ra')::text, pg_temp.id('rb')::text) or p ->> 'b' in (pg_temp.id('ra')::text, pg_temp.id('rb')::text)),
  pg_temp.e('o1', 'ra') || '/' || pg_temp.e('o1', 'rb') || ' ' || pg_temp.r('g_lista'));
select pg_temp.elegir('t5s', 'ga', 'pga');
select pg_temp.elegir('t5s2', 'gb', 'pgb');
select pg_temp.ok('5s la recepción exacta de una gemela, SOLA, se rechaza (nunca solas) y no guarda nada',
  pg_temp.r('t5s') like 'ERR 22023 Es un pedido repetido%' and pg_temp.r('t5s2') like 'ERR 22023 Es un pedido repetido%'
  and pg_temp.dec('ga') = '-' and pg_temp.dec('gb') = '-', pg_temp.r('t5s'));
insert into _t226 select 'g_cruz', pg_temp.ver(owner_id, format('select public.fe_cruce_gemelas_confirmar(%L, %L, 0, %L, %L, 0)::text',
  pg_temp.id('ga'), pg_temp.id('pgb'), pg_temp.id('gb'), pg_temp.id('pga'))) from _c226;
select pg_temp.ok('5b «Cruzar las dos» con las recepciones cruzadas (cada foto en la otra) se rechaza y no guarda ninguna',
  pg_temp.r('g_cruz') like 'ERR 22023 Ya no son gemelas%' and pg_temp.dec('ga') = '-' and pg_temp.dec('gb') = '-', pg_temp.r('g_cruz'));
insert into _t226 select 'g_mgrb', pg_temp.ver(mgrb, format('select public.fe_cruce_gemelas_confirmar(%L, %L, 0, %L, %L, 0)::text',
  pg_temp.id('ga'), pg_temp.id('pga'), pg_temp.id('gb'), pg_temp.id('pgb'))) from _c226;
select pg_temp.ok('5m el manager de OTRO local no cruza las gemelas (42501) y no guarda nada',
  pg_temp.r('g_mgrb') like 'ERR 42501%' and pg_temp.dec('ga') = '-', pg_temp.r('g_mgrb'));
insert into _t226 select 'g_ok', pg_temp.ver(mgr, format('select public.fe_cruce_gemelas_confirmar(%L, %L, 0, %L, %L, 0)::text',
  pg_temp.id('ga'), pg_temp.id('pga'), pg_temp.id('gb'), pg_temp.id('pgb'))) from _c226;
select pg_temp.leer('o3');
select pg_temp.ok('5c «Cruzar las dos» (manager de su local): las DOS quedan conciliadas con su recepción, método exacta_lote, en un toque',
  pg_temp.rj('g_ok') ->> 'resultado' = 'elegidas' and pg_temp.dec('ga') = 'exacta_lote/conciliada/pga' and pg_temp.dec('gb') = 'exacta_lote/conciliada/pgb'
  and pg_temp.e('o3', 'ga') = 'conciliada' and pg_temp.e('o3', 'gb') = 'conciliada'
  and pg_temp.cj('o3', 'ga') ->> 'document_id' = pg_temp.id('pga')::text and pg_temp.cj('o3', 'gb') ->> 'document_id' = pg_temp.id('pgb')::text,
  pg_temp.dec('ga') || ' ' || pg_temp.dec('gb') || ' ' || coalesce(pg_temp.r('g_ok'), ''));
insert into _t226 select 'g_otra', pg_temp.ver(owner_id, format('select public.fe_cruce_gemelas_confirmar(%L, %L, 0, %L, %L, 0)::text',
  pg_temp.id('ta'), pg_temp.id('pta'), pg_temp.id('tb'), pg_temp.id('ptb'))) from _c226;
select pg_temp.ok('5d dos de tres iguales no se cruzan como gemelas (lo valida la base, no la pantalla)',
  pg_temp.r('g_otra') like 'ERR 22023 Ya no son gemelas%' and pg_temp.dec('ta') = '-' and pg_temp.dec('tb') = '-', pg_temp.r('g_otra'));

-- ═══ P. Permisos ═══════════════════════════════════════════════════════════════════════════════════════════════════
select pg_temp.ok('P1 las internas (_fe_cruce_aplicar, _fe_gemelas) no las ejecuta authenticated ni anon',
  not has_function_privilege('authenticated', 'public._fe_cruce_aplicar(uuid,text,uuid,integer,text,text)', 'execute')
  and not has_function_privilege('anon', 'public._fe_cruce_aplicar(uuid,text,uuid,integer,text,text)', 'execute')
  and not has_function_privilege('authenticated', 'public._fe_gemelas(jsonb)', 'execute')
  and not has_function_privilege('anon', 'public._fe_gemelas(jsonb)', 'execute'));
select pg_temp.ok('P2 las públicas: authenticated sí, anon no; security definer con search_path fijo',
  (select bool_and(has_function_privilege('authenticated', f, 'execute') and not has_function_privilege('anon', f, 'execute')
                   and (select p.prosecdef and coalesce(p.proconfig::text, '') like '%search_path=public, pg_temp%' from pg_proc p where p.oid = f::regprocedure))
     from unnest(array['public.fe_cruce_resolver(uuid,text,uuid,integer,text)', 'public.fe_cruce_gemelas(text)',
                       'public.fe_cruce_gemelas_confirmar(uuid,uuid,integer,uuid,uuid,integer)']) f));
select pg_temp.ok('P3 el cajero no lista ni cruza gemelas ni resuelve (42501)',
  pg_temp.ver(c.cajero, 'select public.fe_cruce_gemelas(null)::text') like 'ERR 42501%'
  and pg_temp.ver(c.cajero, format('select public.fe_cruce_gemelas_confirmar(%L, %L, 0, %L, %L, 0)::text',
                                   pg_temp.id('bga'), pg_temp.id('pbga'), pg_temp.id('bgb'), pg_temp.id('pbgb'))) like 'ERR 42501%'
  and pg_temp.ver(c.cajero, format('select public.fe_cruce_resolver(%L, ''elegir'', %L, 0, null)::text', pg_temp.id('f2'), pg_temp.id('r2x'))) like 'ERR 42501%')
  from _c226 c;
select pg_temp.ok('P4 el manager del local a no pide la lista del local b (42501) ni ve sus gemelas en la suya; el del b sí las ve',
  pg_temp.ver(c.mgr, 'select public.fe_cruce_gemelas(''prueba-226b'')::text') like 'ERR 42501%'
  and pg_temp.ver(c.mgr, 'select public.fe_cruce_gemelas(null)::text') not like '%' || pg_temp.id('bga') || '%'
  and pg_temp.ver(c.mgrb, 'select public.fe_cruce_gemelas(null)::text') like '%' || pg_temp.id('bga') || '%')
  from _c226 c;
select pg_temp.ok('P5 la llamada directa a la interna con sesión de usuario no corre (sin permiso)',
  pg_temp.ver(c.owner_id, format('select public._fe_cruce_aplicar(%L, ''elegir'', %L, 0, null, ''exacta_lote'')::text', pg_temp.id('f2'), pg_temp.id('r2x'))) like 'ERR 42501%')
  from _c226 c;

-- ═══ I5. Ninguna función de la 226 escribe cash_movements ═════════════════════════════════════════════════════════
select pg_temp.ok('I5 ninguna función nueva o reemplazada escribe cash_movements (insert / update / delete)',
  not exists (select 1 from pg_proc p
               where p.oid in ('public._fe_cruce_aplicar(uuid,text,uuid,integer,text,text)'::regprocedure, 'public._fe_gemelas(jsonb)'::regprocedure,
                               'public.fe_cruce_resolver(uuid,text,uuid,integer,text)'::regprocedure, 'public.fe_cruce_gemelas(text)'::regprocedure,
                               'public.fe_cruce_gemelas_confirmar(uuid,uuid,integer,uuid,uuid,integer)'::regprocedure,
                               'public.inv_compras_sincronizar(text)'::regprocedure)
                 and p.prosrc ~* '(insert\s+into|update|delete\s+from)\s+(public\.)?cash_movements'));

-- ═══ 90–93. Guarda y vuelta atrás ══════════════════════════════════════════════════════════════════════════════════
do $g90$
begin
  begin
    execute @@226_texto@@;
    insert into _r226 (caso, ok, detalle) values ('90 la guarda frena una segunda corrida', false, 'corrió dos veces');
  exception when others then
    insert into _r226 (caso, ok, detalle) values ('90 la guarda frena una segunda corrida', sqlerrm like '226: algo de la 226 ya existe%', sqlerrm);
  end;
end
$g90$;
do $g92$
begin
  execute @@226_rollback_texto@@;
  insert into _r226 (caso, ok, detalle) values ('92 la vuelta atrás deja los cuerpos de la 209 y la 218 (md5), el check viejo y saca lo nuevo',
    (select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc where oid = 'public.fe_cruce_resolver(uuid,text,uuid,integer,text)'::regprocedure) = '990617c8bb9205b18d86a4fb67946502'
    and (select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc where oid = 'public.inv_compras_sincronizar(text)'::regprocedure) = '529f1a3083fe8b1e85f24e8eb576bb4b'
    and to_regprocedure('public._fe_cruce_aplicar(uuid,text,uuid,integer,text,text)') is null and to_regprocedure('public._fe_gemelas(jsonb)') is null
    and to_regprocedure('public.fe_cruce_gemelas(text)') is null
    and to_regprocedure('public.fe_cruce_gemelas_confirmar(uuid,uuid,integer,uuid,uuid,integer)') is null
    and (select pg_get_constraintdef(oid) not like '%exacta%' from pg_constraint where conname = 'fe_cruces_metodo_check'), null);
exception when others then
  insert into _r226 (caso, ok, detalle) values ('92 la vuelta atrás deja los cuerpos de la 209 y la 218 (md5), el check viejo y saca lo nuevo', false, sqlerrm);
end
$g92$;
select pg_temp.ok('92b la vuelta atrás NO borra decisiones: las exacta / exacta_lote quedan vigentes, misma pareja, «manual» con la marca',
  pg_temp.dec('f1') = 'manual/conciliada/r1' and pg_temp.dec('ga') = 'manual/conciliada/pga' and pg_temp.dec('gb') = 'manual/conciliada/pgb'
  and (select nota from public.fe_cruces where comprobante_id = pg_temp.id('ga') and vigente) = '[226: era exacta_lote]'
  and (select nota from public.fe_cruces where comprobante_id = pg_temp.id('f1') and vigente) = '[226: era exacta]'
  and pg_temp.dec('fv') = 'manual/conciliada/rv' and (select nota from public.fe_cruces where comprobante_id = pg_temp.id('fv') and vigente) is null,
  pg_temp.dec('f1') || ' ' || pg_temp.dec('ga'));
do $g91$
begin
  begin
    execute replace(pg_get_functiondef('public.fe_cruce_resolver(uuid,text,uuid,integer,text)'::regprocedure), 'v_esp   numeric;', 'v_esp   numeric; v_otra int;');
    execute @@226_texto@@;
    insert into _r226 (caso, ok, detalle) values ('91 la guarda md5 frena si el cuerpo vivo del resolver es otra versión', false, 'corrió igual');
  exception when others then
    insert into _r226 (caso, ok, detalle) values ('91 la guarda md5 frena si el cuerpo vivo del resolver es otra versión',
                                                  sqlerrm like '226: public.fe_cruce_resolver no es la de la 209%', sqlerrm);
  end;
end
$g91$;
do $g91c$
begin
  begin
    execute replace(pg_get_functiondef('public.inv_compras_sincronizar(text)'::regprocedure), 'v_anu  int := 0;', 'v_anu  int := 0; v_otra int;');
    execute @@226_texto@@;
    insert into _r226 (caso, ok, detalle) values ('91c la guarda md5 frena si el cuerpo vivo de sincronizar es otra versión', false, 'corrió igual');
  exception when others then
    insert into _r226 (caso, ok, detalle) values ('91c la guarda md5 frena si el cuerpo vivo de sincronizar es otra versión',
                                                  sqlerrm like '226: public.inv_compras_sincronizar no es la de la 218%', sqlerrm);
  end;
end
$g91c$;
do $g91b$
begin
  begin
    execute @@226_rollback_texto@@;
    insert into _r226 (caso, ok, detalle) values ('91b la vuelta atrás frena si la 226 no está', false, 'corrió igual');
  exception when others then
    insert into _r226 (caso, ok, detalle) values ('91b la vuelta atrás frena si la 226 no está', sqlerrm like '226_rollback: %', sqlerrm);
  end;
end
$g91b$;
do $g93$
begin
  execute @@226_texto@@;
  insert into _r226 (caso, ok, detalle) values ('93 reaplicar después de la vuelta atrás corre y deja los cuerpos de la 226',
    (select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc where oid = 'public.fe_cruce_resolver(uuid,text,uuid,integer,text)'::regprocedure) = '@@md5_res@@'
    and (select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc where oid = 'public.inv_compras_sincronizar(text)'::regprocedure) = '@@md5_sync@@', null);
exception when others then
  insert into _r226 (caso, ok, detalle) values ('93 reaplicar después de la vuelta atrás corre y deja los cuerpos de la 226', false, sqlerrm);
end
$g93$;

select n, case when ok then 'ok  ' else 'FALLA' end as r, caso, case when not ok then left(detalle, 400) end as detalle from _r226 order by n;
select 'RESUMEN ' || count(*) filter (where ok) || '/' || count(*) || case when bool_and(ok) then ' TODO OK' else ' HAY FALLAS' end from _r226;
rollback;
