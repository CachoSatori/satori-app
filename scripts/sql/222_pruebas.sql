-- 222_pruebas · contenido por unidad (mig 222, SPEC-contenido-por-unidad §5, pieza 3).
-- Transacción que termina en ROLLBACK (o en un ERROR con el resumen, modo conector): no deja nada. LOCALES FICTICIOS
-- 'prueba-222a' y 'prueba-222b', cédulas con patrón obvio (3101000222NN), «Proveedor de prueba 222-N», usuarios, claves y
-- montos inventados. Necesita una base SIN la 222 y CON la 218: staging (ledger 218 o más) o un Postgres 16 local armado con
-- `HASTA=221 bash scripts/sql/local_armar_base.sh <base>` (+ preludios con --local: R38). Se arma y se corre con
-- scripts/sql/222_pruebas.py. Nunca contra PROD.
-- Es el CUERPO: el .py lo envuelve (begin, preludio, la tabla _txt222 con la migración —rota a propósito con --mutar— y la
-- vuelta atrás como texto, y el final: filas en psql, o un ERROR con el resumen JSON en el modo conector, que además corre
-- todas las mutaciones en UNA llamada). Marcadores que llena el .py: los md5 esperados (de la migración SANA).
-- Casos: C contrato de inv_costos (antes = después menos 3 claves) · K claves nuevas y costo por unidad base · R relleno ·
-- X restricciones · M permisos de inv_producto_contenido por rol (D6-bis) · P inv_producto_crear (las dos firmas) ·
-- B bitácora (solo inserta, RLS) · A «Asociar igual» (D10) · L inv_contenido_pendientes · G grants · N lo que no se toca ·
-- 90–96 guarda, vuelta atrás y reaplicar.
set local check_function_bodies = off;
do $esquema222$
begin
  if to_regprocedure('public._inv_costo_referencia(uuid,jsonb)') is null then
    raise exception '222_pruebas: falta la 218';
  end if;
  if to_regclass('public.inv_producto_contenido_bitacora') is not null then
    raise exception '222_pruebas: la 222 ya está aplicada en esta base';
  end if;
end
$esquema222$;
create temp table _r222 (n serial, caso text, ok boolean, detalle text) on commit drop;
grant all on _r222 to public;
grant usage on sequence _r222_n_seq to public;
create temp table _id222 (k text primary key, id uuid) on commit drop;
grant all on _id222 to public;
create temp table _antes222 (k text primary key, v jsonb) on commit drop;
create temp table _md5_222 (k text primary key, v text) on commit drop;
-- resultado de una llamada con efecto, guardado en una sentencia; se mira en la SIGUIENTE (otra foto: una subconsulta de la
-- misma sentencia no ve lo que escribió una función llamada en ella)
create temp table _res222 (k text primary key, v text) on commit drop;

create temp table _c222 on commit drop as
select '00000000-0000-4000-8222-0000000000b1'::uuid as owner_id,
       '00000000-0000-4000-8222-0000000000c1'::uuid as contador,
       '00000000-0000-4000-8222-0000000000a1'::uuid as mgr_a,
       '00000000-0000-4000-8222-0000000000a2'::uuid as mgr_a2,
       '00000000-0000-4000-8222-0000000000a3'::uuid as mgr_b,
       '00000000-0000-4000-8222-0000000000d1'::uuid as cajero,
       '00000000-0000-4000-8222-0000000000e1'::uuid as ex_owner;
grant select on _c222 to public;
insert into public.locations (id, name, is_active) values ('prueba-222a', 'Local de prueba 222a', false),
  ('prueba-222b', 'Local de prueba 222b', false) on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data)
select x, '{"full_name":"Ficticio 222"}'::jsonb from _c222 c, unnest(array[c.owner_id, c.contador, c.mgr_a, c.mgr_a2, c.mgr_b, c.cajero, c.ex_owner]) x;
update public.profiles p set role = 'owner'::public.user_role, is_active = true from _c222 c where p.id in (c.owner_id, c.ex_owner);
update public.profiles p set role = 'contador'::public.user_role, is_active = true from _c222 c where p.id = c.contador;
update public.profiles p set role = 'manager'::public.user_role, is_active = true from _c222 c where p.id in (c.mgr_a, c.mgr_a2, c.mgr_b);
update public.profiles p set role = 'cajero'::public.user_role, is_active = true from _c222 c where p.id = c.cajero;
insert into public.profile_locations (profile_id, location_id)
select x, 'prueba-222a' from _c222 c, unnest(array[c.mgr_a, c.mgr_a2, c.ex_owner, c.cajero]) x
union all select mgr_b, 'prueba-222b' from _c222;

-- ── utilidades ─────────────────────────────────────────────────────────────────────────────────────────────────────
create function pg_temp.id(k text) returns uuid language sql as $$ select id from _id222 where _id222.k = $1 $$;
create function pg_temp.u(k text) returns uuid language sql as
$$ select case k when 'owner' then owner_id when 'contador' then contador when 'mgr_a' then mgr_a when 'mgr_a2' then mgr_a2
                 when 'mgr_b' then mgr_b when 'cajero' then cajero when 'ex_owner' then ex_owner end from _c222 $$;
create function pg_temp.d(n integer) returns date language sql stable as $$ select (now() at time zone 'America/Costa_Rica')::date - n $$;
create function pg_temp.ced(n integer) returns text language sql immutable as $$ select '3101000222' || lpad(n::text, 2, '0') $$;
create function pg_temp.ver(quien text, q text) returns text language plpgsql as $$
declare r text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.u(quien), 'role', 'authenticated')::text, true);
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
-- como postgres, dentro de un savepoint: devuelve 'ok' o 'ERR sqlstate'
create function pg_temp.pg(q text) returns text language plpgsql as $$
begin
  execute q;
  return 'ok';
exception when others then return 'ERR ' || sqlstate || ' ' || sqlerrm;
end $$;
-- una consulta como postgres: su resultado como texto, o 'ERR …'
create function pg_temp.q(q text) returns text language plpgsql as $$
declare r text;
begin
  execute q into r;
  return r;
exception when others then return 'ERR ' || sqlstate || ' ' || sqlerrm;
end $$;
create function pg_temp.g(k text, v text) returns void language sql as
$$ insert into _res222 values (k, v) on conflict (k) do update set v = excluded.v $$;
create function pg_temp.r(k text) returns jsonb language sql as $$ select pg_temp.js((select v from _res222 where _res222.k = $1)) $$;
create function pg_temp.rt(k text) returns text language sql as $$ select v from _res222 where _res222.k = $1 $$;
create function pg_temp.ok(caso text, cond boolean, detalle text default null) returns void language sql as
$$ insert into _r222 (caso, ok, detalle) values (caso, coalesce(cond, false), detalle) $$;
create function pg_temp.js(t text) returns jsonb language sql immutable as $$ select case when t like '{%' or t like '[%' then t::jsonb end $$;
create function pg_temp.prod(k text, loc text, unidad text, cat text, activo boolean default true) returns uuid language plpgsql as $$
declare i uuid;
begin
  insert into public.inv_productos (location_id, nombre, unidad, area, categoria, cuenta_pl, activo, creado_por, creado_rol)
  select loc, 'Artículo de prueba 222 ' || k, unidad, 'cocina', cat, 'alimentos', activo, c.owner_id, 'owner' from _c222 c
  returning id into i;
  insert into _id222 values (k, i) on conflict on constraint _id222_pkey do update set id = excluded.id;
  return i;
end $$;
create function pg_temp.fe(k text, loc text, n integer, emisor integer, dias integer) returns uuid language plpgsql as $$
declare i uuid; t timestamptz := (pg_temp.d(dias) + time '10:00') at time zone 'America/Costa_Rica';
begin
  insert into public.fe_comprobantes (location_id, clave, tipo, version_xml, consecutivo, fecha_emision, emisor_cedula, emisor_nombre,
                                      moneda, tipo_cambio, total_venta_neta, total_impuesto, total_comprobante,
                                      xml_path, xml_sha256, estado_parseo, fuente, recibido_en)
  values (loc, '506031226310100022200' || lpad(n::text, 20, '0') || '100000222', 'factura', '4.4', lpad(n::text, 20, '0'), t,
          pg_temp.ced(emisor), 'Proveedor de prueba 222-' || emisor, 'CRC', 1, 1000, 0, 1000,
          'prueba-222/' || n || '.xml', md5('222-' || n) || md5('222b-' || n), 'ok', 'prueba-222', t)
  returning id into i;
  insert into _id222 values (k, i) on conflict on constraint _id222_pkey do update set id = excluded.id;
  return i;
end $$;
create function pg_temp.lin(fe text, n integer, codigo text, detalle text, uc text) returns void language sql as $$
  insert into public.fe_lineas (comprobante_id, numero_linea, cabys, codigo_comercial, detalle, cantidad, unidad, unidad_comercial,
                                precio_unitario, monto_total, subtotal, impuesto_neto, total_linea)
  values (pg_temp.id(fe), n, '2300000000000', codigo, detalle, 1, 'Unid', uc, 1000, 1000, 1000, 0, 1000)
