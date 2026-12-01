-- 211_pruebas · clasificador de servicios, servicios sin recepción, fotos ↔ FE históricas, gastos por cuenta, M2 y
-- hallazgo 265 (mig 211). Transacción que termina en ROLLBACK: no deja nada. LOCALES FICTICIOS 'prueba-211a' y
-- 'prueba-211b', cédulas con patrón obvio (3101000211NN), «Proveedor de prueba 211-N», usuarios, sha y montos inventados.
-- Necesita una base CON la 210 y SIN la 211: staging (ledger 210) o un Postgres 16 local armado con
-- `HASTA=210 bash scripts/sql/local_armar_base.sh <base>` (+ 207_preludio_local.sql, que pone `--local`: R38).
-- Se arma y se corre con scripts/sql/211_pruebas.py (--armar [--local] | --psql "<conexión>" [--local] [--mutar todas | X]).
-- Nunca contra PROD.
-- MARCADORES (los llena el .py): preludio · casos del clasificador (src/shared/fe/clasificador.casos.json) · la
-- migración (rota a propósito con --mutar) · la migración como texto (casos 90, 91 y 93) · la vuelta atrás.
-- Corte de los escenarios RELATIVO a hoy (T = hace 20 días, 00:00 CR), moviendo fe_ajustes (como la 209).
begin;
-- @@preludio@@
-- R38: la batería corre sobre el esquema REAL (staging/prod). Si la base no se parece, se para acá con el motivo.
do $esquema211$
begin
  if (select data_type from information_schema.columns
       where table_schema = 'public' and table_name = 'cash_movements' and column_name = 'status') is distinct from 'text' then
    raise exception '211_pruebas: cash_movements.status no es text como en staging/prod (local: falta 207_preludio_local.sql, --local)';
  end if;
  -- ronda 4 (1-dic): en staging `movement_type` también es TEXT + CHECK y el enum no existe (la batería se cortaba en pg_temp.egr)
  if (select data_type from information_schema.columns
       where table_schema = 'public' and table_name = 'cash_movements' and column_name = 'movement_type') is distinct from 'text' then
    raise exception '211_pruebas: cash_movements.movement_type no es text como en staging/prod (local: falta 211_preludio_local.sql, --local)';
  end if;
  if to_regtype('public.movement_status') is not null or to_regtype('public.movement_type') is not null
     or to_regtype('public.currency') is null or to_regtype('public.user_role') is null then
    raise exception '211_pruebas: tipos distintos de staging/prod (movement_status y movement_type no existen, currency y user_role sí)';
  end if;
  -- el único cast a un tipo propio que queda (profiles.role) es al tipo REAL de la columna
  if (select udt_name from information_schema.columns
       where table_schema = 'public' and table_name = 'profiles' and column_name = 'role') is distinct from 'user_role' then
    raise exception '211_pruebas: profiles.role no es user_role como en staging/prod';
  end if;
  -- ronda 4 (caso 58): el local al que mis_locales() manda a un manager sin asignación (hallazgo 242)
  if not exists (select 1 from public.locations where id = 'santa-teresa') then
    raise exception '211_pruebas: falta el local santa-teresa (al que cae un manager sin local, hallazgo 242)';
  end if;
  if to_regprocedure('public.fe_corte_historico()') is null or to_regprocedure('public.inv_compras_sincronizar(text)') is null then
    raise exception '211_pruebas: falta la 209/210';
  end if;
  if to_regclass('public.fe_emisor_servicio') is not null then
    raise exception '211_pruebas: la 211 ya está aplicada en esta base';
  end if;
end
$esquema211$;
create temp table _r211 (n serial, caso text, ok boolean, detalle text) on commit drop;
grant all on _r211 to public;
grant usage on sequence _r211_n_seq to public;
create temp table _a211 (k text primary key, v text) on commit drop;
grant all on _a211 to public;
create temp table _j211 (k text primary key, v jsonb) on commit drop;
grant all on _j211 to public;
create temp table _id211 (k text primary key, id uuid) on commit drop;
grant all on _id211 to public;

create temp table _c211 on commit drop as
select '00000000-0000-4000-8211-0000000000b1'::uuid as owner_id,
       '00000000-0000-4000-8211-0000000000d1'::uuid as contador,
       '00000000-0000-4000-8211-0000000000a1'::uuid as mgr,
       '00000000-0000-4000-8211-0000000000e2'::uuid as cajero,
       '00000000-0000-4000-8211-0000000000a2'::uuid as mgr0,   -- ronda 2: manager SIN local
       '00000000-0000-4000-8211-0000000000a3'::uuid as mgrb;   -- ronda 2: manager del local b
grant select on _c211 to public;
insert into public.locations (id, name, is_active) values ('prueba-211a', 'Local de prueba 211a', false),
  ('prueba-211b', 'Local de prueba 211b', false) on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data)
select x, '{"full_name":"Ficticio 211"}'::jsonb from _c211 c, unnest(array[c.owner_id, c.contador, c.mgr, c.cajero, c.mgr0, c.mgrb]) x;
update public.profiles p set role = r.rol::public.user_role, is_active = true
  from _c211 c, (values (1, 'owner'), (2, 'contador'), (3, 'manager'), (4, 'cajero'), (5, 'manager'), (6, 'manager')) r(i, rol)
 where p.id = (array[c.owner_id, c.contador, c.mgr, c.cajero, c.mgr0, c.mgrb])[r.i];
insert into public.profile_locations (profile_id, location_id) select mgr, 'prueba-211a' from _c211;
insert into public.profile_locations (profile_id, location_id) select mgrb, 'prueba-211b' from _c211;

-- ── utilidades ─────────────────────────────────────────────────────────────────────────────────────────────────────
create function pg_temp.id(k text) returns uuid language sql as $$ select id from _id211 where _id211.k = $1 $$;
create function pg_temp.d(n integer) returns date language sql stable as $$ select (now() at time zone 'America/Costa_Rica')::date - n $$;
create function pg_temp.t() returns timestamptz language sql stable as $$ select (pg_temp.d(20) + time '00:00') at time zone 'America/Costa_Rica' $$;
-- un instante a las 10:00 CR del día T + n (n negativo: antes del corte)
create function pg_temp.tt(n integer) returns timestamptz language sql stable as
$$ select (pg_temp.d(20) + n + time '10:00') at time zone 'America/Costa_Rica' $$;
create function pg_temp.clave(n integer) returns text language sql immutable as
$$ select '506' || '011226' || '310100021100' || lpad(n::text, 20, '0') || '1' || '00000211' $$;
create function pg_temp.ced(n integer) returns text language sql immutable as $$ select '3101000211' || lpad(n::text, 2, '0') $$;
-- FE leída «ok» (directo a las tablas de F1: la ingesta no cambia en la 211), sin líneas (van con pg_temp.lin)
create function pg_temp.fe(k text, n integer, emisor integer, loc text, emision timestamptz, total numeric,
                           tipo text default 'factura', ref integer default null, moneda text default 'CRC')
returns uuid language plpgsql as $$
declare i uuid;
begin
  insert into public.fe_comprobantes (location_id, clave, tipo, consecutivo, fecha_emision, emisor_cedula, emisor_nombre, moneda,
                                      tipo_cambio, total_venta_neta, total_impuesto, total_comprobante, ref_clave, xml_path,
                                      xml_sha256, estado_parseo, fuente, recibido_en)
  values (loc, pg_temp.clave(n), tipo, lpad(n::text, 20, '0'), emision, pg_temp.ced(emisor), 'Proveedor de prueba 211-' || emisor,
          moneda, case when moneda = 'CRC' then 1 else 500 end, total, 0, total,
          case when ref is not null then pg_temp.clave(ref) end, 'prueba-211/' || n || '.xml', md5('211-' || n) || md5('211b-' || n),
          'ok', 'prueba-211', coalesce(emision, now()))
  returning id into i;
  insert into _id211 values (k, i);
  return i;
end $$;
create function pg_temp.lin(k text, num integer, cabys text, unidad text, sub numeric, codigo text default null,
                            cant numeric default 1, detalle text default null) returns void language sql as $$
  insert into public.fe_lineas (comprobante_id, numero_linea, cabys, codigo_comercial, detalle, cantidad, unidad, unidad_comercial,
                                precio_unitario, monto_total, subtotal, impuesto_neto, total_linea)
  values (pg_temp.id(k), num, cabys, codigo, coalesce(detalle, 'Renglón de prueba 211-' || num), cant, unidad, null,
          sub / cant, sub, sub, round(sub * 0.13, 5), round(sub * 1.13, 5))
$$;
create function pg_temp.mov(k text, sup text, loc text, monto numeric) returns uuid language plpgsql as $$
declare i uuid;
begin
  insert into public.cash_movements (created_by, movement_type, amount_crc, description, status, location_id, supplier_id)
  select c.owner_id, 'egreso_mercaderia', monto, 'Prueba 211 ' || k, 'pendiente', loc, pg_temp.id(sup)   -- status TEXT (R38)
    from _c211 c returning id into i;
  insert into _id211 values (k, i);
  return i;
end $$;
-- ronda 2: egreso de Caja SIN proveedor ni foto, con su fecha (created_at)
create function pg_temp.egr(k text, loc text, monto numeric, cuando timestamptz, tipo text default 'egreso_operativo',
                            estado text default 'aprobado', sup uuid default null) returns uuid language plpgsql as $$
declare i uuid;
begin
  insert into public.cash_movements (created_by, movement_type, amount_crc, description, status, location_id, created_at, supplier_id)
  select c.owner_id, tipo, monto, 'Prueba 211 egreso ' || k, estado, loc, cuando, sup from _c211 c returning id into i;   -- movement_type TEXT (R38)
  insert into _id211 values (k, i);
  return i;
end $$;
-- recepción de la Bandeja «procesado» enlazada a un pago, con un ítem leído
create function pg_temp.doc(k text, n integer, cedula text, total numeric, cuando timestamptz, clave integer, mov text,
                            moneda text default 'CRC') returns uuid language plpgsql as $$
declare i uuid;
begin
  insert into public.documents (image_path, sha256, clave_fe, tipo, raw_json, estado, linked_movement_id, created_at)
  values ('prueba-211/' || n || '.jpg', md5('foto-211-' || n), case when clave is not null then pg_temp.clave(clave) end, 'factura',
          jsonb_build_object('tipo', 'factura', 'proveedor', 'Proveedor de prueba 211-' || n, 'proveedor_cedula', cedula,
                             'clave_fe', case when clave is not null then pg_temp.clave(clave) end, 'moneda', moneda, 'total', total,
                             'items', jsonb_build_array(jsonb_build_object('descripcion', 'Insumo de foto 211', 'cantidad', 1,
                                                                           'precio_unitario', total, 'total', total))),
          'procesado', pg_temp.id(mov), cuando)
  returning id into i;
  insert into _id211 values (k, i);
  return i;
