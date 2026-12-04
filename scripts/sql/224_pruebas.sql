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
create function pg_temp.reasignar(o text, d text, aplicar boolean, quien text default 'owner', confirmar boolean default false,
                                  nota text default 'duplicado de prueba') returns text language sql as $$
  select pg_temp.ver((select case quien when 'owner' then owner_id when 'contador' then cont when 'manager' then mgr
                                        when 'manager_b' then mgr_b else caj end from _c224),
                     format('select public.inv_producto_reasignar(%L, %L, %L::boolean, %L, %L::boolean)::text', pg_temp.id(o), pg_temp.id(d),
                            aplicar, nota, confirmar))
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
select pg_temp.prod('A', 'ud'), pg_temp.prod('B', 'ud'), pg_temp.prod('C', 'botella'), pg_temp.prod('D', 'ud'),
       pg_temp.prod('E', 'ud'), pg_temp.prod('X', 'ud', 'prueba-224b'), pg_temp.prod('F', 'ud');
select pg_temp.regla(1, 'CAJA', 'A', 1), pg_temp.regla(2, 'BOLSA', 'A', 12), pg_temp.regla(1, 'OTRO', 'B', 1), pg_temp.regla(3, 'DUP', 'D', 1);
-- D queda inactivo CON su regla vigente (como el «Desactivar» suelto de hoy: el trigger de la 224 no mira el artículo)
update public.inv_productos set activo = false where id = pg_temp.id('D');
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
select pg_temp.ok('2d anon: no', pg_temp.anon(format('select public.inv_producto_reasignar(%L, %L, false, null, false)::text', pg_temp.id('A'), pg_temp.id('B'))) like 'ERR%');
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
select pg_temp.ok('3e falta aplicar: no', pg_temp.dueno(format('select public.inv_producto_reasignar(%L, %L, null, null, false)::text', pg_temp.id('A'), pg_temp.id('B'))) like 'ERR 22023%');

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
  and not has_function_privilege('anon', 'public.inv_producto_reasignar(uuid,uuid,boolean,text,boolean)', 'execute')
  and not has_function_privilege('anon', 'public.inv_producto_reasignacion_deshacer(uuid,text)', 'execute'));

-- ── 11 · contenido por unidad (222; D-291-4 del dueño, hallazgo 322) ─────────────────────────────────────────────
-- G, H: botella de 750 ml · I: botella de 1 L (1000 ml) · L: botella de 750 g (otra base) · J: botella sin contenido.
-- G tiene una regla (proveedor 4 «VINO») y una compra; cada aplicar se deshace y se compara contra la foto de antes.
create temp table _snap (k text, id uuid, est text) on commit drop;
create temp table _snapx (k text primary key, r text, p text) on commit drop;
create function pg_temp.snap(k text) returns void language sql as $$
  insert into _snap select k, m.id, m.estado || '|' || coalesce(m.motivo_estado, '') || '|' || coalesce(m.estado_por::text, '') || '|'
                                    || coalesce(m.estado_en::text, '') || '|' || m.producto_id
    from public.inv_movimientos m where m.location_id = 'prueba-224a';
  insert into _snapx values (k, pg_temp.h_reglas(), pg_temp.h_prods());
$$;
create function pg_temp.igual(k text) returns boolean language sql as $$
  select not exists (select 1 from _snap s join public.inv_movimientos m on m.id = s.id
                      where s.k = $1 and s.est is distinct from m.estado || '|' || coalesce(m.motivo_estado, '') || '|'
                            || coalesce(m.estado_por::text, '') || '|' || coalesce(m.estado_en::text, '') || '|' || m.producto_id)
     and (select count(*) from _snap s join public.inv_movimientos m on m.id = s.id where s.k = $1) = (select count(*) from _snap s where s.k = $1)
     and not exists (select 1 from public.inv_movimientos m where m.location_id = 'prueba-224a' and m.estado <> 'reemplazado'
                       and m.id not in (select s.id from _snap s where s.k = $1))
     and (select r = pg_temp.h_reglas() and p = pg_temp.h_prods() from _snapx x where x.k = $1)