$$;
create function pg_temp.regla(k text, loc text, emisor integer, codigo text, prod text, factor numeric, vigente boolean default true)
returns uuid language plpgsql as $$
declare i uuid;
begin
  insert into public.inv_linea_producto (location_id, proveedor, llave, codigo_comercial, cabys, detalle_norm, unidad, producto_id,
                                         factor, creado_por, creado_rol, vigente, reemplazado_en)
  select loc, pg_temp.ced(emisor), public._inv_llave(codigo, '2300000000000', 'x', 'unid') || case when vigente then '' else ':vieja' end,
         codigo, '2300000000000', null, 'unid', pg_temp.id(prod), factor, c.owner_id, 'owner', vigente,
         case when vigente then null else now() end from _c222 c
  returning id into i;
  insert into _id222 values (k, i) on conflict on constraint _id222_pkey do update set id = excluded.id;
  return i;
end $$;
create function pg_temp.mov(fe text, n integer, prod text, regla text, costo numeric, cant numeric, dias integer, estado text default 'vigente')
returns void language sql as $$
  insert into public.inv_movimientos (location_id, tipo, producto_id, cantidad, costo_unitario, moneda, tipo_cambio, fecha, proveedor,
                                      proveedor_nombre, origen, origen_linea, idem_key, fe_comprobante_id, fe_numero_linea, regla_id,
                                      factor_usado, cantidad_original, estado)
  select c.location_id, 'compra', pg_temp.id(prod), cant, costo, 'CRC', 1, pg_temp.d(dias), c.emisor_cedula, c.emisor_nombre, 'fe',
         'fe:' || c.clave || ':' || n || case when estado = 'reemplazado' then ':r' else '' end,
         'fe:' || c.clave || ':' || n || ':' || estado, c.id, n, pg_temp.id(regla), 1, cant, estado
    from public.fe_comprobantes c where c.id = pg_temp.id(fe)
$$;
-- inv_costos como texto, por quién y local
create function pg_temp.costos(quien text, loc text) returns jsonb language sql as
$$ select pg_temp.js(pg_temp.ver(quien, format('select public.inv_costos(%L)::text', loc))) $$;
-- el objeto de un artículo dentro de inv_costos
create function pg_temp.fila(r jsonb, k text) returns jsonb language sql immutable as
$$ select e from jsonb_array_elements(r -> 'productos') e where e ->> 'id' = (select id::text from _id222 where _id222.k = $2) $$;
create function pg_temp.contenido(quien text, prod text, base text, cont numeric, origen text) returns text language sql as
$$ select pg_temp.ver(quien, format('select public.inv_producto_contenido(%L, %L, %s, %L)::text', pg_temp.id(prod), base,
                                     coalesce(cont::text, 'null'), origen)) $$;
create function pg_temp.est(prod text) returns text language sql as
$$ select coalesce(unidad_base, '-') || ':' || coalesce(contenido_base::text, '-') || ':' || coalesce(contenido_origen, '-')
     from public.inv_productos where id = pg_temp.id(prod) $$;
create function pg_temp.nbit(prod text) returns bigint language sql as
$$ select count(*) from public.inv_producto_contenido_bitacora where producto_id = pg_temp.id(prod) $$;
-- la línea como la manda la pantalla (pieza 2): 'fe:<clave>:<n.º>'
create function pg_temp.lk(fe text, n integer) returns text language sql as
$$ select 'fe:' || clave || ':' || n from public.fe_comprobantes where id = pg_temp.id(fe) $$;
create function pg_temp.md5fn(fn text) returns text language sql as
$$ select string_agg(md5(regexp_replace(p.prosrc, '\s', '', 'g')), ',' order by p.oid::regprocedure::text collate "C")
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = fn $$;
-- huellas de lo que no se toca
create function pg_temp.huella() returns text language sql as $$
  select md5(coalesce((select string_agg(m::text, '|' order by m.id) from public.inv_movimientos m), '')
          || coalesce((select string_agg(r::text, '|' order by r.id) from public.inv_linea_producto r), ''))
$$;

-- ── escenario (ANTES de la 222) ────────────────────────────────────────────────────────────────────────────────────
-- local a: medida g1 (alimentos), l1 (litro), gal0 (galón, INACTIVO); conteo bot1..bot6 (botella), ud1, ud2, ud3 (ud),
-- paq1 (paquete, insumos), udx (ud, INACTIVO). Local b: bb1 (botella).
select pg_temp.prod('g1', 'prueba-222a', 'g', 'alimentos'), pg_temp.prod('l1', 'prueba-222a', 'litro', 'bebidas_sin_alcohol'),
       pg_temp.prod('gal0', 'prueba-222a', 'galon', 'insumos', false),
       pg_temp.prod('bot1', 'prueba-222a', 'botella', 'vinos'), pg_temp.prod('bot2', 'prueba-222a', 'botella', 'licores'),
       pg_temp.prod('bot3', 'prueba-222a', 'botella', 'cervezas'), pg_temp.prod('bot4', 'prueba-222a', 'botella', 'vinos'),
       pg_temp.prod('bot5', 'prueba-222a', 'botella', 'vinos'), pg_temp.prod('bot6', 'prueba-222a', 'botella', 'licores'),
       pg_temp.prod('bot7', 'prueba-222a', 'botella', 'vinos'),
       pg_temp.prod('ud1', 'prueba-222a', 'ud', 'alimentos'), pg_temp.prod('ud2', 'prueba-222a', 'ud', 'alimentos'),
       pg_temp.prod('ud3', 'prueba-222a', 'ud', 'bebidas_sin_alcohol'),
       pg_temp.prod('paq1', 'prueba-222a', 'paquete', 'insumos'), pg_temp.prod('udx', 'prueba-222a', 'ud', 'alimentos', false),
       pg_temp.prod('ins1', 'prueba-222a', 'botella', 'insumos'), pg_temp.prod('bb1', 'prueba-222b', 'botella', 'vinos');
-- reglas y compras (emisor 1 en a, emisor 2 en b)
select pg_temp.fe('f1', 'prueba-222a', 1, 1, 10), pg_temp.fe('f2', 'prueba-222a', 2, 1, 20), pg_temp.fe('f3', 'prueba-222a', 3, 1, 120),
       pg_temp.fe('f4', 'prueba-222a', 4, 1, 15), pg_temp.fe('f5', 'prueba-222a', 5, 1, 12), pg_temp.fe('f6', 'prueba-222a', 6, 1, 5),
       pg_temp.fe('f7', 'prueba-222a', 8, 1, 14), pg_temp.fe('fb1', 'prueba-222b', 7, 2, 8);
select pg_temp.lin('f1', 1, 'VT750', 'VINO TINTO DE PRUEBA 750ML', null),
       pg_temp.lin('f2', 1, 'LIM01', 'LIMON DE PRUEBA', null), pg_temp.lin('f2', 2, 'CEB01', 'CEBOLLA DE PRUEBA', null),
       pg_temp.lin('f3', 1, 'LIM01', 'LIMON DE PRUEBA', null), pg_temp.lin('f4', 1, 'LIM00', 'LIMON VIEJO DE PRUEBA', null),
       pg_temp.lin('f5', 1, 'LIM01', 'LIMON DE PRUEBA', 'ud 250gr'),
       pg_temp.lin('f6', 1, 'JUGO1', 'JUGO DE PRUEBA 1L', null), pg_temp.lin('f6', 2, 'HAR01', 'HARINA DE PRUEBA', null),
       pg_temp.lin('f6', 3, 'DET01', 'DETERGENTE DE PRUEBA 1L', null), pg_temp.lin('f7', 1, 'LIM01', 'LIMON DE PRUEBA', null),
       pg_temp.lin('fb1', 1, 'VB750', 'VINO BLANCO DE PRUEBA 750ML', null);
select pg_temp.regla('r1', 'prueba-222a', 1, 'VT750', 'bot1', 1), pg_temp.regla('r2', 'prueba-222a', 1, 'LIM01', 'ud1', 1),
       pg_temp.regla('r3', 'prueba-222a', 1, 'CEB01', 'ud2', 1), pg_temp.regla('r2v', 'prueba-222a', 1, 'LIM00', 'ud1', 1, false),
       pg_temp.regla('r4', 'prueba-222a', 1, 'JUGO1', 'l1', 1), pg_temp.regla('r5', 'prueba-222a', 1, 'HAR01', 'g1', 1000),
       pg_temp.regla('r6', 'prueba-222a', 1, 'DET01', 'ins1', 1), pg_temp.regla('rb', 'prueba-222b', 2, 'VB750', 'bb1', 1);
select pg_temp.mov('f1', 1, 'bot1', 'r1', 6000, 2, 10), pg_temp.mov('f2', 1, 'ud1', 'r2', 100, 10, 20),
       pg_temp.mov('f2', 2, 'ud2', 'r3', 500, 10, 20), pg_temp.mov('f3', 1, 'ud1', 'r2', 90, 10, 120),
       pg_temp.mov('f4', 1, 'ud1', 'r2v', 80, 10, 15), pg_temp.mov('f7', 1, 'ud1', 'r2', 70, 10, 14, 'reemplazado'),
       pg_temp.mov('f5', 1, 'ud1', 'r2', 1000, 1, 12, 'a_confirmar'), pg_temp.mov('f6', 3, 'ins1', 'r6', 50000, 1, 5),
       pg_temp.mov('f6', 1, 'l1', 'r4', 2000, 3, 5), pg_temp.mov('f6', 2, 'g1', 'r5', 3, 1000, 5),
       pg_temp.mov('fb1', 1, 'bb1', 'rb', 7000, 1, 8);