end $$;
-- ejecuta q con el JWT real del rol (regla 4)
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
create function pg_temp.como(p_k text, u uuid, q text) returns text language plpgsql as $$
declare t text := pg_temp.ver(u, q);
begin
  insert into _a211 values (p_k, t) on conflict on constraint _a211_pkey do update set v = excluded.v;
  insert into _j211 values (p_k, case when t like '{%' or t like '[%' then t::jsonb end) on conflict on constraint _j211_pkey do update set v = excluded.v;
  return t;
end $$;
create function pg_temp.a(k text) returns text language sql as $$ select v from _a211 where _a211.k = $1 $$;
create function pg_temp.j(k text) returns jsonb language sql as $$ select v from _j211 where _j211.k = $1 $$;
create function pg_temp.leer(k text, loc text default 'prueba-211a', u uuid default null) returns text language sql as
$$ select pg_temp.como(k, coalesce(u, (select owner_id from _c211)), format('select public.fe_conciliacion(%L, 400)::text', loc)) $$;
create function pg_temp.e(k text, comp text) returns text language sql as
$$ select coalesce((select x ->> 'estado' from jsonb_array_elements(pg_temp.j(k) -> 'comprobantes') x
                     where x ->> 'id' = pg_temp.id(comp)::text), 'AUSENTE') $$;
create function pg_temp.cj(k text, comp text) returns jsonb language sql as
$$ select x from jsonb_array_elements(pg_temp.j(k) -> 'comprobantes') x where x ->> 'id' = pg_temp.id(comp)::text $$;
create function pg_temp.rj(k text, doc text) returns jsonb language sql as
$$ select x from jsonb_array_elements(pg_temp.j(k) -> 'recepciones') x where x ->> 'document_id' = pg_temp.id(doc)::text $$;
create function pg_temp.re(k text, doc text) returns text language sql as $$ select coalesce(pg_temp.rj(k, doc) ->> 'estado', 'AUSENTE') $$;
create function pg_temp.cola(k text, loc text default 'prueba-211a') returns text language sql as
$$ select pg_temp.como(k, (select owner_id from _c211), format('select public.inv_cola(%L)::text', loc)) $$;
create function pg_temp.sync(k text, loc text default 'prueba-211a') returns text language sql as
$$ select pg_temp.como(k, (select owner_id from _c211), format('select public.inv_compras_sincronizar(%L)::text', loc)) $$;
create function pg_temp.confirmar(k text, u uuid, loc text, emisor integer, es boolean, pago text, cuenta text, nota text default null)
returns text language sql as
$$ select pg_temp.como(k, u, format('select public.fe_emisor_servicio_confirmar(%L, %L, %L, %L, %L, %L)::text',
                                     loc, pg_temp.ced(emisor), es, pago, cuenta, nota)) $$;
create function pg_temp.foto_confirmar(u uuid, doc text, prod uuid) returns text language sql as
$$ select pg_temp.ver(u, format('select public.inv_foto_confirmar(%L, 0, 0, ''producto'', %L, 1, 1, 5000, null, null)::text',
                                pg_temp.id(doc), prod)) $$;
create function pg_temp.ok(caso text, cond boolean, detalle text default null) returns void language sql as
$$ insert into _r211 (caso, ok, detalle) values (caso, coalesce(cond, false), detalle) $$;
grant execute on all functions in schema pg_temp to public;

-- ── Datos (ANTES de la 211) ─────────────────────────────────────────────────────────────────────────────────────────
-- Emisores: 1 agua · 2 electricidad · 3 internet · 4 técnico de refrigeración · 5 distribuidora · 6..12 fotos ↔ históricas
-- · 13 restaurante (división 63) · 14 proveedor «no emite FE»
update public.fe_ajustes set corte_historico = pg_temp.t();
insert into public.suppliers (name) select 'Proveedor de prueba 211-' || n from generate_series(1, 15) n;
insert into _id211 select 'sup' || n, s.id from generate_series(1, 15) n join public.suppliers s on s.name = 'Proveedor de prueba 211-' || n;
insert into public.proveedor_compras_config (supplier_id, location_id, emite_fe) select pg_temp.id('sup14'), 'prueba-211a', false;
insert into public.inv_productos (location_id, nombre, unidad, area, categoria, cuenta_pl, creado_por, creado_rol)
select 'prueba-211a', 'Producto de prueba 211-' || n, 'ud', 'cocina', 'alimentos', 'alimentos', c.owner_id, 'owner'
  from _c211 c, generate_series(1, 4) n;
insert into _id211 select 'p' || n, p.id from generate_series(1, 4) n
  join public.inv_productos p on p.location_id = 'prueba-211a' and p.nombre = 'Producto de prueba 211-' || n;

-- S: servicios (después del corte, sin foto). FE de hace 10 días (T+10): dentro de la ventana de 30 → espera_recepcion
select pg_temp.fe('s1', 1, 1, 'prueba-211a', pg_temp.tt(10), 12000);  select pg_temp.lin('s1', 1, '6921000000000', 'm³', 12000);
select pg_temp.fe('s2', 2, 2, 'prueba-211a', pg_temp.tt(10), 30000);  select pg_temp.lin('s2', 1, '6911200000000', 'Unid', 30000);
select pg_temp.fe('s3', 3, 3, 'prueba-211a', pg_temp.tt(10), 26500);  select pg_temp.lin('s3', 1, '8410000000000', 'Sp', 26500);   -- otro total que S7: no es «refacturación»
-- S6: técnico: una factura solo de mano de obra (lo propone) y una mixta (mano de obra Sp + repuesto Unid con CABYS 4…)
select pg_temp.fe('s6a', 4, 4, 'prueba-211a', pg_temp.tt(9), 15000); select pg_temp.lin('s6a', 1, '2300000000000', 'Sp', 15000, 'MO');
select pg_temp.fe('s6b', 5, 4, 'prueba-211a', pg_temp.tt(10), 40000);
select pg_temp.lin('s6b', 1, '2300000000000', 'Sp', 20000, 'MO2');
select pg_temp.lin('s6b', 2, '4500000000000', 'Unid', 20000, 'REP');
-- S7: FE de internet con foto en la Bandeja que cruza por clave
select pg_temp.fe('s7', 7, 3, 'prueba-211a', pg_temp.tt(11), 25000); select pg_temp.lin('s7', 1, '8410000000000', 'Sp', 25000);
select pg_temp.mov('m7', 'sup3', 'prueba-211a', 25000);
select pg_temp.doc('d7', 7, pg_temp.ced(3), 25000, pg_temp.tt(11), 7, 'm7');
-- S13: el mismo emisor (agua) en el otro local, sin decidir
select pg_temp.fe('s13', 13, 1, 'prueba-211b', pg_temp.tt(10), 9000); select pg_temp.lin('s13', 1, '6921000000000', 'm³', 9000);
-- S15: FE de servicio HISTÓRICA (antes del corte)
select pg_temp.fe('s15', 15, 1, 'prueba-211a', pg_temp.tt(-3), 11000); select pg_temp.lin('s15', 1, '6921000000000', 'm³', 11000);
-- D5: restaurante, división 63 (comida servida)
select pg_temp.fe('s63', 63, 13, 'prueba-211a', pg_temp.tt(10), 8000); select pg_temp.lin('s63', 1, '6300000000000', 'Unid', 8000, 'ALM');
-- S14: distribuidora con regla a producto, regla a cuenta y una línea sin nada
select pg_temp.fe('s14', 14, 5, 'prueba-211a', pg_temp.tt(10), 6000);
select pg_temp.lin('s14', 1, '2300000000000', 'Kg', 3000, 'ARROZ', 2);
select pg_temp.lin('s14', 2, '2300000000000', 'Unid', 1000, 'BOLSA');
select pg_temp.lin('s14', 3, '2300000000000', 'Unid', 2000, 'OTRO');
-- cascada (a): una regla a PRODUCTO sobre la línea de servicio C3 (CABYS 87, Unid) del emisor 5 (ya pasó en prod: 3)
select pg_temp.lin('s14', 4, '8700000000000', 'Unid', 500, 'FLETE');
insert into public.inv_linea_producto (location_id, proveedor, llave, codigo_comercial, cabys, detalle_norm, unidad, producto_id, factor, creado_por, creado_rol)
select 'prueba-211a', pg_temp.ced(5), public._inv_llave(x.cod, '2300000000000', 'x', x.u), x.cod, x.cab, null, x.u, pg_temp.id(x.p), 1, c.owner_id, 'owner'
  from _c211 c, (values ('ARROZ', 'kg', 'p1', '2300000000000'), ('FLETE', 'unid', 'p2', '8700000000000')) x(cod, u, p, cab);
insert into public.fe_linea_cuenta (location_id, proveedor, llave, codigo_comercial, cabys, unidad, cuenta_pl, creado_por, creado_rol)
select 'prueba-211a', pg_temp.ced(5), public._inv_llave('BOLSA', null, null, 'unid'), 'BOLSA', null, 'unid', 'descartables', c.owner_id, 'owner'
  from _c211 c;

