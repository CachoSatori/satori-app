-- 229_pruebas · catálogo: editar, fusionar (gancho I17) y aceptar en lote con deshacer (mig 229, ítem 42).
-- Transacción que termina en ROLLBACK: no deja nada. LOCALES FICTICIOS 'prueba-229a' / 'prueba-229b', cédulas con patrón
-- obvio (3101000229NN), «Proveedor de prueba 229-N», usuarios, sha y montos inventados. Necesita una base CON la 224 y
-- SIN la 229 y CON la 228 (#462): staging con la 228 o un Postgres 16 local `HASTA=224 bash scripts/sql/local_armar_base.sh <base>` + la 228
-- (+ preludios con --local: R38). Se arma y se corre con scripts/sql/229_pruebas.py. Nunca contra PROD.
-- MARCADORES (los llena el .py): preludio · la migración (rota a propósito con --mutar) · la migración y la vuelta atrás
-- como texto (casos 90–96).
-- Escenario: A, B y K (ud) activos; C (botella); X de otro local; Z (ud) inactivo. Reglas: proveedor 1 «CAJA» → A × 1 (con
-- una compra ×10 confirmada a mano), proveedor 1 «OTRO» → B × 1, proveedor 4 «SERVI» → cuenta. Pendientes (sin regla):
-- proveedor 2 «L1», «L2», «L3» y proveedor 3 «SERV».
begin;
-- @@preludio@@
set local check_function_bodies = off;
do $esquema229$
begin
  if to_regclass('public.inv_producto_reasignacion') is null then
    raise exception '229_pruebas: falta la 224';
  end if;
  if position('no hay nada que pasar' in (select prosrc from pg_proc where proname = 'inv_producto_reasignar')) = 0 then
    raise exception '229_pruebas: falta la 228 (#462): la 229 va después';
  end if;
  if to_regprocedure('public.inv_lote_aceptar(text,jsonb,uuid)') is not null then
    raise exception '229_pruebas: la 229 ya está aplicada en esta base';
  end if;
end
$esquema229$;
create temp table _r229 (n serial, caso text, ok boolean, detalle text) on commit drop;
grant all on _r229 to public;
grant usage on sequence _r229_n_seq to public;
create temp table _id229 (k text primary key, id uuid) on commit drop;
grant all on _id229 to public;
create temp table _c229 on commit drop as
select '00000000-0000-4000-8229-0000000000b1'::uuid as owner_id,
       '00000000-0000-4000-8229-0000000000c1'::uuid as cont,
       '00000000-0000-4000-8229-0000000000a1'::uuid as mgr,
       '00000000-0000-4000-8229-0000000000a3'::uuid as mgr2,
       '00000000-0000-4000-8229-0000000000a2'::uuid as mgr_b,
       '00000000-0000-4000-8229-0000000000d1'::uuid as caj;
grant select on _c229 to public;
insert into public.locations (id, name, is_active) values ('prueba-229a', 'Local de prueba 229a', false),
  ('prueba-229b', 'Local de prueba 229b', false) on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data)
select x, '{"full_name":"Ficticio 229"}'::jsonb from _c229 c, unnest(array[c.owner_id, c.cont, c.mgr, c.mgr2, c.mgr_b, c.caj]) x;
update public.profiles p set role = 'owner'::public.user_role, is_active = true from _c229 c where p.id = c.owner_id;
update public.profiles p set role = 'contador'::public.user_role, is_active = true from _c229 c where p.id = c.cont;
update public.profiles p set role = 'manager'::public.user_role, is_active = true from _c229 c where p.id in (c.mgr, c.mgr2, c.mgr_b);
update public.profiles p set role = 'cajero'::public.user_role, is_active = true from _c229 c where p.id = c.caj;
insert into public.profile_locations (profile_id, location_id)
select mgr, 'prueba-229a' from _c229 union all select mgr2, 'prueba-229a' from _c229
  union all select mgr_b, 'prueba-229b' from _c229 union all select caj, 'prueba-229a' from _c229;

-- @@229_textos@@
do $apl229$ begin execute (select mig from _txt229); end $apl229$;

-- ── utilidades ─────────────────────────────────────────────────────────────────────────────────────────────────────
create function pg_temp.id(k text) returns uuid language sql as $$ select id from _id229 where _id229.k = $1 $$;
create function pg_temp.d(n integer) returns date language sql stable as $$ select (now() at time zone 'America/Costa_Rica')::date - n $$;
create function pg_temp.tt(n integer) returns timestamptz language sql stable as
$$ select (pg_temp.d(20) + n + time '10:00') at time zone 'America/Costa_Rica' $$;
create function pg_temp.clave(n integer) returns text language sql immutable as
$$ select '506' || '051226' || '310100022900' || lpad(n::text, 20, '0') || '1' || '00000229' $$;
create function pg_temp.ced(n integer) returns text language sql immutable as $$ select '3101000229' || lpad(n::text, 2, '0') $$;
create function pg_temp.fe(k text, n integer, emisor integer, emision timestamptz, cod text, cant numeric, sub numeric,
                            loc text default 'prueba-229a')
returns uuid language plpgsql as $$
declare i uuid;
begin
  insert into public.fe_comprobantes (location_id, clave, tipo, version_xml, consecutivo, fecha_emision, emisor_cedula, emisor_nombre,
                                      moneda, tipo_cambio, total_venta_neta, total_impuesto, total_comprobante,
                                      xml_path, xml_sha256, estado_parseo, fuente, recibido_en)
  values (loc, pg_temp.clave(n), 'factura', '4.4', lpad(n::text, 20, '0'), emision, pg_temp.ced(emisor),
          'Proveedor de prueba 229-' || emisor, 'CRC', 1, sub, 0, sub,
          'prueba-229/' || n || '.xml', md5('229-' || n) || md5('229b-' || n), 'ok', 'prueba-229', emision)
  returning id into i;
  insert into public.fe_lineas (comprobante_id, numero_linea, cabys, codigo_comercial, detalle, cantidad, unidad, unidad_comercial,
                                precio_unitario, monto_total, subtotal, impuesto_neto, total_linea)
  values (i, 1, '2300000000000', cod, 'Renglón de prueba 229', cant, 'Unid', null, sub / cant, sub, sub, 0, sub);
  insert into _id229 values (k, i) on conflict on constraint _id229_pkey do update set id = excluded.id;
  return i;
end $$;
create function pg_temp.prod(k text, unidad text, loc text default 'prueba-229a', activo boolean default true) returns uuid language plpgsql as $$
declare i uuid;
begin
  insert into public.inv_productos (location_id, nombre, unidad, area, categoria, cuenta_pl, creado_por, creado_rol, activo)
  select loc, 'Artículo de prueba 229 ' || k, unidad, 'cocina', 'alimentos', 'alimentos', c.owner_id, 'owner', activo from _c229 c
  returning id into i;
  insert into _id229 values (k, i) on conflict on constraint _id229_pkey do update set id = excluded.id;
  return i;
end $$;
create function pg_temp.regla(emisor integer, cod text, prod text, factor numeric) returns void language sql as $$
  insert into public.inv_linea_producto (location_id, proveedor, llave, codigo_comercial, cabys, detalle_norm, unidad, producto_id,
                                         factor, creado_por, creado_rol)
  select 'prueba-229a', pg_temp.ced(emisor), public._inv_llave(cod, '2300000000000', 'x', 'unid'), cod, '2300000000000', null,
         'unid', pg_temp.id(prod), factor, c.owner_id, 'owner' from _c229 c
$$;
create function pg_temp.regla_cuenta(emisor integer, cod text, cuenta text) returns void language sql as $$
  insert into public.fe_linea_cuenta (location_id, proveedor, llave, codigo_comercial, cabys, detalle_norm, unidad, cuenta_pl,
                                      creado_por, creado_rol)
  select 'prueba-229a', pg_temp.ced(emisor), public._inv_llave(cod, '2300000000000', 'x', 'unid'), cod, '2300000000000', null,
         'unid', cuenta, c.owner_id, 'owner' from _c229 c
$$;
create function pg_temp.quien(q text) returns uuid language sql as $$
  select case q when 'owner' then owner_id when 'contador' then cont when 'manager' then mgr when 'manager2' then mgr2
                when 'manager_b' then mgr_b else caj end from _c229 $$;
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
create function pg_temp.dueno(q text) returns text language sql as $$ select pg_temp.ver((select owner_id from _c229), q) $$;
create function pg_temp.js(t text) returns jsonb language sql immutable as $$ select case when t like '{%' then t::jsonb end $$;
create function pg_temp.ok(caso text, cond boolean, detalle text default null) returns void language sql as
$$ insert into _r229 (caso, ok, detalle) values (caso, coalesce(cond, false), detalle) $$;
-- editar(quien, artículo, nombre, área, categoría, inventariable, nota)
create function pg_temp.editar(quien text, prod text, nombre text, area text default null, categoria text default null,
                               inventariable boolean default null, nota text default null) returns text language sql as $$
  select pg_temp.ver(pg_temp.quien(quien), format('select public.inv_producto_editar(%L, %L, %L, %L, %L::boolean, %L)::text',
                                                  pg_temp.id(prod), nombre, area, categoria, inventariable, nota))
$$;
create function pg_temp.reasignar(o text, d text, aplicar boolean, quien text default 'owner') returns text language sql as $$
  select pg_temp.ver(pg_temp.quien(quien), format('select public.inv_producto_reasignar(%L, %L, %L::boolean, %L, false)::text',
                                                  pg_temp.id(o), pg_temp.id(d), aplicar, 'duplicado de prueba'))