update public.inv_productos set costo_manual = 9000 where id = pg_temp.id('bot4');   -- bot4: solo costo a mano

-- inv_costos ANTES (cuerpo de la 208), por quién y local
insert into _antes222
select q.k, pg_temp.costos(q.quien, q.loc)
  from (values ('owner·todos', 'owner', null), ('owner·a', 'owner', 'prueba-222a'), ('contador·todos', 'contador', null),
               ('mgr_a·todos', 'mgr_a', null), ('mgr_a·a', 'mgr_a', 'prueba-222a'), ('mgr_b·todos', 'mgr_b', null)) q(k, quien, loc);
insert into _md5_222 values ('huella', pg_temp.huella()),
  ('intactas', (select string_agg(pg_temp.md5fn(f), ';' order by f) from unnest(array['inv_compras_sincronizar', 'inv_linea_resolver',
   'inv_cola', '_inv_costo_referencia', 'inv_foto_confirmar', 'inv_avisos_precio', 'inv_producto_costo_manual', 'inv_producto_activo',
   '_fe_rol_compras', '_fe_puede_local', '_inv_llave', '_inv_unidad']) f));

-- ════════════════════════════════════════════ LA 222 ════════════════════════════════════════════
-- 00: la migración (rota a propósito con --mutar) aplica; si no, se anota y se aplica la SANA para seguir con lo demás
do $ap222$
begin
  begin
    execute (select t from _txt222 where k = 'mig');
    perform pg_temp.ok('00 la migración aplica', true);
  exception when others then
    perform pg_temp.ok('00 la migración aplica', false, sqlerrm);
    execute (select t from _txt222 where k = 'sana');
  end;
end
$ap222$;
-- ═════════════════════════════════════════════════════════════════════════════════════════════════

-- ── C · contrato de inv_costos: todo lo que ya devolvía, idéntico (md5 por fila y orden) ───────────────────────────
do $c$
declare a record; d jsonb; v_mal int; v_orden boolean; v_top boolean;
begin
  for a in select * from _antes222 order by k loop
    d := pg_temp.costos(split_part(a.k, '·', 1), case split_part(a.k, '·', 2) when 'a' then 'prueba-222a' end);
    select count(*) into v_mal
      from jsonb_array_elements(a.v -> 'productos') e
      full join jsonb_array_elements(d -> 'productos') f on f ->> 'id' = e ->> 'id'
     where e is null or f is null
        or md5(e::text) is distinct from md5((f - 'unidad_base' - 'contenido_base' - 'costo_base')::text);
    v_orden := (select array_agg(e ->> 'id' order by o) from jsonb_array_elements(a.v -> 'productos') with ordinality x(e, o))
               is not distinct from (select array_agg(e ->> 'id' order by o) from jsonb_array_elements(d -> 'productos') with ordinality x(e, o));
    v_top := (a.v - 'productos') = (d - 'productos');
    perform pg_temp.ok('C1 contrato inv_costos ' || a.k || ': filas idénticas menos las 3 claves, mismo orden y cabecera',
                       a.v is not null and d is not null and v_mal = 0 and v_orden and v_top,
                       'mal=' || v_mal || ' orden=' || v_orden || ' cab=' || v_top);
  end loop;
end
$c$;
select pg_temp.ok('C2 el cuerpo nuevo de inv_costos, sin las líneas «-- 222», es byte a byte el de la 208',
  (select md5(regexp_replace(regexp_replace(prosrc, '[^\n]*-- 222[^\n]*\n', '', 'g'), '\s', '', 'g'))
     from pg_proc where oid = 'public.inv_costos(text)'::regprocedure) = 'ae342eb13165ff076b7784154e710575');

-- ── R · relleno: medida (activos e inactivos) con su base; conteo intacto ─────────────────────────────────────────
select pg_temp.ok('R1 g → g 1, litro → ml 1000, galón inactivo → ml 3785, origen medida',
  pg_temp.est('g1') = 'g:1:medida' and pg_temp.est('l1') = 'ml:1000:medida' and pg_temp.est('gal0') = 'ml:3785:medida',
  pg_temp.est('g1') || ' ' || pg_temp.est('l1') || ' ' || pg_temp.est('gal0'));
select pg_temp.ok('R2 0 artículos de conteo tocados (las 5 columnas nulas, activos e inactivos)',
  (select count(*) from public.inv_productos where unidad not in ('g', 'litro', 'galon')
     and (unidad_base is not null or contenido_base is not null or contenido_origen is not null or contenido_por is not null
          or contenido_en is not null)) = 0);
select pg_temp.ok('R3 el relleno no escribe la bitácora', (select count(*) from public.inv_producto_contenido_bitacora) = 0);

-- ── K · claves nuevas y costo por unidad base ───────────────────────────────────────────────────────────────────
do $k$
declare r jsonb := pg_temp.costos('owner', 'prueba-222a');
begin
  perform pg_temp.ok('K1 todo artículo trae unidad_base, contenido_base y costo_base',
    (select bool_and(e ? 'unidad_base' and e ? 'contenido_base' and e ? 'costo_base') from jsonb_array_elements(r -> 'productos') e));
  perform pg_temp.ok('K2 g: costo_base = referencia (₡ por g)',
    (pg_temp.fila(r, 'g1') ->> 'costo_base')::numeric = (pg_temp.fila(r, 'g1') ->> 'referencia')::numeric
    and pg_temp.fila(r, 'g1') ->> 'unidad_base' = 'g', pg_temp.fila(r, 'g1')::text);
  perform pg_temp.ok('K3 litro: costo_base = referencia / 1000 (₡ por ml) y × contenido = referencia ± 1e-6',
    abs((pg_temp.fila(r, 'l1') ->> 'costo_base')::numeric * 1000 - (pg_temp.fila(r, 'l1') ->> 'referencia')::numeric) <= 0.000001
    and (pg_temp.fila(r, 'l1') ->> 'costo_base')::numeric = 2, pg_temp.fila(r, 'l1')::text);
  perform pg_temp.ok('K4 conteo sin contenido: base, contenido y costo_base null (nunca 0)',
    pg_temp.fila(r, 'bot1') -> 'costo_base' = 'null'::jsonb and pg_temp.fila(r, 'bot1') -> 'unidad_base' = 'null'::jsonb,
    pg_temp.fila(r, 'bot1')::text);
end
$k$;

-- ── X · restricciones (como postgres, cada una en su savepoint) ─────────────────────────────────────────────────
select pg_temp.ok('X1 base sin contenido → rechaza', pg_temp.pg(format(
  'update public.inv_productos set unidad_base = ''ml'', contenido_origen = ''manual'' where id = %L', pg_temp.id('bot6'))) like 'ERR 23514%');
select pg_temp.ok('X2 «no va en recetas» con base → rechaza', pg_temp.pg(format(
  'update public.inv_productos set unidad_base = ''ml'', contenido_base = 750, contenido_origen = ''no_aplica'' where id = %L', pg_temp.id('bot6'))) like 'ERR 23514%');
select pg_temp.ok('X3 base y contenido sin origen → rechaza', pg_temp.pg(format(
  'update public.inv_productos set unidad_base = ''ml'', contenido_base = 750 where id = %L', pg_temp.id('bot6'))) like 'ERR 23514%');
select pg_temp.ok('X4 artículo en g sin base → rechaza', pg_temp.pg(format(
  'update public.inv_productos set unidad_base = null, contenido_base = null, contenido_origen = null where id = %L', pg_temp.id('g1'))) like 'ERR 23514%');
select pg_temp.ok('X5 artículo en litro con otro contenido → rechaza', pg_temp.pg(format(
  'update public.inv_productos set contenido_base = 999 where id = %L', pg_temp.id('l1'))) like 'ERR 23514%');
select pg_temp.ok('X6 artículo de conteo con origen medida → rechaza', pg_temp.pg(format(
  'update public.inv_productos set unidad_base = ''ml'', contenido_base = 750, contenido_origen = ''medida'' where id = %L', pg_temp.id('bot6'))) like 'ERR 23514%');
select pg_temp.ok('X7 artículo en ud, base ud, contenido 2 → rechaza', pg_temp.pg(format(
  'update public.inv_productos set unidad_base = ''ud'', contenido_base = 2, contenido_origen = ''manual'' where id = %L', pg_temp.id('ud3'))) like 'ERR 23514%');
select pg_temp.ok('X8 base ud con contenido no entero → rechaza', pg_temp.pg(format(
  'update public.inv_productos set unidad_base = ''ud'', contenido_base = 2.5, contenido_origen = ''manual'' where id = %L', pg_temp.id('paq1'))) like 'ERR 23514%');