-- H: fotos ↔ FE históricas. Emisor 6: H1 (clave) · emisor 7: H2/H3/H6 · emisor 8: H4 · emisor 9: H5 (dos FE) · 10: H8 ·
-- 11: H10 (rechazada) · 14: H9 («no emite FE»)
select pg_temp.fe('h1', 101, 6, 'prueba-211a', pg_temp.tt(-10), 5000); select pg_temp.lin('h1', 1, '2300000000000', 'Kg', 5000, 'H1');
select pg_temp.mov('mh1', 'sup6', 'prueba-211a', 5000);
select pg_temp.doc('dh1', 101, pg_temp.ced(6), 5000, pg_temp.tt(-9), 101, 'mh1');              -- H1: foto antes del corte, con clave
select pg_temp.fe('h2', 102, 7, 'prueba-211a', pg_temp.tt(-3), 7000);  select pg_temp.lin('h2', 1, '2300000000000', 'Kg', 7000, 'H2');
select pg_temp.mov('mh2', 'sup7', 'prueba-211a', 7000);
select pg_temp.doc('dh2', 102, pg_temp.ced(7), 7050, pg_temp.tt(1), null, 'mh2');               -- H2: 4 días después, total ±margen
select pg_temp.fe('h3', 103, 7, 'prueba-211a', pg_temp.tt(-8), 3300);   select pg_temp.lin('h3', 1, '2300000000000', 'Kg', 3300, 'H3');
select pg_temp.mov('mh3', 'sup7', 'prueba-211a', 3300);
select pg_temp.doc('dh3', 103, pg_temp.ced(7), 3300, pg_temp.tt(1), null, 'mh3');               -- H3: 9 días
select pg_temp.fe('h4', 104, 8, 'prueba-211a', pg_temp.tt(-2), 8000);   select pg_temp.lin('h4', 1, '2300000000000', 'Kg', 8000, 'H4');
select pg_temp.mov('mh4a', 'sup8', 'prueba-211a', 9000);
select pg_temp.doc('dh4a', 104, pg_temp.ced(8), 9000, pg_temp.tt(1), null, 'mh4a');             -- H4a: total fuera del margen
select pg_temp.mov('mh4b', 'sup8', 'prueba-211a', 8000);
select pg_temp.doc('dh4b', 105, pg_temp.ced(8), 8000, pg_temp.tt(1), null, 'mh4b', 'USD');      -- H4b: otra moneda
select pg_temp.mov('mh4c', 'sup8', 'prueba-211b', 8000);
select pg_temp.doc('dh4c', 106, pg_temp.ced(8), 8000, pg_temp.tt(1), null, 'mh4c');             -- H4c: otro local
select pg_temp.fe('h5a', 107, 9, 'prueba-211a', pg_temp.tt(-2), 6000);  select pg_temp.lin('h5a', 1, '2300000000000', 'Kg', 6000, 'H5');
select pg_temp.fe('h5b', 108, 9, 'prueba-211a', pg_temp.tt(-1), 6000);  select pg_temp.lin('h5b', 1, '2300000000000', 'Kg', 6000, 'H5');
select pg_temp.mov('mh5', 'sup9', 'prueba-211a', 6000);
select pg_temp.doc('dh5', 109, pg_temp.ced(9), 6000, pg_temp.tt(1), null, 'mh5');               -- H5: dos posibles
select pg_temp.mov('mh8', 'sup10', 'prueba-211a', 4000);
select pg_temp.doc('dh8', 110, pg_temp.ced(10), 4000, pg_temp.tt(-5), null, 'mh8');             -- H8: antes del corte, sin candidata
select pg_temp.mov('mh9', 'sup14', 'prueba-211a', 4500);
select pg_temp.doc('dh9', 111, pg_temp.ced(14), 4500, pg_temp.tt(-5), null, 'mh9');             -- H9: «no emite FE»
select pg_temp.fe('h10', 112, 11, 'prueba-211a', pg_temp.tt(-2), 2500); select pg_temp.lin('h10', 1, '2300000000000', 'Kg', 2500, 'H10');
insert into public.fe_respuestas (clave, mensaje, fuente, huella) values (pg_temp.clave(112), 'rechazado', 'prueba-211', md5('r211') || md5('r211b'));
select pg_temp.mov('mh10', 'sup11', 'prueba-211a', 2500);
select pg_temp.doc('dh10', 113, pg_temp.ced(11), 2500, pg_temp.tt(1), null, 'mh10');            -- H10: la única candidata está rechazada
-- H6: foto DESPUÉS del corte, confirmada para costos ANTES de la 211 (hoy: «falta FE vencida»), y su FE histórica
select pg_temp.fe('h6', 114, 12, 'prueba-211a', pg_temp.tt(-1), 5000);  select pg_temp.lin('h6', 1, '2300000000000', 'Kg', 5000, 'H6');
select pg_temp.mov('mh6', 'sup12', 'prueba-211a', 5000);
select pg_temp.doc('dh6', 114, pg_temp.ced(12), 5000, pg_temp.tt(2), null, 'mh6');
insert into public.inv_linea_producto (location_id, proveedor, llave, codigo_comercial, cabys, detalle_norm, unidad, producto_id, factor, creado_por, creado_rol)
select 'prueba-211a', pg_temp.ced(12), public._inv_llave('H6', null, null, 'kg'), 'H6', '2300000000000', null, 'kg', pg_temp.id('p3'), 1, c.owner_id, 'owner'
  from _c211 c;
select pg_temp.ok('00 antes: la foto H6 está «falta FE vencida» y se confirma para costos (cuerpos de la 209/210)',
       pg_temp.ver(c.owner_id, format('select x ->> ''estado'' from jsonb_array_elements(public.fe_conciliacion(''prueba-211a'', 400) -> ''recepciones'') x where x ->> ''document_id'' = %L', pg_temp.id('dh6'))) = 'falta_fe_vencida'
       and pg_temp.foto_confirmar(c.owner_id, 'dh6', pg_temp.id('p3')) like '{"estado": "vigente"%', pg_temp.a('x')) from _c211 c;
-- H2 (ANTES): la foto posterior al corte con FE histórica se ofrece en la cola (el doble costo latente del hallazgo 263)
select pg_temp.ok('00b antes: la foto H2 se ofrece en la cola de F3 (doble costo latente, hallazgo 263)',
       pg_temp.ver(c.owner_id, format('select exists (select 1 from jsonb_array_elements(public.inv_cola(''prueba-211a'') -> ''fotos'') f where f ->> ''document_id'' = %L)::text', pg_temp.id('dh2'))) = 'true') from _c211 c;
-- M2 y hallazgo 265 (ANTES): una línea con costo que redondea a 0 aborta el local entero
select pg_temp.fe('z1', 201, 5, 'prueba-211a', pg_temp.tt(12), 1);
select pg_temp.lin('z1', 1, '2300000000000', 'Kg', 0.0000004, 'ARROZ', 2);   -- regla ARROZ × factor 1: 0,0000002 → 0
select pg_temp.ok('00c antes: la línea con costo ≈ 0 aborta inv_compras_sincronizar del local (hallazgo 265)',
       pg_temp.sync('sync_antes') like 'ERR 23514%', pg_temp.a('sync_antes'));
select pg_temp.fe('z2', 202, 5, 'prueba-211a', null, 4000);                 -- M2: FE «ok» sin fecha, con regla
select pg_temp.lin('z2', 1, '2300000000000', 'Kg', 4000, 'ARROZ', 2);

-- ═══ La 211 ══════════════════════════════════════════════════════════════════════════════════════════════════════
-- @@211@@

-- ═══ Clasificador: la tabla compartida con vitest (contrato) ════════════════════════════════════════════════════
create temp table _cc211 (id text, cabys text, unidad text, esperado text) on commit drop;
-- @@casos_clasificador@@
select pg_temp.ok('C ' || c.id || ' fe_clase_linea(' || coalesce(quote_literal(c.cabys), 'null') || ', ' || coalesce(quote_literal(c.unidad), 'null') || ')',
       public.fe_clase_linea(c.cabys, c.unidad) is not distinct from c.esperado,
       coalesce(public.fe_clase_linea(c.cabys, c.unidad), 'null') || ' ≠ ' || coalesce(c.esperado, 'null'))
  from _cc211 c order by c.id;
select pg_temp.ok('C* la tabla de casos llegó (≥ 20)', (select count(*) from _cc211) >= 20);
select pg_temp.ok('C* fe_clase_linea es inmutable, sin search_path (se «inlinea», R39) y la ejecuta authenticated, no anon',
       (select p.provolatile = 'i' and p.proconfig is null from pg_proc p where p.oid = 'public.fe_clase_linea(text,text)'::regprocedure)
       and has_function_privilege('authenticated', 'public.fe_clase_linea(text,text)', 'execute')
       and not has_function_privilege('anon', 'public.fe_clase_linea(text,text)', 'execute'));

-- ═══ S. Servicios sin recepción ═══════════════════════════════════════════════════════════════════════════════════
select pg_temp.leer('S1');
select pg_temp.ok('S1 FE de agua sin decidir → servicio_por_confirmar (servicio = true, sin pago)',
       pg_temp.e('S1', 's1') = 'servicio_por_confirmar' and (pg_temp.cj('S1', 's1') ->> 'servicio')::boolean
       and pg_temp.cj('S1', 's1') ->> 'pago_via' is null, pg_temp.e('S1', 's1'));
select pg_temp.ok('S1b electricidad (CABYS 69, Unid) e internet (Sp) también; la mixta del técnico no (espera_recepcion)',
       pg_temp.e('S1', 's2') = 'servicio_por_confirmar' and pg_temp.e('S1', 's3') = 'servicio_por_confirmar'
       and pg_temp.e('S1', 's6b') = 'espera_recepcion', pg_temp.e('S1', 's6b'));
create temp table _n211 on commit drop as select (select count(*) from public.inv_productos) as prods, (select count(*) from public.inv_movimientos) as movs;
select pg_temp.confirmar('S2c', c.contador, 'prueba-211a', 1, true, 'banco', 'servicios') from _c211 c;
select pg_temp.leer('S2');
select pg_temp.ok('S2 el contador confirma (banco, Servicios) → servicio_sin_recepcion, pago_via banco, 1 fila vigente; sin productos ni movimientos nuevos',
       pg_temp.e('S2', 's1') = 'servicio_sin_recepcion' and pg_temp.cj('S2', 's1') ->> 'pago_via' = 'banco'
       and (select count(*) from public.fe_emisor_servicio where cedula = pg_temp.ced(1) and vigente) = 1
       and (select prods from _n211) = (select count(*) from public.inv_productos)
       and (select movs from _n211) = (select count(*) from public.inv_movimientos)
       and pg_temp.j('S2c') ->> 'resultado' = 'confirmado', pg_temp.a('S2c'));
select pg_temp.ok('S2b el resultado dice el alcance (1 factura, 1 línea en el local; la histórica S15 también cuenta: 2)',
       (pg_temp.j('S2c') ->> 'facturas')::int = 2 and (pg_temp.j('S2c') ->> 'lineas')::int = 2, pg_temp.a('S2c'));
select pg_temp.confirmar('S3', c.contador, 'prueba-211a', 1, true, 'banco', 'servicios') from _c211 c;
select pg_temp.ok('S3 confirmar otra vez con lo mismo → ya_estaba; sigue 1 fila',
       pg_temp.j('S3') ->> 'resultado' = 'ya_estaba' and (select count(*) from public.fe_emisor_servicio where cedula = pg_temp.ced(1)) = 1, pg_temp.a('S3'));
select pg_temp.confirmar('S4', c.owner_id, 'prueba-211a', 1, true, 'banco', 'mantenimiento') from _c211 c;
select pg_temp.ok('S4 confirmar con otra cuenta → la anterior queda no vigente, 1 vigente nueva',
       pg_temp.j('S4') ->> 'resultado' = 'confirmado'
       and (select count(*) from public.fe_emisor_servicio where cedula = pg_temp.ced(1) and location_id = 'prueba-211a') = 2
       and (select count(*) from public.fe_emisor_servicio where cedula = pg_temp.ced(1) and vigente) = 1
       and (select cuenta_pl from public.fe_emisor_servicio where cedula = pg_temp.ced(1) and vigente) = 'mantenimiento', pg_temp.a('S4'));
select pg_temp.fe('s5', 16, 1, 'prueba-211a', pg_temp.tt(15), 13000); select pg_temp.lin('s5', 1, '6921000000000', 'm³', 13000);
select pg_temp.leer('S5');
select pg_temp.ok('S5 llega otra FE del mismo emisor → nace servicio_sin_recepcion', pg_temp.e('S5', 's5') = 'servicio_sin_recepcion', pg_temp.e('S5', 's5'));
-- S6: confirmar al técnico (tiene una factura solo de servicio)
select pg_temp.confirmar('S6k', c.owner_id, 'prueba-211a', 4, true, 'banco', 'mantenimiento') from _c211 c;
select pg_temp.leer('S6');
select pg_temp.cola('S6c');
select pg_temp.ok('S6 FE mixta del técnico → flujo normal (espera_recepcion); la de solo mano de obra → servicio_sin_recepcion',
       pg_temp.e('S6', 's6b') = 'espera_recepcion' and pg_temp.e('S6', 's6a') = 'servicio_sin_recepcion', pg_temp.e('S6', 's6b'));