$$;
create function pg_temp.contenido(k text, base text, c numeric) returns void language sql as $$
  update public.inv_productos set unidad_base = base, contenido_base = c, contenido_origen = 'manual' where id = pg_temp.id(k)
$$;
select pg_temp.prod('G', 'botella'), pg_temp.prod('H', 'botella'), pg_temp.prod('I', 'botella'), pg_temp.prod('J', 'botella'),
       pg_temp.prod('L', 'botella');
select pg_temp.contenido('G', 'ml', 750), pg_temp.contenido('H', 'ml', 750), pg_temp.contenido('I', 'ml', 1000),
       pg_temp.contenido('L', 'g', 750);
select pg_temp.regla(4, 'VINO', 'G', 1);
select pg_temp.fe('g1', 21, 4, pg_temp.tt(3), 'VINO', 2, 9000);
select pg_temp.sync();
select pg_temp.snap('G0');
do $c11$
declare v jsonb; w jsonb;
begin
  perform pg_temp.ok('11-0 escenario: G cuenta su compra', pg_temp.cuenta('G') = 1);
  -- mismo contenido: pasa sin pedir nada
  v := pg_temp.js(pg_temp.reasignar('G', 'H', false));
  perform pg_temp.ok('11a vista G → H (750 ml y 750 ml): trae los dos contenidos y no son distintos',
    (v -> 'contenido_origen' ->> 'contenido_base')::numeric = 750 and (v -> 'contenido_destino' ->> 'unidad_base') = 'ml'
    and (v ->> 'contenido_distinto')::boolean = false, v::text);
  v := pg_temp.js(pg_temp.reasignar('G', 'H', true, 'owner', false, null));
  perform pg_temp.ok('11b mismo contenido: aplica sin confirmar ni nota', v ->> 'resultado' = 'reasignado' and (v ->> 'contenido_confirmado')::boolean = false
    and pg_temp.cuenta('H') = 1 and pg_temp.cuenta('G') = 0, v::text);
  w := pg_temp.js(pg_temp.deshacer((v ->> 'id')::uuid));
  perform pg_temp.ok('11c deshacer exacto (mismo contenido)', w ->> 'resultado' = 'deshecho' and pg_temp.igual('G0'), w::text);
  -- contenido distinto: la vista lo dice; aplicar frena salvo confirmación con nota
  v := pg_temp.js(pg_temp.reasignar('G', 'I', false));
  perform pg_temp.ok('11d vista G → I (750 ml y 1000 ml): contenido_distinto',
    (v ->> 'contenido_distinto')::boolean and (v -> 'contenido_origen' ->> 'contenido_base')::numeric = 750
    and (v -> 'contenido_destino' ->> 'contenido_base')::numeric = 1000, v::text);
  perform pg_temp.ok('11e contenido distinto sin confirmar: frena (22023) y no toca nada',
    pg_temp.reasignar('G', 'I', true) like 'ERR 22023%distinto contenido (750 ml y 1000 ml)%' and pg_temp.igual('G0')
    and not exists (select 1 from public.inv_producto_reasignacion r where r.origen_id = pg_temp.id('G') and r.vigente),
    pg_temp.reasignar('G', 'I', true));
  perform pg_temp.ok('11f confirmado pero sin nota (o de menos de 3): frena',
    pg_temp.reasignar('G', 'I', true, 'owner', true, 'ok') like 'ERR 22023%por qué se pasa%'
    and pg_temp.reasignar('G', 'I', true, 'owner', true, null) like 'ERR 22023%por qué se pasa%' and pg_temp.igual('G0'),
    pg_temp.reasignar('G', 'I', true, 'owner', true, 'ok'));
  v := pg_temp.js(pg_temp.reasignar('G', 'I', true, 'contador', true, 'el proveedor cambió de botella'));
  perform pg_temp.ok('11g confirmado con nota: pasa y queda anotado (quién, nota, contenidos)',
    v ->> 'resultado' = 'reasignado' and (v ->> 'contenido_confirmado')::boolean and pg_temp.cuenta('I') = 1
    and exists (select 1 from public.inv_producto_reasignacion r where r.id = (v ->> 'id')::uuid and r.contenido_confirmado
                and r.nota = 'el proveedor cambió de botella' and r.rol = 'contador' and r.por = (select cont from _c224)
                and (r.resultado -> 'contenido_origen' ->> 'contenido_base')::numeric = 750
                and (r.resultado -> 'contenido_destino' ->> 'contenido_base')::numeric = 1000 and (r.resultado ->> 'contenido_distinto')::boolean),
    v::text);
  w := pg_temp.js(pg_temp.deshacer((v ->> 'id')::uuid));
  perform pg_temp.ok('11h deshacer exacto (contenido distinto confirmado)', w ->> 'resultado' = 'deshecho' and pg_temp.igual('G0'), w::text);
  perform pg_temp.ok('11i otra base (750 ml y 750 g): también es distinto y frena',
    (pg_temp.js(pg_temp.reasignar('G', 'L', false)) ->> 'contenido_distinto')::boolean
    and pg_temp.reasignar('G', 'L', true) like 'ERR 22023%distinto contenido%' and pg_temp.igual('G0'));
  -- a uno le falta el contenido: el flujo de siempre
  v := pg_temp.js(pg_temp.reasignar('G', 'J', false));
  perform pg_temp.ok('11j destino sin contenido: no es distinto (contenido_destino null)',
    (v ->> 'contenido_distinto')::boolean = false and v -> 'contenido_destino' = 'null'::jsonb and v -> 'contenido_origen' is not null, v::text);
  v := pg_temp.js(pg_temp.reasignar('G', 'J', true, 'owner', false, null));
  perform pg_temp.ok('11k destino sin contenido: aplica sin confirmar', v ->> 'resultado' = 'reasignado' and pg_temp.cuenta('J') = 1, v::text);
  w := pg_temp.js(pg_temp.deshacer((v ->> 'id')::uuid));
  perform pg_temp.ok('11l deshacer exacto (sin contenido en uno)', w ->> 'resultado' = 'deshecho' and pg_temp.igual('G0'), w::text);
  perform pg_temp.ok('11m origen sin contenido (J → I): no es distinto',
    (pg_temp.js(pg_temp.reasignar('J', 'I', false)) ->> 'contenido_distinto')::boolean = false);
