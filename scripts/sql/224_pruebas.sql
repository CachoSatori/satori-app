-- 224_pruebas · desactivar un artículo y pasar sus asociaciones a otro (mig 224, hallazgo 291).
-- Transacción que termina en ROLLBACK: no deja nada. LOCALES FICTICIOS 'prueba-224a' / 'prueba-224b', cédulas con patrón
-- obvio (3101000224NN), «Proveedor de prueba 224-N», usuarios, sha y montos inventados. Necesita una base CON la 218 (y
-- 217) y SIN la 224: staging o un Postgres 16 local armado con `HASTA=221 bash scripts/sql/local_armar_base.sh <base>`
-- (+ preludios con --local: R38). Se arma y se corre con scripts/sql/224_pruebas.py. Nunca contra PROD.
-- MARCADORES (los llena el .py): preludio · la migración (rota a propósito con --mutar) · la migración y la vuelta atrás
-- como texto (casos 90–95).
-- Escenario: A (ud) es un duplicado de B (ud); A tiene 2 reglas (proveedor 1 «CAJA» × 1, proveedor 2 «BOLSA» × 12) y B
-- una (proveedor 1 «OTRO»). Una compra de A se aleja ×10 y alguien la confirma a mano (estado_por): el deshacer la tiene
-- que devolver tal cual. C es botella (otra unidad), D está inactivo con una regla, E (ud) no tiene reglas, X es de otro local.
begin;
-- @@preludio@@
set local check_function_bodies = off;
do $esquema224$
begin
  if to_regprocedure('public._inv_costo_referencia(uuid,jsonb)') is null or to_regclass('public.fe_emisor_gasto_pase') is null then
    raise exception '224_pruebas: falta la 218 o la 217';
  end if;
  if to_regclass('public.inv_producto_reasignacion') is not null then
    raise exception '224_pruebas: la 224 ya está aplicada en esta base';
  end if;
end
$esquema224$;
create temp table _r224 (n serial, caso text, ok boolean, detalle text) on commit drop;
grant all on _r224 to public;
grant usage on sequence _r224_n_seq to public;
create temp table _id224 (k text primary key, id uuid) on commit drop;
grant all on _id224 to public;
create temp table _c224 on commit drop as
select '00000000-0000-4000-8224-0000000000b1'::uuid as owner_id,
       '00000000-0000-4000-8224-0000000000c1'::uuid as cont,
       '00000000-0000-4000-8224-0000000000a1'::uuid as mgr,
       '00000000-0000-4000-8224-0000000000a2'::uuid as mgr_b,
       '00000000-0000-4000-8224-0000000000d1'::uuid as caj;
grant select on _c224 to public;
insert into public.locations (id, name, is_active) values ('prueba-224a', 'Local de prueba 224a', false),
  ('prueba-224b', 'Local de prueba 224b', false) on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data)
select x, '{"full_name":"Ficticio 224"}'::jsonb from _c224 c, unnest(array[c.owner_id, c.cont, c.mgr, c.mgr_b, c.caj]) x;
update public.profiles p set role = 'owner'::public.user_role, is_active = true from _c224 c where p.id = c.owner_id;
update public.profiles p set role = 'contador'::public.user_role, is_active = true from _c224 c where p.id = c.cont;
update public.profiles p set role = 'manager'::public.user_role, is_active = true from _c224 c where p.id in (c.mgr, c.mgr_b);
update public.profiles p set role = 'cajero'::public.user_role, is_active = true from _c224 c where p.id = c.caj;
insert into public.profile_locations (profile_id, location_id) select mgr, 'prueba-224a' from _c224 union all select mgr_b, 'prueba-224b' from _c224
  union all select caj, 'prueba-224a' from _c224;

-- @@224@@