select pg_temp.ok('S6b en la cola: la mano de obra (Sp) del técnico ya toma cuenta (no aparece); el repuesto sí',
       not exists (select 1 from jsonb_array_elements(pg_temp.j('S6c') -> 'grupos') g where g ->> 'proveedor' = pg_temp.ced(4) and g ->> 'codigo' in ('MO', 'MO2'))
       and exists (select 1 from jsonb_array_elements(pg_temp.j('S6c') -> 'grupos') g where g ->> 'proveedor' = pg_temp.ced(4) and g ->> 'codigo' = 'REP'
                     and g ->> 'clase' is null), pg_temp.a('S6c'));
select pg_temp.ok('S7 FE de servicio con foto que cruza por clave → conciliada (manda el cruce)', pg_temp.e('S6', 's7') = 'conciliada', pg_temp.e('S6', 's7'));
select pg_temp.confirmar('S8k', c.owner_id, 'prueba-211a', 2, true, 'caja', 'servicios') from _c211 c;
select pg_temp.leer('S8');
select pg_temp.ok('S8 emisor confirmado con pago por Caja → sus FE siguen el flujo normal (espera_recepcion), sin pago_via',
       pg_temp.e('S8', 's2') = 'espera_recepcion' and pg_temp.cj('S8', 's2') ->> 'pago_via' is null, pg_temp.e('S8', 's2'));
select pg_temp.confirmar('S9k', c.owner_id, 'prueba-211a', 3, false, null, null) from _c211 c;
select pg_temp.leer('S9');
select pg_temp.como('S9s', c.owner_id, 'select public.fe_servicios(''prueba-211a'')::text') from _c211 c;
select pg_temp.ok('S9 «No es de servicios» → flujo normal (espera_recepcion) y fe_servicios lo marca no_es_servicio (no vuelve a «por confirmar»)',
       pg_temp.e('S9', 's3') = 'espera_recepcion'
       and (select e ->> 'estado' from jsonb_array_elements(pg_temp.j('S9s') -> 'emisores') e where e ->> 'cedula' = pg_temp.ced(3)) = 'no_es_servicio',
       pg_temp.a('S9s'));
select pg_temp.como('S10x', c.owner_id, format('select public.fe_emisor_servicio_deshacer(%L, %L)::text',
       (select id from public.fe_emisor_servicio where cedula = pg_temp.ced(1) and vigente), '  ')) from _c211 c;
select pg_temp.como('S10', c.contador, format('select public.fe_emisor_servicio_deshacer(%L, %L)::text',
       (select id from public.fe_emisor_servicio where cedula = pg_temp.ced(1) and vigente), 'Se confirmó por error')) from _c211 c;
select pg_temp.como('S10b', c.contador, format('select public.fe_emisor_servicio_deshacer(%L, %L)::text',
       (select id from public.fe_emisor_servicio where cedula = pg_temp.ced(1) order by en desc, id limit 1), 'Otra vez')) from _c211 c;
select pg_temp.leer('S10l');
select pg_temp.ok('S10 deshacer con nota → vuelve a servicio_por_confirmar; sin nota → 22023; segunda vez → ya_estaba',
       pg_temp.a('S10x') like 'ERR 22023%' and pg_temp.j('S10') ->> 'resultado' = 'deshecho' and pg_temp.j('S10b') ->> 'resultado' = 'ya_estaba'
       and pg_temp.e('S10l', 's1') = 'servicio_por_confirmar'
       and (select count(*) from public.fe_emisor_servicio where cedula = pg_temp.ced(1) and vigente) = 0
       and (select string_agg(nota_baja, ',') from public.fe_emisor_servicio where cedula = pg_temp.ced(1) and nota_baja is not null) = 'Se confirmó por error',
       pg_temp.a('S10x') || ' | ' || pg_temp.a('S10') || ' | ' || pg_temp.a('S10b'));
-- S11/S12: permisos
select pg_temp.confirmar('S11', c.mgr, 'prueba-211a', 1, true, 'banco', 'servicios') from _c211 c;
select pg_temp.como('S11s', c.mgr, 'select public.fe_servicios(null)::text') from _c211 c;
select pg_temp.como('S11b', c.mgr, 'select public.fe_servicios(''prueba-211b'')::text') from _c211 c;
select pg_temp.como('S11t', c.mgr, 'select count(*)::text from public.fe_emisor_servicio where location_id = ''prueba-211b''') from _c211 c;
select pg_temp.como('S11g', c.mgr, format('select public.fe_gastos_por_cuenta(''prueba-211b'', %L, %L)::text', pg_temp.d(40), pg_temp.d(0))) from _c211 c;
select pg_temp.ok('S11 el manager no confirma (42501); ve fe_servicios de SU local y nada del otro (42501 / 0 filas)',
       pg_temp.a('S11') like 'ERR 42501%'
       and (select bool_and(e ->> 'location_id' = 'prueba-211a') from jsonb_array_elements(pg_temp.j('S11s') -> 'emisores') e)
       and jsonb_array_length(pg_temp.j('S11s') -> 'emisores') > 0
       and pg_temp.a('S11b') like 'ERR 42501%' and pg_temp.a('S11g') like 'ERR 42501%',
       pg_temp.a('S11') || ' | ' || pg_temp.a('S11b'));
insert into public.fe_emisor_servicio (location_id, cedula, es_servicio, pago, cuenta_pl, por, rol)
select 'prueba-211b', pg_temp.ced(2), true, 'banco', 'servicios', c.owner_id, 'owner' from _c211 c;   -- para que haya algo del otro local
select pg_temp.como('S11t', c.mgr, 'select count(*)::text from public.fe_emisor_servicio where location_id = ''prueba-211b''') from _c211 c;
select pg_temp.ok('S11c RLS: el manager no lee filas de fe_emisor_servicio del otro local', pg_temp.a('S11t') = '0', pg_temp.a('S11t'));
delete from public.fe_emisor_servicio where location_id = 'prueba-211b';
select pg_temp.como('S12a', c.cajero, 'select public.fe_servicios(null)::text') from _c211 c;
select pg_temp.como('S12b', c.cajero, format('select public.fe_emisor_servicio_confirmar(''prueba-211a'', %L, true, ''banco'', ''servicios'', null)::text', pg_temp.ced(1))) from _c211 c;
select pg_temp.como('S12c', c.cajero, format('select public.fe_gastos_por_cuenta(null, %L, %L)::text', pg_temp.d(40), pg_temp.d(0))) from _c211 c;
select pg_temp.como('S12d', c.cajero, 'select count(*)::text from public.fe_emisor_servicio') from _c211 c;
select pg_temp.como('S12e', c.owner_id, format('insert into public.fe_emisor_servicio (location_id, cedula, es_servicio, por, rol) values (''prueba-211a'', %L, false, %L, ''owner'') returning ''x''', pg_temp.ced(5), c.owner_id)) from _c211 c;
select pg_temp.ok('S12 cajero: 42501 en las funciones y 0 filas en la tabla; nadie escribe la tabla por la API (ni el owner)',
       pg_temp.a('S12a') like 'ERR 42501%' and pg_temp.a('S12b') like 'ERR 42501%' and pg_temp.a('S12c') like 'ERR 42501%'
       and pg_temp.a('S12d') = '0' and pg_temp.a('S12e') like 'ERR 42501%',
       pg_temp.a('S12a') || ' | ' || pg_temp.a('S12e'));
select pg_temp.ok('S12b anon: sin permiso en las cinco funciones nuevas (salvo clasificar) ni en la tabla',
       pg_temp.anon('select public.fe_servicios(null)::text') like 'ERR%'
       and pg_temp.anon('select public.fe_emisor_servicio_deshacer(gen_random_uuid(), ''xxx'')::text') like 'ERR%'
       and pg_temp.anon(format('select public.fe_emisor_servicio_confirmar(''prueba-211a'', %L, true, ''banco'', ''servicios'', null)::text', pg_temp.ced(1))) like 'ERR%'
       and pg_temp.anon('select public.fe_gastos_por_cuenta(null, current_date, current_date)::text') like 'ERR%'
       and pg_temp.anon('select public.fe_clase_linea(''1'', ''Sp'')') like 'ERR%'
       and pg_temp.anon('select count(*)::text from public.fe_emisor_servicio') like 'ERR%');
select pg_temp.confirmar('S12f', c.owner_id, 'prueba-211a', 1, true, 'banco', 'no_existe') from _c211 c;
select pg_temp.confirmar('S12g', c.owner_id, 'prueba-211a', 99, true, 'banco', 'servicios') from _c211 c;
select pg_temp.confirmar('S12h', c.owner_id, 'prueba-211a', 1, true, 'tarjeta', 'servicios') from _c211 c;
select pg_temp.ok('S12c validaciones: cuenta inexistente, emisor sin FE en el local y forma de pago inválida → 22023',
       pg_temp.a('S12f') like 'ERR 22023%' and pg_temp.a('S12g') like 'ERR 22023%' and pg_temp.a('S12h') like 'ERR 22023%');
-- S13: mismo emisor confirmado en a, sin decidir en b
select pg_temp.confirmar('S13c', c.owner_id, 'prueba-211a', 1, true, 'banco', 'servicios') from _c211 c;
select pg_temp.leer('S13', 'prueba-211b');
select pg_temp.como('S13s', c.owner_id, 'select public.fe_servicios(''prueba-211b'')::text') from _c211 c;
select pg_temp.ok('S13 el otro local sigue «por confirmar», con la sugerencia «confirmado en el otro local»',
       pg_temp.e('S13', 's13') = 'servicio_por_confirmar'
       and (select e -> 'otro_local' from jsonb_array_elements(pg_temp.j('S13s') -> 'emisores') e where e ->> 'cedula' = pg_temp.ced(1)) = '["prueba-211a"]'::jsonb,
       pg_temp.a('S13s'));
-- S14/S15: gastos por cuenta del período (desde antes del corte: la histórica S15 cuenta)
select pg_temp.como('S14', c.contador, format('select public.fe_gastos_por_cuenta(''prueba-211a'', %L, %L)::text', pg_temp.d(40), pg_temp.d(0))) from _c211 c;
select pg_temp.ok('S14 cuatro orígenes (producto, regla, emisor, sin_cuenta) y la suma = total sin IVA de las FE del período',
       (select count(distinct x ->> 'origen') from jsonb_array_elements(pg_temp.j('S14') -> 'cuentas') x) = 4
       and (pg_temp.j('S14') ->> 'total_crc')::numeric
           = (select round(sum(coalesce(l.subtotal, 0)), 2) from public.fe_comprobantes c join public.fe_lineas l on l.comprobante_id = c.id
               where c.location_id = 'prueba-211a' and c.fuente = 'prueba-211' and c.fecha_emision is not null
                 and (c.fecha_emision at time zone 'America/Costa_Rica')::date between pg_temp.d(40) and pg_temp.d(0)
                 and not exists (select 1 from public.fe_respuestas r where r.clave = c.clave and r.mensaje = 'rechazado'))
       and (select sum((x ->> 'monto_crc')::numeric) from jsonb_array_elements(pg_temp.j('S14') -> 'cuentas') x) = (pg_temp.j('S14') ->> 'total_crc')::numeric,
       pg_temp.a('S14'));
