-- 228_pruebas · menores de la 224 (cola #51) · «Visto» acotado (Grok 325) · «Asociar igual» verificado e idempotente (326).
-- Transacción que termina en ROLLBACK: no deja nada. LOCALES FICTICIOS 'prueba-228a' / 'prueba-228b', cédulas con patrón
-- obvio (3101000228NN), «Proveedor de prueba 228-N», usuarios, claves y montos inventados. Necesita una base CON la 224 (y
-- 217, 220, 222) y SIN la 228: staging o un Postgres 16 local armado con `HASTA=224 bash scripts/sql/local_armar_base.sh <base>`
-- (+ preludios con --local: R38). Se arma y se corre con scripts/sql/228_pruebas.py. Nunca contra PROD.
-- MARCADORES (los llena el .py): preludio · la migración como texto (rota a propósito con --mutar) · la vuelta atrás como
-- texto. Las dos quedan UNA vez, en funciones pg_temp (el bloque entero pesa ~60 KB; R37/tamaño del pedido).
-- El orden de candados de verdad (dos sesiones, deadlock) va en scripts/sql/228_carrera.py, solo local.
begin;
-- @@preludio@@
set local check_function_bodies = off;
do $esquema228$
begin
  if to_regclass('public.inv_producto_reasignacion') is null or to_regclass('public.aviso_visto') is null
     or to_regclass('public.inv_producto_contenido_bitacora') is null or to_regclass('public.fe_emisor_gasto_pase') is null then
    raise exception '228_pruebas: falta la 224, la 222, la 220 o la 217 en esta base';
  end if;
  if position('no hay nada que pasar' in (select prosrc from pg_proc where proname = 'inv_producto_reasignar')) > 0 then
    raise exception '228_pruebas: la 228 ya está aplicada en esta base';
  end if;
end
$esquema228$;
create temp table _r228 (n serial, caso text, ok boolean, detalle text) on commit drop;
grant all on _r228 to public;
grant usage on sequence _r228_n_seq to public;
create temp table _id228 (k text primary key, id uuid) on commit drop;
grant all on _id228 to public;
create temp table _c228 on commit drop as
select '00000000-0000-4000-8228-0000000000b1'::uuid as owner_id,
       '00000000-0000-4000-8228-0000000000c1'::uuid as cont,
       '00000000-0000-4000-8228-0000000000a1'::uuid as mgr,
       '00000000-0000-4000-8228-0000000000a2'::uuid as mgr_b,
       '00000000-0000-4000-8228-0000000000d1'::uuid as caj;
grant select on _c228 to public;
insert into public.locations (id, name, is_active) values ('prueba-228a', 'Local de prueba 228a', false),
  ('prueba-228b', 'Local de prueba 228b', false) on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data)
select x, '{"full_name":"Ficticio 228"}'::jsonb from _c228 c, unnest(array[c.owner_id, c.cont, c.mgr, c.mgr_b, c.caj]) x;
update public.profiles p set role = 'owner'::public.user_role, is_active = true from _c228 c where p.id = c.owner_id;
update public.profiles p set role = 'contador'::public.user_role, is_active = true from _c228 c where p.id = c.cont;
update public.profiles p set role = 'manager'::public.user_role, is_active = true from _c228 c where p.id in (c.mgr, c.mgr_b);
update public.profiles p set role = 'cajero'::public.user_role, is_active = true from _c228 c where p.id = c.caj;
insert into public.profile_locations (profile_id, location_id) select mgr, 'prueba-228a' from _c228 union all select caj, 'prueba-228a' from _c228
  union all select mgr_b, 'prueba-228b' from _c228;

-- la migración y su vuelta atrás, una vez cada una (como texto: se aplican y se re-aplican con execute)
create function pg_temp.mig228() returns void language plpgsql as $f$ begin execute @@228_texto@@; end $f$;
create function pg_temp.rb228() returns void language plpgsql as $f$ begin execute @@228_rollback_texto@@; end $f$;
create function pg_temp.md5s() returns jsonb language sql as $$
  select jsonb_object_agg(p.proname, md5(regexp_replace(p.prosrc, '\s', '', 'g')))
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname in ('inv_producto_reasignar', 'inv_producto_reasignacion_deshacer', '_inv_regla_a_activo',
                                               'aviso_marcar_visto', 'inv_asociar_igual_registrar') $$;