select pg_temp.ok('X9 base fuera de la lista (kg) → rechaza', pg_temp.pg(format(
  'update public.inv_productos set unidad_base = ''kg'', contenido_base = 1, contenido_origen = ''manual'' where id = %L', pg_temp.id('bot6'))) like 'ERR 23514%');
select pg_temp.ok('X10 contenido 0 y 1 000 001 → rechaza', pg_temp.pg(format(
  'update public.inv_productos set unidad_base = ''ml'', contenido_base = 0, contenido_origen = ''manual'' where id = %L', pg_temp.id('bot6'))) like 'ERR 23514%'
  and pg_temp.pg(format('update public.inv_productos set unidad_base = ''ml'', contenido_base = 1000001, contenido_origen = ''manual'' where id = %L',
                         pg_temp.id('bot6'))) like 'ERR 23514%');
select pg_temp.ok('X11 origen fuera de la lista → rechaza', pg_temp.pg(format(
  'update public.inv_productos set unidad_base = ''ml'', contenido_base = 750, contenido_origen = ''otro'' where id = %L', pg_temp.id('bot6'))) like 'ERR 23514%');
select pg_temp.ok('X12 control: botella ml 750 factura y «no va en recetas» vacío → aceptan',
  pg_temp.pg(format('update public.inv_productos set unidad_base = ''ml'', contenido_base = 750, contenido_origen = ''factura'' where id = %L; '
                    'update public.inv_productos set unidad_base = null, contenido_base = null, contenido_origen = ''no_aplica'' where id = %L; '
                    'update public.inv_productos set contenido_origen = null where id = %L; '
                    'update public.inv_productos set unidad_base = null, contenido_base = null, contenido_origen = null where id = %L',
                    pg_temp.id('bot6'), pg_temp.id('bot6'), pg_temp.id('bot6'), pg_temp.id('bot6'))) = 'ok');

-- ── M · inv_producto_contenido por rol (JWT real de cada rol; D6-bis) ─────────────────────────────────────────────
select pg_temp.g('m1', pg_temp.contenido('owner', 'bot1', 'ml', 750, 'factura'));
select pg_temp.ok('M1 owner completa bot1 (factura, ml 750) → guardado, 1 fila con antes vacío',
  pg_temp.r('m1') ->> 'resultado' = 'guardado'
  and pg_temp.est('bot1') = 'ml:750.000000:factura' and pg_temp.nbit('bot1') = 1
  and (select antes_origen is null and despues_contenido = 750 and rol = 'owner' and por = pg_temp.u('owner')
         from public.inv_producto_contenido_bitacora where producto_id = pg_temp.id('bot1')),
  pg_temp.est('bot1'));
select pg_temp.g('m2', pg_temp.contenido('owner', 'bot1', 'ml', 700, 'manual'));
select pg_temp.ok('M2 owner corrige bot1 a 700 (manual) → la bitácora guarda 750 → 700',
  pg_temp.r('m2') ->> 'resultado' = 'guardado' and pg_temp.nbit('bot1') = 2
  and (select antes_contenido = 750 and despues_contenido = 700 from public.inv_producto_contenido_bitacora
        where producto_id = pg_temp.id('bot1') order by id desc limit 1));
select pg_temp.ok('M3 manager de su local completa bot2 vacío desde la factura → guardado',
  pg_temp.js(pg_temp.contenido('mgr_a', 'bot2', 'ml', 1000, 'factura')) ->> 'resultado' = 'guardado' and pg_temp.nbit('bot2') = 1,
  pg_temp.contenido('mgr_a', 'bot2', 'ml', 1000, 'factura'));
select pg_temp.ok('M4 manager completa bot3 vacío con «Otro…» (manual) → guardado (D6-bis)',
  pg_temp.js(pg_temp.contenido('mgr_a', 'bot3', 'ml', 355, 'manual')) ->> 'resultado' = 'guardado');
select pg_temp.ok('M4b manager completa ud3 vacío desde el nombre y «se usa por unidad» en paq1 (ud 50) → guardado',
  pg_temp.js(pg_temp.contenido('mgr_a', 'ud3', 'ud', 1, 'nombre')) ->> 'resultado' = 'guardado'
  and pg_temp.js(pg_temp.contenido('mgr_a', 'paq1', 'ud', 50, 'factura')) ->> 'resultado' = 'guardado');
select pg_temp.g('m5', pg_temp.contenido('mgr_a', 'bot7', 'ml', 750, 'habitual'));
select pg_temp.ok('M5 manager completa un vacío con un botón de sugerencia («750 ml», habitual) → guardado (dueño, ronda 2)',
  pg_temp.r('m5') ->> 'resultado' = 'guardado' and pg_temp.est('bot7') = 'ml:750.000000:habitual' and pg_temp.nbit('bot7') = 1,
  pg_temp.rt('m5'));
select pg_temp.ok('M5b manager con un botón de sugerencia sobre un contenido que cargó otro (owner) → 42501',
  pg_temp.contenido('mgr_a', 'bot1', 'ml', 1000, 'habitual') like 'ERR 42501%' and pg_temp.est('bot1') = 'ml:700.000000:manual');
select pg_temp.ok('M6 manager marca «no va en recetas» → 42501',
  pg_temp.contenido('mgr_a', 'bot5', null, null, 'no_aplica') like 'ERR 42501%' and pg_temp.est('bot5') = '-:-:-');
select pg_temp.ok('M7 manager corrige un contenido cargado por el owner → 42501',
  pg_temp.contenido('mgr_a', 'bot1', 'ml', 750, 'factura') like 'ERR 42501%' and pg_temp.est('bot1') = 'ml:700.000000:manual');
select pg_temp.ok('M8 manager vacía un contenido cargado por el owner → 42501',
  pg_temp.contenido('mgr_a', 'bot1', null, null, null) like 'ERR 42501%' and pg_temp.est('bot1') = 'ml:700.000000:manual');
select pg_temp.ok('M9 manager cambia su propio contenido (no es deshacer) → 42501',
  pg_temp.contenido('mgr_a', 'bot2', 'ml', 750, 'factura') like 'ERR 42501%' and pg_temp.est('bot2') = 'ml:1000.000000:factura');
select pg_temp.ok('M10 OTRO manager del mismo local no deshace lo del primero → 42501',
  pg_temp.contenido('mgr_a2', 'bot2', null, null, null) like 'ERR 42501%' and pg_temp.est('bot2') = 'ml:1000.000000:factura');
select pg_temp.g('m11', pg_temp.contenido('mgr_a', 'bot2', null, null, null));
select pg_temp.ok('M11 manager deshace lo que él mismo cargó → quitado, vuelve a vacío, 2 filas',
  pg_temp.r('m11') ->> 'resultado' = 'quitado' and pg_temp.est('bot2') = '-:-:-'
  and pg_temp.nbit('bot2') = 2
  and (select antes_contenido = 1000 and despues_base is null and por = pg_temp.u('mgr_a') from public.inv_producto_contenido_bitacora
        where producto_id = pg_temp.id('bot2') order by id desc limit 1));
select pg_temp.ok('M12 manager completó, el owner corrigió: el manager ya no deshace → 42501',
  pg_temp.js(pg_temp.contenido('mgr_a', 'bot2', 'ml', 1000, 'factura')) ->> 'resultado' = 'guardado'
  and pg_temp.js(pg_temp.contenido('owner', 'bot2', 'ml', 1750, 'manual')) ->> 'resultado' = 'guardado'
  and pg_temp.contenido('mgr_a', 'bot2', null, null, null) like 'ERR 42501%' and pg_temp.est('bot2') = 'ml:1750.000000:manual');
select pg_temp.ok('M13 manager de OTRO local → 42501',
  pg_temp.contenido('mgr_b', 'bot5', 'ml', 750, 'factura') like 'ERR 42501%' and pg_temp.est('bot5') = '-:-:-');
select pg_temp.ok('M14 cajero → 42501; anon no ejecuta',
  pg_temp.contenido('cajero', 'bot5', 'ml', 750, 'factura') like 'ERR 42501%'
  and pg_temp.anon(format('select public.inv_producto_contenido(%L, ''ml'', 750, ''factura'')::text', pg_temp.id('bot5'))) like 'ERR 42501%'
  and pg_temp.est('bot5') = '-:-:-');
select pg_temp.ok('M15 contador corrige un contenido del manager y marca «no va en recetas» → ok',
  pg_temp.js(pg_temp.contenido('contador', 'bot3', 'ml', 330, 'habitual')) ->> 'resultado' = 'guardado'
  and pg_temp.js(pg_temp.contenido('contador', 'bot6', null, null, 'no_aplica')) ->> 'resultado' = 'no_aplica'
  and pg_temp.est('bot6') = '-:-:no_aplica');
select pg_temp.ok('M16 artículo de medida → 22023 (base fija), sin cambio',
  pg_temp.contenido('owner', 'g1', 'g', 2, 'manual') like 'ERR 22023%' and pg_temp.est('g1') = 'g:1:medida');
