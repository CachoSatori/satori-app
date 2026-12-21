-- 296_pruebas · Una cuenta inactiva o sin perfil recibe 42501 en las 8 funciones del conteo; owner y manager siguen igual.
-- STAGING con la 295 aplicada, en UNA transacción que termina en error y descarta todo. Nunca prod. Todo ficticio. Se arma con
-- scripts/sql/296_pruebas.py: «-- @@296@@» → la 296, «-- @@296R@@» → su rollback. Resultado: «296-OK …» o «296-FALLAN …».
-- OW owner · MA manager del local · MB manager de otro local · CO contador · IN inactiva · NP usuario sin perfil.
begin;
create temp table _r296 (n serial, caso text, ok boolean, det text) on commit drop;
create temp table _k296 (k text primary key, id uuid not null default gen_random_uuid()) on commit drop;
create function pg_temp.k(p text) returns uuid language sql stable as $f$ select id from _k296 where k = p $f$;
create function pg_temp.r(p text, o boolean, d text default null) returns void language sql as $f$ insert into _r296 (caso, ok, det) values (p, coalesce(o, false), d) $f$;
insert into _k296 (k) values ('OW'), ('MA'), ('MB'), ('CO'), ('IN'), ('NP'), ('EX'), ('LU'), ('P1'), ('E1'), ('E2'), ('D1');
insert into public.locations (id, name) values ('p296a', 'Local Ficticio 296 A'), ('p296b', 'Local Ficticio 296 B');
insert into auth.users (id, raw_user_meta_data) select id, json_build_object('full_name', 'Ficticio 296 ' || k)::jsonb from _k296 where k in ('OW', 'MA', 'MB', 'CO', 'IN', 'NP');
update public.profiles p set role = x.rol::public.user_role, is_active = true
  from (values ('OW', 'owner'), ('MA', 'manager'), ('MB', 'manager'), ('CO', 'contador')) x(k, rol) where p.id = pg_temp.k(x.k);
update public.profiles set role = 'owner', is_active = false where id = pg_temp.k('IN');   -- el peor caso: fue owner y está inactiva
delete from public.profile_locations where profile_id in (select id from _k296);
delete from public.profiles where id = pg_temp.k('NP');
insert into public.profile_locations (profile_id, location_id, principal) values (pg_temp.k('MA'), 'p296a', true), (pg_temp.k('MB'), 'p296b', true);
insert into public.employees (id, full_name, role, is_active, location_id) values (pg_temp.k('EX'), 'Ficticio 296 EX', 'barman', true, 'p296a');
insert into public.inv_lugares (id, location_id, area, nombre, orden, creado_por) values (pg_temp.k('LU'), 'p296a', 'barra', 'Lugar ficticio 296', 0, pg_temp.k('OW'));
insert into public.inv_productos (id, location_id, nombre, unidad, area, categoria, cuenta_pl, activo, creado_por, creado_rol)
values (pg_temp.k('P1'), 'p296a', 'Producto ficticio 296', 'botella', 'barra', 'licores', 'licores', true, pg_temp.k('OW'), 'owner');
insert into public.inv_conteo_envios (id, location_id, area, lugar_id, fecha_conteo, empleado_id, perfil_id, tipo, estado, enviado_en)
select pg_temp.k(x), 'p296a', 'barra', pg_temp.k('LU'), public._inv_hoy_cr() - d, pg_temp.k('EX'), pg_temp.k('CO'), 'completo', 'vigente', now()
  from (values ('E1', 0), ('E2', 1)) v(x, d);
insert into public.inv_conteo_lineas (envio_id, producto_id, cantidad, fuera_banda) values (pg_temp.k('E1'), pg_temp.k('P1'), 3, true), (pg_temp.k('E2'), pg_temp.k('P1'), 3, false);
insert into public.inv_dispositivos (id, location_id, nombre, areas, huella, habilitado_por) values (pg_temp.k('D1'), 'p296a', 'Aparato ficticio 296', array['barra'], repeat('0', 64), pg_temp.k('OW'));

create function pg_temp.como(p_k text, p_sql text) returns text language plpgsql as $f$
declare v text := 'ok';
begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.k(p_k), 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin execute p_sql; raise exception 'deshacer' using errcode = 'ZZ296';   -- lo que hizo se deshace: cada caso arranca igual
  exception when sqlstate 'ZZ296' then v := 'ok'; when others then v := sqlstate || ' · ' || sqlerrm; end;
  reset role;
  return v;