create temp table _md5 on commit drop as select pg_temp.md5s() as antes;
select pg_temp.mig228();   -- las de antes quedan en _md5 para el caso 91
create temp table _md5_228 on commit drop as select pg_temp.md5s() as m;

-- ── utilidades ─────────────────────────────────────────────────────────────────────────────────────────────────────
create function pg_temp.id(k text) returns uuid language sql as $$ select id from _id228 where _id228.k = $1 $$;
create function pg_temp.d(n integer) returns date language sql stable as $$ select (now() at time zone 'America/Costa_Rica')::date - n $$;
create function pg_temp.tt(n integer) returns timestamptz language sql stable as
$$ select (pg_temp.d(20) + n + time '10:00') at time zone 'America/Costa_Rica' $$;
create function pg_temp.clave(n integer) returns text language sql immutable as
$$ select '506' || '051226' || '310100022800' || lpad(n::text, 20, '0') || '1' || '00000228' $$;
create function pg_temp.ced(n integer) returns text language sql immutable as $$ select '3101000228' || lpad(n::text, 2, '0') $$;
create function pg_temp.linea(n integer) returns text language sql immutable as $$ select 'fe:' || pg_temp.clave(n) || ':1' $$;
create function pg_temp.fe(k text, n integer, emisor integer, emision timestamptz, cod text, cant numeric, sub numeric)
returns uuid language plpgsql as $$
declare i uuid;
begin
  insert into public.fe_comprobantes (location_id, clave, tipo, version_xml, consecutivo, fecha_emision, emisor_cedula, emisor_nombre,
                                      moneda, tipo_cambio, total_venta_neta, total_impuesto, total_comprobante,
                                      xml_path, xml_sha256, estado_parseo, fuente, recibido_en)
  values ('prueba-228a', pg_temp.clave(n), 'factura', '4.4', lpad(n::text, 20, '0'), emision, pg_temp.ced(emisor),
          'Proveedor de prueba 228-' || emisor, 'CRC', 1, sub, 0, sub,
          'prueba-228/' || n || '.xml', md5('228-' || n) || md5('228b-' || n), 'ok', 'prueba-228', emision)
  returning id into i;
  insert into public.fe_lineas (comprobante_id, numero_linea, cabys, codigo_comercial, detalle, cantidad, unidad, unidad_comercial,
                                precio_unitario, monto_total, subtotal, impuesto_neto, total_linea)
  values (i, 1, '2300000000000', cod, 'Renglón de prueba 228', cant, 'Unid', null, sub / cant, sub, sub, 0, sub);
  insert into _id228 values (k, i) on conflict on constraint _id228_pkey do update set id = excluded.id;
  return i;
end $$;
create function pg_temp.prod(k text, unidad text, loc text default 'prueba-228a') returns uuid language plpgsql as $$
declare i uuid;
begin
  insert into public.inv_productos (location_id, nombre, unidad, area, categoria, cuenta_pl, creado_por, creado_rol)
  select loc, 'Artículo de prueba 228 ' || k, unidad, 'cocina', 'alimentos', 'alimentos', c.owner_id, 'owner' from _c228 c
  returning id into i;
  insert into _id228 values (k, i) on conflict on constraint _id228_pkey do update set id = excluded.id;
  return i;
end $$;
create function pg_temp.regla(emisor integer, cod text, prod text, loc text default 'prueba-228a') returns void language sql as $$
  insert into public.inv_linea_producto (location_id, proveedor, llave, codigo_comercial, cabys, detalle_norm, unidad, producto_id,
                                         factor, creado_por, creado_rol)
  select loc, pg_temp.ced(emisor), public._inv_llave(cod, '2300000000000', 'x', 'unid'), cod, '2300000000000', null,
         'unid', pg_temp.id(prod), 1, c.owner_id, 'owner' from _c228 c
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
create function pg_temp.quien(q text) returns uuid language sql as $$
  select case q when 'owner' then owner_id when 'contador' then cont when 'manager' then mgr when 'manager_b' then mgr_b else caj end from _c228 $$;