select pg_temp.ok('M17 sin cambio real → «sin_cambio» y ninguna fila',
  pg_temp.js(pg_temp.contenido('owner', 'bot1', 'ml', 700, 'manual')) ->> 'resultado' = 'sin_cambio' and pg_temp.nbit('bot1') = 2);
select pg_temp.ok('M18 forma inválida → 22023 (base sin contenido · base kg · origen medida · ud contenido 2 · paquete 2,5)',
  pg_temp.contenido('owner', 'bot5', 'ml', null, 'manual') like 'ERR 22023%'
  and pg_temp.contenido('owner', 'bot5', 'kg', 1, 'manual') like 'ERR 22023%'
  and pg_temp.contenido('owner', 'bot5', 'ml', 750, 'medida') like 'ERR 22023%'
  and pg_temp.contenido('owner', 'ud1', 'ud', 2, 'manual') like 'ERR 22023%'
  and pg_temp.contenido('owner', 'paq1', 'ud', 2.5, 'manual') like 'ERR 22023%');
-- ex_owner: cargó como owner una corrección (antes no vacío) y después pasó a manager: no la «deshace»
select pg_temp.ok('M19 el que corrigió siendo owner y ahora es manager no deshace esa corrección → 42501',
  pg_temp.js(pg_temp.contenido('owner', 'bot4', 'ml', 750, 'factura')) ->> 'resultado' = 'guardado'
  and pg_temp.js(pg_temp.contenido('ex_owner', 'bot4', 'ml', 720, 'manual')) ->> 'resultado' = 'guardado'
  and pg_temp.pg(format('update public.profiles set role = ''manager'' where id = %L', pg_temp.u('ex_owner'))) = 'ok'
  and pg_temp.contenido('ex_owner', 'bot4', null, null, null) like 'ERR 42501%' and pg_temp.est('bot4') = 'ml:720.000000:manual');
-- el contenido cambió por fuera de la función después de que el manager lo cargó: ya no es «lo suyo»
select pg_temp.ok('M20 el manager no deshace si el contenido vivo ya no es el que él cargó → 42501',
  pg_temp.js(pg_temp.contenido('mgr_a', 'bot5', 'ml', 750, 'factura')) ->> 'resultado' = 'guardado'
  and pg_temp.pg(format('update public.inv_productos set contenido_base = 760 where id = %L', pg_temp.id('bot5'))) = 'ok'
  and pg_temp.contenido('mgr_a', 'bot5', null, null, null) like 'ERR 42501%'
  and pg_temp.pg(format('update public.inv_productos set contenido_base = 750 where id = %L', pg_temp.id('bot5'))) = 'ok');
select pg_temp.ok('M21 «no va en recetas» del contador: el manager no lo toca → 42501',
  pg_temp.contenido('mgr_a', 'bot6', 'ml', 750, 'factura') like 'ERR 42501%' and pg_temp.est('bot6') = '-:-:no_aplica');

select pg_temp.g('m22_antes', (select actualizado_en::text from public.inv_productos where id = pg_temp.id('udx')));
select pg_temp.ok('M22 artículo INACTIVO → 22023 claro (owner y manager), sin tocar el contenido ni actualizado_en ni la bitácora',
  pg_temp.contenido('owner', 'udx', 'ud', 1, 'manual') like 'ERR 22023 Artículo inactivo%'
  and pg_temp.contenido('mgr_a', 'udx', 'ud', 1, 'factura') like 'ERR 22023 Artículo inactivo%'
  and pg_temp.contenido('owner', 'udx', null, null, 'no_aplica') like 'ERR 22023 Artículo inactivo%'
  and pg_temp.est('udx') = '-:-:-' and pg_temp.nbit('udx') = 0
  and (select actualizado_en::text from public.inv_productos where id = pg_temp.id('udx')) = pg_temp.rt('m22_antes'),
  pg_temp.contenido('owner', 'udx', 'ud', 1, 'manual'));

-- ── K (sigue) · costo por unidad base con contenido cargado ──────────────────────────────────────────────────────
do $k2$
declare r jsonb := pg_temp.costos('owner', 'prueba-222a');
begin
  perform pg_temp.ok('K5 botella con contenido y precio: costo_base = referencia / contenido (± 1e-6)',
    abs((pg_temp.fila(r, 'bot1') ->> 'costo_base')::numeric * 700 - (pg_temp.fila(r, 'bot1') ->> 'referencia')::numeric) <= 0.000001
    and (pg_temp.fila(r, 'bot1') ->> 'contenido_base')::numeric = 700, pg_temp.fila(r, 'bot1')::text);
  perform pg_temp.ok('K6 con contenido pero sin precio (bot5): costo_base null, nunca 0',
    pg_temp.fila(r, 'bot5') -> 'costo_base' = 'null'::jsonb and (pg_temp.fila(r, 'bot5') ->> 'contenido_base')::numeric = 750,
    pg_temp.fila(r, 'bot5')::text);
  perform pg_temp.ok('K7 solo costo a mano (bot4, 9000; 720 ml): costo_base = 12,5',
    (pg_temp.fila(r, 'bot4') ->> 'costo_base')::numeric = 12.5, pg_temp.fila(r, 'bot4')::text);
  perform pg_temp.ok('K8 «no va en recetas» (bot6): costo_base null', pg_temp.fila(r, 'bot6') -> 'costo_base' = 'null'::jsonb);
  perform pg_temp.ok('K9 _inv_costo_base: 0, negativo o null en cualquiera de los dos → null; 3 ÷ 4 = 0,75',
    pg_temp.q('select public._inv_costo_base(0, 10)::text') is null and pg_temp.q('select public._inv_costo_base(10, 0)::text') is null
    and pg_temp.q('select public._inv_costo_base(-5, 10)::text') is null and pg_temp.q('select public._inv_costo_base(null, 10)::text') is null
    and pg_temp.q('select public._inv_costo_base(10, null)::text') is null and pg_temp.q('select public._inv_costo_base(3, 4)::text')::numeric = 0.75);
  perform pg_temp.ok('K10 el manager ve las claves nuevas solo de su local; el de otro local no ve el artículo',
    pg_temp.fila(pg_temp.costos('mgr_a', 'prueba-222a'), 'bot1') ->> 'contenido_base' = '700.000000'
    and pg_temp.fila(pg_temp.costos('mgr_b', null), 'bot1') is null);
end
$k2$;

-- ── B · bitácora: solo inserta, por función; RLS como inv_productos ──────────────────────────────────────────────
select pg_temp.ok('B1 authenticated no inserta, no edita, no borra directo',
  pg_temp.ver('owner', format('insert into public.inv_producto_contenido_bitacora (tipo, producto_id, location_id, por, rol) values (''contenido'', %L, ''prueba-222a'', %L, ''owner'') returning 1', pg_temp.id('bot5'), pg_temp.u('owner'))) like 'ERR 42501%'
  and pg_temp.ver('owner', 'update public.inv_producto_contenido_bitacora set rol = ''owner'' returning 1') like 'ERR 42501%'
  and pg_temp.ver('owner', 'delete from public.inv_producto_contenido_bitacora returning 1') like 'ERR 42501%');
select pg_temp.ok('B2 ni postgres la edita ni la borra (BITACORA_INMUTABLE)',
  pg_temp.pg('update public.inv_producto_contenido_bitacora set rol = rol') like '%BITACORA_INMUTABLE%'
  and pg_temp.pg('delete from public.inv_producto_contenido_bitacora') like '%BITACORA_INMUTABLE%'
  and pg_temp.pg('truncate public.inv_producto_contenido_bitacora') like '%BITACORA_INMUTABLE%');
select pg_temp.ok('B3 lectura: owner y contador todo; manager solo su local; cajero y manager de otro local nada',
  pg_temp.ver('owner', 'select count(*)::text from public.inv_producto_contenido_bitacora where location_id = ''prueba-222a''')::int > 0
  and pg_temp.ver('contador', 'select count(*)::text from public.inv_producto_contenido_bitacora where location_id = ''prueba-222a''')
      = pg_temp.ver('owner', 'select count(*)::text from public.inv_producto_contenido_bitacora where location_id = ''prueba-222a''')
  and pg_temp.ver('mgr_a', 'select count(*)::text from public.inv_producto_contenido_bitacora where location_id = ''prueba-222a''')
      = pg_temp.ver('owner', 'select count(*)::text from public.inv_producto_contenido_bitacora where location_id = ''prueba-222a''')
  and pg_temp.ver('mgr_b', 'select count(*)::text from public.inv_producto_contenido_bitacora where location_id = ''prueba-222a''') = '0'
  and pg_temp.ver('cajero', 'select count(*)::text from public.inv_producto_contenido_bitacora') = '0'
  and pg_temp.anon('select count(*)::text from public.inv_producto_contenido_bitacora') like 'ERR 42501%');