-- ── utilidades ─────────────────────────────────────────────────────────────────────────────────────────────────────
create function pg_temp.id(k text) returns uuid language sql as $$ select id from _id224 where _id224.k = $1 $$;
create function pg_temp.d(n integer) returns date language sql stable as $$ select (now() at time zone 'America/Costa_Rica')::date - n $$;
create function pg_temp.tt(n integer) returns timestamptz language sql stable as
$$ select (pg_temp.d(20) + n + time '10:00') at time zone 'America/Costa_Rica' $$;
create function pg_temp.clave(n integer) returns text language sql immutable as
$$ select '506' || '031226' || '310100022400' || lpad(n::text, 20, '0') || '1' || '00000224' $$;
create function pg_temp.ced(n integer) returns text language sql immutable as $$ select '3101000224' || lpad(n::text, 2, '0') $$;
create function pg_temp.fe(k text, n integer, emisor integer, emision timestamptz, cod text, cant numeric, sub numeric)
returns uuid language plpgsql as $$
declare i uuid;
begin
  insert into public.fe_comprobantes (location_id, clave, tipo, version_xml, consecutivo, fecha_emision, emisor_cedula, emisor_nombre,
                                      moneda, tipo_cambio, total_venta_neta, total_impuesto, total_comprobante,
                                      xml_path, xml_sha256, estado_parseo, fuente, recibido_en)
  values ('prueba-224a', pg_temp.clave(n), 'factura', '4.4', lpad(n::text, 20, '0'), emision, pg_temp.ced(emisor),
          'Proveedor de prueba 224-' || emisor, 'CRC', 1, sub, 0, sub,
          'prueba-224/' || n || '.xml', md5('224-' || n) || md5('224b-' || n), 'ok', 'prueba-224', emision)
  returning id into i;
  insert into public.fe_lineas (comprobante_id, numero_linea, cabys, codigo_comercial, detalle, cantidad, unidad, unidad_comercial,
                                precio_unitario, monto_total, subtotal, impuesto_neto, total_linea)
  values (i, 1, '2300000000000', cod, 'Renglón de prueba 224', cant, 'Unid', null, sub / cant, sub, sub, 0, sub);
  insert into _id224 values (k, i) on conflict on constraint _id224_pkey do update set id = excluded.id;
  return i;
end $$;
create function pg_temp.prod(k text, unidad text, loc text default 'prueba-224a', activo boolean default true) returns uuid language plpgsql as $$
declare i uuid;
begin
  insert into public.inv_productos (location_id, nombre, unidad, area, categoria, cuenta_pl, creado_por, creado_rol, activo)
  select loc, 'Artículo de prueba 224 ' || k, unidad, 'cocina', 'alimentos', 'alimentos', c.owner_id, 'owner', activo from _c224 c
  returning id into i;
  insert into _id224 values (k, i) on conflict on constraint _id224_pkey do update set id = excluded.id;
  return i;
end $$;
create function pg_temp.regla(emisor integer, cod text, prod text, factor numeric) returns void language sql as $$
  insert into public.inv_linea_producto (location_id, proveedor, llave, codigo_comercial, cabys, detalle_norm, unidad, producto_id,
                                         factor, creado_por, creado_rol)
  select 'prueba-224a', pg_temp.ced(emisor), public._inv_llave(cod, '2300000000000', 'x', 'unid'), cod, '2300000000000', null,
         'unid', pg_temp.id(prod), factor, c.owner_id, 'owner' from _c224 c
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
create function pg_temp.dueno(q text) returns text language sql as $$ select pg_temp.ver((select owner_id from _c224), q) $$;
create function pg_temp.reasignar(o text, d text, aplicar boolean, quien text default 'owner') returns text language sql as $$
  select pg_temp.ver((select case quien when 'owner' then owner_id when 'contador' then cont when 'manager' then mgr
                                        when 'manager_b' then mgr_b else caj end from _c224),
                     format('select public.inv_producto_reasignar(%L, %L, %L::boolean, %L)::text', pg_temp.id(o), pg_temp.id(d), aplicar, 'duplicado de prueba'))
$$;
create function pg_temp.deshacer(rid uuid, nota text default 'prueba de deshacer', quien text default 'owner') returns text language sql as $$
  select pg_temp.ver((select case quien when 'owner' then owner_id when 'contador' then cont when 'manager' then mgr else caj end from _c224),
                     format('select public.inv_producto_reasignacion_deshacer(%L, %L)::text', rid, nota))