end
$c11$;

-- ── 12 · banda ×3 al aplicar directo (hallazgo 324) ────────────────────────────────────────────────────────────────
-- P (ud) compró a 1000 la unidad y Q (ud) a 20 000: se alejan 20 veces. Se aplica SIN pedir la vista antes.
select pg_temp.prod('P', 'ud'), pg_temp.prod('Q', 'ud');
select pg_temp.regla(5, 'LEJOS', 'P', 1), pg_temp.regla(6, 'CERCA', 'Q', 1);
select pg_temp.fe('p1', 31, 5, pg_temp.tt(2), 'LEJOS', 1, 1000), pg_temp.fe('q1', 32, 6, pg_temp.tt(1), 'CERCA', 1, 20000);
select pg_temp.sync();
select pg_temp.snap('P0');
do $c12$
declare v jsonb; w jsonb;
begin
  v := pg_temp.js(pg_temp.reasignar('P', 'Q', true));
  perform pg_temp.ok('12a aplicar directo fuera de banda: devuelve lejos_x3 y las dos referencias',
    v ->> 'resultado' = 'reasignado' and (v ->> 'lejos_x3')::boolean
    and (v ->> 'referencia_origen')::numeric = 1000 and (v ->> 'referencia_destino')::numeric = 20000, v::text);
  perform pg_temp.ok('12b y lo guarda en la bitácora', exists (select 1 from public.inv_producto_reasignacion r
    where r.id = (v ->> 'id')::uuid and (r.resultado ->> 'lejos_x3')::boolean and (r.resultado ->> 'referencia_destino')::numeric = 20000));
  perform pg_temp.ok('12c la compra que pasó quedó «a confirmar» (la guarda de siempre) y el resultado lo cuenta',
    (v ->> 'a_confirmar')::int = 1, v::text);
  -- 323: el candado de la llave de la regla del origen quedó tomado en esta transacción (inv-regla:, la del resolver)
  perform pg_temp.ok('13a toma el candado inv-regla: de cada llave del origen (el mismo del resolver)',
    exists (select 1 from pg_locks l, public.inv_linea_producto r,
                   lateral (select hashtextextended('inv-regla:' || r.location_id || '|' || r.proveedor || '|' || r.llave, 208) h) k
             where r.id = any ((select g.reglas_viejas from public.inv_producto_reasignacion g where g.id = (v ->> 'id')::uuid)::uuid[])
               and l.pid = pg_backend_pid() and l.locktype = 'advisory' and l.granted
               and l.classid::bigint = ((k.h >> 32) & 4294967295) and l.objid::bigint = (k.h & 4294967295) and l.objsubid = 1));
  w := pg_temp.js(pg_temp.deshacer((v ->> 'id')::uuid));
  perform pg_temp.ok('12d deshacer exacto (fuera de banda)', w ->> 'resultado' = 'deshecho' and pg_temp.igual('P0'), w::text);
  v := pg_temp.js(pg_temp.reasignar('P', 'Q', false));
  perform pg_temp.ok('12e la vista dice lo mismo', (v ->> 'lejos_x3')::boolean, v::text);