select pg_temp.ok('B4 la tabla rechaza asociar_igual sin aviso, con antes o con llave mal formada, y contenido con línea',
  pg_temp.pg(format('insert into public.inv_producto_contenido_bitacora (tipo, producto_id, location_id, fe_linea, fe_comprobante_id, fe_numero_linea, aviso, por, rol) values (''asociar_igual'', %L, ''prueba-222a'', %L, %L, 1, ''nombre'', %L, ''owner'')',
                    pg_temp.id('bot1'), 'fe:corta:1', pg_temp.id('f1'), pg_temp.u('owner'))) like 'ERR 23514%' and
  pg_temp.pg(format('insert into public.inv_producto_contenido_bitacora (tipo, producto_id, location_id, fe_linea, fe_comprobante_id, fe_numero_linea, por, rol) values (''asociar_igual'', %L, ''prueba-222a'', %L, %L, 1, %L, ''owner'')',
                    pg_temp.id('bot1'), pg_temp.lk('f1', 1), pg_temp.id('f1'), pg_temp.u('owner'))) like 'ERR 23514%'
  and pg_temp.pg(format('insert into public.inv_producto_contenido_bitacora (tipo, producto_id, location_id, fe_comprobante_id, fe_numero_linea, aviso, por, rol) values (''contenido'', %L, ''prueba-222a'', %L, 1, ''nombre'', %L, ''owner'')',
                    pg_temp.id('bot1'), pg_temp.id('f1'), pg_temp.u('owner'))) like 'ERR 23514%'
  and pg_temp.pg(format('insert into public.inv_producto_contenido_bitacora (tipo, producto_id, location_id, fe_linea, fe_comprobante_id, fe_numero_linea, aviso, antes_base, por, rol) values (''asociar_igual'', %L, ''prueba-222a'', %L, %L, 1, ''nombre'', ''ml'', %L, ''owner'')',
                    pg_temp.id('bot1'), pg_temp.lk('f1', 1), pg_temp.id('f1'), pg_temp.u('owner'))) like 'ERR 23514%');

-- ── A · «Asociar igual» (D10): exactamente una fila; no asocia ni mueve nada ─────────────────────────────────────
insert into _md5_222 values ('huella_a', pg_temp.huella());
select pg_temp.g('a1', pg_temp.ver('owner', format('select public.inv_asociar_igual_registrar(%L, %L, ''otro_contenido'')::text', pg_temp.lk('f1', 1), pg_temp.id('bot1'))));
select pg_temp.ok('A1 owner registra «Asociar igual» → exactamente 1 fila asociar_igual con la línea y el aviso; antes y después nulos',
  pg_temp.r('a1') ->> 'resultado' = 'registrado'
  and (select count(*) = 1 and bool_and(fe_linea = pg_temp.lk('f1', 1) and fe_comprobante_id = pg_temp.id('f1') and fe_numero_linea = 1 and aviso = 'otro_contenido'
                                        and antes_base is null and despues_base is null and despues_contenido is null and rol = 'owner')
         from public.inv_producto_contenido_bitacora where tipo = 'asociar_igual'));
select pg_temp.g('a2', pg_temp.ver('mgr_a', format('select public.inv_asociar_igual_registrar(%L, %L, ''nombre'')::text', pg_temp.lk('f2', 1), pg_temp.id('ud1'))));
select pg_temp.ok('A2 manager de su local registra (aviso nombre) → 1 fila más',
  pg_temp.r('a2') ->> 'resultado' = 'registrado'
  and (select count(*) from public.inv_producto_contenido_bitacora where tipo = 'asociar_igual') = 2);
select pg_temp.ok('A3 manager de otro local, cajero y anon → no registran',
  pg_temp.ver('mgr_b', format('select public.inv_asociar_igual_registrar(%L, %L, ''nombre'')::text', pg_temp.lk('f2', 1), pg_temp.id('ud1'))) like 'ERR 42501%'
  and pg_temp.ver('cajero', format('select public.inv_asociar_igual_registrar(%L, %L, ''nombre'')::text', pg_temp.lk('f2', 1), pg_temp.id('ud1'))) like 'ERR 42501%'
  and pg_temp.anon(format('select public.inv_asociar_igual_registrar(%L, %L, ''nombre'')::text', pg_temp.lk('f2', 1), pg_temp.id('ud1'))) like 'ERR 42501%'
  and (select count(*) from public.inv_producto_contenido_bitacora where tipo = 'asociar_igual') = 2);
select pg_temp.ok('A4 aviso inválido · línea de otro local · línea que no existe · artículo inactivo · llave mal formada → 22023',
  pg_temp.ver('owner', format('select public.inv_asociar_igual_registrar(%L, %L, ''nombre'')::text', pg_temp.id('f1')::text, pg_temp.id('bot1'))) like 'ERR 22023%'
  and pg_temp.ver('owner', format('select public.inv_asociar_igual_registrar(%L, %L, ''nombre'')::text', pg_temp.lk('f1', 1) || 'x', pg_temp.id('bot1'))) like 'ERR 22023%'
  and pg_temp.ver('owner', format('select public.inv_asociar_igual_registrar(%L, %L, ''nombre'')::text', pg_temp.lk('f1', 0), pg_temp.id('bot1'))) like 'ERR 22023%'
  and pg_temp.ver('owner', format('select public.inv_asociar_igual_registrar(%L, %L, ''otro'')::text', pg_temp.lk('f1', 1), pg_temp.id('bot1'))) like 'ERR 22023%'
  and pg_temp.ver('owner', format('select public.inv_asociar_igual_registrar(%L, %L, ''nombre'')::text', pg_temp.lk('fb1', 1), pg_temp.id('bot1'))) like 'ERR 22023%'
  and pg_temp.ver('owner', format('select public.inv_asociar_igual_registrar(%L, %L, ''nombre'')::text', pg_temp.lk('f1', 9), pg_temp.id('bot1'))) like 'ERR 22023%'
  and pg_temp.ver('owner', format('select public.inv_asociar_igual_registrar(%L, %L, ''nombre'')::text', pg_temp.lk('f1', 1), pg_temp.id('udx'))) like 'ERR 22023%'
  and (select count(*) from public.inv_producto_contenido_bitacora where tipo = 'asociar_igual') = 2);
select pg_temp.ok('A5 «Asociar igual» no cambia el contenido del artículo, ni reglas ni movimientos',
  pg_temp.est('bot1') = 'ml:700.000000:manual' and pg_temp.huella() = (select v from _md5_222 where k = 'huella_a'));

-- ── L · inv_contenido_pendientes ────────────────────────────────────────────────────────────────────────────────
do $l$
declare r jsonb := pg_temp.js(pg_temp.ver('owner', 'select public.inv_contenido_pendientes(''prueba-222a'')::text'));
        ids text[]; ud1 jsonb; claves text[];
begin
  select array_agg(k order by o) into ids
    from jsonb_array_elements(r -> 'productos') with ordinality x(e, o) join _id222 i on i.id::text = e ->> 'id';
  perform pg_temp.ok('L1 solo conteo activos sin contenido del local: ud2, ud1 (alimentos, por monto 30 d), ins1 (insumos al final aunque compra más) · ni medida, ni completos, ni «no va», ni inactivos',
    ids = array['ud2', 'ud1', 'ins1'] and (r ->> 'faltan')::int = jsonb_array_length(r -> 'productos'), coalesce(array_to_string(ids, ','), 'null') || ' ' || left(r::text, 300));
  ud1 := (select e from jsonb_array_elements(r -> 'productos') e where e ->> 'id' = pg_temp.id('ud1')::text);
  perform pg_temp.ok('L2 líneas de ud1: las de 90 días con regla vigente (vigente y «a confirmar»), la más nueva primero; ni la de 120 días, ni la de la regla vieja, ni la reemplazada',
    (select array_agg((e ->> 'fecha') || ':' || (e ->> 'estado') order by o) from jsonb_array_elements(ud1 -> 'lineas') with ordinality x(e, o))
      = array[pg_temp.d(12)::text || ':a_confirmar', pg_temp.d(20)::text || ':vigente'], ud1::text);
  claves := array['fecha', 'proveedor', 'llave', 'factor', 'detalle', 'codigo', 'unidad', 'unidad_comercial', 'cabys', 'fe_comprobante_id', 'numero_linea'];
  perform pg_temp.ok('L3 cada línea trae lo que pide proponerContenido (LineaArticulo) y la unidad comercial como texto',
    (select bool_and(e ?& claves) from jsonb_array_elements(ud1 -> 'lineas') e)
    and (ud1 -> 'lineas' -> 0 ->> 'unidad_comercial') = 'ud 250gr' and (ud1 -> 'lineas' -> 0 ->> 'factor')::numeric = 1);
  perform pg_temp.ok('L4 monto_30d de ud2 (5000) > ud1 (1800: las vigentes; ni la «a confirmar» ni la reemplazada)',
    (select (e ->> 'monto_30d')::numeric from jsonb_array_elements(r -> 'productos') e where e ->> 'id' = pg_temp.id('ud2')::text) = 5000
    and (ud1 ->> 'monto_30d')::numeric = 1800);