$$;
create function pg_temp.sync() returns text language sql as
$$ select pg_temp.dueno('select public.inv_compras_sincronizar(''prueba-224a'')::text') $$;
create function pg_temp.js(t text) returns jsonb language sql immutable as $$ select case when t like '{%' then t::jsonb end $$;
create function pg_temp.ok(caso text, cond boolean, detalle text default null) returns void language sql as
$$ insert into _r224 (caso, ok, detalle) values (caso, coalesce(cond, false), detalle) $$;
-- huellas: estado de las compras que existían (_pre), columnas que no son estado, reglas vigentes, artículos activos
create temp table _pre (id uuid primary key) on commit drop;
create function pg_temp.h_estado() returns text language sql as $$
  select md5(coalesce(string_agg(m.id || '|' || m.estado || '|' || coalesce(m.motivo_estado, '') || '|' || coalesce(m.estado_por::text, '')
                                 || '|' || coalesce(m.estado_en::text, ''), ',' order by m.id), ''))
    from public.inv_movimientos m join _pre p on p.id = m.id $$;
create function pg_temp.h_cols() returns text language sql as $$
  select md5(coalesce(string_agg((to_jsonb(m) - array['estado', 'motivo_estado', 'estado_por', 'estado_en'])::text, ',' order by m.id), ''))
    from public.inv_movimientos m where m.location_id = 'prueba-224a' and m.creado_en < now() + interval '1 day' and m.id in (select id from _pre) $$;
create function pg_temp.h_reglas() returns text language sql as $$
  select md5(coalesce(string_agg(r.id || '|' || r.producto_id || '|' || r.factor || '|' || coalesce(r.reemplazado_en::text, ''), ',' order by r.id), ''))
    from public.inv_linea_producto r where r.location_id = 'prueba-224a' and r.vigente $$;
create function pg_temp.h_prods() returns text language sql as $$
  select md5(string_agg(p.id || '|' || p.activo, ',' order by p.id)) from public.inv_productos p where p.location_id = 'prueba-224a' $$;
create function pg_temp.cuenta(prod text) returns bigint language sql as
$$ select count(*) from public.inv_movimientos m where m.producto_id = pg_temp.id(prod) and m.estado <> 'reemplazado' $$;
create function pg_temp.cant(prod text) returns numeric language sql as
$$ select coalesce(sum(m.cantidad), 0) from public.inv_movimientos m where m.producto_id = pg_temp.id(prod) and m.estado <> 'reemplazado' $$;
create function pg_temp.total(prod text) returns numeric language sql as
$$ select coalesce(sum(m.cantidad * m.costo_crc), 0) from public.inv_movimientos m where m.producto_id = pg_temp.id(prod) and m.estado <> 'reemplazado' $$;

-- ── escenario ──────────────────────────────────────────────────────────────────────────────────────────────────────
update public.fe_ajustes set corte_historico = (pg_temp.d(20) + time '00:00') at time zone 'America/Costa_Rica';
select pg_temp.prod('A', 'ud'), pg_temp.prod('B', 'ud'), pg_temp.prod('C', 'botella'), pg_temp.prod('D', 'ud', 'prueba-224a', false),
       pg_temp.prod('E', 'ud'), pg_temp.prod('X', 'ud', 'prueba-224b'), pg_temp.prod('F', 'ud');
select pg_temp.regla(1, 'CAJA', 'A', 1), pg_temp.regla(2, 'BOLSA', 'A', 12), pg_temp.regla(1, 'OTRO', 'B', 1), pg_temp.regla(3, 'DUP', 'D', 1);
select pg_temp.fe('a1', 1, 1, pg_temp.tt(1), 'CAJA', 2, 2000), pg_temp.fe('a2', 2, 1, pg_temp.tt(2), 'CAJA', 1, 1100),
       pg_temp.fe('a3', 3, 1, pg_temp.tt(3), 'CAJA', 1, 11000),   -- ×10: queda a confirmar y se confirma a mano
       pg_temp.fe('a4', 4, 2, pg_temp.tt(4), 'BOLSA', 1, 12000), pg_temp.fe('a5', 5, 2, pg_temp.tt(5), 'BOLSA', 2, 25200),
       pg_temp.fe('b1', 6, 1, pg_temp.tt(1), 'OTRO', 3, 3150), pg_temp.fe('d1', 7, 3, pg_temp.tt(2), 'DUP', 1, 900);
do $esc$
declare v text; v_m uuid;
begin
  v := pg_temp.sync();
  if v not like '{%' then raise exception 'escenario: sincronizar: %', v; end if;
  select m.id into v_m from public.inv_movimientos m where m.fe_comprobante_id = pg_temp.id('a3') and m.estado = 'a_confirmar';
  if v_m is null then raise exception 'escenario: la compra ×10 no quedó a confirmar'; end if;
  v := pg_temp.dueno(format('select public.inv_movimiento_confirmar(%L)::text', v_m));
  if v not like '{%' then raise exception 'escenario: confirmar: %', v; end if;
  insert into _pre select m.id from public.inv_movimientos m where m.location_id = 'prueba-224a';