$$;
-- una línea del lote, como la manda «Por factura»
create function pg_temp.it(emisor integer, cod text, destino text, prod text default null, factor numeric default null,
                           cuenta text default null, nuevo jsonb default null) returns jsonb language sql as $$
  select jsonb_strip_nulls(jsonb_build_object('linea', 1, 'proveedor', pg_temp.ced(emisor), 'codigo', cod, 'cabys', '2300000000000',
         'detalle', 'Renglón de prueba 229', 'unidad', 'Unid', 'destino', destino, 'producto_id', pg_temp.id(prod), 'factor', factor,
         'cuenta', cuenta, 'nuevo', nuevo))
$$;
create function pg_temp.lote(quien text, items jsonb, op uuid, loc text default 'prueba-229a') returns text language sql as $$
  select pg_temp.ver(pg_temp.quien(quien), format('select public.inv_lote_aceptar(%L, %L::jsonb, %L)::text', loc, items, op))
$$;
create function pg_temp.deshacer(rid uuid, quien text default 'owner', nota text default null) returns text language sql as $$
  select pg_temp.ver(pg_temp.quien(quien), format('select public.inv_lote_deshacer(%L, %L)::text', rid, nota))
$$;
create function pg_temp.resolver(emisor integer, cod text, prod text, factor numeric) returns text language sql as $$
  select pg_temp.dueno(format('select public.inv_linea_resolver(%L, %L, %L, %L, %L, %L, %L, %L, %L, null)::text', 'prueba-229a',
                              pg_temp.ced(emisor), cod, '2300000000000', 'Renglón de prueba 229', 'Unid', 'producto', pg_temp.id(prod), factor))
$$;
create function pg_temp.sync() returns text language sql as
$$ select pg_temp.dueno('select public.inv_compras_sincronizar(''prueba-229a'')::text') $$;
create function pg_temp.llave(cod text) returns text language sql as $$ select public._inv_llave(cod, '2300000000000', 'x', 'unid') $$;
-- huellas
create temp table _pre (id uuid primary key) on commit drop;
create temp table _pprev (id uuid primary key) on commit drop;
create function pg_temp.h_estado() returns text language sql as $$
  select md5(coalesce(string_agg(m.id || '|' || m.estado || '|' || coalesce(m.motivo_estado, '') || '|' || coalesce(m.estado_por::text, '')
                                 || '|' || coalesce(m.estado_en::text, ''), ',' order by m.id), ''))
    from public.inv_movimientos m join _pre p on p.id = m.id $$;
-- reglas vigentes de las dos tablas (filas), salvo las llaves que se pasan
create function pg_temp.h_reglas(salvo text[] default '{}') returns text language sql as $$
  select md5(coalesce(string_agg(x, ',' order by x), '')) from (
    select 'p|' || r.id || '|' || r.producto_id || '|' || r.factor x from public.inv_linea_producto r
     where r.location_id = 'prueba-229a' and r.vigente and not r.llave = any (salvo)
    union all
    select 'c|' || r.id || '|' || r.cuenta_pl from public.fe_linea_cuenta r
     where r.location_id = 'prueba-229a' and r.vigente and not r.llave = any (salvo)) s $$;
create function pg_temp.h_prods() returns text language sql as $$
  select md5(string_agg(p.id || '|' || p.activo || '|' || p.nombre || '|' || p.area || '|' || p.categoria || '|' || p.cuenta_pl
                        || '|' || p.unidad, ',' order by p.id))
    from public.inv_productos p join _pprev x on x.id = p.id $$;
-- compras que cuentan (de cualquier regla)
create function pg_temp.h_cuentan() returns text language sql as $$
  select md5(coalesce(string_agg(m.id::text, ',' order by m.id), '')) from public.inv_movimientos m
   where m.location_id = 'prueba-229a' and m.estado <> 'reemplazado' $$;
create function pg_temp.vigente_a_inactivo() returns bigint language sql as $$
  select count(*) from public.inv_linea_producto r join public.inv_productos p on p.id = r.producto_id
   where r.location_id = 'prueba-229a' and r.vigente and not p.activo $$;

-- ── escenario ──────────────────────────────────────────────────────────────────────────────────────────────────────
update public.fe_ajustes set corte_historico = (pg_temp.d(20) + time '00:00') at time zone 'America/Costa_Rica';
select pg_temp.prod('A', 'ud'), pg_temp.prod('B', 'ud'), pg_temp.prod('K', 'ud'), pg_temp.prod('C', 'botella'),
       pg_temp.prod('X', 'ud', 'prueba-229b'), pg_temp.prod('Z', 'ud'), pg_temp.prod('E', 'ud');
select pg_temp.regla(1, 'CAJA', 'A', 1), pg_temp.regla(1, 'OTRO', 'B', 1), pg_temp.regla_cuenta(4, 'SERVI', 'alimentos');
update public.inv_productos set activo = false where id = pg_temp.id('Z');
select pg_temp.fe('a1', 1, 1, pg_temp.tt(1), 'CAJA', 2, 2000), pg_temp.fe('a2', 2, 1, pg_temp.tt(2), 'CAJA', 1, 1100),
       pg_temp.fe('a3', 3, 1, pg_temp.tt(3), 'CAJA', 1, 11000),   -- ×10: queda a confirmar y se confirma a mano
       pg_temp.fe('b1', 4, 1, pg_temp.tt(1), 'OTRO', 3, 3150),
       pg_temp.fe('l1', 5, 2, pg_temp.tt(4), 'L1', 2, 2400), pg_temp.fe('l2', 6, 2, pg_temp.tt(4), 'L2', 1, 6000),
       pg_temp.fe('l3', 7, 2, pg_temp.tt(5), 'L3', 4, 800), pg_temp.fe('s1', 8, 3, pg_temp.tt(5), 'SERV', 1, 5000),
       pg_temp.fe('s4', 9, 4, pg_temp.tt(5), 'SERVI', 1, 7000),
       pg_temp.fe('xb', 11, 2, pg_temp.tt(4), 'LB', 1, 500, 'prueba-229b'),   -- solo en el OTRO local
       pg_temp.fe('lk', 12, 2, pg_temp.tt(4), 'LK', 1, 500),                  -- candado (l31)
       pg_temp.fe('dup1', 13, 5, pg_temp.tt(3), 'DUP', 1, 1000);              -- guarda de compra duplicada (l30)
do $esc$
declare v text; v_m uuid;
begin
  v := pg_temp.sync();
  if v not like '{%' then raise exception 'escenario: sincronizar: %', v; end if;
  select m.id into v_m from public.inv_movimientos m where m.fe_comprobante_id = pg_temp.id('a3') and m.estado = 'a_confirmar';
  if v_m is null then raise exception 'escenario: la compra ×10 no quedó a confirmar'; end if;
  v := pg_temp.dueno(format('select public.inv_movimiento_confirmar(%L)::text', v_m));
  if v not like '{%' then raise exception 'escenario: confirmar: %', v; end if;
  insert into _pre select m.id from public.inv_movimientos m where m.location_id = 'prueba-229a';
  insert into _pprev select p.id from public.inv_productos p where p.location_id in ('prueba-229a', 'prueba-229b');
end
$esc$;
create temp table _h0 on commit drop as
select pg_temp.h_estado() e, pg_temp.h_reglas() r, pg_temp.h_prods() p, pg_temp.h_cuentan() q,
       pg_temp.h_reglas(array[pg_temp.llave('CAJA')]) rx,
       (select count(*) from public.inv_movimientos where location_id = 'prueba-229a') nmov,
       (select count(*) from public.inv_productos where location_id = 'prueba-229a') nprod;
select pg_temp.ok('0 escenario: A cuenta 3 compras (una confirmada a mano), B 1; L1, L2, L3 y SERV sin regla',
  (select count(*) from public.inv_movimientos m where m.producto_id = pg_temp.id('A') and m.estado <> 'reemplazado') = 3
  and exists (select 1 from public.inv_movimientos m where m.fe_comprobante_id = pg_temp.id('a3') and m.estado = 'vigente' and m.estado_por is not null)
  and not exists (select 1 from public.inv_linea_producto r where r.location_id = 'prueba-229a' and r.vigente
                   and r.llave in (pg_temp.llave('L1'), pg_temp.llave('L2'), pg_temp.llave('L3'), pg_temp.llave('SERV'))));

-- @@b1@@
-- ══ E · editar un artículo ══════════════════════════════════════════════════════════════════════════════════════
create temp table _e1 on commit drop as select pg_temp.js(pg_temp.editar('owner', 'E', 'Artículo de prueba 229 E renombrado', null, null, null, 'nombre con código')) v;
select pg_temp.ok('e1 owner renombra: «editado» y la bitácora guarda antes, después, nota, quién y rol',
  (select v ->> 'resultado' = 'editado' from _e1)
  and (select nombre = 'Artículo de prueba 229 E renombrado' from public.inv_productos where id = pg_temp.id('E'))
  and exists (select 1 from public.inv_producto_edicion b where b.producto_id = pg_temp.id('E')
               and b.antes = jsonb_build_object('nombre', 'Artículo de prueba 229 E') and b.despues = jsonb_build_object('nombre', 'Artículo de prueba 229 E renombrado')
               and b.nota = 'nombre con código' and b.por = (select owner_id from _c229) and b.rol = 'owner'),
  (select v::text from _e1));