create function pg_temp.dueno(q text) returns text language sql as $$ select pg_temp.ver(pg_temp.quien('owner'), q) $$;
create function pg_temp.reasignar(o text, d text, aplicar boolean, quien text default 'owner') returns text language sql as $$
  select pg_temp.ver(pg_temp.quien(quien), format('select public.inv_producto_reasignar(%L, %L, %L::boolean, %L, false)::text',
                                                  pg_temp.id(o), pg_temp.id(d), aplicar, 'prueba 228'))
$$;
create function pg_temp.igual(linea text, prod text, aviso text, quien text default 'manager') returns text language sql as $$
  select pg_temp.ver(pg_temp.quien(quien), format('select public.inv_asociar_igual_registrar(%L, %L, %L)::text', linea, pg_temp.id(prod), aviso))
$$;
create function pg_temp.visto(hasta text, quien text default 'owner') returns text language sql as $$
  select pg_temp.ver(pg_temp.quien(quien), format('select public.aviso_marcar_visto(''cambios_proveedores'', %s)::text', hasta))
$$;
create function pg_temp.js(t text) returns jsonb language sql immutable as $$ select case when t like '{%' then t::jsonb end $$;
create function pg_temp.ok(caso text, cond boolean, detalle text default null) returns void language sql as
$$ insert into _r228 (caso, ok, detalle) values (caso, coalesce(cond, false), detalle) $$;
-- ¿esta sesión tiene tomado el candado advisory de esta llave? (hashtextextended(…, 208) partido como lo muestra pg_locks)
create function pg_temp.tiene(llave text, semilla bigint default 208) returns boolean language sql as $$
  select exists (select 1 from pg_locks l, lateral (select hashtextextended(llave, semilla) h) k
                  where l.pid = pg_backend_pid() and l.locktype = 'advisory' and l.granted
                    and l.classid::bigint = ((k.h >> 32) & 4294967295) and l.objid::bigint = (k.h & 4294967295) and l.objsubid = 1) $$;

-- ── 2 · 224-2: el trigger S4 toma inv-sync del local ANTES de la fila del artículo (primero: nada tomó ese candado) ──────
-- (el orden de verdad entre sesiones —sin deadlock contra la 217— lo prueba 228_carrera.py)
select pg_temp.prod('Z', 'ud', 'prueba-228b');
do $c2$
declare antes boolean := pg_temp.tiene('inv-sync:prueba-228b');
begin
  perform pg_temp.regla(1, 'ZETA', 'Z', 'prueba-228b');
  perform pg_temp.ok('2a una regla vigente nueva toma inv-sync de su local (el trigger S4; antes no estaba tomado)',
                     not antes and pg_temp.tiene('inv-sync:prueba-228b'), format('antes %s', antes));
end
$c2$;

-- 2b/2c: en el cuerpo VIVO, inv-sync: va antes del FOR UPDATE de los artículos (deshacer y reasignar). Una sola sesión no
-- puede mostrar el orden en que se esperan los candados: se mira el texto (la carrera de verdad, 228_carrera.py S5/S6)
select pg_temp.ok('2b deshacer: inv-sync: antes del FOR UPDATE de los artículos',
  (select position('''inv-sync:''' in prosrc) between 1 and position('for update' in prosrc)
     from pg_proc where oid = 'public.inv_producto_reasignacion_deshacer(uuid,text)'::regprocedure));
select pg_temp.ok('2c reasignar: inv-sync: antes del FOR UPDATE de los artículos',
  (select position('''inv-sync:''' in prosrc) between 1 and position('for update' in prosrc)
     from pg_proc where oid = 'public.inv_producto_reasignar(uuid,uuid,boolean,text,boolean)'::regprocedure));

-- ── escenario (local 228a) ─────────────────────────────────────────────────────────────────────────────────────────
update public.fe_ajustes set corte_historico = (pg_temp.d(20) + time '00:00') at time zone 'America/Costa_Rica';
select pg_temp.prod('A', 'ud'), pg_temp.prod('B', 'ud'), pg_temp.prod('X', 'ud'), pg_temp.prod('Y', 'ud'),
       pg_temp.prod('D', 'ud'), pg_temp.prod('E', 'ud'), pg_temp.prod('P', 'ud'), pg_temp.prod('Q', 'ud');