select pg_temp.ok('S14b la línea de servicio del emisor confirmado va a su cuenta (emisor); la del técnico (Sp) también; la regla de producto gana sobre el emisor',
       exists (select 1 from jsonb_array_elements(pg_temp.j('S14') -> 'cuentas') x where x ->> 'origen' = 'emisor' and x ->> 'cuenta' = 'servicios')
       and exists (select 1 from jsonb_array_elements(pg_temp.j('S14') -> 'cuentas') x where x ->> 'origen' = 'emisor' and x ->> 'cuenta' = 'mantenimiento')
       and exists (select 1 from jsonb_array_elements(pg_temp.j('S14') -> 'cuentas') x where x ->> 'origen' = 'producto' and x ->> 'cuenta' = 'alimentos')
       and exists (select 1 from jsonb_array_elements(pg_temp.j('S14') -> 'cuentas') x where x ->> 'origen' = 'regla' and x ->> 'cuenta' = 'descartables'),
       pg_temp.a('S14'));
select pg_temp.ok('S15 la FE de servicio histórica no aparece en el cruce y sí suma en gastos (cuenta del emisor)',
       pg_temp.e('S5', 's15') = 'AUSENTE' and pg_temp.e('S10l', 's15') = 'AUSENTE'
       -- agua (S1 + S15 histórica + S5) y electricidad (S8: pagada por Caja, pero igual toma la cuenta del emisor)
       and (select (x ->> 'monto_crc')::numeric from jsonb_array_elements(pg_temp.j('S14') -> 'cuentas') x
             where x ->> 'origen' = 'emisor' and x ->> 'cuenta' = 'servicios') = 12000 + 11000 + 13000 + 30000, pg_temp.a('S14'));
select pg_temp.como('S14x', c.owner_id, 'select public.fe_gastos_por_cuenta(null, current_date, current_date - 1)::text') from _c211 c;
select pg_temp.ok('S14c período inválido → 22023', pg_temp.a('S14x') like 'ERR 22023%', pg_temp.a('S14x'));
-- ═══ P. Permisos que muerden (ronda 2, hallazgo 1 del verificador) ═══════════════════════════════════════════════════
-- manager del local a (mgr), manager SIN local (mgr0) y manager del local b (mgrb)
select pg_temp.como('P1', c.mgr, format('select public.fe_emisor_servicio_deshacer(%L, %L)::text',
       (select id from public.fe_emisor_servicio where cedula = pg_temp.ced(1) and location_id = 'prueba-211a' and vigente), 'Lo deshace el manager')) from _c211 c;
select pg_temp.ok('P1 el manager (aun de ese local) NO deshace una decisión: 42501 y la decisión sigue vigente',
       pg_temp.a('P1') like 'ERR 42501%'
       and (select count(*) from public.fe_emisor_servicio where cedula = pg_temp.ced(1) and location_id = 'prueba-211a' and vigente) = 1,
       pg_temp.a('P1'));
-- Ronda 4 (1-dic, caso 58 en staging): un manager SIN local asignado cae en santa-teresa por mis_locales() (hallazgo 242,
-- mig 091). En local no había FE en santa-teresa y el caso pasaba; en staging hay datos reales y el manager sin local
-- recibió el desglose con montos. Para que muerda en las dos bases: UNA FE ficticia de servicio en santa-teresa (todo se
-- descarta con el ROLLBACK), su emisor confirmado por banco, un egreso parecido (candidato) y otro descartado («No»).
select pg_temp.fe('st58', 580, 58, 'santa-teresa', pg_temp.tt(3), 15000);
select pg_temp.lin('st58', 1, '8410000000000', 'Sp', 15000);
select pg_temp.confirmar('st58k', c.owner_id, 'santa-teresa', 58, true, 'banco', 'servicios') from _c211 c;
select pg_temp.egr('est58', 'santa-teresa', 15000, pg_temp.tt(5));
select pg_temp.egr('est58n', 'santa-teresa', 15050, pg_temp.tt(6));
select pg_temp.como('st58n', c.owner_id, format('select public.fe_servicio_pago_decidir(%L, %L, false)::text', pg_temp.id('st58'), pg_temp.id('est58n')))
  from _c211 c;
select pg_temp.como('P2o', c.owner_id, format('select public.fe_gastos_por_cuenta(null, %L, %L)::text', pg_temp.d(40), pg_temp.d(0))) from _c211 c;
-- el owner, local por local (todos los locales de la base: en staging también los reales)
select pg_temp.como('P2o:' || l.id, c.owner_id, format('select public.fe_gastos_por_cuenta(%L, %L, %L)::text', l.id, pg_temp.d(40), pg_temp.d(0)))
  from _c211 c, public.locations l;
select pg_temp.como('P2a', c.mgr, format('select public.fe_gastos_por_cuenta(null, %L, %L)::text', pg_temp.d(40), pg_temp.d(0))) from _c211 c;
select pg_temp.como('P2b', c.mgrb, format('select public.fe_gastos_por_cuenta(null, %L, %L)::text', pg_temp.d(40), pg_temp.d(0))) from _c211 c;
select pg_temp.como('P2z', c.mgr0, format('select public.fe_gastos_por_cuenta(null, %L, %L)::text', pg_temp.d(40), pg_temp.d(0))) from _c211 c;
select pg_temp.ok('P2 gastos con local null: el manager ve SOLO su local (a = S14; b = 9000 del agua de b); el owner, la suma de todos los locales (con santa-teresa); sin local, nada',
       (pg_temp.j('P2a') ->> 'total_crc')::numeric = (pg_temp.j('S14') ->> 'total_crc')::numeric
       and (pg_temp.j('P2b') ->> 'total_crc')::numeric = 9000
       and (pg_temp.j('P2o') ->> 'total_crc')::numeric
           = (select sum((pg_temp.j('P2o:' || l.id) ->> 'total_crc')::numeric) from public.locations l)
       and (pg_temp.j('P2o:santa-teresa') ->> 'total_crc')::numeric >= 15000   -- la FE ficticia st58 está (la semilla muerde)
       and (pg_temp.j('P2z') ->> 'total_crc')::numeric = 0 and jsonb_array_length(pg_temp.j('P2z') -> 'cuentas') = 0,
       pg_temp.a('P2a') || ' | ' || pg_temp.a('P2b') || ' | ' || pg_temp.a('P2z'));
select pg_temp.como('P2x', c.mgr0, format('select public.fe_gastos_por_cuenta(''prueba-211a'', %L, %L)::text', pg_temp.d(40), pg_temp.d(0))) from _c211 c;
select pg_temp.como('P2s', c.mgr0, format('select public.fe_gastos_por_cuenta(''santa-teresa'', %L, %L)::text', pg_temp.d(40), pg_temp.d(0))) from _c211 c;
select pg_temp.como('P2as', c.mgr, format('select public.fe_gastos_por_cuenta(''santa-teresa'', %L, %L)::text', pg_temp.d(40), pg_temp.d(0))) from _c211 c;
select pg_temp.como('P3z', c.mgr0, 'select public.fe_servicios(null)::text') from _c211 c;
select pg_temp.como('P3s', c.mgr0, 'select public.fe_servicios(''santa-teresa'')::text') from _c211 c;
select pg_temp.como('P3o', c.owner_id, 'select public.fe_servicios(''santa-teresa'')::text') from _c211 c;
select pg_temp.como('P3b', c.mgrb, 'select public.fe_servicios(null)::text') from _c211 c;
select pg_temp.ok('P3 manager sin local: gastos de un local (también santa-teresa) → 42501 y fe_servicios vacío (santa-teresa → 42501); el de a no ve santa-teresa; el de b ve solo b',
       pg_temp.a('P2x') like 'ERR 42501%' and pg_temp.a('P2s') like 'ERR 42501%' and pg_temp.a('P2as') like 'ERR 42501%'
       and jsonb_array_length(pg_temp.j('P3z') -> 'emisores') = 0 and pg_temp.a('P3s') like 'ERR 42501%'
       -- el owner sí ve el emisor ficticio de santa-teresa (la semilla muerde)
       and exists (select 1 from jsonb_array_elements(pg_temp.j('P3o') -> 'emisores') e where e ->> 'cedula' = pg_temp.ced(58))
       and jsonb_array_length(pg_temp.j('P3b') -> 'emisores') > 0
       and (select bool_and(e ->> 'location_id' = 'prueba-211b') from jsonb_array_elements(pg_temp.j('P3b') -> 'emisores') e),
       pg_temp.a('P2x') || ' | ' || pg_temp.a('P2s') || ' | ' || pg_temp.a('P3z') || ' | ' || pg_temp.a('P3s'));
-- P4: las tablas NUEVAS de la 211 (RLS de lectura directa): el manager sin local no lee las decisiones ni los descartes
-- de santa-teresa; el de a, solo las de a
select pg_temp.como('P4z', c.mgr0, 'select (select count(*) from public.fe_emisor_servicio) || ''/'' || (select count(*) from public.fe_servicio_pago_descartes)') from _c211 c;
select pg_temp.como('P4a', c.mgr, 'select (select count(*) from public.fe_emisor_servicio where location_id <> ''prueba-211a'') || ''/'' || (select count(*) from public.fe_emisor_servicio where location_id = ''prueba-211a'')') from _c211 c;
select pg_temp.ok('P4 RLS de fe_emisor_servicio y fe_servicio_pago_descartes: manager sin local 0/0; el de a no ve otros locales y sí el suyo',
       pg_temp.a('P4z') = '0/0'
       and split_part(pg_temp.a('P4a'), '/', 1) = '0' and split_part(pg_temp.a('P4a'), '/', 2)::int > 0
       -- lo que hay que no ver existe: la decisión y el descarte de santa-teresa
       and exists (select 1 from public.fe_emisor_servicio where location_id = 'santa-teresa' and cedula = pg_temp.ced(58) and vigente)
       and exists (select 1 from public.fe_servicio_pago_descartes where cash_movement_id = pg_temp.id('est58n')),
       pg_temp.a('P4z') || ' | ' || pg_temp.a('P4a') || ' | ' || pg_temp.a('st58n'));