create temp table _e2 on commit drop as select pg_temp.js(pg_temp.editar('contador', 'E', null, 'barra', 'licores', false)) v;
select pg_temp.ok('e2 contador recategoriza (área, categoría, inventariable): solo lo que cambió queda en la bitácora',
  (select v ->> 'resultado' = 'editado' from _e2)
  and (select area = 'barra' and categoria = 'licores' and not inventariable from public.inv_productos where id = pg_temp.id('E'))
  and exists (select 1 from public.inv_producto_edicion b where b.producto_id = pg_temp.id('E') and b.rol = 'contador'
               and b.despues = '{"area":"barra","categoria":"licores","inventariable":false}'::jsonb
               and b.antes = '{"area":"cocina","categoria":"alimentos","inventariable":true}'::jsonb),
  (select v::text from _e2));
select pg_temp.ok('e3 manager de su local: no edita (42501)', pg_temp.editar('manager', 'E', 'Otro nombre 229') like 'ERR 42501%',
  pg_temp.editar('manager', 'E', 'Otro nombre 229'));
select pg_temp.ok('e4 cajero: no (42501)', pg_temp.editar('cajero', 'E', 'Otro nombre 229') like 'ERR 42501%');
select pg_temp.ok('e5 anon: no', pg_temp.anon(format('select public.inv_producto_editar(%L, %L, null, null, null, null)::text', pg_temp.id('E'), 'x x')) like 'ERR%');
select pg_temp.ok('e6 nombre de otro artículo del local (sin importar mayúsculas): no (22023)',
  pg_temp.editar('owner', 'E', 'ARTÍCULO DE PRUEBA 229 A') like 'ERR 22023%Ya hay un producto con ese nombre%', pg_temp.editar('owner', 'E', 'ARTÍCULO DE PRUEBA 229 A'));
select pg_temp.ok('e7 el mismo nombre de un artículo de OTRO local: sí se puede',
  pg_temp.js(pg_temp.editar('owner', 'B', 'Artículo de prueba 229 X')) ->> 'resultado' = 'editado');
select pg_temp.editar('owner', 'B', 'Artículo de prueba 229 B');
create temp table _e8 on commit drop as select (select count(*) from public.inv_producto_edicion) n0,
  pg_temp.js(pg_temp.editar('owner', 'E', 'Artículo de prueba 229 E renombrado', 'barra')) v;
select pg_temp.ok('e8 sin cambios: «sin_cambios» y no deja fila', (select v ->> 'resultado' = 'sin_cambios' and n0 = (select count(*) from public.inv_producto_edicion) from _e8));
select pg_temp.ok('e9 área fuera de la lista: no (22023)', pg_temp.editar('owner', 'E', null, 'patio') like 'ERR 22023%');
select pg_temp.ok('e10 nombre de 1 letra: no (22023)', pg_temp.editar('owner', 'E', ' x ') like 'ERR 22023%');
select pg_temp.ok('e11 nota de más de 500: no', pg_temp.editar('owner', 'E', 'Otro 229 nombre', null, null, null, repeat('n', 501)) like 'ERR 22023%');
select pg_temp.ok('e12 editar no toca unidad, cuenta, reglas ni compras',
  (select unidad = 'ud' and cuenta_pl = 'alimentos' from public.inv_productos where id = pg_temp.id('E'))
  and (select r = pg_temp.h_reglas() and e = pg_temp.h_estado() from _h0));
select pg_temp.ok('e13 authenticated no escribe la bitácora directo',
  pg_temp.dueno(format('insert into public.inv_producto_edicion (location_id, producto_id, antes, despues, por, rol) values (''prueba-229a'', %L, ''{}'', ''{"a":1}'', %L, ''owner'') returning ''{}''',
                       pg_temp.id('E'), (select owner_id from _c229))) like 'ERR 42501%');
select pg_temp.ok('e13b authenticated sin grant de escritura en la bitácora de ediciones',
  not has_table_privilege('authenticated', 'public.inv_producto_edicion', 'INSERT')
  and not has_table_privilege('authenticated', 'public.inv_producto_edicion', 'UPDATE'));
do $e14$
begin
  begin
    update public.inv_producto_edicion set nota = 'cambiada' where producto_id = pg_temp.id('E');
    perform pg_temp.ok('e14 la bitácora de ediciones no se edita', false, 'se editó');
  exception when others then perform pg_temp.ok('e14 la bitácora de ediciones no se edita', sqlerrm like '%solo inserta%', sqlerrm);
  end;
  begin
    delete from public.inv_producto_edicion where producto_id = pg_temp.id('E');
    perform pg_temp.ok('e15 la bitácora de ediciones no se borra', false, 'se borró');
  exception when others then perform pg_temp.ok('e15 la bitácora de ediciones no se borra', sqlerrm like '%solo inserta%', sqlerrm);
  end;
end
$e14$;
select pg_temp.ok('e16 la bitácora la ve el manager de su local; no el de otro ni el cajero',
  pg_temp.ver((select mgr from _c229), 'select count(*)::text from public.inv_producto_edicion') <> '0'
  and pg_temp.ver((select mgr_b from _c229), 'select count(*)::text from public.inv_producto_edicion') = '0'
  and pg_temp.ver((select caj from _c229), 'select count(*)::text from public.inv_producto_edicion') = '0');
select pg_temp.ok('e17 inventariable: default true en los artículos de antes',
  (select bool_and(inventariable) from public.inv_productos where location_id = 'prueba-229a' and id <> pg_temp.id('E')));

-- @@b1b@@
-- ══ L · aceptar en lote y deshacer ══════════════════════════════════════════════════════════════════════════════
create temp table _l1i on commit drop as select jsonb_build_array(
  pg_temp.it(2, 'L1', 'producto', 'K', 1),
  pg_temp.it(2, 'L2', 'nuevo', null, 6, null, '{"nombre":"Nuevo de prueba 229","unidad":"ud","area":"cocina","categoria":"alimentos","cuenta":"alimentos"}'),
  pg_temp.it(3, 'SERV', 'cuenta', null, null, 'servicios'),
  pg_temp.it(1, 'CAJA', 'producto', 'K', 2),
  pg_temp.it(1, 'OTRO', 'producto', 'K', 1),
  pg_temp.it(4, 'SERVI', 'producto', 'K', 1)) v, gen_random_uuid() op;
select pg_temp.ok('l1 cajero: no (42501)', pg_temp.lote('cajero', (select v from _l1i), gen_random_uuid()) like 'ERR 42501%');
select pg_temp.ok('l2 manager de otro local: no (42501)', pg_temp.lote('manager_b', (select v from _l1i), gen_random_uuid()) like 'ERR 42501%');
select pg_temp.ok('l3 anon: no', pg_temp.anon(format('select public.inv_lote_aceptar(''prueba-229a'', %L::jsonb, %L)::text', (select v from _l1i), gen_random_uuid())) like 'ERR%');
-- atómico: la última línea falla (artículo inactivo) → no queda NADA de las anteriores
create temp table _l4 on commit drop as select pg_temp.lote('manager', (select v || jsonb_build_array(pg_temp.it(2, 'L3', 'producto', 'Z', 1)) from _l1i), gen_random_uuid()) v;
select pg_temp.ok('l4 una línea mala (artículo inactivo) frena el lote entero y no queda nada (ni el artículo nuevo)',
  (select v like 'ERR 22023%activo%' from _l4)
  and (select r = pg_temp.h_reglas() and e = pg_temp.h_estado() and q = pg_temp.h_cuentan() and nprod = (select count(*) from public.inv_productos where location_id = 'prueba-229a') from _h0)
  and not exists (select 1 from public.inv_lote), (select v from _l4));
select pg_temp.ok('l5 la misma línea dos veces en un lote: no (22023)',
  pg_temp.lote('manager', jsonb_build_array(pg_temp.it(2, 'L3', 'producto', 'K', 1), pg_temp.it(2, 'L3', 'producto', 'B', 1)), gen_random_uuid()) like 'ERR 22023%misma%');
select pg_temp.ok('l6 una línea que no está en ninguna factura del local: no (22023)',
  pg_temp.lote('manager', jsonb_build_array(pg_temp.it(2, 'NOEXISTE', 'producto', 'K', 1)), gen_random_uuid()) like 'ERR 22023%No hay líneas%');
select pg_temp.ok('l7 un lote sin líneas: no (22023)', pg_temp.lote('manager', '[]'::jsonb, gen_random_uuid()) like 'ERR 22023%');
select pg_temp.ok('l5b factor 0 o mayor que 100 000: no (22023)',
  pg_temp.lote('manager', jsonb_build_array(pg_temp.it(2, 'L3', 'producto', 'K', 0)), gen_random_uuid()) like 'ERR 22023%factor%'
  and pg_temp.lote('manager', jsonb_build_array(pg_temp.it(2, 'L3', 'producto', 'K', 100001)), gen_random_uuid()) like 'ERR 22023%factor%'
  and pg_temp.lote('manager', jsonb_build_array(pg_temp.it(2, 'L3', 'nuevo', null, 0, null,
        '{"nombre":"Nuevo factor 229","unidad":"ud","area":"cocina","categoria":"alimentos","cuenta":"alimentos"}')), gen_random_uuid()) like 'ERR 22023%factor%'
  and not exists (select 1 from public.inv_productos where nombre = 'Nuevo factor 229'));