select pg_temp.regla(1, 'CAJA', 'A'), pg_temp.regla(9, 'GAS1', 'X'), pg_temp.regla(3, 'DUP', 'D'), pg_temp.regla(5, 'IGU', 'P');
-- 326: VIEJA fue de P (regla no vigente) y hoy es de Q · OTRO7 es de Q para el emisor 7 y de P para el 8 (otro proveedor, misma
-- llave) · LOC8 es de Q en 228a y de P en 228b (otro local, mismo emisor y llave)
select pg_temp.regla(5, 'VIEJA', 'P');
update public.inv_linea_producto set vigente = false, reemplazado_en = now() where location_id = 'prueba-228a' and codigo_comercial = 'VIEJA';
select pg_temp.regla(5, 'VIEJA', 'Q'), pg_temp.regla(7, 'OTRO7', 'Q'), pg_temp.regla(8, 'OTRO7', 'P'),
       pg_temp.regla(5, 'LOC8', 'Q'), pg_temp.regla(5, 'LOC8', 'P', 'prueba-228b');
update public.inv_productos set activo = false where id = pg_temp.id('D');   -- D: inactivo CON su regla vigente
select pg_temp.fe('a1', 1, 1, pg_temp.tt(1), 'CAJA', 2, 2000), pg_temp.fe('x1', 2, 9, pg_temp.tt(2), 'GAS1', 1, 5000),
       pg_temp.fe('d1', 3, 3, pg_temp.tt(3), 'DUP', 1, 900), pg_temp.fe('i1', 4, 5, pg_temp.tt(4), 'IGU', 1, 1500),
       pg_temp.fe('i2', 5, 5, pg_temp.tt(5), 'SINREGLA', 1, 1500), pg_temp.fe('i6', 6, 5, pg_temp.tt(6), 'VIEJA', 1, 1500),
       pg_temp.fe('i7', 7, 7, pg_temp.tt(7), 'OTRO7', 1, 1500), pg_temp.fe('i8', 8, 5, pg_temp.tt(8), 'LOC8', 1, 1500);
do $esc$
declare v text;
begin
  v := pg_temp.dueno('select public.inv_compras_sincronizar(''prueba-228a'')::text');
  if v not like '{%' then raise exception 'escenario: sincronizar: %', v; end if;
end
$esc$;