end
$esc$;
create temp table _h0 on commit drop as
select pg_temp.h_estado() e, pg_temp.h_cols() c, pg_temp.h_reglas() r, pg_temp.h_prods() p,
       pg_temp.cuenta('A') na, pg_temp.cuenta('B') nb, pg_temp.total('A') ta, pg_temp.total('B') tb, pg_temp.cant('A') qa, pg_temp.cant('B') qb,
       (select count(*) from public.inv_movimientos where location_id = 'prueba-224a') nmov,
       array(select r.id from public.inv_linea_producto r where r.vigente and r.producto_id = pg_temp.id('A') order by r.id) reglas_a;
select pg_temp.ok('0 escenario: A tiene 5 compras que cuentan (una confirmada a mano) y B 1',
  (select na = 5 and nb = 1 from _h0) and exists (select 1 from public.inv_movimientos m where m.fe_comprobante_id = pg_temp.id('a3')
     and m.estado = 'vigente' and m.estado_por is not null), (select na || '/' || nb from _h0));

-- ── 1 · vista: dice qué pasaría y no toca nada ───────────────────────────────────────────────────────────────────
do $c1$
declare v jsonb := pg_temp.js(pg_temp.reasignar('A', 'B', false));
begin
  perform pg_temp.ok('1a vista: 2 reglas, 5 compras, 0 fotos', v ->> 'resultado' = 'vista' and (v ->> 'reglas')::int = 2
    and (v ->> 'movimientos')::int = 5 and (v ->> 'fotos_quedan')::int = 0, v::text);
  perform pg_temp.ok('1b vista: trae las dos referencias de costo', (v ->> 'referencia_origen') is not null and (v ->> 'referencia_destino') is not null, v::text);
  perform pg_temp.ok('1c vista: no cambia reglas, compras ni artículos',
    (select e = pg_temp.h_estado() and r = pg_temp.h_reglas() and p = pg_temp.h_prods() from _h0)
    and not exists (select 1 from public.inv_producto_reasignacion));
  perform pg_temp.ok('1d vista con el contador: sí', pg_temp.js(pg_temp.reasignar('A', 'B', false, 'contador')) ->> 'resultado' = 'vista');
end
$c1$;

-- ── 2 · permisos ─────────────────────────────────────────────────────────────────────────────────────────────────
select pg_temp.ok('2a manager de su local: no (42501)', pg_temp.reasignar('A', 'B', true, 'manager') like 'ERR 42501%', pg_temp.reasignar('A', 'B', true, 'manager'));
select pg_temp.ok('2b manager de otro local: no (42501)', pg_temp.reasignar('A', 'B', false, 'manager_b') like 'ERR 42501%');
select pg_temp.ok('2c cajero: no (42501)', pg_temp.reasignar('A', 'B', false, 'cajero') like 'ERR 42501%');
select pg_temp.ok('2d anon: no', pg_temp.anon(format('select public.inv_producto_reasignar(%L, %L, false, null)::text', pg_temp.id('A'), pg_temp.id('B'))) like 'ERR%');
select pg_temp.ok('2e authenticated no escribe la bitácora directo',
  pg_temp.dueno(format('insert into public.inv_producto_reasignacion (location_id, origen_id, destino_id, origen_activo_antes, reglas_viejas, reglas_nuevas, por, rol) values (''prueba-224a'', %L, %L, true, ''{}'', ''{}'', %L, ''owner'') returning ''{}''',
                       pg_temp.id('A'), pg_temp.id('B'), (select owner_id from _c224))) like 'ERR 42501%');
select pg_temp.ok('2f nada cambió con los intentos sin permiso',
  (select e = pg_temp.h_estado() and r = pg_temp.h_reglas() and p = pg_temp.h_prods() from _h0));

-- ── 3 · validaciones ─────────────────────────────────────────────────────────────────────────────────────────────
select pg_temp.ok('3a el mismo artículo: no', pg_temp.reasignar('A', 'A', false) like 'ERR 22023%Elegí otro%');
select pg_temp.ok('3b otro local: no', pg_temp.reasignar('A', 'X', false) like 'ERR 22023%mismo local%');
select pg_temp.ok('3c destino inactivo: no', pg_temp.reasignar('A', 'D', false) like 'ERR 22023%inactivo%');
select pg_temp.ok('3d otra unidad: no, y dice cuáles', pg_temp.reasignar('A', 'C', false) like 'ERR 22023%misma unidad (ud y botella)%',
  pg_temp.reasignar('A', 'C', false));