select pg_temp.ok('l6b una línea que solo está en una factura de OTRO local: no (22023), aunque el proveedor sea el mismo',
  pg_temp.lote('owner', jsonb_build_array(pg_temp.it(2, 'LB', 'producto', 'K', 1)), gen_random_uuid()) like 'ERR 22023%No hay líneas%');
-- la llave CAJA existe en el local, pero solo en facturas del proveedor 1: con el proveedor 2 no (el paso 1 de v_hay filtra por proveedor)
select pg_temp.ok('l6c una línea del proveedor 2 con una llave que solo tiene el proveedor 1 en el local: no (22023)',
  pg_temp.lote('owner', jsonb_build_array(pg_temp.it(2, 'CAJA', 'producto', 'K', 1)), gen_random_uuid()) like 'ERR 22023%No hay líneas%',
  pg_temp.lote('owner', jsonb_build_array(pg_temp.it(2, 'CAJA', 'producto', 'K', 1)), gen_random_uuid()));
select pg_temp.ok('l5c el mismo artículo nuevo dos veces en un lote con otra unidad: no (22023) y no queda nada',
  pg_temp.lote('owner', jsonb_build_array(
    pg_temp.it(2, 'L3', 'nuevo', null, 1, null, '{"nombre":"Doble de prueba 229","unidad":"ud","area":"cocina","categoria":"alimentos","cuenta":"alimentos"}'),
    pg_temp.it(3, 'SERV', 'nuevo', null, 1, null, '{"nombre":"doble de  prueba 229","unidad":"g","area":"cocina","categoria":"alimentos","cuenta":"alimentos"}')),
    gen_random_uuid()) like 'ERR 22023%ya se creó en este lote con otra unidad%'
  and not exists (select 1 from public.inv_productos where lower(nombre) = 'doble de prueba 229'));
-- el manager de su local acepta (D6-bis: completa vacíos)
create temp table _hl on commit drop as select pg_temp.h_prods() p;   -- artículos antes del lote (E ya se editó)
create temp table _l8 on commit drop as select pg_temp.js(pg_temp.lote('manager', (select v from _l1i), (select op from _l1i))) v;
create temp table _g1 on commit drop as select l.* from public.inv_lote l where l.id = (select (v ->> 'id')::uuid from _l8);
select pg_temp.ok('l8 manager de su local: lote aceptado (6 líneas, 1 artículo creado)',
  (select v ->> 'resultado' = 'aceptado' and (v ->> 'hechas')::int = 6 and (v ->> 'creados')::int = 1 from _l8), (select v::text from _l8));
select pg_temp.ok('l9 las 6 reglas nuevas vigentes con su destino y factor; las anteriores (CAJA, OTRO, SERVI) quedaron reemplazadas',
  exists (select 1 from public.inv_linea_producto r where r.vigente and r.llave = pg_temp.llave('L1') and r.producto_id = pg_temp.id('K') and r.factor = 1)
  and exists (select 1 from public.inv_linea_producto r join public.inv_productos p on p.id = r.producto_id
               where r.vigente and r.llave = pg_temp.llave('L2') and p.nombre = 'Nuevo de prueba 229' and r.factor = 6 and p.activo)
  and exists (select 1 from public.fe_linea_cuenta r where r.vigente and r.llave = pg_temp.llave('SERV') and r.cuenta_pl = 'servicios')
  and exists (select 1 from public.inv_linea_producto r where r.vigente and r.llave = pg_temp.llave('CAJA') and r.producto_id = pg_temp.id('K') and r.factor = 2)
  and exists (select 1 from public.inv_linea_producto r where r.vigente and r.llave = pg_temp.llave('SERVI') and r.producto_id = pg_temp.id('K'))
  and not exists (select 1 from public.fe_linea_cuenta r where r.vigente and r.llave = pg_temp.llave('SERVI'))
  and not exists (select 1 from public.inv_linea_producto r where r.vigente and r.producto_id in (pg_temp.id('A'), pg_temp.id('B'))));
select pg_temp.ok('l10 las compras se sincronizaron UNA vez: A y B no cuentan nada, K cuenta las de CAJA, OTRO, L1 y SERVI',
  (select count(*) from public.inv_movimientos m where m.producto_id in (pg_temp.id('A'), pg_temp.id('B')) and m.estado <> 'reemplazado') = 0
  and (select count(*) from public.inv_movimientos m where m.producto_id = pg_temp.id('K') and m.estado <> 'reemplazado') = 6
  and (select bool_and(m.motivo_estado = 'regla_nueva') from public.inv_movimientos m where m.id in (select id from _pre) and m.estado = 'reemplazado'));
select pg_temp.ok('l11 la bitácora guarda la regla anterior y la foto de sus compras (con la confirmada a mano)',
  (select jsonb_array_length(items) = 6 and por = (select mgr from _c229) and rol = 'manager' and vigente from _g1)
  and exists (select 1 from _g1, jsonb_array_elements(_g1.items) x where x ->> 'llave' = pg_temp.llave('CAJA')
               and x -> 'previa' ->> 'tabla' = 'producto' and jsonb_array_length(x -> 'movimientos') = 3
               and exists (select 1 from jsonb_array_elements(x -> 'movimientos') y where y ->> 'estado_por' is not null and y ->> 'motivo_estado' = 'factor confirmado'))
  and exists (select 1 from _g1, jsonb_array_elements(_g1.items) x where x ->> 'llave' = pg_temp.llave('SERVI') and x -> 'previa' ->> 'tabla' = 'cuenta')
  and exists (select 1 from _g1, jsonb_array_elements(_g1.items) x where x ->> 'llave' = pg_temp.llave('L1') and x -> 'previa' = 'null'::jsonb));
create temp table _l12 on commit drop as select pg_temp.js(pg_temp.lote('manager', (select v from _l1i), (select op from _l1i))) v;
select pg_temp.ok('l12 reintento con el mismo op (sin señal): «ya_estaba», no duplica nada',
  (select v ->> 'resultado' = 'ya_estaba' and (v ->> 'id')::uuid = (select id from _g1) from _l12)
  and (select count(*) from public.inv_lote) = 1
  and (select count(*) from public.inv_linea_producto r where r.vigente and r.llave = pg_temp.llave('L1')) = 1, (select v::text from _l12));
select pg_temp.ok('l13 el mismo op con otra persona: no', pg_temp.lote('owner', (select v from _l1i), (select op from _l1i)) like 'ERR 22023%ya se usó%');
select pg_temp.ok('l14 todo igual a lo que ya está: «sin_cambios», sin fila',
  pg_temp.js(pg_temp.lote('owner', jsonb_build_array(pg_temp.it(2, 'L1', 'producto', 'K', 1)), gen_random_uuid())) ->> 'resultado' = 'sin_cambios'
  and (select count(*) from public.inv_lote) = 1);
select pg_temp.ok('l15 la bitácora de lotes: la ve el manager de su local; no el de otro ni el cajero; nadie la escribe directo',
  pg_temp.ver((select mgr from _c229), 'select count(*)::text from public.inv_lote') = '1'
  and pg_temp.ver((select mgr_b from _c229), 'select count(*)::text from public.inv_lote') = '0'
  and pg_temp.ver((select caj from _c229), 'select count(*)::text from public.inv_lote') = '0'
  and pg_temp.dueno(format('insert into public.inv_lote (location_id, op, items, por, rol) values (''prueba-229a'', %L, ''[{}]'', %L, ''owner'') returning ''{}''',
                           gen_random_uuid(), (select owner_id from _c229))) like 'ERR 42501%');
select pg_temp.ok('l15b authenticated sin grant de escritura en la bitácora de lotes',
  not has_table_privilege('authenticated', 'public.inv_lote', 'INSERT')
  and not has_table_privilege('authenticated', 'public.inv_lote', 'UPDATE'));
do $l16$
begin
  begin
    update public.inv_lote set items = '[{}]' where id = (select id from _g1);
    perform pg_temp.ok('l16 la bitácora de lotes no se edita ni se borra', false, 'se editó');
  exception when others then
    begin
      delete from public.inv_lote where id = (select id from _g1);
      perform pg_temp.ok('l16 la bitácora de lotes no se edita ni se borra', false, 'se borró');
    exception when others then perform pg_temp.ok('l16 la bitácora de lotes no se edita ni se borra', sqlerrm like 'inv_lote:%', sqlerrm);
    end;
  end;
end
$l16$;
-- @@b1c@@
-- alguien cambia DESPUÉS la regla de CAJA (que tenía anterior) con «Cambiar»: el deshacer no la pisa
select pg_temp.resolver(1, 'CAJA', 'K', 5);
create temp table _caja5 on commit drop as select r.id from public.inv_linea_producto r where r.vigente and r.llave = pg_temp.llave('CAJA');
-- y llega una factura nueva de L3 (no está en el lote) y otra de OTRO (sí está)
select pg_temp.fe('b2', 10, 1, pg_temp.tt(6), 'OTRO', 1, 1000);
select pg_temp.sync();
update public.profile_locations set location_id = 'prueba-229b' where profile_id = (select mgr from _c229);
select pg_temp.ok('l17b deshacer: el que lo aceptó, si ya no es de ese local, no (42501 «no es de tu local»)',
  pg_temp.deshacer((select id from _g1), 'manager') like 'ERR 42501%no es de tu local%'
  and (select vigente from public.inv_lote where id = (select id from _g1)), pg_temp.deshacer((select id from _g1), 'manager'));