end
$l$;
select pg_temp.ok('L5 orden por categoría (alimentos → bebidas → licores → vinos → cervezas → insumos)',
  (select array_agg(e ->> 'categoria' order by o) from jsonb_array_elements(pg_temp.js(pg_temp.ver('owner',
      'select public.inv_contenido_pendientes(''prueba-222a'')::text')) -> 'productos') with ordinality x(e, o))
  = (select array_agg(c order by array_position(array['alimentos', 'bebidas_sin_alcohol', 'licores', 'vinos', 'cervezas', 'insumos'], c), o)
       from jsonb_array_elements(pg_temp.js(pg_temp.ver('owner', 'select public.inv_contenido_pendientes(''prueba-222a'')::text')) -> 'productos')
            with ordinality x(e, o), lateral (select e ->> 'categoria') y(c)));
select pg_temp.ok('L6 tras vaciar bot2 (owner), entra a la lista después de los alimentos y antes de los insumos (licores)',
  pg_temp.js(pg_temp.contenido('owner', 'bot2', null, null, null)) ->> 'resultado' = 'quitado'
  and (select array_agg(k order by o) from jsonb_array_elements(pg_temp.js(pg_temp.ver('owner', 'select public.inv_contenido_pendientes(''prueba-222a'')::text')) -> 'productos')
         with ordinality x(e, o) join _id222 i on i.id::text = e ->> 'id') = array['ud2', 'ud1', 'bot2', 'ins1']);
select pg_temp.ok('L7 manager: su local sí; otro local → 42501; sin local → solo los suyos',
  pg_temp.js(pg_temp.ver('mgr_a', 'select public.inv_contenido_pendientes(''prueba-222a'')::text')) ->> 'faltan' = '4'
  and pg_temp.ver('mgr_a', 'select public.inv_contenido_pendientes(''prueba-222b'')::text') like 'ERR 42501%'
  and (select bool_and(e ->> 'location_id' = 'prueba-222b') and count(*) = 1
         from jsonb_array_elements(pg_temp.js(pg_temp.ver('mgr_b', 'select public.inv_contenido_pendientes(null)::text')) -> 'productos') e));
select pg_temp.ok('L8 cajero → 42501; anon no ejecuta',
  pg_temp.ver('cajero', 'select public.inv_contenido_pendientes(''prueba-222a'')::text') like 'ERR 42501%'
  and pg_temp.anon('select public.inv_contenido_pendientes(''prueba-222a'')::text') like 'ERR 42501%');

-- ── P · inv_producto_crear (las dos firmas) ─────────────────────────────────────────────────────────────────────
select pg_temp.g('p1', pg_temp.ver('mgr_a', 'select public.inv_producto_crear(''prueba-222a'', ''Harina de prueba 222 P1'', ''g'', ''cocina'', ''alimentos'', ''alimentos'')::text'));
select pg_temp.ok('P1 firma de 6 (la de la app de hoy), manager, artículo en g → creado con la base fija y la misma respuesta',
  (pg_temp.r('p1') - 'id') = '{"resultado":"creado"}'::jsonb
  and (select unidad_base = 'g' and contenido_base = 1 and contenido_origen = 'medida' and contenido_por is null
         from public.inv_productos where id = (pg_temp.r('p1') ->> 'id')::uuid), pg_temp.rt('p1'));
select pg_temp.g('p2', pg_temp.ver('owner', 'select public.inv_producto_crear(''prueba-222a'', ''Vino de prueba 222 P2'', ''botella'', ''barra'', ''vinos'', ''alimentos'')::text'));
select pg_temp.ok('P2 firma de 6, botella → vacío y sin fila en la bitácora',
  (select unidad_base is null and contenido_origen is null from public.inv_productos where id = (pg_temp.r('p2') ->> 'id')::uuid)
  and (select count(*) from public.inv_producto_contenido_bitacora where producto_id = (pg_temp.r('p2') ->> 'id')::uuid) = 0, pg_temp.rt('p2'));
select pg_temp.ok('P3 firma de 6: los errores de la 208, iguales (sin unidad · nombre repetido · cajero)',
  pg_temp.ver('owner', 'select public.inv_producto_crear(''prueba-222a'', ''Algo 222'', ''kg'', ''cocina'', ''alimentos'', ''alimentos'')::text')
    = 'ERR 22023 Sin unidad (de la lista) no se crea el producto'
  and pg_temp.ver('owner', 'select public.inv_producto_crear(''prueba-222a'', ''Artículo de prueba 222 bot1'', ''ud'', ''cocina'', ''alimentos'', ''alimentos'')::text')
    = 'ERR 22023 Ya hay un producto con ese nombre en este local'
  and pg_temp.ver('cajero', 'select public.inv_producto_crear(''prueba-222a'', ''Algo 222'', ''ud'', ''cocina'', ''alimentos'', ''alimentos'')::text')
    = 'ERR 42501 Solo owner, contador y el manager de ese local crean productos');
select pg_temp.g('p4', pg_temp.ver('mgr_a', 'select public.inv_producto_crear(''prueba-222a'', ''Vino de prueba 222 P4'', ''botella'', ''barra'', ''vinos'', ''alimentos'', ''ml'', 750, ''factura'')::text'));
select pg_temp.ok('P4 firma nueva, manager, botella con contenido de la factura → creado con contenido y 1 fila',
  (select unidad_base = 'ml' and contenido_base = 750 and contenido_origen = 'factura' and contenido_por = pg_temp.u('mgr_a')
     from public.inv_productos where id = (pg_temp.r('p4') ->> 'id')::uuid)
  and (select count(*) from public.inv_producto_contenido_bitacora where producto_id = (pg_temp.r('p4') ->> 'id')::uuid and antes_origen is null
        and despues_contenido = 750 and rol = 'manager') = 1, pg_temp.rt('p4'));
select pg_temp.ok('P5 firma nueva, manager con «no va en recetas» → 42501 y no crea',
  pg_temp.ver('mgr_a', 'select public.inv_producto_crear(''prueba-222a'', ''Vino de prueba 222 P5'', ''botella'', ''barra'', ''vinos'', ''alimentos'', null, null, ''no_aplica'')::text') like 'ERR 42501%'
  and not exists (select 1 from public.inv_productos where nombre = 'Vino de prueba 222 P5'));
select pg_temp.g('p5b', pg_temp.ver('mgr_a', 'select public.inv_producto_crear(''prueba-222a'', ''Vino de prueba 222 P5b'', ''botella'', ''barra'', ''vinos'', ''alimentos'', ''ml'', 375, ''habitual'')::text'));
select pg_temp.ok('P5b firma nueva, manager con un botón de sugerencia (habitual) → creado con contenido (dueño, ronda 2)',
  (select contenido_origen = 'habitual' and contenido_base = 375 from public.inv_productos where id = (pg_temp.r('p5b') ->> 'id')::uuid), pg_temp.rt('p5b'));
select pg_temp.g('p6', pg_temp.ver('owner', 'select public.inv_producto_crear(''prueba-222a'', ''Servilleta de prueba 222'', ''paquete'', ''general'', ''insumos'', ''alimentos'', null, null, ''no_aplica'')::text'));
select pg_temp.ok('P6 firma nueva, owner, «no va en recetas» → creado sin base',
  (select contenido_origen = 'no_aplica' and unidad_base is null from public.inv_productos where id = (pg_temp.r('p6') ->> 'id')::uuid), pg_temp.rt('p6'));
select pg_temp.g('p7a', pg_temp.ver('owner', 'select public.inv_producto_crear(''prueba-222a'', ''Aceite de prueba 222'', ''litro'', ''cocina'', ''alimentos'', ''alimentos'', ''ml'', 500, ''manual'')::text')),
       pg_temp.g('p7b', pg_temp.ver('owner', 'select public.inv_producto_crear(''prueba-222a'', ''Aceite de prueba 222 b'', ''litro'', ''cocina'', ''alimentos'', ''alimentos'', null, null, null)::text'));
select pg_temp.ok('P7 firma nueva, medida con otra base → 22023; con la suya o vacía → la fija',
  pg_temp.rt('p7a') like 'ERR 22023%'
  and (select contenido_base = 1000 and contenido_origen = 'medida' from public.inv_productos where id = (pg_temp.r('p7b') ->> 'id')::uuid),
  pg_temp.rt('p7a') || ' · ' || pg_temp.rt('p7b'));
select pg_temp.ok('P8 firma nueva: ud con base ud y 2 · base sin contenido · origen inválido → 22023',
  pg_temp.ver('owner', 'select public.inv_producto_crear(''prueba-222a'', ''X 222 a'', ''ud'', ''cocina'', ''alimentos'', ''alimentos'', ''ud'', 2, ''manual'')::text') like 'ERR 22023%'
  and pg_temp.ver('owner', 'select public.inv_producto_crear(''prueba-222a'', ''X 222 b'', ''botella'', ''cocina'', ''alimentos'', ''alimentos'', ''ml'', null, ''manual'')::text') like 'ERR 22023%'
  and pg_temp.ver('owner', 'select public.inv_producto_crear(''prueba-222a'', ''X 222 c'', ''botella'', ''cocina'', ''alimentos'', ''alimentos'', ''ml'', 750, null)::text') like 'ERR 22023%');
select pg_temp.ok('P9 la firma de 6 se resuelve sola (llamada con 6 argumentos con nombre, como PostgREST)',
  pg_temp.ver('owner', 'select public.inv_producto_crear(p_local => ''prueba-222a'', p_nombre => ''Y 222'', p_unidad => ''ud'', p_area => ''cocina'', p_categoria => ''alimentos'', p_cuenta => ''alimentos'')::text') like '{%'
  and (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'inv_producto_crear'
         and p.pronargdefaults > 0) = 0);