select pg_temp.ok('3e falta aplicar: no', pg_temp.dueno(format('select public.inv_producto_reasignar(%L, %L, null, null)::text', pg_temp.id('A'), pg_temp.id('B'))) like 'ERR 22023%');

-- ── 4 · aplicar A → B ────────────────────────────────────────────────────────────────────────────────────────────
create temp table _ap on commit drop as select pg_temp.js(pg_temp.reasignar('A', 'B', true)) v;
create temp table _g on commit drop as select r.* from public.inv_producto_reasignacion r where r.id = (select (v ->> 'id')::uuid from _ap);
select pg_temp.ok('4a aplicado: 2 reglas, 5 compras pasan', (select v ->> 'resultado' = 'reasignado' and (v ->> 'reglas')::int = 2
  and (v ->> 'movimientos')::int = 5 from _ap), (select v::text from _ap));
select pg_temp.ok('4b A queda sin reglas vigentes e inactivo (no se borra)',
  not exists (select 1 from public.inv_linea_producto r where r.vigente and r.producto_id = pg_temp.id('A'))
  and exists (select 1 from public.inv_productos p where p.id = pg_temp.id('A') and not p.activo));
select pg_temp.ok('4c las reglas nuevas son las mismas (proveedor, llave, factor) hacia B',
  (select array_agg(n.proveedor || n.llave || n.factor || n.unidad order by n.proveedor, n.llave)
     from public.inv_linea_producto n where n.id = any ((select reglas_nuevas from _g)::uuid[]) and n.vigente and n.producto_id = pg_temp.id('B'))
  = (select array_agg(o.proveedor || o.llave || o.factor || o.unidad order by o.proveedor, o.llave)
     from public.inv_linea_producto o where o.id = any ((select reglas_viejas from _g)::uuid[]) and not o.vigente));
select pg_temp.ok('4d A no cuenta ninguna compra; B cuenta 6 y suma lo mismo que A + B antes (cantidad y monto)',
  pg_temp.cuenta('A') = 0 and pg_temp.cuenta('B') = 6 and pg_temp.total('B') = (select ta + tb from _h0)
  and pg_temp.cant('B') = (select qa + qb from _h0),
  pg_temp.cuenta('A') || '/' || pg_temp.cuenta('B') || ' ' || pg_temp.total('B'));
select pg_temp.ok('4e las compras viejas de A quedan «reemplazado · regla_nueva» (ninguna se borra)',
  (select bool_and(m.estado = 'reemplazado' and m.motivo_estado = 'regla_nueva') from public.inv_movimientos m
    where m.id in (select (x ->> 'id')::uuid from _g, jsonb_array_elements(_g.movimientos) x))
  and (select count(*) from public.inv_movimientos m join _pre p on p.id = m.id) = (select count(*) from _pre));
select pg_temp.ok('4f ninguna columna que no sea el estado cambió en las compras que existían', (select c = pg_temp.h_cols() from _h0));
select pg_temp.ok('4g bitácora: reglas, 5 compras con su estado, quién, rol y nota',
  (select cardinality(reglas_viejas) = 2 and cardinality(reglas_nuevas) = 2 and jsonb_array_length(movimientos) = 5
          and por = (select owner_id from _c224) and rol = 'owner' and nota = 'duplicado de prueba' and origen_activo_antes and vigente from _g));
select pg_temp.ok('4h la bitácora guarda la confirmación a mano (estado_por) de la compra ×10',
  exists (select 1 from _g, jsonb_array_elements(_g.movimientos) x where x ->> 'motivo_estado' = 'factor confirmado' and x ->> 'estado_por' is not null));
select pg_temp.ok('4i otra vez A → E: no (ya se pasó)', pg_temp.reasignar('A', 'E', false) like 'ERR 22023%ya se pasó%');
select pg_temp.ok('4j sincronizar de nuevo no cambia nada',
  (select (x ->> 'insertados')::int = 0 and (x ->> 'reemplazados')::int = 0 from (select pg_temp.js(pg_temp.sync()) x) s));