update public.profile_locations set location_id = 'prueba-229a' where profile_id = (select mgr from _c229);
select pg_temp.ok('l17 deshacer: otro manager del mismo local no (solo el que lo aceptó; 42501)',
  pg_temp.deshacer((select id from _g1), 'manager2') like 'ERR 42501%');
select pg_temp.ok('l18 deshacer: manager de otro local no (42501)', pg_temp.deshacer((select id from _g1), 'manager_b') like 'ERR 42501%');
create temp table _d1 on commit drop as select pg_temp.js(pg_temp.deshacer((select id from _g1), 'manager', 'me equivoqué')) v;
select pg_temp.ok('l19 el que lo aceptó lo deshace: 5 deshechas, 1 tocada después (CAJA, «cambio_despues»)',
  (select v ->> 'resultado' = 'deshecho' and (v ->> 'deshechas')::int = 5 and jsonb_array_length(v -> 'tocadas') = 1
          and v -> 'tocadas' -> 0 ->> 'motivo' = 'cambio_despues' from _d1), (select v::text from _d1));
select pg_temp.ok('l20 NO PISA: la regla de CAJA cambiada después sigue vigente (× 5) y la anterior (A) no volvió',
  (select count(*) from public.inv_linea_producto r where r.vigente and r.llave = pg_temp.llave('CAJA')) = 1
  and exists (select 1 from public.inv_linea_producto r where r.vigente and r.id = (select id from _caja5) and r.factor = 5));
select pg_temp.ok('l21 EXACTO: las demás reglas vigentes son las MISMAS filas que antes (OTRO → B, SERVI → cuenta; L1, L2 y SERV sin regla)',
  (select rx from _h0) = pg_temp.h_reglas(array[pg_temp.llave('CAJA')]));
select pg_temp.ok('l22 EXACTO: la compra de OTRO que existía vuelve a su estado, motivo, quién y cuándo; la nueva de OTRO cuenta en B',
  (select bool_and(m.estado = 'vigente') from public.inv_movimientos m where m.fe_comprobante_id = pg_temp.id('b1') and m.producto_id = pg_temp.id('B') and m.id in (select id from _pre))
  and (select md5(string_agg(m.id || m.estado || coalesce(m.motivo_estado, '') || coalesce(m.estado_por::text, '') || coalesce(m.estado_en::text, ''), ',' order by m.id))
         from public.inv_movimientos m where m.id in (select id from _pre) and m.fe_comprobante_id = pg_temp.id('b1'))
      = (select md5(string_agg(x ->> 'id' || (x ->> 'estado') || coalesce(x ->> 'motivo_estado', '') || coalesce(x ->> 'estado_por', '') || coalesce((x ->> 'estado_en')::timestamptz::text, ''), ',' order by x ->> 'id'))
           from _g1, jsonb_array_elements(_g1.items) i, jsonb_array_elements(i -> 'movimientos') x where i ->> 'llave' = pg_temp.llave('OTRO'))
  and exists (select 1 from public.inv_movimientos m where m.fe_comprobante_id = pg_temp.id('b2') and m.producto_id = pg_temp.id('B') and m.estado <> 'reemplazado'));
select pg_temp.ok('l23 las compras que el lote había creado (L1, OTRO, SERVI) quedan «reemplazado · lote_deshecho» (no se borran)',
  (select count(*) from public.inv_movimientos m where m.motivo_estado = 'lote_deshecho') >= 3
  and not exists (select 1 from public.inv_movimientos m where m.regla_id in (select (x ->> 'regla')::uuid from _g1, jsonb_array_elements(_g1.items) x
                                                                           where x ->> 'llave' <> pg_temp.llave('CAJA'))
                                                         and m.estado <> 'reemplazado'));
select pg_temp.ok('l24 EXACTO: el artículo que creó el lote queda inactivo (no se borra) y nada vigente apunta a un inactivo; los de antes, como estaban',
  (select not p.activo from public.inv_productos p where p.nombre = 'Nuevo de prueba 229')
  and pg_temp.vigente_a_inactivo() = 0 and (select p = pg_temp.h_prods() from _hl)
  and (select (v ->> 'desactivados')::int = 1 from _d1));
select pg_temp.ok('l25 bitácora: deshecho por quién, nota y resultado; deshacer otra vez dice «ya_estaba»',
  exists (select 1 from public.inv_lote l where l.id = (select id from _g1) and not l.vigente and l.deshecho_por = (select mgr from _c229)
           and l.nota_baja = 'me equivoqué' and (l.deshacer ->> 'deshechas')::int = 5)
  and pg_temp.js(pg_temp.deshacer((select id from _g1), 'manager')) ->> 'resultado' = 'ya_estaba');
select pg_temp.ok('l25b re-aceptar con el nombre del artículo del lote deshecho pero OTRA cuenta: no se reactiva, choca (22023)',
  pg_temp.lote('owner', jsonb_build_array(pg_temp.it(2, 'L2', 'nuevo', null, 6, null,
    '{"nombre":"Nuevo de prueba 229","unidad":"ud","area":"cocina","categoria":"alimentos","cuenta":"servicios"}')), gen_random_uuid())
  like 'ERR 22023%Ya hay un producto%'
  and not (select p.activo from public.inv_productos p where p.nombre = 'Nuevo de prueba 229'));
do $l25c$
begin
  update public.inv_lote set vigente = true, deshecho_por = null, deshecho_en = null, nota_baja = null, deshacer = null
   where id = (select id from _g1);
  perform pg_temp.ok('l25c un lote deshecho no vuelve a vigente (ni siquiera el dueño de la tabla)', false, 'volvió');
exception when others then perform pg_temp.ok('l25c un lote deshecho no vuelve a vigente (ni siquiera el dueño de la tabla)', sqlerrm like 'inv_lote: solo se marca deshecho%', sqlerrm);
end
$l25c$;
-- volver a aceptar con el mismo artículo nuevo: se reactiva el que creó el lote deshecho (no choca con el nombre)
create temp table _l26 on commit drop as select pg_temp.js(pg_temp.lote('contador', jsonb_build_array(
  pg_temp.it(2, 'L2', 'nuevo', null, 6, null, '{"nombre":"Nuevo de prueba 229","unidad":"ud","area":"cocina","categoria":"alimentos","cuenta":"alimentos"}'),
  pg_temp.it(2, 'L1', 'producto', 'K', 1)), gen_random_uuid())) v;
create temp table _g2 on commit drop as select l.* from public.inv_lote l where l.id = (select (v ->> 'id')::uuid from _l26);
select pg_temp.ok('l26 re-aceptar después de deshacer: el artículo creado se reactiva (mismo id), no se crea otro',
  (select v ->> 'resultado' = 'aceptado' and (v ->> 'reactivados')::int = 1 and (v ->> 'creados')::int = 0 from _l26)
  and (select count(*) from public.inv_productos p where p.nombre = 'Nuevo de prueba 229') = 1
  and (select p.activo from public.inv_productos p where p.nombre = 'Nuevo de prueba 229'), (select v::text from _l26));
select pg_temp.ok('l27 un artículo nuevo con el nombre de uno inactivo que NO creó un lote: choca como siempre (22023)',
  pg_temp.lote('owner', jsonb_build_array(pg_temp.it(2, 'L3', 'nuevo', null, 1, null,
    '{"nombre":"Artículo de prueba 229 Z","unidad":"ud","area":"cocina","categoria":"alimentos","cuenta":"alimentos"}')), gen_random_uuid())
  like 'ERR 22023%Ya hay un producto%');
-- después del lote 2, alguien asocia OTRA línea (L3) al artículo reactivado: al deshacer, ese artículo queda activo (I14)
select pg_temp.dueno(format('select public.inv_linea_resolver(%L, %L, %L, %L, %L, %L, %L, %L, %L, null)::text', 'prueba-229a',
  pg_temp.ced(2), 'L3', '2300000000000', 'Renglón de prueba 229', 'Unid', 'producto', (select id from public.inv_productos where nombre = 'Nuevo de prueba 229'), 1));
create temp table _d2 on commit drop as select pg_temp.js(pg_temp.deshacer((select id from _g2), 'contador')) v;
select pg_temp.ok('l28 deshacer (contador): el artículo reactivado queda activo porque otra asociación apunta a él',
  (select v ->> 'resultado' = 'deshecho' and (v ->> 'deshechas')::int = 2 and (v ->> 'desactivados')::int = 0
          and v -> 'quedan_activos' -> 0 ->> 'motivo' = 'tiene_asociaciones' from _d2)
  and (select p.activo from public.inv_productos p where p.nombre = 'Nuevo de prueba 229') and pg_temp.vigente_a_inactivo() = 0,
  (select v::text from _d2));
-- @@b1c2@@
-- I14: si la regla anterior apunta a un artículo que hoy está inactivo, esa línea no se devuelve
create temp table _l29 on commit drop as select pg_temp.js(pg_temp.lote('manager', jsonb_build_array(pg_temp.it(1, 'OTRO', 'producto', 'K', 1)), gen_random_uuid())) v;
select pg_temp.dueno(format('select public.inv_producto_activo(%L, false)::text', pg_temp.id('B')));
create temp table _d3 on commit drop as select pg_temp.js(pg_temp.deshacer((select (v ->> 'id')::uuid from _l29), 'owner')) v;
select pg_temp.ok('l29 el OWNER deshace el lote de un manager (owner y contador: cualquier lote de su local); la anterior apunta a un inactivo: no se devuelve («articulo_inactivo») y la del lote queda',
  (select v ->> 'resultado' = 'deshecho' and (v ->> 'deshechas')::int = 0 and v -> 'tocadas' -> 0 ->> 'motivo' = 'articulo_inactivo' from _d3)
  and exists (select 1 from public.inv_linea_producto r where r.vigente and r.llave = pg_temp.llave('OTRO') and r.producto_id = pg_temp.id('K'))
  and pg_temp.vigente_a_inactivo() = 0, (select v::text from _d3));