end $f$;
create function pg_temp.casos() returns table (f text, q text) language sql as $f$ values
  ('codigo', 'select public.inv_aparato_codigo(''p296a'', array[''barra''], ''Ficticio'')'),
  ('revocar', format('select public.inv_aparato_revocar(%L)', pg_temp.k('D1'))),
  ('aparatos', 'select public.inv_aparatos(''p296a'')'),
  ('area', 'select public.inv_conteo_area_configurar(''p296a'', ''barra'', date ''2026-12-14'', true)'),
  ('reconteo', format('select public.inv_conteo_pedir_reconteo(%L, ''motivo ficticio'')', pg_temp.k('E2'))),
  ('aprobar', format('select public.inv_conteo_aprobar(%L)', pg_temp.k('E2'))),
  ('propuestas', 'select public.inv_encuesta_propuestas(''p296a'', null)'),
  ('confirmar', format('select public.inv_conteo_confirmar_fuera(%L, array[%L]::uuid[])', pg_temp.k('E1'), pg_temp.k('P1'))) $f$;
create function pg_temp.cuantas(p_k text, p_patron text) returns text language plpgsql as $f$
declare c record; n int := 0; d text := ''; v text;
begin
  for c in select * from pg_temp.casos() loop v := pg_temp.como(p_k, c.q); if v like p_patron then n := n + 1; else d := d || c.f || '=' || v || '; '; end if; end loop;
  return n || ' ' || d;
end $f$;
create temp table _acl on commit drop as select oid, proacl::text a from pg_proc where pronamespace = 'public'::regnamespace and proname in
  ('inv_aparato_codigo', 'inv_aparato_revocar', 'inv_aparatos', 'inv_conteo_area_configurar', 'inv_conteo_pedir_reconteo', 'inv_conteo_aprobar', 'inv_conteo_confirmar_fuera', 'inv_encuesta_propuestas');

do $a$ declare v text; begin
  v := pg_temp.cuantas('IN', 'ok'); perform pg_temp.r('T0 antes: la inactiva pasa en las 8 (la prueba distingue)', v like '8 %', v);
end $a$;

-- @@296@@

do $b$ declare v text; k text; begin
  foreach k in array array['IN', 'NP', 'CO', 'MB'] loop
    v := pg_temp.cuantas(k, '42501%'); perform pg_temp.r('T1 ' || k || ': 42501 en las 8', v like '8 %', v);
  end loop;
  foreach k in array array['OW', 'MA'] loop
    v := pg_temp.cuantas(k, 'ok'); perform pg_temp.r('T2 ' || k || ': las 8 andan', v like '8 %', v);
  end loop;
  update public.inv_conteo_envios set perfil_id = pg_temp.k('OW') where id = pg_temp.k('E2');
  v := pg_temp.como('OW', (select q from pg_temp.casos() where f = 'aprobar')); perform pg_temp.r('T3 la 295 sigue: el owner aprueba lo suyo', v = 'ok', v);
  update public.inv_conteo_envios set perfil_id = pg_temp.k('MA') where id = pg_temp.k('E2');
  v := pg_temp.como('MA', (select q from pg_temp.casos() where f = 'aprobar')); perform pg_temp.r('T4 I16 sigue para el manager', v like '42501%I16%', v);
  perform pg_temp.r('T5 permisos de ejecución iguales; anon sin EXECUTE', (select count(*) from _acl) = 8 and not exists (select 1 from _acl x join pg_proc p using (oid)
    where p.proacl::text <> x.a or has_function_privilege('anon', p.oid, 'execute')));
end $b$;

-- @@296R@@

do $c$ declare v text; begin
  v := pg_temp.cuantas('IN', 'ok'); perform pg_temp.r('R1 con el rollback vuelve lo de antes', v like '8 %', v);
end $c$;
do $fin$ declare t int; m text; begin
  select count(*), string_agg(caso || ' [' || coalesce(det, '') || ']', ' | ') filter (where not ok) into t, m from _r296;
  if m is null then raise exception '296-OK · pasaron % de %', t, t; else raise exception '296-FALLAN: %', m; end if;
end $fin$;
rollback;