-- ── 5 · RLS de la bitácora ───────────────────────────────────────────────────────────────────────────────────────
select pg_temp.ok('5a la ve el manager de su local', pg_temp.ver((select mgr from _c224), 'select count(*)::text from public.inv_producto_reasignacion') = '1');
select pg_temp.ok('5b no la ve el manager de otro local', pg_temp.ver((select mgr_b from _c224), 'select count(*)::text from public.inv_producto_reasignacion') = '0');
select pg_temp.ok('5c no la ve el cajero', pg_temp.ver((select caj from _c224), 'select count(*)::text from public.inv_producto_reasignacion') = '0');
select pg_temp.ok('5d la ve el contador', pg_temp.ver((select cont from _c224), 'select count(*)::text from public.inv_producto_reasignacion') = '1');

-- ── 6 · llega una factura nueva de A mientras está pasado (va a B), y después se deshace ─────────────────────────
select pg_temp.fe('a6', 8, 1, pg_temp.tt(6), 'CAJA', 1, 1050);
select pg_temp.sync();
select pg_temp.ok('6a la factura nueva cuenta en B', exists (select 1 from public.inv_movimientos m where m.fe_comprobante_id = pg_temp.id('a6')
  and m.producto_id = pg_temp.id('B') and m.estado <> 'reemplazado'));
select pg_temp.ok('6b deshacer: manager no (42501)', pg_temp.deshacer((select id from _g), 'prueba', 'manager') like 'ERR 42501%');
select pg_temp.ok('6c deshacer: sin nota no', pg_temp.deshacer((select id from _g), 'x') like 'ERR 22023%por qué%');
create temp table _dh on commit drop as select pg_temp.js(pg_temp.deshacer((select id from _g), 'prueba de deshacer', 'contador')) v;
select pg_temp.ok('7a deshecho (contador)', (select v ->> 'resultado' = 'deshecho' and (v ->> 'movimientos')::int = 5 from _dh), (select v::text from _dh));
select pg_temp.ok('7b EXACTO: las mismas reglas vigentes (mismas filas) que antes', (select r = pg_temp.h_reglas() from _h0));
select pg_temp.ok('7c EXACTO: las compras que existían vuelven a su estado, motivo, quién y cuándo (también la confirmada a mano)',
  (select e = pg_temp.h_estado() from _h0));
select pg_temp.ok('7d EXACTO: artículos activos como antes', (select p = pg_temp.h_prods() from _h0));
select pg_temp.ok('7e ninguna columna que no sea el estado cambió', (select c = pg_temp.h_cols() from _h0));
select pg_temp.ok('7f las compras que nacieron en B quedan «reemplazado · reasignacion_deshecha»',
  not exists (select 1 from public.inv_movimientos m where m.regla_id = any ((select reglas_nuevas from _g)::uuid[]) and m.estado <> 'reemplazado')
  and (select count(*) from public.inv_movimientos m where m.regla_id = any ((select reglas_nuevas from _g)::uuid[]) and m.motivo_estado = 'reasignacion_deshecha') = 6);
select pg_temp.ok('7g la factura que llegó entre medio cuenta UNA vez, en A', (select count(*) = 1 and bool_and(m.producto_id = pg_temp.id('A'))
  from public.inv_movimientos m where m.fe_comprobante_id = pg_temp.id('a6') and m.estado <> 'reemplazado'));
select pg_temp.ok('7h la bitácora queda deshecha con quién y nota', exists (select 1 from public.inv_producto_reasignacion r where r.id = (select id from _g)
  and not r.vigente and r.deshecho_por = (select cont from _c224) and r.nota_baja = 'prueba de deshacer'));
select pg_temp.ok('7i deshacer dos veces: ya_estaba', pg_temp.js(pg_temp.deshacer((select id from _g))) ->> 'resultado' = 'ya_estaba');
select pg_temp.ok('7j sincronizar después no cambia nada',
  (select (x ->> 'insertados')::int = 0 and (x ->> 'reemplazados')::int = 0 from (select pg_temp.js(pg_temp.sync()) x) s));