select pg_temp.dueno(format('select public.inv_producto_activo(%L, true)::text', pg_temp.id('B')));
-- guarda de compra duplicada: la línea DUP ya cuenta por otra compra cuando se deshace → no devuelve una segunda
select pg_temp.regla(5, 'DUP', 'B', 1);
select pg_temp.sync();
select pg_temp.resolver(5, 'DUP', 'B', 2);
create temp table _m1 on commit drop as select m.id from public.inv_movimientos m
 where m.fe_comprobante_id = pg_temp.id('dup1') and m.estado = 'reemplazado' and m.motivo_estado = 'regla_nueva';
create temp table _l30 on commit drop as select pg_temp.js(pg_temp.lote('owner', jsonb_build_array(pg_temp.it(5, 'DUP', 'producto', 'K', 1)), gen_random_uuid())) v;
-- simula que, después del lote, la línea pasó a contar por OTRA compra (la del lote ya no cuenta): el índice único deja una sola
create temp table _m3 on commit drop as select m.id, m.estado, m.motivo_estado from public.inv_movimientos m
 where m.regla_id = (select (x ->> 'regla')::uuid from public.inv_lote l, jsonb_array_elements(l.items) x where l.id = (select (v ->> 'id')::uuid from _l30))
   and m.estado <> 'reemplazado';
update public.inv_movimientos set estado = 'reemplazado', motivo_estado = 'prueba 229' where id in (select id from _m3);
update public.inv_movimientos m set estado = 'vigente', motivo_estado = 'prueba 229: la línea cuenta por otra compra' where m.id = (select id from _m1)
   and not exists (select 1 from public.inv_movimientos o where o.origen_linea = m.origen_linea and o.estado <> 'reemplazado');
select pg_temp.ok('l30 deshacer no devuelve una compra si su línea ya cuenta por otra (nunca dos): frena entero y no toca nada',
  (select v ->> 'resultado' = 'aceptado' from _l30)
  and pg_temp.deshacer((select (v ->> 'id')::uuid from _l30), 'owner') like 'ERR 22023%No se pudieron devolver las compras%'
  and (select vigente from public.inv_lote where id = (select (v ->> 'id')::uuid from _l30))
  and (select count(*) from _m3) = 1
  and (select count(*) from public.inv_movimientos m where m.fe_comprobante_id = pg_temp.id('dup1') and m.estado <> 'reemplazado') = 1,
  pg_temp.deshacer((select (v ->> 'id')::uuid from _l30), 'owner'));
update public.inv_movimientos set estado = 'reemplazado', motivo_estado = 'regla_nueva' where id = (select id from _m1);
update public.inv_movimientos m set estado = x.estado, motivo_estado = x.motivo_estado from _m3 x where m.id = x.id;
-- el candado de la llave (el del resolver) queda tomado por el lote
do $l31$
declare v jsonb; ok boolean; h bigint := hashtextextended('inv-regla:prueba-229a|' || pg_temp.ced(2) || '|' || pg_temp.llave('LK'), 208);
begin
  -- dentro de un bloque que se deshace (el lote no queda); el resultado se anota afuera
  begin
    v := pg_temp.js(pg_temp.lote('owner', jsonb_build_array(pg_temp.it(2, 'LK', 'producto', 'K', 1)), gen_random_uuid()));
    ok := v ->> 'resultado' = 'aceptado' and exists (select 1 from pg_locks l where l.pid = pg_backend_pid() and l.locktype = 'advisory' and l.granted
        and l.classid::bigint = ((h >> 32) & 4294967295) and l.objid::bigint = (h & 4294967295) and l.objsubid = 1);
    raise exception using errcode = 'P0229';
  exception when sqlstate 'P0229' then null;
  end;
  perform pg_temp.ok('l31 el lote toma el candado inv-regla: de cada llave (el mismo del resolver)', ok, v::text);
end
$l31$;

-- @@b1d@@
-- ── Grok 351: el lote reactiva SOLO si la última baja del artículo es el deshacer de ese lote y no está fusionado ──
-- (a) bajado a mano después del deshacer (lo reactivan y lo vuelven a bajar a mano): no se reactiva, choca
create function pg_temp.nuevo351(n text) returns jsonb language sql as $$
  select jsonb_build_object('nombre', 'Nuevo 351 ' || n, 'unidad', 'ud', 'area', 'cocina', 'categoria', 'alimentos', 'cuenta', 'alimentos') $$;
create function pg_temp.p351(n text) returns uuid language sql as $$ select id from public.inv_productos where nombre = 'Nuevo 351 ' || n $$;
create function pg_temp.lote351(cod text, n text) returns text language sql as $$
  select pg_temp.lote('owner', jsonb_build_array(pg_temp.it(2, cod, 'nuevo', null, 1, null, pg_temp.nuevo351(n))), gen_random_uuid()) $$;
create temp table _g351a on commit drop as select pg_temp.js(pg_temp.lote351('L3', 'a')) v;
select pg_temp.deshacer((select (v ->> 'id')::uuid from _g351a), 'owner', 'prueba 351');
select pg_temp.dueno(format('select public.inv_producto_activo(%L, true)::text', pg_temp.p351('a')));
select pg_temp.dueno(format('select public.inv_producto_activo(%L, false)::text', pg_temp.p351('a')));
-- toda la batería es UNA transacción (now() fijo): se simula que la baja a mano fue en otra transacción, más tarde
update public.inv_productos set actualizado_en = actualizado_en + interval '1 second' where id = pg_temp.p351('a');
select pg_temp.ok('l32 Grok 351: artículo del lote deshecho, reactivado y bajado A MANO después: re-aceptar con su nombre no lo reactiva (22023)',
  (select v ->> 'resultado' = 'aceptado' from _g351a)
  and pg_temp.lote351('L3', 'a') like 'ERR 22023%Ya hay un producto%'
  and not (select activo from public.inv_productos where id = pg_temp.p351('a')), pg_temp.lote351('L3', 'a'));
-- (b) el deshacer lo dejó activo (otra asociación) y después lo bajaron a mano: la última baja no es del deshacer
create temp table _g351b on commit drop as select pg_temp.js(pg_temp.lote351('L3', 'b')) v;
select pg_temp.dueno(format('select public.inv_linea_resolver(%L, %L, %L, %L, %L, %L, %L, %L, %L, null)::text', 'prueba-229a',
  pg_temp.ced(2), 'L1', '2300000000000', 'Renglón de prueba 229', 'Unid', 'producto', pg_temp.p351('b'), 1));
create temp table _d351b on commit drop as select pg_temp.js(pg_temp.deshacer((select (v ->> 'id')::uuid from _g351b), 'owner', 'prueba 351')) v;
select pg_temp.resolver(2, 'L1', 'K', 1);
select pg_temp.dueno(format('select public.inv_producto_activo(%L, false)::text', pg_temp.p351('b')));
select pg_temp.ok('l33 Grok 351: el deshacer lo dejó activo y lo bajaron A MANO: re-aceptar con su nombre no lo reactiva (22023)',
  (select v -> 'quedan_activos' -> 0 ->> 'motivo' = 'tiene_asociaciones' from _d351b)
  and pg_temp.lote351('L3', 'b') like 'ERR 22023%Ya hay un producto%'
  and not (select activo from public.inv_productos where id = pg_temp.p351('b')), pg_temp.lote351('L3', 'b'));
-- (c) reactivado por otro lote y después FUSIONADO en K: no vuelve por re-aceptar (el pase sigue vigente)
create temp table _g351c on commit drop as select pg_temp.js(pg_temp.lote351('L3', 'c')) v;
select pg_temp.deshacer((select (v ->> 'id')::uuid from _g351c), 'owner', 'prueba 351');
create temp table _g351c2 on commit drop as select pg_temp.js(pg_temp.lote351('L3', 'c')) v;
create temp table _f351c on commit drop as select pg_temp.js(pg_temp.dueno(format(
  'select public.inv_producto_reasignar(%L, %L, true, %L, false)::text', pg_temp.p351('c'), pg_temp.id('K'), 'prueba 351'))) v;
select pg_temp.ok('l34 Grok 351: reactivado por un lote y después FUSIONADO: re-aceptar con su nombre no lo reactiva (22023)',
  (select (v ->> 'reactivados')::int = 1 from _g351c2) and (select v ->> 'resultado' = 'reasignado' from _f351c)
  and pg_temp.lote351('L2', 'c') like 'ERR 22023%Ya hay un producto%'
  and not (select activo from public.inv_productos where id = pg_temp.p351('c')) and pg_temp.vigente_a_inactivo() = 0,
  pg_temp.lote351('L2', 'c'));