-- ═══ V. «¿Es este el pago?» — egresos de Caja parecidos a un servicio por banco (ronda 2, decisión del dueño 1-dic) ═══
-- emisor 16 (seguridad): s16 20000 (T+5), s16b 7000 (T+6), s16c 20000 (T+15: a 10 días, no es «refacturación»)
select pg_temp.fe('s16', 160, 16, 'prueba-211a', pg_temp.tt(5), 20000);  select pg_temp.lin('s16', 1, '8530000000000', 'Sp', 20000);
select pg_temp.fe('s16b', 161, 16, 'prueba-211a', pg_temp.tt(6), 7000);  select pg_temp.lin('s16b', 1, '8530000000000', 'Sp', 7000);
select pg_temp.fe('s16c', 162, 16, 'prueba-211a', pg_temp.tt(15), 20000); select pg_temp.lin('s16c', 1, '8530000000000', 'Sp', 20000);
select pg_temp.egr('e16a', 'prueba-211a', 20000, pg_temp.tt(9));                                -- el pago (4 días después)
select pg_temp.egr('e16c', 'prueba-211a', 7000, pg_temp.tt(8));                                 -- parecido a s16b
select pg_temp.egr('x_fecha', 'prueba-211a', 20000, pg_temp.tt(-5));                            -- 10 días antes de s16: fuera
select pg_temp.egr('x_monto', 'prueba-211a', 20500, pg_temp.tt(9));                             -- fuera del margen (₡200)
select pg_temp.egr('x_local', 'prueba-211b', 20000, pg_temp.tt(9));                             -- otro local
select pg_temp.egr('x_rech', 'prueba-211a', 20000, pg_temp.tt(9), 'egreso_operativo', 'rechazado');
select pg_temp.egr('x_pers', 'prueba-211a', 20000, pg_temp.tt(9), 'egreso_personal');
select pg_temp.egr('x_foto', 'prueba-211a', 20000, pg_temp.tt(8));                              -- tiene foto en la Bandeja
select pg_temp.doc('dx_foto', 163, pg_temp.ced(99), 20000, pg_temp.tt(8), null, 'x_foto');
select pg_temp.como('V1', c.owner_id, 'select public.fe_servicio_pago_candidatos(''prueba-211a'')::text') from _c211 c;
select pg_temp.ok('V1 sin confirmar el emisor (servicio por confirmar) no se buscan candidatos',
       not exists (select 1 from jsonb_array_elements(pg_temp.j('V1') -> 'facturas') f where f ->> 'emisor_cedula' = pg_temp.ced(16)),
       pg_temp.a('V1'));
select pg_temp.confirmar('V2k', c.owner_id, 'prueba-211a', 16, true, 'banco', 'servicios') from _c211 c;
select pg_temp.como('V2', c.owner_id, format('select public.fe_servicio_pago_candidatos(''prueba-211a'', %L)::text', pg_temp.ced(16))) from _c211 c;
-- local b: el agua (emisor 1) confirmada por banco y un egreso del MISMO monto pero en el local a: no es candidato
select pg_temp.confirmar('V2kb', c.owner_id, 'prueba-211b', 1, true, 'banco', 'servicios') from _c211 c;
select pg_temp.egr('x_s13', 'prueba-211a', 9000, pg_temp.tt(12));
select pg_temp.como('V2n', c.owner_id, 'select public.fe_servicio_pago_candidatos(null)::text') from _c211 c;
create function pg_temp.cand(k text, comp text) returns text language sql as
$$ select coalesce((select string_agg(x ->> 'movimiento', ',' order by x ->> 'movimiento') from jsonb_array_elements(f -> 'candidatos') x), '')
     from jsonb_array_elements(pg_temp.j(k) -> 'facturas') f where f ->> 'id' = pg_temp.id(comp)::text $$;