-- ── 8 · fail closed: una regla pasada se corrige después → deshacer frena sin tocar nada ────────────────────────
create temp table _g2 on commit drop as select (pg_temp.js(pg_temp.reasignar('A', 'B', true)) ->> 'id')::uuid id;
select pg_temp.dueno(format('select public.inv_linea_resolver(''prueba-224a'', %L, ''BOLSA'', ''2300000000000'', ''x'', ''Unid'', ''producto'', %L, 6, null)::text',
                            pg_temp.ced(2), pg_temp.id('B')));
create temp table _h8 on commit drop as select pg_temp.h_reglas() r, pg_temp.h_prods() p,
  (select md5(string_agg(m.id || m.estado, ',' order by m.id)) from public.inv_movimientos m where m.location_id = 'prueba-224a') e;
select pg_temp.ok('8a deshacer frena (1 de 2 cambió después)', pg_temp.deshacer((select id from _g2)) like 'ERR 22023%De las 2 asociaciones%1 cambiaron%',
  pg_temp.deshacer((select id from _g2)));
select pg_temp.ok('8b y no tocó nada', (select r = pg_temp.h_reglas() and p = pg_temp.h_prods() from _h8)
  and (select e from _h8) = (select md5(string_agg(m.id || m.estado, ',' order by m.id)) from public.inv_movimientos m where m.location_id = 'prueba-224a')
  and exists (select 1 from public.inv_producto_reasignacion r where r.id = (select id from _g2) and r.vigente));

-- ── 9 · sin reglas, y origen ya inactivo ─────────────────────────────────────────────────────────────────────────
do $c9$
declare v jsonb; w jsonb;
begin
  v := pg_temp.js(pg_temp.reasignar('E', 'F', true));
  perform pg_temp.ok('9a sin reglas: se desactiva y queda en la bitácora', v ->> 'resultado' = 'reasignado' and (v ->> 'reglas')::int = 0
    and exists (select 1 from public.inv_productos p where p.id = pg_temp.id('E') and not p.activo), v::text);
  w := pg_temp.js(pg_temp.deshacer((v ->> 'id')::uuid));
  perform pg_temp.ok('9b deshacer lo vuelve a activo', w ->> 'resultado' = 'deshecho'
    and exists (select 1 from public.inv_productos p where p.id = pg_temp.id('E') and p.activo), w::text);
  v := pg_temp.js(pg_temp.reasignar('D', 'F', true));
  perform pg_temp.ok('9c origen ya inactivo con regla: pasa y la bitácora dice que estaba inactivo', v ->> 'resultado' = 'reasignado'
    and (v ->> 'reglas')::int = 1 and pg_temp.cuenta('F') = 1 and pg_temp.cuenta('D') = 0
    and exists (select 1 from public.inv_producto_reasignacion r where r.id = (v ->> 'id')::uuid and not r.origen_activo_antes), v::text);
  w := pg_temp.js(pg_temp.deshacer((v ->> 'id')::uuid));
  perform pg_temp.ok('9d deshacer: D sigue inactivo y vuelve a tener su regla y su compra', w ->> 'resultado' = 'deshecho'
    and exists (select 1 from public.inv_productos p where p.id = pg_temp.id('D') and not p.activo) and pg_temp.cuenta('D') = 1 and pg_temp.cuenta('F') = 0, w::text);
end
$c9$;

-- ── 10 · bitácora inmutable ──────────────────────────────────────────────────────────────────────────────────────
do $c10$
begin
  begin update public.inv_producto_reasignacion set origen_id = destino_id where id = (select id from _g2);
        perform pg_temp.ok('10a no se edita (ni como dueño de la tabla)', false, 'editó');
  exception when others then perform pg_temp.ok('10a no se edita (ni como dueño de la tabla)', sqlerrm like '%solo se marca deshecha%', sqlerrm); end;
  begin update public.inv_producto_reasignacion set vigente = true, deshecho_por = null, deshecho_en = null where id = (select id from _g);
        perform pg_temp.ok('10b una deshecha no revive', false, 'revivió');
  exception when others then perform pg_temp.ok('10b una deshecha no revive', sqlerrm like '%solo se marca deshecha%', sqlerrm); end;
  begin delete from public.inv_producto_reasignacion where id = (select id from _g);
        perform pg_temp.ok('10c no se borra', false, 'borró');
  exception when others then perform pg_temp.ok('10c no se borra', sqlerrm like '%no se borra%', sqlerrm); end;
  begin truncate public.inv_producto_reasignacion;
        perform pg_temp.ok('10d no se vacía', false, 'vació');
  exception when others then perform pg_temp.ok('10d no se vacía', sqlerrm like '%no se borra%', sqlerrm); end;