end
$c12$;

-- ── 14 · guarda S4: ninguna regla vigente NUEVA hacia un artículo inactivo ────────────────────────────────────────
-- K inactivo desde el principio; las pruebas corren como dueño de la tabla (el trigger vale para todos).
select pg_temp.prod('K', 'ud');
update public.inv_productos set activo = false where id = pg_temp.id('K');
do $c14$
declare v text; v_r uuid;
begin
  begin
    perform pg_temp.regla(7, 'NUEVA14', 'K', 1);
    perform pg_temp.ok('14a regla vigente nueva hacia un inactivo: frena (22023, el mensaje del resolver)', false, 'insertó');
  exception when others then
    perform pg_temp.ok('14a regla vigente nueva hacia un inactivo: frena (22023, el mensaje del resolver)',
                       sqlstate = '22023' and sqlerrm = 'Elegí un producto activo de este local', sqlstate || ' ' || sqlerrm);
  end;
  begin
    insert into public.inv_linea_producto (location_id, proveedor, llave, codigo_comercial, cabys, detalle_norm, unidad, producto_id, factor,
                                           creado_por, creado_rol, vigente, reemplazado_por, reemplazado_en)
    select 'prueba-224a', pg_temp.ced(7), public._inv_llave('HIST14', '2300000000000', 'x', 'unid'), 'HIST14', '2300000000000', null, 'unid',
           pg_temp.id('K'), 1, c.owner_id, 'owner', false, c.owner_id, now() from _c224 c
    returning id into v_r;
    perform pg_temp.ok('14b regla histórica (no vigente) hacia un inactivo: se permite', v_r is not null);
  exception when others then perform pg_temp.ok('14b regla histórica (no vigente) hacia un inactivo: se permite', false, sqlerrm);
  end;
  begin
    update public.inv_linea_producto set vigente = true, reemplazado_por = null, reemplazado_en = null where id = v_r;
    perform pg_temp.ok('14c volver a vigente una regla vieja de un inactivo (lo que hacen los deshacer de la 217 y la 224): se permite',
                       exists (select 1 from public.inv_linea_producto where id = v_r and vigente));
    update public.inv_linea_producto set vigente = false, reemplazado_por = (select owner_id from _c224), reemplazado_en = now() where id = v_r;
  exception when others then perform pg_temp.ok('14c volver a vigente una regla vieja de un inactivo: se permite', false, sqlerrm);
  end;
  begin
    update public.inv_linea_producto set producto_id = pg_temp.id('K') where vigente and producto_id = pg_temp.id('B') and codigo_comercial = 'OTRO';
    perform pg_temp.ok('14d pasar una regla vigente a un inactivo (update de producto_id): frena', false, 'actualizó');
  exception when others then
    perform pg_temp.ok('14d pasar una regla vigente a un inactivo (update de producto_id): frena', sqlstate = '22023', sqlstate || ' ' || sqlerrm);
  end;
  v := pg_temp.dueno(format('select public.inv_linea_resolver(''prueba-224a'', %L, ''CAJA'', ''2300000000000'', ''x'', ''Unid'', ''producto'', %L, 1, null)::text',
                            pg_temp.ced(1), pg_temp.id('K')));
  perform pg_temp.ok('14e el resolver hacia un inactivo sigue diciendo lo de siempre', v like 'ERR 22023%Elegí un producto activo%', v);
  perform pg_temp.ok('14f una regla vigente a un artículo activo nace igual que siempre',
    (select count(*) from public.inv_linea_producto where vigente and producto_id = pg_temp.id('B')) >= 1);