-- ── 1 · 224-1: el pase de la 217 deja X inactivo sin reglas; pasarlo a otro rompía el deshacer de la 217 ─────────────
do $c1$
declare v text; j jsonb; w text; v_pase uuid;
begin
  v := pg_temp.dueno(format('select public.fe_emisor_gasto_confirmar(%L, %L, %L, null)::text', 'prueba-228a', pg_temp.ced(9), 'limpieza'));
  j := pg_temp.js(v);
  if j is null then raise exception 'escenario 1: confirmar emisor de gasto: %', v; end if;
  v := pg_temp.dueno(format('select public.fe_emisor_gasto_pasar_anterior(%L, true)::text', j ->> 'id'));
  j := pg_temp.js(v);
  if j is null or j ->> 'resultado' <> 'pasado' then raise exception 'escenario 1: pasar lo anterior: %', v; end if;
  v_pase := (j ->> 'pase')::uuid;
  if (select activo from public.inv_productos where id = pg_temp.id('X')) then raise exception 'escenario 1: X no quedó inactivo'; end if;
  -- el pase fue «antes» (otra transacción): se corre un minuto atrás todo lo que el pase fechó (now() es el mismo en esta
  -- transacción y, si no, el deshacer de la 217 confundiría lo que hizo reasignar con lo que hizo el pase)
  update public.fe_emisor_gasto_pase g set en = g.en - interval '1 minute' where g.id = v_pase;
  update public.inv_linea_producto r set reemplazado_en = r.reemplazado_en - interval '1 minute'
   where r.id = any ((select g.reglas from public.fe_emisor_gasto_pase g where g.id = v_pase)::uuid[]);
  update public.inv_productos p set actualizado_en = p.actualizado_en - interval '1 minute' where p.id = pg_temp.id('X');
  v := pg_temp.reasignar('X', 'Y', false);
  perform pg_temp.ok('1a vista: inactivo y sin asociaciones → frena (22023, «no hay nada que pasar»)',
                     v like 'ERR 22023%no hay nada que pasar%', v);
  v := pg_temp.reasignar('X', 'Y', true);
  perform pg_temp.ok('1b aplicar: frena igual y no deja nada', v like 'ERR 22023%no hay nada que pasar%'
                     and not exists (select 1 from public.inv_producto_reasignacion r where r.origen_id = pg_temp.id('X')), v);
  w := pg_temp.dueno(format('select public.fe_emisor_gasto_pase_deshacer(%L, %L)::text', v_pase, 'prueba 228'));
  perform pg_temp.ok('1c el deshacer de la 217 vuelve X a activo con su regla vigente (ninguna regla vigente en un inactivo)',
                     pg_temp.js(w) ->> 'resultado' = 'deshecho'
                     and (select activo from public.inv_productos where id = pg_temp.id('X'))
                     and exists (select 1 from public.inv_linea_producto r where r.vigente and r.producto_id = pg_temp.id('X') and r.codigo_comercial = 'GAS1')
                     and not exists (select 1 from public.inv_linea_producto r join public.inv_productos p on p.id = r.producto_id
                                      where r.vigente and p.id = pg_temp.id('X') and not p.activo), w);
  v := pg_temp.reasignar('D', 'B', true);
  perform pg_temp.ok('1d inactivo CON reglas: sigue pasando (224 caso 9c)', pg_temp.js(v) ->> 'resultado' = 'reasignado'
                     and (pg_temp.js(v) ->> 'reglas')::int = 1, v);
  v := pg_temp.reasignar('E', 'B', true);
  perform pg_temp.ok('1e activo SIN reglas: sigue pasando (224 caso 9a)', pg_temp.js(v) ->> 'resultado' = 'reasignado'
                     and (pg_temp.js(v) ->> 'reglas')::int = 0, v);
end
$c1$;

-- ── 3 · 224-3: la vista previa es solo del dueño y del contador ────────────────────────────────────────────────────
do $c3$
declare v text;
begin
  v := pg_temp.reasignar('A', 'Y', false, 'manager');
  perform pg_temp.ok('3a manager de su local: la VISTA previa no (42501)', v like 'ERR 42501%', v);
  v := pg_temp.reasignar('A', 'Y', false, 'cajero');
  perform pg_temp.ok('3b cajero: la vista previa no (42501)', v like 'ERR 42501%', v);
  v := pg_temp.reasignar('A', 'Y', false, 'contador');
  perform pg_temp.ok('3c contador: la vista previa sí (y no toca nada)', pg_temp.js(v) ->> 'resultado' = 'vista'
                     and (pg_temp.js(v) ->> 'reglas')::int = 1
                     and (select activo from public.inv_productos where id = pg_temp.id('A')), v);
end
$c3$;

-- ── 4 · Grok 325: «visto hasta» nunca pasa de ahora ────────────────────────────────────────────────────────────────
do $c4$
declare v text;
begin
  v := pg_temp.visto('now() + interval ''1 day''');
  perform pg_temp.ok('4a marcar con un instante futuro: queda now()', v is not null and v not like 'ERR%' and v::timestamptz = now(), v);
  perform pg_temp.ok('4b la fila guardada no pasa de now()',
                     (select visto_hasta from public.aviso_visto where usuario = pg_temp.quien('owner') and aviso = 'cambios_proveedores') <= now());
  v := pg_temp.visto('now() - interval ''1 hour''');
  perform pg_temp.ok('4c nunca retrocede (sigue en now())', v not like 'ERR%' and v::timestamptz = now(), v);
  -- una fila que ya quedó en el futuro (antes de la 228): el próximo «Visto» la baja a now()
  update public.aviso_visto set visto_hasta = now() + interval '3 days' where usuario = pg_temp.quien('owner');
  v := pg_temp.visto('now() - interval ''2 hours''');
  perform pg_temp.ok('4d una marca vieja en el futuro baja a now()', v not like 'ERR%' and v::timestamptz = now(), v);
  v := pg_temp.visto('now() - interval ''5 hours''', 'contador');
  perform pg_temp.ok('4e otro usuario: su propia marca, en el pasado, tal cual', v not like 'ERR%' and v::timestamptz = now() - interval '5 hours', v);
  perform pg_temp.ok('4f anon no marca', pg_temp.anon('select public.aviso_marcar_visto(''cambios_proveedores'', now())::text') like 'ERR%');
  v := pg_temp.visto('null');
  perform pg_temp.ok('4h sin instante (null): frena (22023), no marca todo hasta ahora', v like 'ERR 22023%', v);
  perform pg_temp.ok('4g sigue SECURITY INVOKER',
                     not (select prosecdef from pg_proc where oid = 'public.aviso_marcar_visto(text,timestamptz)'::regprocedure));