grant execute on function pg_temp.cand(text, text) to public;
select pg_temp.ok('V2 confirmado por banco: s16 tiene UN candidato (el egreso parecido; no los de otra fecha, monto, local, rechazado, personal ni con foto) y s16b el suyo',
       pg_temp.cand('V2', 's16') = pg_temp.id('e16a')::text and pg_temp.cand('V2', 's16b') = pg_temp.id('e16c')::text
       and (select (f #>> '{candidatos,0,dias}')::int from jsonb_array_elements(pg_temp.j('V2') -> 'facturas') f where f ->> 'id' = pg_temp.id('s16')::text) = 4
       -- todos los locales a la vez: cada factura solo con egresos de SU local
       and pg_temp.cand('V2n', 's16') = pg_temp.id('e16a')::text and pg_temp.cand('V2n', 's13') is null,
       pg_temp.a('V2'));
select pg_temp.como('V3m', c.mgr, format('select public.fe_servicio_pago_decidir(%L, %L, true)::text', pg_temp.id('s16'), pg_temp.id('e16a'))) from _c211 c;
select pg_temp.como('V3c', c.cajero, format('select public.fe_servicio_pago_decidir(%L, %L, true)::text', pg_temp.id('s16'), pg_temp.id('e16a'))) from _c211 c;
select pg_temp.como('V3l', c.mgr, 'select public.fe_servicio_pago_candidatos(''prueba-211a'')::text') from _c211 c;
select pg_temp.como('V3b', c.mgr, 'select public.fe_servicio_pago_candidatos(''prueba-211b'')::text') from _c211 c;
select pg_temp.como('V3z', c.mgr0, 'select public.fe_servicio_pago_candidatos(null)::text') from _c211 c;
select pg_temp.como('V3s', c.mgr0, 'select public.fe_servicio_pago_candidatos(''santa-teresa'')::text') from _c211 c;   -- ronda 4
select pg_temp.como('V3o', c.owner_id, 'select public.fe_servicio_pago_candidatos(''santa-teresa'')::text') from _c211 c;
select pg_temp.ok('V3 permisos: manager y cajero no deciden (42501, sin grupo); el manager ve los de su local, no los del otro (42501); sin local, nada',
       pg_temp.a('V3m') like 'ERR 42501%' and pg_temp.a('V3c') like 'ERR 42501%'
       and not exists (select 1 from public.fe_pago_grupos g where g.cash_movement_id = pg_temp.id('e16a'))
       and pg_temp.cand('V3l', 's16') = pg_temp.id('e16a')::text and pg_temp.a('V3b') like 'ERR 42501%'
       and jsonb_array_length(pg_temp.j('V3z') -> 'facturas') = 0 and jsonb_array_length(pg_temp.j('V3z') -> 'unidos') = 0
       -- ronda 4: el manager sin local tampoco ve santa-teresa pidiéndolo (42501); el owner sí ve su candidato (la semilla muerde)
       and pg_temp.a('V3s') like 'ERR 42501%' and pg_temp.cand('V3o', 'st58') = pg_temp.id('est58')::text
       and pg_temp.anon(format('select public.fe_servicio_pago_decidir(%L, %L, true)::text', pg_temp.id('s16'), pg_temp.id('e16a'))) like 'ERR%'
       and pg_temp.anon('select public.fe_servicio_pago_candidatos(null)::text') like 'ERR%'
       and pg_temp.anon('select count(*)::text from public.fe_servicio_pago_descartes') like 'ERR%',
       pg_temp.a('V3m') || ' | ' || pg_temp.a('V3b') || ' | ' || pg_temp.a('V3z') || ' | ' || pg_temp.a('V3s'));
select pg_temp.como('V4d', c.owner_id, format('select public.fe_servicio_pago_decidir(%L, %L, true)::text', pg_temp.id('s16'), pg_temp.id('e16a'))) from _c211 c;
select pg_temp.leer('V4');
select pg_temp.como('V4k', c.owner_id, 'select public.fe_servicio_pago_candidatos(''prueba-211a'')::text') from _c211 c;
select pg_temp.ok('V4 «Sí» → se une como pago por Caja (1 fila de fe_pago_grupos): s16 sigue sin recepción, pago_via grupo con ese egreso, y deja de ofrecerse',
       pg_temp.j('V4d') ->> 'resultado' = 'unido'
       and pg_temp.e('V4', 's16') = 'servicio_sin_recepcion' and pg_temp.cj('V4', 's16') ->> 'pago_via' = 'grupo'
       and pg_temp.cj('V4', 's16') ->> 'pago_movimiento' = pg_temp.id('e16a')::text
       and (select count(*) from public.fe_pago_grupos g where g.vigente and g.cash_movement_id = pg_temp.id('e16a')) = 1
       and pg_temp.cand('V4k', 's16') is null, pg_temp.a('V4d'));
select pg_temp.ok('V6 el egreso ya unido no se ofrece para otra factura del mismo monto (s16c queda sin candidatos)',
       pg_temp.cand('V4k', 's16c') is null and pg_temp.cand('V2', 's16c') = pg_temp.id('e16a')::text, pg_temp.a('V4k'));
select pg_temp.como('V5d', c.contador, format('select public.fe_servicio_pago_decidir(%L, %L, false, %L)::text', pg_temp.id('s16b'), pg_temp.id('e16c'), 'Es un pago de otra cosa')) from _c211 c;
select pg_temp.leer('V5');
select pg_temp.como('V5k', c.owner_id, 'select public.fe_servicio_pago_candidatos(''prueba-211a'')::text') from _c211 c;
select pg_temp.ok('V5 «No» → s16b sigue por banco (servicio_sin_recepcion, pago_via banco), el descarte queda registrado y no se vuelve a ofrecer',
       pg_temp.j('V5d') ->> 'resultado' = 'descartado'
       and pg_temp.e('V5', 's16b') = 'servicio_sin_recepcion' and pg_temp.cj('V5', 's16b') ->> 'pago_via' = 'banco'
       and (select count(*) from public.fe_servicio_pago_descartes x where x.comprobante_id = pg_temp.id('s16b') and x.cash_movement_id = pg_temp.id('e16c')
              and x.rol = 'contador' and x.nota = 'Es un pago de otra cosa') = 1
       and pg_temp.cand('V5k', 's16b') is null, pg_temp.a('V5d'));
select pg_temp.como('V6a', c.owner_id, format('select public.fe_servicio_pago_decidir(%L, %L, true)::text', pg_temp.id('s16c'), pg_temp.id('e16a'))) from _c211 c;
select pg_temp.como('V6b', c.owner_id, format('select public.fe_servicio_pago_decidir(%L, %L, true)::text', pg_temp.id('s16'), pg_temp.id('e16a'))) from _c211 c;
select pg_temp.como('V6c', c.owner_id, format('select public.fe_servicio_pago_decidir(%L, %L, true)::text', pg_temp.id('s16'), pg_temp.id('x_monto'))) from _c211 c;
select pg_temp.ok('V6b la base revalida: unir un egreso ya unido, repetir el «Sí» o un egreso fuera del margen → 22023 (sin filas nuevas)',
       pg_temp.a('V6a') like 'ERR 22023%' and pg_temp.a('V6b') like 'ERR 22023%' and pg_temp.a('V6c') like 'ERR 22023%'
       and (select count(*) from public.fe_pago_grupos g where g.cash_movement_id = pg_temp.id('e16a')) = 1,
       pg_temp.a('V6a') || ' | ' || pg_temp.a('V6b') || ' | ' || pg_temp.a('V6c'));
-- deshacer el grupo (función de la 207) → la factura vuelve a «por banco» y el egreso vuelve a ser candidato
select pg_temp.como('V7d', c.owner_id, format('select public.fe_pago_grupo_deshacer(%L, %L)::text', pg_temp.id('e16a'), 'prueba')) from _c211 c;
select pg_temp.como('V7', c.owner_id, 'select public.fe_servicio_pago_candidatos(''prueba-211a'')::text') from _c211 c;
select pg_temp.ok('V7 deshacer el pago agrupado (Caja) → s16 vuelve a ofrecer el egreso',
       pg_temp.j('V7d') ->> 'resultado' = 'deshecho' and pg_temp.cand('V7', 's16') = pg_temp.id('e16a')::text, pg_temp.a('V7'));
-- ronda 3: «Deshacer: no era este pago» — solo owner y contador, EN LA BASE (también por la función de la 207)
select pg_temp.como('V8s', c.contador, format('select public.fe_servicio_pago_decidir(%L, %L, true)::text', pg_temp.id('s16'), pg_temp.id('e16a'))) from _c211 c;
select pg_temp.como('V8u', c.owner_id, 'select public.fe_servicio_pago_candidatos(''prueba-211a'')::text') from _c211 c;
select pg_temp.como('V8m', c.mgr, format('select public.fe_servicio_pago_deshacer(%L, %L)::text', pg_temp.id('s16'), 'no era')) from _c211 c;
select pg_temp.como('V8g', c.mgr, format('select public.fe_pago_grupo_deshacer(%L, %L)::text', pg_temp.id('e16a'), 'no era')) from _c211 c;
select pg_temp.como('V8n', c.contador, format('select public.fe_servicio_pago_deshacer(%L, %L)::text', pg_temp.id('s16'), ' ')) from _c211 c;
select pg_temp.ok('V8 el manager no deshace un pago unido por «Sí» (ni con la función de la 207): 42501 y sigue unido; sin nota → 22023; aparece en «unidos»',
       pg_temp.j('V8s') ->> 'resultado' = 'unido'
       and pg_temp.a('V8m') like 'ERR 42501 Un pago unido lo deshace%'   -- la función misma, no solo el trigger
       and pg_temp.a('V8g') like 'ERR 42501%' and pg_temp.a('V8n') like 'ERR 22023%'
       and (select count(*) from public.fe_pago_grupos g where g.vigente and g.cash_movement_id = pg_temp.id('e16a') and g.origen = 'candidato_211') = 1
       and exists (select 1 from jsonb_array_elements(pg_temp.j('V8u') -> 'unidos') u
                    where u ->> 'id' = pg_temp.id('s16')::text and u ->> 'movimiento' = pg_temp.id('e16a')::text),
       pg_temp.a('V8m') || ' | ' || pg_temp.a('V8g') || ' | ' || pg_temp.a('V8n'));
select pg_temp.como('V8d', c.contador, format('select public.fe_servicio_pago_deshacer(%L, %L)::text', pg_temp.id('s16'), 'Era el pago de otra cosa')) from _c211 c;
select pg_temp.leer('V8l');
select pg_temp.como('V8k', c.owner_id, 'select public.fe_servicio_pago_candidatos(''prueba-211a'')::text') from _c211 c;
select pg_temp.como('V8x', c.contador, format('select public.fe_servicio_pago_deshacer(%L, %L)::text', pg_temp.id('s16'), 'Otra vez')) from _c211 c;
select pg_temp.ok('V8b el contador deshace con nota: queda el rastro (quién, cuándo, nota), s16 vuelve a «por banco» y el egreso vuelve a ofrecerse; segunda vez → no_habia',
       pg_temp.j('V8d') ->> 'resultado' = 'deshecho'
       and pg_temp.e('V8l', 's16') = 'servicio_sin_recepcion' and pg_temp.cj('V8l', 's16') ->> 'pago_via' = 'banco'
       and pg_temp.cand('V8k', 's16') = pg_temp.id('e16a')::text
       and not exists (select 1 from jsonb_array_elements(pg_temp.j('V8k') -> 'unidos') u where u ->> 'id' = pg_temp.id('s16')::text)
       and (select count(*) from public.fe_pago_grupos g, _c211 c where g.cash_movement_id = pg_temp.id('e16a') and not g.vigente
              and g.origen = 'candidato_211' and g.deshecho_por = c.contador and g.deshecho_en is not null and g.nota = 'Era el pago de otra cosa') = 1
       and pg_temp.j('V8x') ->> 'resultado' = 'no_habia', pg_temp.a('V8d'));
insert into public.fe_pago_grupos (cash_movement_id, comprobante_id, location_id, confirmado_por, confirmado_rol)
select pg_temp.id('x_s13'), pg_temp.id('s5'), 'prueba-211a', c.mgr, 'manager' from _c211 c;   -- un grupo de la 207 (sin origen)
select pg_temp.como('V8o', c.mgr, format('select public.fe_pago_grupo_deshacer(%L)::text', pg_temp.id('x_s13'))) from _c211 c;
select pg_temp.ok('V8c el resto de los pagos agrupados (207) no cambia: el manager sigue deshaciendo los suyos; anon no ejecuta el deshacer nuevo',
       pg_temp.j('V8o') ->> 'resultado' = 'deshecho' and not has_function_privilege('anon', 'public.fe_servicio_pago_deshacer(uuid,text)', 'execute'), pg_temp.a('V8o'));
-- ronda 3: el egreso trae un proveedor DISTINTO al vinculado al emisor → se avisa (no se bloquea)
insert into public.fe_emisor_proveedor (cedula, supplier_id) values (pg_temp.ced(16), pg_temp.id('sup13'));
select pg_temp.fe('s16d', 164, 16, 'prueba-211a', pg_temp.tt(16), 3300); select pg_temp.lin('s16d', 1, '8530000000000', 'Sp', 3300);
select pg_temp.egr('e16d', 'prueba-211a', 3300, pg_temp.tt(17), 'egreso_operativo', 'aprobado', pg_temp.id('sup12'));
select pg_temp.egr('e16e', 'prueba-211a', 3320, pg_temp.tt(18), 'egreso_operativo', 'aprobado', pg_temp.id('sup13'));
select pg_temp.egr('e16f', 'prueba-211a', 3300, pg_temp.tt(18));
select pg_temp.como('V9', c.owner_id, format('select public.fe_servicio_pago_candidatos(''prueba-211a'', %L)::text', pg_temp.ced(16))) from _c211 c;
select pg_temp.ok('V9 proveedor distinto: el egreso de otro proveedor sale marcado; el del mismo proveedor y el sin proveedor no; dice el proveedor del emisor',
       (select string_agg((k ->> 'movimiento') || '=' || (k ->> 'proveedor_distinto'), ',' order by k ->> 'movimiento')
          from jsonb_array_elements(pg_temp.j('V9') -> 'facturas') f, jsonb_array_elements(f -> 'candidatos') k where f ->> 'id' = pg_temp.id('s16d')::text)
       = (select string_agg(x.m || '=' || x.d, ',' order by x.m) from (values (pg_temp.id('e16d')::text, 'true'), (pg_temp.id('e16e')::text, 'false'), (pg_temp.id('e16f')::text, 'false')) x(m, d))
       and (select f ->> 'proveedor_emisor' from jsonb_array_elements(pg_temp.j('V9') -> 'facturas') f where f ->> 'id' = pg_temp.id('s16d')::text) = 'Proveedor de prueba 211-13',
       pg_temp.a('V9'));

-- D5 y cascada
select pg_temp.cola('D5');
select pg_temp.confirmar('D5c', c.owner_id, 'prueba-211a', 13, true, 'banco', 'servicios') from _c211 c;
select pg_temp.cola('D5d');
select pg_temp.ok('D5 la línea de división 63 de un emisor confirmado NO toma la cuenta sola: sigue en la cola, clase servicio_cabys',
       pg_temp.j('D5c') ->> 'resultado' = 'confirmado'
       and exists (select 1 from jsonb_array_elements(pg_temp.j('D5d') -> 'grupos') g
                     where g ->> 'proveedor' = pg_temp.ced(13) and g ->> 'clase' = 'servicio_cabys'), pg_temp.a('D5c'));
select pg_temp.ok('Ka cascada (a): la regla a producto sobre la línea de servicio (CABYS 87) gana y sale en «servicios asociados a un producto»',
       exists (select 1 from jsonb_array_elements(pg_temp.j('D5') -> 'servicios_producto') x
                where x ->> 'proveedor' = pg_temp.ced(5) and x ->> 'regla_codigo' = 'FLETE' and x ->> 'clase' = 'servicio_cabys')
       and jsonb_array_length(pg_temp.j('D5') -> 'servicios_producto') = 1, pg_temp.j('D5') ->> 'servicios_producto');
select pg_temp.ok('Kc cascada (c): emisor confirmado con cuenta → su línea de servicio no queda pendiente en la cola',
       not exists (select 1 from jsonb_array_elements(pg_temp.j('D5') -> 'grupos') g where g ->> 'proveedor' = pg_temp.ced(1)));
select pg_temp.ok('Kd cada grupo de la cola trae su clase (calculada con la unidad cruda) y la unidad del XML',
       (select bool_and(g ? 'clase' and g ? 'unidad_fe') from jsonb_array_elements(pg_temp.j('D5') -> 'grupos') g));

-- ═══ H. Fotos ↔ FE históricas ═════════════════════════════════════════════════════════════════════════════════════
-- H12 (ronda 2): UNA FE histórica (emisor 15) y DOS fotos sin clave que calzan (a 3 y a 5 días): 1 a 1
select pg_temp.fe('h12', 120, 15, 'prueba-211a', pg_temp.tt(-2), 5500);  select pg_temp.lin('h12', 1, '2300000000000', 'Kg', 5500, 'H12');
select pg_temp.mov('mh12a', 'sup15', 'prueba-211a', 5500);
select pg_temp.doc('dh12a', 121, pg_temp.ced(15), 5500, pg_temp.tt(1), null, 'mh12a');
select pg_temp.mov('mh12b', 'sup15', 'prueba-211a', 5500);
select pg_temp.doc('dh12b', 122, pg_temp.ced(15), 5480, pg_temp.tt(3), null, 'mh12b');
select pg_temp.leer('H');
select pg_temp.ok('H1 foto anterior al corte con la clave de una FE histórica → fe_historica con su comprobante',
       pg_temp.re('H', 'dh1') = 'fe_historica' and pg_temp.rj('H', 'dh1') #>> '{historica,id}' = pg_temp.id('h1')::text
       and (pg_temp.rj('H', 'dh1') ->> 'historicas_posibles')::int = 1, pg_temp.rj('H', 'dh1')::text);
select pg_temp.cola('Hc');
select pg_temp.ok('H2 foto POSTERIOR al corte, sin clave, FE histórica 4 días antes → fe_historica; no está en la cola; no se confirma (22023)',
       pg_temp.re('H', 'dh2') = 'fe_historica' and pg_temp.rj('H', 'dh2') #>> '{historica,id}' = pg_temp.id('h2')::text
       and not exists (select 1 from jsonb_array_elements(pg_temp.j('Hc') -> 'fotos') f where f ->> 'document_id' = pg_temp.id('dh2')::text)
       and pg_temp.foto_confirmar(c.owner_id, 'dh2', pg_temp.id('p4')) like 'ERR 22023%', pg_temp.rj('H', 'dh2')::text) from _c211 c;
select pg_temp.ok('H3 igual pero a 9 días → sigue falta_fe_vencida (y en la cola)',
       pg_temp.re('H', 'dh3') = 'falta_fe_vencida'
       and exists (select 1 from jsonb_array_elements(pg_temp.j('Hc') -> 'fotos') f where f ->> 'document_id' = pg_temp.id('dh3')::text), pg_temp.re('H', 'dh3'));
select pg_temp.leer('Hb', 'prueba-211b');
select pg_temp.ok('H4 total fuera del margen, otra moneda u otro local → no empareja',
       pg_temp.re('H', 'dh4a') = 'falta_fe_vencida' and pg_temp.re('H', 'dh4b') = 'falta_fe_vencida' and pg_temp.re('Hb', 'dh4c') = 'falta_fe_vencida',
       pg_temp.re('H', 'dh4a') || ' ' || pg_temp.re('H', 'dh4b') || ' ' || pg_temp.re('Hb', 'dh4c'));
select pg_temp.ok('H5 dos FE históricas calzan con la misma foto → fe_historica, 2 posibles, sin elegir; no se confirma',
       pg_temp.re('H', 'dh5') = 'fe_historica' and (pg_temp.rj('H', 'dh5') ->> 'historicas_posibles')::int = 2
       and pg_temp.rj('H', 'dh5') -> 'historica' = 'null'::jsonb
       and pg_temp.foto_confirmar(c.owner_id, 'dh5', pg_temp.id('p4')) like 'ERR 22023%', pg_temp.rj('H', 'dh5')::text) from _c211 c;
select pg_temp.ok('H12 dos fotos y UNA FE histórica → 1 a 1: la más cercana (3 días) queda fe_historica con esa FE; la otra sigue como estaba',
       pg_temp.re('H', 'dh12a') = 'fe_historica' and pg_temp.rj('H', 'dh12a') #>> '{historica,id}' = pg_temp.id('h12')::text
       and pg_temp.re('H', 'dh12b') = 'falta_fe_vencida' and (pg_temp.rj('H', 'dh12b') ->> 'historicas_posibles')::int = 0,
       pg_temp.re('H', 'dh12a') || ' ' || pg_temp.re('H', 'dh12b'));
select pg_temp.ok('H8 foto anterior al corte sin candidata → anterior_al_corte (D7)', pg_temp.re('H', 'dh8') = 'anterior_al_corte', pg_temp.re('H', 'dh8'));
select pg_temp.ok('H9 foto de proveedor «no emite FE» sin candidata → recibo_sin_fe, igual que hoy', pg_temp.re('H', 'dh9') = 'recibo_sin_fe', pg_temp.re('H', 'dh9'));
select pg_temp.ok('H10 FE histórica rechazada por Hacienda no es candidata', pg_temp.re('H', 'dh10') = 'falta_fe_vencida', pg_temp.re('H', 'dh10'));
select pg_temp.ok('H* el cruce por clave de la 207 sigue mandando (la foto de S7 cruza con su FE, no con una histórica)',
       pg_temp.rj('H', 'd7') ->> 'comprobante_id' = pg_temp.id('s7')::text and pg_temp.re('H', 'd7') = 'conciliada');
-- H6 / H7 / H11 / M2 / 265: sincronizar
select pg_temp.sync('H6');
select pg_temp.ok('H6 el movimiento de foto confirmado antes de la 211 queda «reemplazado» (fe_historica); una sola compra vigente',
       (select m.estado || ':' || m.motivo_estado from public.inv_movimientos m where m.document_id = pg_temp.id('dh6')) = 'reemplazado:fe_historica'
       and (select count(*) from public.inv_movimientos m where m.producto_id = pg_temp.id('p3') and m.estado = 'vigente') = 1
       and (select m.origen from public.inv_movimientos m where m.producto_id = pg_temp.id('p3') and m.estado = 'vigente') = 'fe',
       pg_temp.a('H6'));
select pg_temp.ok('M2 FE «ok» sin fecha y con regla: sincronizar NO falla, 0 movimientos de esa FE, sale en inv_cola.sin_fecha',
       pg_temp.a('H6') like '{%' and not exists (select 1 from public.inv_movimientos m where m.fe_comprobante_id = pg_temp.id('z2'))
       and pg_temp.cola('M2c') like '{%'
       and exists (select 1 from jsonb_array_elements(pg_temp.j('M2c') -> 'sin_fecha') x where x ->> 'clave_fin' = right(pg_temp.clave(202), 10)),
       pg_temp.a('H6'));
select pg_temp.ok('265 la línea con costo que redondea a 0 se salta (costo_cero = 1), no aborta el local, y sale en inv_cola.costo_cero',
       (pg_temp.j('H6') ->> 'costo_cero')::int = 1 and (pg_temp.j('H6') ->> 'insertados')::int > 0
       and not exists (select 1 from public.inv_movimientos m where m.fe_comprobante_id = pg_temp.id('z1'))
       and exists (select 1 from jsonb_array_elements(pg_temp.j('M2c') -> 'costo_cero') x where x ->> 'clave_fin' = right(pg_temp.clave(201), 10)),
       pg_temp.a('H6'));
select pg_temp.sync('H11');
select pg_temp.ok('H11 sincronizar dos veces seguidas: la segunda no inserta ni reemplaza nada',
       (pg_temp.j('H11') ->> 'insertados')::int = 0 and (pg_temp.j('H11') ->> 'reemplazados')::int = 0 and (pg_temp.j('H11') ->> 'revividos')::int = 0,
       pg_temp.a('H11'));
insert into public.fe_clasificaciones (comprobante_id, clase, por, rol) select pg_temp.id('h6'), 'personal', c.owner_id, 'owner' from _c211 c;
select pg_temp.sync('H7');
select pg_temp.ok('H7 la FE histórica pasa a «personal» → el movimiento de foto vuelve a vigente (fe_descruzada)',
       (select m.estado || ':' || m.motivo_estado from public.inv_movimientos m where m.document_id = pg_temp.id('dh6')) = 'vigente:fe_descruzada'
       and (pg_temp.j('H7') ->> 'revividos')::int = 1
       and (select count(*) from public.inv_movimientos m where m.producto_id = pg_temp.id('p3') and m.estado = 'vigente') = 1, pg_temp.a('H7'));
select pg_temp.ok('H7b sin cambios no se mueve: otra corrida deja todo igual', (pg_temp.sync('H7b') like '{%') and (pg_temp.j('H7b') ->> 'revividos')::int = 0
       and (pg_temp.j('H7b') ->> 'reemplazados')::int = 0, pg_temp.a('H7b'));
select pg_temp.ok('H* avisos: ninguno de los estados nuevos es «falta FE vencida» ni «FE sin recepción»',
       not exists (select 1 from jsonb_array_elements(pg_temp.j('H') -> 'recepciones') x
                    where x ->> 'document_id' in (pg_temp.id('dh1')::text, pg_temp.id('dh2')::text, pg_temp.id('dh5')::text, pg_temp.id('dh8')::text)
                      and x ->> 'estado' in ('falta_fe', 'falta_fe_vencida')));

-- ═══ 90–92. Guarda y vuelta atrás ═════════════════════════════════════════════════════════════════════════════════
do $g90$
begin
  begin
    execute @@211_texto@@;
    insert into _r211 (caso, ok, detalle) values ('90 la guarda frena una segunda corrida', false, 'corrió dos veces');
  exception when others then
    insert into _r211 (caso, ok, detalle) values ('90 la guarda frena una segunda corrida', sqlerrm like '211: %ya existen%', sqlerrm);
  end;
end
$g90$;
-- 92: vuelta atrás (antes del 91, que necesita la base SIN la 211)
-- @@211_rollback@@
select pg_temp.ok('92 la vuelta atrás deja los tres cuerpos de la 209/210 (md5), borra las funciones nuevas y CONSERVA la tabla de decisiones',
       (select string_agg(p.proname || '=' || md5(regexp_replace(p.prosrc, '\s', '', 'g')), ',' order by p.proname) from pg_proc p
         where p.pronamespace = 'public'::regnamespace and p.proname in ('fe_conciliacion', 'inv_cola', 'inv_compras_sincronizar'))
       = 'fe_conciliacion=d2d5e0f9d5cc1c6fa5025b317c19dfc5,inv_cola=a13f78a5f151f1f5b42e8dcd5caf5850,inv_compras_sincronizar=4d34a84d6557638bda027405171d4d05'
       and to_regprocedure('public.fe_clase_linea(text,text)') is null and to_regprocedure('public.fe_servicios(text)') is null
       and to_regprocedure('public.fe_gastos_por_cuenta(text,date,date)') is null
       and to_regprocedure('public.fe_emisor_servicio_confirmar(text,text,boolean,text,text,text)') is null
       and to_regprocedure('public.fe_emisor_servicio_deshacer(uuid,text)') is null
       and to_regprocedure('public.fe_servicio_pago_candidatos(text,text)') is null
       and to_regprocedure('public.fe_servicio_pago_decidir(uuid,uuid,boolean,text)') is null
       and to_regprocedure('public.fe_servicio_pago_deshacer(uuid,text)') is null
       and to_regprocedure('public._fe211_puede_local(text)') is null   -- ronda 4
       and not exists (select 1 from pg_trigger where tgname = 'trg_fe_pago_grupos_candidato')
       and to_regclass('public.fe_emisor_servicio') is not null and to_regclass('public.fe_servicio_pago_descartes') is not null);
select pg_temp.ok('92b con la base vieja, la foto H6 sigue en su movimiento (los movimientos fe_historica vuelven a vigente)',
       not exists (select 1 from public.inv_movimientos m where m.estado = 'reemplazado' and m.motivo_estado = 'fe_historica'));
-- 91: la guarda md5 (sobre la base vieja que dejó la vuelta atrás)
do $g91$
begin
  -- un cuerpo vivo distinto (otra versión de inv_cola) → la 211 se para sin tocar nada
  begin
    execute replace(pg_get_functiondef('public.inv_cola(text)'::regprocedure), 'v_conc jsonb;', 'v_conc jsonb; -- otra versión');
    execute @@211_texto@@;
    insert into _r211 (caso, ok, detalle) values ('91 la guarda md5 frena si un cuerpo vivo es otra versión', false, 'corrió igual');
  exception when others then
    insert into _r211 (caso, ok, detalle) values ('91 la guarda md5 frena si un cuerpo vivo es otra versión',
                                                  sqlerrm like '211: public.inv_cola no es la de la 209/210%', sqlerrm);
  end;
end
$g91$;
-- 93: reaplicar después de la vuelta atrás corre y REUSA la tabla de decisiones (no se pierde nada)
create temp table _dec211 on commit drop as select count(*) as n from public.fe_emisor_servicio;
do $g93$
begin
  execute @@211_texto@@;
  insert into _r211 (caso, ok, detalle) values ('93 reaplicar después de la vuelta atrás corre y conserva las decisiones',
    to_regprocedure('public.fe_clase_linea(text,text)') is not null
    and (select count(*) from public.fe_emisor_servicio) = (select n from _dec211) and (select n from _dec211) > 0, null);
exception when others then
  insert into _r211 (caso, ok, detalle) values ('93 reaplicar después de la vuelta atrás corre y conserva las decisiones', false, sqlerrm);
end
$g93$;

-- @@fin@@
select n, case when ok then 'ok  ' else 'FALLA' end as r, caso, case when not ok then left(detalle, 400) end as detalle from _r211 order by n;
select 'RESUMEN ' || count(*) filter (where ok) || '/' || count(*) || case when bool_and(ok) then ' TODO OK' else ' HAY FALLAS' end from _r211;
rollback;