end
$c10$;
select pg_temp.ok('10e grants: authenticated solo lee; anon nada',
  has_table_privilege('authenticated', 'public.inv_producto_reasignacion', 'select')
  and not has_table_privilege('authenticated', 'public.inv_producto_reasignacion', 'insert')
  and not has_table_privilege('authenticated', 'public.inv_producto_reasignacion', 'update')
  and not has_table_privilege('anon', 'public.inv_producto_reasignacion', 'select')
  and not has_function_privilege('anon', 'public.inv_producto_reasignar(uuid,uuid,boolean,text)', 'execute')
  and not has_function_privilege('anon', 'public.inv_producto_reasignacion_deshacer(uuid,text)', 'execute'));

-- ── 90–95 · guarda, vuelta atrás y reaplicar ────────────────────────────────────────────────────────────────────
do $g90$
begin
  execute @@224_texto@@;
  perform pg_temp.ok('90 correr dos veces frena', false, 'corrió');
exception when others then perform pg_temp.ok('90 correr dos veces frena', sqlerrm like '224: algo de la 224 ya existe%', sqlerrm);
end
$g90$;
do $g91$
begin
  begin
    execute @@224_rollback_texto@@;
    perform pg_temp.ok('91 la vuelta atrás frena si la bitácora tiene filas y no se exportó', false, 'corrió');
  exception when others then
    perform pg_temp.ok('91 la vuelta atrás frena si la bitácora tiene filas y no se exportó', sqlerrm like '224_rollback: la bitácora tiene filas%', sqlerrm);
  end;
end
$g91$;
do $g92$
begin
  perform set_config('satori.rollback_224_exportado', 'si', true);
  execute @@224_rollback_texto@@;
  perform pg_temp.ok('92 vuelta atrás (exportada): no queda nada de la 224; las reglas pasadas siguen en el destino',
    to_regclass('public.inv_producto_reasignacion') is null and to_regprocedure('public.inv_producto_reasignar(uuid,uuid,boolean,text)') is null
    and to_regprocedure('public.inv_producto_reasignacion_deshacer(uuid,text)') is null
    and to_regprocedure('public._inv_producto_reasignacion_inmutable()') is null
    and exists (select 1 from public.inv_linea_producto r where r.vigente and r.producto_id = pg_temp.id('B') and r.proveedor = pg_temp.ced(2)));
  perform set_config('satori.rollback_224_exportado', '', true);
exception when others then perform pg_temp.ok('92 vuelta atrás (exportada)', false, sqlerrm);
end
$g92$;
do $g93$
begin
  begin
    execute replace(pg_get_functiondef('public.inv_compras_sincronizar(text)'::regprocedure), 'v_anu  int := 0;', 'v_anu  int := 0; -- otra versión');
    execute @@224_texto@@;
    perform pg_temp.ok('93 la guarda md5 frena si inv_compras_sincronizar viva es otra versión', false, 'corrió igual');
  exception when others then
    perform pg_temp.ok('93 la guarda md5 frena si inv_compras_sincronizar viva es otra versión',
                       sqlerrm like '224: public.inv_compras_sincronizar no es la de la 218%', sqlerrm);
  end;
end
$g93$;
do $g94$
begin
  execute @@224_texto@@;
  perform pg_temp.ok('94 reaplicar después de la vuelta atrás', to_regclass('public.inv_producto_reasignacion') is not null);
exception when others then perform pg_temp.ok('94 reaplicar después de la vuelta atrás', false, sqlerrm);
end
$g94$;
do $g95$
begin
  begin
    execute @@224_rollback_texto@@;
    execute @@224_rollback_texto@@;
    perform pg_temp.ok('95 la vuelta atrás dos veces frena («no está»)', false, 'corrió');
  exception when others then
    perform pg_temp.ok('95 la vuelta atrás dos veces frena («no está»)', sqlerrm like '224_rollback: la 224 no está%', sqlerrm);
  end;
end
$g95$;

select n, case when ok then 'ok  ' else 'FALLA' end as r, caso, case when not ok then left(detalle, 600) end as detalle from _r224 order by n;
select 'RESUMEN ' || count(*) filter (where ok) || '/' || count(*) || case when bool_and(ok) then ' TODO OK' else ' HAY FALLAS' end from _r224;
rollback;