end
$c4$;

-- ── 5 · Grok 326: «Asociar igual» solo si la línea está asociada a ese artículo, y una vez ───────────────────────────
do $c5$
declare v text; v2 text; v_lock_antes boolean := pg_temp.tiene('inv-asociar-igual:' || pg_temp.linea(4) || '|' || pg_temp.id('P'), 228);
begin
  v := pg_temp.igual(pg_temp.linea(4), 'P', 'nombre');
  -- doble toque a la vez: lo ordena el candado por línea y artículo (sin él, dos sesiones dejan 2 filas)
  perform pg_temp.ok('5m toma el candado inv-asociar-igual: de la línea y el artículo',
                     not v_lock_antes and pg_temp.tiene('inv-asociar-igual:' || pg_temp.linea(4) || '|' || pg_temp.id('P'), 228));
  perform pg_temp.ok('5a manager de su local, línea asociada a P: registrado', pg_temp.js(v) ->> 'resultado' = 'registrado', v);
  v2 := pg_temp.igual(pg_temp.linea(4), 'P', 'nombre');
  perform pg_temp.ok('5b segundo toque igual: ya_estaba, la misma fila, UNA sola fila',
                     pg_temp.js(v2) ->> 'resultado' = 'ya_estaba' and pg_temp.js(v2) ->> 'id' = pg_temp.js(v) ->> 'id'
                     and (select count(*) from public.inv_producto_contenido_bitacora b
                           where b.tipo = 'asociar_igual' and b.fe_linea = pg_temp.linea(4) and b.producto_id = pg_temp.id('P')) = 1, v2);
  v := pg_temp.igual(pg_temp.linea(4), 'Q', 'nombre');
  perform pg_temp.ok('5c la línea no está asociada a Q: frena (22023)', v like 'ERR 22023%no está asociada%', v);
  v := pg_temp.igual(pg_temp.linea(5), 'P', 'ambos');
  perform pg_temp.ok('5d una línea sin regla: frena (22023)', v like 'ERR 22023%no está asociada%', v);
  v := pg_temp.igual(pg_temp.linea(4), 'P', 'ambos');
  perform pg_temp.ok('5e otro aviso sobre la misma línea: otra fila (registrado)', pg_temp.js(v) ->> 'resultado' = 'registrado'
                     and (select count(*) from public.inv_producto_contenido_bitacora b
                           where b.tipo = 'asociar_igual' and b.fe_linea = pg_temp.linea(4)) = 2, v);
  v := pg_temp.igual(pg_temp.linea(4), 'P', 'nombre', 'cajero');
  perform pg_temp.ok('5f cajero: no (42501)', v like 'ERR 42501%', v);
  v := pg_temp.igual(pg_temp.linea(6), 'P', 'nombre');
  perform pg_temp.ok('5i la regla de P ya no está vigente (hoy es de Q): frena', v like 'ERR 22023%no está asociada%', v);
  v := pg_temp.igual(pg_temp.linea(7), 'P', 'nombre');
  perform pg_temp.ok('5j otro proveedor tiene esa llave en P, el de la línea no: frena', v like 'ERR 22023%no está asociada%', v);
  v := pg_temp.igual(pg_temp.linea(8), 'P', 'nombre');
  perform pg_temp.ok('5k otro local tiene esa llave en P, el de la línea no: frena', v like 'ERR 22023%no está asociada%', v);
  v := pg_temp.igual(pg_temp.linea(4), 'P', 'otro_contenido', 'manager_b');
  perform pg_temp.ok('5l manager de otro local: no (42501)', v like 'ERR 42501%', v);
  perform pg_temp.ok('5g anon: no', pg_temp.anon(format('select public.inv_asociar_igual_registrar(%L, %L, %L)::text',
                                                          pg_temp.linea(4), pg_temp.id('P'), 'nombre')) like 'ERR%');