end
$c14$;

-- ── 90–97 · guarda, vuelta atrás y reaplicar ────────────────────────────────────────────────────────────────────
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
    to_regclass('public.inv_producto_reasignacion') is null and to_regprocedure('public.inv_producto_reasignar(uuid,uuid,boolean,text,boolean)') is null
    and to_regprocedure('public.inv_producto_reasignacion_deshacer(uuid,text)') is null
    and to_regprocedure('public._inv_producto_reasignacion_inmutable()') is null
    and to_regprocedure('public._inv_reasignar_contenido(public.inv_productos)') is null
    and to_regprocedure('public._inv_regla_a_activo()') is null
    and not exists (select 1 from pg_trigger where tgname like 'trg_inv_regla_a_activo%')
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

do $g96$
begin
  begin
    execute @@224_rollback_texto@@;
    execute replace(pg_get_functiondef('public.inv_linea_resolver(text,text,text,text,text,text,text,uuid,numeric,text)'::regprocedure),
                    'v_sync  jsonb;', 'v_sync  jsonb; -- otra versión');
    execute @@224_texto@@;
    perform pg_temp.ok('96 la guarda md5 frena si inv_linea_resolver viva es otra versión (la llave del candado)', false, 'corrió igual');
  exception when others then
    perform pg_temp.ok('96 la guarda md5 frena si inv_linea_resolver viva es otra versión (la llave del candado)',
                       sqlerrm like '224: public.inv_linea_resolver no es la de la 208%', sqlerrm);
  end;
end
$g96$;
do $g97$
begin
  begin
    execute @@224_rollback_texto@@;
    alter table public.inv_productos rename column contenido_base to contenido_base_x;
    execute @@224_texto@@;
    perform pg_temp.ok('97 la guarda frena sin la 222 (contenido_base)', false, 'corrió igual');
  exception when others then
    perform pg_temp.ok('97 la guarda frena sin la 222 (contenido_base)', sqlerrm like '224: falta la 222%', sqlerrm);
  end;
end
$g97$;

select n, case when ok then 'ok  ' else 'FALLA' end as r, caso, case when not ok then left(detalle, 600) end as detalle from _r224 order by n;
select 'RESUMEN ' || count(*) filter (where ok) || '/' || count(*) || case when bool_and(ok) then ' TODO OK' else ' HAY FALLAS' end from _r224;
rollback;