select pg_temp.dueno(format('select public.inv_producto_reasignacion_deshacer(%L, %L)::text', (select (v ->> 'id')::uuid from _f351c), 'prueba 351'));
-- (d) control: creado por un lote, reactivado por otro, y los dos deshechos (nada después): re-aceptar SÍ lo reactiva
--     (mira el lote MÁS NUEVO, que lo tiene en productos_reactivados)
create temp table _g351d on commit drop as select pg_temp.js(pg_temp.lote351('L3', 'd')) v;
select pg_temp.deshacer((select (v ->> 'id')::uuid from _g351d), 'owner', 'prueba 351');
create temp table _g351d2 on commit drop as select pg_temp.js(pg_temp.lote351('L3', 'd')) v;
select pg_temp.deshacer((select (v ->> 'id')::uuid from _g351d2), 'owner', 'prueba 351');
create temp table _g351d3 on commit drop as select pg_temp.js(pg_temp.lote351('L3', 'd')) v;
select pg_temp.ok('l35 Grok 351 (control): creado, reactivado y deshecho dos veces, nada después: re-aceptar SÍ lo reactiva (mismo id)',
  (select (v ->> 'reactivados')::int = 1 from _g351d2) and (select (v ->> 'reactivados')::int = 1 and (v ->> 'creados')::int = 0 from _g351d3)
  and (select count(*) from public.inv_productos where nombre = 'Nuevo 351 d') = 1
  and (select activo from public.inv_productos where id = pg_temp.p351('d')), (select v::text from _g351d3));
select pg_temp.deshacer((select (v ->> 'id')::uuid from _g351d3), 'owner', 'prueba 351');
-- «desactivados» cuenta solo los que el deshacer pasó de activo a inactivo: uno que ya estaba inactivo no suma
create temp table _g36 on commit drop as select pg_temp.js(pg_temp.lote351('L3', 'e')) v;
select pg_temp.dueno(format('select public.inv_producto_activo(%L, false)::text', pg_temp.p351('e')));
create temp table _d36 on commit drop as select pg_temp.js(pg_temp.deshacer((select (v ->> 'id')::uuid from _g36), 'owner', 'prueba 36')) v;
select pg_temp.ok('l36 deshacer: un artículo del lote que YA estaba inactivo no cuenta en «desactivados» (0) ni queda en «quedan_activos»',
  (select v ->> 'resultado' = 'deshecho' and (v ->> 'desactivados')::int = 0 and jsonb_array_length(v -> 'quedan_activos') = 0 from _d36)
  and not (select activo from public.inv_productos where id = pg_temp.p351('e')), (select v::text from _d36));

-- @@b2@@
-- ══ F · fusionar = inv_producto_reasignar + gancho I17 ══════════════════════════════════════════════════════════
select pg_temp.ok('f1 vista: trae «freno» (null: hoy nada frena) y lo de siempre',
  (select v ? 'freno' and v -> 'freno' = 'null'::jsonb and v ->> 'resultado' = 'vista' from (select pg_temp.js(pg_temp.reasignar('K', 'B', false)) v) s),
  pg_temp.reasignar('K', 'B', false));
select pg_temp.ok('f2 fusionar dos de otra unidad (ud → botella): rechazo (22023), como la 224',
  pg_temp.reasignar('K', 'C', true) like 'ERR 22023%misma unidad%', pg_temp.reasignar('K', 'C', true));
select pg_temp.ok('f3 el manager no fusiona (42501)', pg_temp.reasignar('K', 'B', true, 'manager') like 'ERR 42501%');
select pg_temp.ok('f4 el manager tampoco ve la vista previa (42501)', pg_temp.reasignar('K', 'B', false, 'manager') like 'ERR 42501%');
create temp table _hf on commit drop as select pg_temp.h_reglas() r, pg_temp.h_cuentan() q,
  (select string_agg(p.id || p.activo::text, ',' order by p.id) from public.inv_productos p where p.location_id = 'prueba-229a') p;
-- el PR 18 llena el gancho: acá se simula «tiene conteos vivos» para K
create or replace function public._inv_freno_baja_articulo(p_producto uuid) returns text language sql stable
  set search_path = public, pg_temp
  as $g$ select case when p_producto = (select id from _id229 where k = 'K') then 'tiene conteos o salidas vivas' end $g$;
select pg_temp.ok('f5 con el gancho lleno: la vista dice el freno', pg_temp.js(pg_temp.reasignar('K', 'B', false)) ->> 'freno' = 'tiene conteos o salidas vivas');
select pg_temp.ok('f6 con el gancho lleno: fusionar frena (22023) con el motivo y no toca nada',
  pg_temp.reasignar('K', 'B', true) like 'ERR 22023%No se puede fusionar%tiene conteos o salidas vivas%'
  and (select r = pg_temp.h_reglas() and q = pg_temp.h_cuentan()
              and p = (select string_agg(x.id || x.activo::text, ',' order by x.id) from public.inv_productos x where x.location_id = 'prueba-229a') from _hf),
  pg_temp.reasignar('K', 'B', true));
select pg_temp.ok('f7 el gancho mira el ORIGEN: B → K (K de destino) sigue', pg_temp.js(pg_temp.reasignar('B', 'K', false)) -> 'freno' = 'null'::jsonb);
create or replace function public._inv_freno_baja_articulo(p_producto uuid) returns text language sql stable
  set search_path = public, pg_temp as $g$ select null::text $g$;
create temp table _f8 on commit drop as select pg_temp.js(pg_temp.reasignar('K', 'B', true)) v;
select pg_temp.ok('f8 con el gancho en null: fusionar K → B funciona como la 224 (K inactivo y sin reglas)',
  (select v ->> 'resultado' = 'reasignado' from _f8)
  and not exists (select 1 from public.inv_linea_producto r where r.vigente and r.producto_id = pg_temp.id('K'))
  and pg_temp.vigente_a_inactivo() = 0, (select v::text from _f8));
-- Grok 350: con el pase K → B vigente, nadie reactiva K con «Activar» (se vuelve con el deshacer del pase)
select pg_temp.ok('f8b Grok 350: el manager de su local NO reactiva un artículo fusionado (22023) y K sigue inactivo',
  pg_temp.ver(pg_temp.quien('manager'), format('select public.inv_producto_activo(%L, true)::text', pg_temp.id('K'))) like 'ERR 22023%se pasó a otro%'
  and not (select activo from public.inv_productos where id = pg_temp.id('K')),
  pg_temp.ver(pg_temp.quien('manager'), format('select public.inv_producto_activo(%L, true)::text', pg_temp.id('K'))));
select pg_temp.ok('f8c Grok 350: el owner tampoco (22023); desactivarlo (ya inactivo) sigue andando',
  pg_temp.dueno(format('select public.inv_producto_activo(%L, true)::text', pg_temp.id('K'))) like 'ERR 22023%se pasó a otro%'
  and pg_temp.js(pg_temp.dueno(format('select public.inv_producto_activo(%L, false)::text', pg_temp.id('K')))) ->> 'resultado' = 'inactivo'
  and not (select activo from public.inv_productos where id = pg_temp.id('K')));
select pg_temp.ok('f8d Grok 350 (control): un artículo sin pase se desactiva y se reactiva como siempre (manager de su local)',
  pg_temp.js(pg_temp.ver(pg_temp.quien('manager'), format('select public.inv_producto_activo(%L, false)::text', pg_temp.id('E')))) ->> 'resultado' = 'inactivo'
  and pg_temp.js(pg_temp.ver(pg_temp.quien('manager'), format('select public.inv_producto_activo(%L, true)::text', pg_temp.id('E')))) ->> 'resultado' = 'activo'
  and (select activo from public.inv_productos where id = pg_temp.id('E')));
select pg_temp.ok('f9 y se deshace exacto con la función de la 224',
  pg_temp.js(pg_temp.dueno(format('select public.inv_producto_reasignacion_deshacer(%L, %L)::text', (select (v ->> 'id')::uuid from _f8), 'prueba 229')))
    ->> 'resultado' = 'deshecho'
  and (select r = pg_temp.h_reglas() and q = pg_temp.h_cuentan() from _hf));
-- con el pase K → B DESHECHO (no vigente), K se baja y se vuelve a activar a mano como siempre
select pg_temp.ok('f9b Grok 350: después de deshacer el pase, el manager de su local baja y vuelve a activar K (el pase ya no frena)',
  pg_temp.js(pg_temp.ver(pg_temp.quien('manager'), format('select public.inv_producto_activo(%L, false)::text', pg_temp.id('K')))) ->> 'resultado' = 'inactivo'
  and pg_temp.js(pg_temp.ver(pg_temp.quien('manager'), format('select public.inv_producto_activo(%L, true)::text', pg_temp.id('K')))) ->> 'resultado' = 'activo'
  and (select activo from public.inv_productos where id = pg_temp.id('K'))
  and exists (select 1 from public.inv_producto_reasignacion r where r.origen_id = pg_temp.id('K') and not r.vigente),
  pg_temp.ver(pg_temp.quien('manager'), format('select public.inv_producto_activo(%L, true)::text', pg_temp.id('K'))));
select pg_temp.ok('f10 inv_producto_reasignar sigue sin grant para anon',
  not has_function_privilege('anon', 'public.inv_producto_reasignar(uuid,uuid,boolean,text,boolean)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public._inv_freno_baja_articulo(uuid)', 'EXECUTE'));
select pg_temp.ok('f11 ninguna función de la 229 escribe cash_movements',
  (select bool_and(p.prosrc !~* 'cash_movements') from pg_proc p
    where p.proname in ('inv_producto_editar', 'inv_lote_aceptar', 'inv_lote_deshacer', '_inv_freno_baja_articulo', 'inv_producto_reasignar', 'inv_producto_activo')));