end
$c5$;

-- ── 90–95 · guarda, vuelta atrás y reaplicar ──────────────────────────────────────────────────────────────────────
do $g90$
begin
  perform pg_temp.mig228();
  perform pg_temp.ok('90 correr dos veces frena', false, 'corrió');
exception when others then perform pg_temp.ok('90 correr dos veces frena', sqlerrm like '228: public.% no es la versión esperada%', sqlerrm);
end
$g90$;
do $g91$
begin
  perform pg_temp.rb228();
  perform pg_temp.ok('91 la vuelta atrás devuelve los 5 cuerpos de antes (md5 sin espacios = 224/220/222)',
                     pg_temp.md5s() = (select antes from _md5), pg_temp.md5s()::text);
  perform pg_temp.mig228();
  perform pg_temp.ok('92 reaplicar después de la vuelta atrás: queda la 228', pg_temp.md5s() = (select m from _md5_228));
exception when others then perform pg_temp.ok('91 la vuelta atrás y 92 reaplicar', false, sqlerrm);
end
$g91$;
do $g93$
begin
  begin
    perform pg_temp.rb228();
    execute replace(pg_get_functiondef('public.inv_linea_resolver(text,text,text,text,text,text,text,uuid,numeric,text)'::regprocedure),
                    'v_sync  jsonb;', 'v_sync  jsonb; -- otra versión');
    perform pg_temp.mig228();
    perform pg_temp.ok('93 la guarda md5 frena si inv_linea_resolver viva es otra versión', false, 'corrió igual');
  exception when others then
    perform pg_temp.ok('93 la guarda md5 frena si inv_linea_resolver viva es otra versión',
                       sqlerrm like '228: public.inv_linea_resolver no es la versión esperada%', sqlerrm);
  end;
end
$g93$;
do $g94$
begin
  begin
    perform pg_temp.rb228();
    execute replace(pg_get_functiondef('public.inv_compras_sincronizar(text)'::regprocedure), '''inv-sync:''', '''inv-sinc:''');
    perform pg_temp.mig228();
    perform pg_temp.ok('94 la guarda frena si inv_compras_sincronizar ya no toma inv-sync:', false, 'corrió igual');
  exception when others then
    perform pg_temp.ok('94 la guarda frena si inv_compras_sincronizar ya no toma inv-sync:',
                       sqlerrm like '228: public.inv_compras_sincronizar ya no toma el candado%', sqlerrm);
  end;
end
$g94$;
do $g95$
begin
  begin
    perform pg_temp.rb228();
    perform pg_temp.rb228();
    perform pg_temp.ok('95 la vuelta atrás dos veces frena', false, 'corrió');
  exception when others then
    perform pg_temp.ok('95 la vuelta atrás dos veces frena', sqlerrm like '228_rollback: public.% no es la de la 228%', sqlerrm);
  end;
end
$g95$;
select pg_temp.ok('96 ninguna función de la 228 escribe cash_movements',
                  not exists (select 1 from pg_proc p where p.proname in ('inv_producto_reasignar', 'inv_producto_reasignacion_deshacer',
                                '_inv_regla_a_activo', 'aviso_marcar_visto', 'inv_asociar_igual_registrar')
                                and p.prosrc ~* 'cash_movements'));

select n, case when ok then 'ok  ' else 'FALLA' end as r, caso, case when not ok then left(detalle, 600) end as detalle from _r228 order by n;
select 'RESUMEN ' || count(*) filter (where ok) || '/' || count(*) || case when bool_and(ok) then ' TODO OK' else ' HAY FALLAS' end from _r228;
rollback;