-- ── G · grants y lo que no se abre ──────────────────────────────────────────────────────────────────────────────
select pg_temp.ok('G1 authenticated sigue sin escribir inv_productos directo (solo por función)',
  not has_table_privilege('authenticated', 'public.inv_productos', 'INSERT')
  and not has_table_privilege('authenticated', 'public.inv_productos', 'UPDATE')
  and not has_table_privilege('authenticated', 'public.inv_producto_contenido_bitacora', 'INSERT')
  and not has_table_privilege('authenticated', 'public.inv_producto_contenido_bitacora', 'UPDATE'));
select pg_temp.ok('G2 anon no ejecuta ninguna función de la 222; _inv_costo_base solo la ejecutan las funciones (ni authenticated)',
  not has_function_privilege('anon', 'public.inv_producto_contenido(uuid,text,numeric,text,text)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.inv_contenido_pendientes(text)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.inv_asociar_igual_registrar(text,uuid,text)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.inv_producto_crear(text,text,text,text,text,text,text,numeric,text)', 'EXECUTE')
  and not has_function_privilege('anon', 'public._inv_base_de_unidad(text)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public._inv_costo_base(numeric,numeric)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public._inv_contenido_bitacora_inmutable()', 'EXECUTE'));
select pg_temp.ok('G3 RLS de la bitácora activa y con una sola política (select)',
  (select relrowsecurity from pg_class where oid = 'public.inv_producto_contenido_bitacora'::regclass)
  and (select count(*) = 1 and bool_and(cmd = 'SELECT') from pg_policies where schemaname = 'public' and tablename = 'inv_producto_contenido_bitacora'));

-- ── N · lo que no se toca ───────────────────────────────────────────────────────────────────────────────────────
select pg_temp.ok('N1 movimientos y reglas: idénticos a antes de la 222 (después de todo lo de arriba)',
  pg_temp.huella() = (select v from _md5_222 where k = 'huella'));
select pg_temp.ok('N2 cuerpos intactos: sincronizar, resolver, cola, referencia ×3, foto, avisos de precio, costo a mano, activo, roles, llave',
  (select string_agg(pg_temp.md5fn(f), ';' order by f) from unnest(array['inv_compras_sincronizar', 'inv_linea_resolver',
   'inv_cola', '_inv_costo_referencia', 'inv_foto_confirmar', 'inv_avisos_precio', 'inv_producto_costo_manual', 'inv_producto_activo',
   '_fe_rol_compras', '_fe_puede_local', '_inv_llave', '_inv_unidad']) f) = (select v from _md5_222 where k = 'intactas'));
select pg_temp.ok('N3 cuerpos vivos de la 222 = los del archivo (inv_costos, inv_producto_crear ×2)',
  pg_temp.md5fn('inv_costos') = '@@md5_costos@@' and pg_temp.md5fn('inv_producto_crear') = '@@md5_crear@@');

-- ── 90–96 · guarda, vuelta atrás y reaplicar ────────────────────────────────────────────────────────────────────
do $g90$
begin
  begin
    execute (select t from _txt222 where k = 'mig');
    perform pg_temp.ok('90 la guarda frena una segunda corrida', false, 'corrió igual');
  exception when others then
    perform pg_temp.ok('90 la guarda frena una segunda corrida', sqlerrm like '222: alguna columna, tabla o función de la 222 ya existe%', sqlerrm);
  end;
end
$g90$;
do $g91$
begin
  begin
    perform set_config('satori.rollback_222_exportado', '', true);
    execute (select t from _txt222 where k = 'rb');
    perform pg_temp.ok('91 la vuelta atrás frena si hay contenidos o bitácora sin exportar', false, 'corrió igual');
  exception when others then
    perform pg_temp.ok('91 la vuelta atrás frena si hay contenidos o bitácora sin exportar', sqlerrm like '222_rollback: hay contenidos%', sqlerrm);
  end;
end
$g91$;
do $g92$
begin
  begin
    execute replace(pg_get_functiondef('public.inv_costos(text)'::regprocedure), 'v_res jsonb;', 'v_res jsonb; -- otra versión');
    perform set_config('satori.rollback_222_exportado', 'si', true);
    execute (select t from _txt222 where k = 'rb');
    perform pg_temp.ok('92 la vuelta atrás frena si un cuerpo vivo ya no es el de la 222', false, 'corrió igual');
  exception when others then
    perform pg_temp.ok('92 la vuelta atrás frena si un cuerpo vivo ya no es el de la 222', sqlerrm like '222_rollback: los cuerpos vivos no son%', sqlerrm);
  end;
end
$g92$;
do $g93$
begin
  perform set_config('satori.rollback_222_exportado', 'si', true);
  execute (select t from _txt222 where k = 'rb');
  perform pg_temp.ok('93 la vuelta atrás (exportado) deja inv_costos e inv_producto_crear como la 208 y saca todo lo de la 222',
    pg_temp.md5fn('inv_costos') = 'ae342eb13165ff076b7784154e710575' and pg_temp.md5fn('inv_producto_crear') = 'e5a39a024579a9eb60fdbc300a591c4e'
    and to_regclass('public.inv_producto_contenido_bitacora') is null and to_regprocedure('public._inv_base_de_unidad(text)') is null
    and to_regprocedure('public._inv_costo_base(numeric,numeric)') is null and to_regprocedure('public.inv_contenido_pendientes(text)') is null
    and not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'inv_productos' and column_name like 'contenido%')
    and pg_temp.huella() = (select v from _md5_222 where k = 'huella'));
  -- y el contrato vuelve a ser el de antes (las filas del escenario siguen; las nuevas de P también)
  perform pg_temp.ok('93b después de la vuelta atrás, inv_costos de bot1 vuelve a no tener claves nuevas',
    not (pg_temp.fila(pg_temp.costos('owner', 'prueba-222a'), 'bot1') ? 'costo_base'));
exception when others then
  perform pg_temp.ok('93 la vuelta atrás (exportado) deja inv_costos e inv_producto_crear como la 208 y saca todo lo de la 222', false, sqlerrm);
end
$g93$;
do $g94$
begin
  begin
    perform set_config('satori.rollback_222_exportado', 'si', true);
    execute (select t from _txt222 where k = 'rb');
    perform pg_temp.ok('94 la vuelta atrás frena si la 222 no está', false, 'corrió igual');
  exception when others then
    perform pg_temp.ok('94 la vuelta atrás frena si la 222 no está', sqlerrm like '222_rollback: la 222 no está%', sqlerrm);
  end;
end
$g94$;
do $g95$
begin
  begin
    execute replace(pg_get_functiondef('public.inv_costos(text)'::regprocedure), 'v_res jsonb;', 'v_res jsonb; -- otra versión');
    execute (select t from _txt222 where k = 'mig');
    perform pg_temp.ok('95 la guarda md5 frena si inv_costos viva es otra versión', false, 'corrió igual');
  exception when others then
    perform pg_temp.ok('95 la guarda md5 frena si inv_costos viva es otra versión', sqlerrm like '222: public.inv_costos no es la de la 208%', sqlerrm);
  end;
  begin
    execute replace(pg_get_functiondef('public.inv_producto_crear(text,text,text,text,text,text)'::regprocedure), 'v_id     uuid;', 'v_id     uuid; -- otra versión');
    execute (select t from _txt222 where k = 'mig');
    perform pg_temp.ok('95b la guarda md5 frena si inv_producto_crear viva es otra versión', false, 'corrió igual');
  exception when others then
    perform pg_temp.ok('95b la guarda md5 frena si inv_producto_crear viva es otra versión', sqlerrm like '222: public.inv_producto_crear no es la de la 208%', sqlerrm);
  end;
  begin
    alter table public.inv_productos drop constraint inv_productos_unidad_check;
    update public.inv_productos set unidad = 'kg' where id = pg_temp.id('ud3');
    execute (select t from _txt222 where k = 'mig');
    perform pg_temp.ok('95c la guarda frena si hay un artículo con unidad fuera de la lista', false, 'corrió igual');
  exception when others then
    perform pg_temp.ok('95c la guarda frena si hay un artículo con unidad fuera de la lista', sqlerrm like '222: hay artículos con unidad fuera de la lista%', sqlerrm);
  end;
end
$g95$;
do $g96$
begin
  execute (select t from _txt222 where k = 'mig');
  perform pg_temp.ok('96 reaplicar después de la vuelta atrás: mismos cuerpos y el relleno de nuevo (contenidos de conteo, vacíos)',
    pg_temp.md5fn('inv_costos') = '@@md5_costos@@' and pg_temp.est('g1') = 'g:1:medida' and pg_temp.est('bot1') = '-:-:-');
exception when others then
  perform pg_temp.ok('96 reaplicar después de la vuelta atrás: mismos cuerpos y el relleno de nuevo (contenidos de conteo, vacíos)', false, sqlerrm);
end
$g96$;