select pg_temp.ok('f12 las funciones nuevas: security definer con search_path fijo; sin grant para anon',
  (select bool_and(p.prosecdef and coalesce(array_to_string(p.proconfig, ','), '') like '%search_path=public, pg_temp%'
                   and not has_function_privilege('anon', p.oid, 'EXECUTE'))
     from pg_proc p where p.proname in ('inv_producto_editar', 'inv_lote_aceptar', 'inv_lote_deshacer')));

-- @@b2b@@
-- ══ 90+ · guarda y vuelta atrás ═════════════════════════════════════════════════════════════════════════════════
do $g90$
begin
  begin
    execute (select mig from _txt229);
    perform pg_temp.ok('90 aplicar dos veces frena', false, 'corrió dos veces');
  exception when others then perform pg_temp.ok('90 aplicar dos veces frena', sqlerrm like '229: alguna función de la 229 ya existe%', sqlerrm);
  end;
end
$g90$;
create temp table _n91 on commit drop as select (select count(*) from public.inv_lote) l, (select count(*) from public.inv_producto_edicion) e;
do $g91$
begin
  execute (select rb from _txt229);
  perform pg_temp.ok('91 vuelta atrás: reasignar vuelve a la de la 228 (md5), sin funciones nuevas, y las bitácoras y la columna QUEDAN',
    (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p where p.oid = 'public.inv_producto_reasignar(uuid,uuid,boolean,text,boolean)'::regprocedure)
      = '35ffa74ae1e20e8d415d2586e39fe8c1'
    and (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p where p.oid = 'public.inv_producto_activo(uuid,boolean)'::regprocedure)
      = 'df6c9848adeda356ef9fc1fa5f13f2a2'
    and to_regprocedure('public.inv_lote_aceptar(text,jsonb,uuid)') is null and to_regprocedure('public._inv_freno_baja_articulo(uuid)') is null
    and to_regprocedure('public.inv_producto_editar(uuid,text,text,text,boolean,text)') is null
    and (select count(*) from public.inv_lote) = (select l from _n91) and (select count(*) from public.inv_producto_edicion) = (select e from _n91)
    and to_regclass('public.inv_lote') is not null and to_regclass('public.inv_producto_edicion') is not null
    and exists (select 1 from information_schema.columns where table_name = 'inv_productos' and column_name = 'inventariable'));
exception when others then perform pg_temp.ok('91 vuelta atrás', false, sqlerrm);
end
$g91$;
do $g92$
begin
  execute (select mig from _txt229);
  perform pg_temp.ok('92 reaplicar después de la vuelta atrás (las tablas ya estaban): sí, y las filas siguen',
    to_regprocedure('public.inv_lote_aceptar(text,jsonb,uuid)') is not null and (select count(*) from public.inv_lote) = (select l from _n91));
exception when others then perform pg_temp.ok('92 reaplicar después de la vuelta atrás', false, sqlerrm);
end
$g92$;
do $g93$
begin
  begin
    execute (select rb from _txt229);
    execute replace(pg_get_functiondef('public.inv_producto_reasignar(uuid,uuid,boolean,text,boolean)'::regprocedure), 'v_conf  boolean := false;', 'v_conf  boolean := false; -- otra versión');
    execute (select mig from _txt229);
    perform pg_temp.ok('93 la guarda md5 frena si inv_producto_reasignar viva no es la de la 228', false, 'corrió igual');
  exception when others then
    perform pg_temp.ok('93 la guarda md5 frena si inv_producto_reasignar viva no es la de la 228', sqlerrm like '229: public.inv_producto_reasignar no es la de la 228%', sqlerrm);
  end;
end
$g93$;
do $g94$
begin
  begin
    execute (select rb from _txt229);
    execute replace(pg_get_functiondef('public.inv_linea_resolver(text,text,text,text,text,text,text,uuid,numeric,text)'::regprocedure),
                    'v_sync  jsonb;', 'v_sync  jsonb; -- otra versión');
    execute (select mig from _txt229);
    perform pg_temp.ok('94 la guarda md5 frena si inv_linea_resolver viva es otra versión', false, 'corrió igual');
  exception when others then
    perform pg_temp.ok('94 la guarda md5 frena si inv_linea_resolver viva es otra versión', sqlerrm like '229: public.inv_linea_resolver no es la de la 208%', sqlerrm);
  end;
end
$g94$;
-- @@b2b2@@
do $g95$
begin
  begin
    execute (select rb from _txt229);
    execute (select rb from _txt229);
    perform pg_temp.ok('95 la vuelta atrás dos veces frena («no está»)', false, 'corrió');
  exception when others then
    perform pg_temp.ok('95 la vuelta atrás dos veces frena («no está»)', sqlerrm like '229_rollback: la 229 no está%', sqlerrm);
  end;
end
$g95$;
do $g96$
begin
  begin
    execute replace(pg_get_functiondef('public.inv_producto_reasignar(uuid,uuid,boolean,text,boolean)'::regprocedure), 'v_freno text;', 'v_freno text; -- otra');
    execute (select rb from _txt229);
    perform pg_temp.ok('96 la vuelta atrás frena si inv_producto_reasignar ya no es la de la 229', false, 'corrió');
  exception when others then
    perform pg_temp.ok('96 la vuelta atrás frena si inv_producto_reasignar ya no es la de la 229', sqlerrm like '229_rollback: public.inv_producto_reasignar no es la de la 229%', sqlerrm);
  end;
end
$g96$;

do $g97$
begin
  begin
    execute (select rb from _txt229);
    execute replace(pg_get_functiondef('public.inv_producto_crear(text,text,text,text,text,text,text,numeric,text)'::regprocedure),
                    'declare', 'declare -- otra versión');
    execute (select mig from _txt229);
    perform pg_temp.ok('97 la guarda md5 frena si inv_producto_crear de 9 argumentos es otra versión', false, 'corrió igual');
  exception when others then
    perform pg_temp.ok('97 la guarda md5 frena si inv_producto_crear de 9 argumentos es otra versión', sqlerrm like '229: public.inv_producto_crear de 9 argumentos%', sqlerrm);
  end;
end
$g97$;

do $g99$
begin
  begin
    execute (select rb from _txt229);
    execute replace(pg_get_functiondef('public.inv_producto_activo(uuid,boolean)'::regprocedure), 'v_loc text;', 'v_loc text; -- otra versión');
    execute (select mig from _txt229);
    perform pg_temp.ok('99 la guarda md5 frena si inv_producto_activo viva no es la de la 208 (Grok 350)', false, 'corrió igual');
  exception when others then
    perform pg_temp.ok('99 la guarda md5 frena si inv_producto_activo viva no es la de la 208 (Grok 350)', sqlerrm like '229: public.inv_producto_activo no es la de la 208%', sqlerrm);
  end;
end
$g99$;
do $g99b$
begin
  begin
    execute replace(pg_get_functiondef('public.inv_producto_activo(uuid,boolean)'::regprocedure), 'v_loc text;', 'v_loc text; -- otra');
    execute (select rb from _txt229);
    perform pg_temp.ok('99b la vuelta atrás frena si inv_producto_activo ya no es la de la 229', false, 'corrió');
  exception when others then
    perform pg_temp.ok('99b la vuelta atrás frena si inv_producto_activo ya no es la de la 229', sqlerrm like '229_rollback: public.inv_producto_activo no es la de la 229%', sqlerrm);
  end;
end
$g99b$;

-- @@b2c@@
do $g98a$
begin
  execute (select rb from _txt229);
  -- otra versión de sincronizar (como la 226) que TOMA inv-sync: la 229 corre igual
  execute replace(pg_get_functiondef('public.inv_compras_sincronizar(text)'::regprocedure), 'v_anu  int := 0;', 'v_anu  int := 0; -- otra versión');
  execute (select mig from _txt229);
  perform pg_temp.ok('98a sincronizar de otra versión que toma inv-sync: la 229 corre igual (no depende de su md5)',
                     to_regprocedure('public.inv_lote_aceptar(text,jsonb,uuid)') is not null);
exception when others then
  perform pg_temp.ok('98a sincronizar de otra versión que toma inv-sync: la 229 corre igual (no depende de su md5)', false, sqlerrm);
end
$g98a$;
do $g98b$
begin
  begin
    if to_regprocedure('public.inv_lote_aceptar(text,jsonb,uuid)') is not null then
      execute (select rb from _txt229);
    end if;
    -- una sincronizar que ya NO toma inv-sync: la 229 frena
    execute replace(pg_get_functiondef('public.inv_compras_sincronizar(text)'::regprocedure), '''inv-sync:''', '''inv-sinc:''');
    execute (select mig from _txt229);
    perform pg_temp.ok('98b si sincronizar deja de tomar inv-sync:, la 229 frena', false, 'corrió igual');
  exception when others then
    perform pg_temp.ok('98b si sincronizar deja de tomar inv-sync:, la 229 frena', sqlerrm like '229: public.inv_compras_sincronizar ya no toma el candado inv-sync:%', sqlerrm);
  end;
end
$g98b$;

select n, case when ok then 'ok  ' else 'FALLA' end as r, caso, case when not ok then left(detalle, 600) end as detalle from _r229 order by n;
select 'RESUMEN ' || count(*) filter (where ok) || '/' || count(*) || case when bool_and(ok) then ' TODO OK' else ' HAY FALLAS' end from _r229;
rollback;
