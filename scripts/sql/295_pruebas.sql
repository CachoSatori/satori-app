-- 295_pruebas · El owner aprueba y confirma lo que contó o mandó él; el manager no (I16). STAGING, UNA transacción que
-- termina en error y descarta todo. Nunca prod. Todo ficticio. Se arma con scripts/sql/295_pruebas.py: «-- @@295@@» → la 295,
-- «-- @@295R@@» → su rollback. Resultado: «295-OK …» o «295-FALLAN …».
-- OW owner · MA manager del local · MB manager de otro local · CO contador · EO y EM: fichas de empleado de OW y de MA · EX: otro empleado.
begin;
create temp table _r295 (n serial, caso text, ok boolean, det text) on commit drop;
create temp table _k295 (k text primary key, id uuid not null default gen_random_uuid()) on commit drop;
create function pg_temp.k(p text) returns uuid language sql stable as $f$ select id from _k295 where k = p $f$;
create function pg_temp.r(p text, o boolean, d text default null) returns void language sql as $f$ insert into _r295 (caso, ok, det) values (p, coalesce(o, false), d) $f$;
insert into _k295 (k) values ('OW'), ('MA'), ('MB'), ('CO'), ('EO'), ('EM'), ('EX'), ('LU'), ('P1'),
  ('A1'), ('A2'), ('A3'), ('A4'), ('A5'), ('A6'), ('A7'), ('A8'), ('A9');
insert into public.locations (id, name) values ('p295a', 'Local Ficticio 295 A'), ('p295b', 'Local Ficticio 295 B');
insert into auth.users (id, raw_user_meta_data) select id, json_build_object('full_name', 'Ficticio 295 ' || k)::jsonb from _k295 where k in ('OW', 'MA', 'MB', 'CO');
update public.profiles p set role = x.rol::public.user_role, is_active = true
  from (values ('OW', 'owner'), ('MA', 'manager'), ('MB', 'manager'), ('CO', 'contador')) x(k, rol) where p.id = pg_temp.k(x.k);
delete from public.profile_locations where profile_id in (select id from _k295);
insert into public.profile_locations (profile_id, location_id, principal) values (pg_temp.k('MA'), 'p295a', true), (pg_temp.k('MB'), 'p295b', true);
insert into public.employees (id, full_name, role, profile_id, is_active, location_id) values
  (pg_temp.k('EO'), 'Ficticio 295 EO', 'manager', pg_temp.k('OW'), true, 'p295a'), (pg_temp.k('EM'), 'Ficticio 295 EM', 'manager', pg_temp.k('MA'), true, 'p295a'),
  (pg_temp.k('EX'), 'Ficticio 295 EX', 'barman', null, true, 'p295a');
insert into public.inv_lugares (id, location_id, area, nombre, orden, creado_por) values (pg_temp.k('LU'), 'p295a', 'barra', 'Lugar ficticio 295', 0, pg_temp.k('OW'));
insert into public.inv_productos (id, location_id, nombre, unidad, area, categoria, cuenta_pl, activo, creado_por, creado_rol)
values (pg_temp.k('P1'), 'p295a', 'Producto ficticio 295', 'botella', 'barra', 'licores', 'licores', true, pg_temp.k('OW'), 'owner');
-- envío: clave, quién contó (empleado), con qué sesión, tipo, estado, con número a confirmar
create function pg_temp.envio(p_k text, p_emp text, p_ses text, p_tipo text default 'completo', p_estado text default 'vigente', p_fuera boolean default false)
returns void language sql as $f$
  insert into public.inv_conteo_envios (id, location_id, area, lugar_id, fecha_conteo, empleado_id, perfil_id, tipo, estado, enviado_en)
  values (pg_temp.k(p_k), 'p295a', 'barra', pg_temp.k('LU'), date '2026-11-02' + right(p_k, 1)::int, pg_temp.k(p_emp), pg_temp.k(p_ses), p_tipo, p_estado, now());
  insert into public.inv_conteo_lineas (envio_id, producto_id, cantidad, fuera_banda) values (pg_temp.k(p_k), pg_temp.k('P1'), 3, p_fuera) $f$;
select pg_temp.envio('A1', 'EX', 'OW'), pg_temp.envio('A2', 'EO', 'MA'), pg_temp.envio('A3', 'EX', 'MA'), pg_temp.envio('A4', 'EM', 'OW'),
       pg_temp.envio('A5', 'EX', 'OW', 'parcial'), pg_temp.envio('A6', 'EX', 'OW', 'completo', 'reemplazado'),
       pg_temp.envio('A7', 'EX', 'OW', 'completo', 'vigente', true), pg_temp.envio('A8', 'EX', 'MA', 'completo', 'vigente', true),
       pg_temp.envio('A9', 'EX', 'OW');
-- corre como el usuario real (JWT simulado y rol authenticated); devuelve 'ok' o «código · mensaje»
create function pg_temp.como(p_k text, p_sql text) returns text language plpgsql as $f$
declare v text := 'ok';
begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.k(p_k), 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin execute p_sql; exception when others then v := sqlstate || ' · ' || sqlerrm; end;
  reset role;
  return v;
end $f$;
create function pg_temp.ap(p_u text, p_e text) returns text language sql as $f$ select pg_temp.como(p_u, format('select public.inv_conteo_aprobar(%L)', pg_temp.k(p_e))) $f$;
create function pg_temp.cf(p_u text, p_e text) returns text language sql as $f$ select pg_temp.como(p_u, format('select public.inv_conteo_confirmar_fuera(%L, array[%L]::uuid[])', pg_temp.k(p_e), pg_temp.k('P1'))) $f$;
create temp table _acl on commit drop as select oid, proacl::text a from pg_proc where oid in ('public.inv_conteo_aprobar(uuid)'::regprocedure, 'public.inv_conteo_confirmar_fuera(uuid,uuid[])'::regprocedure);

do $a$ declare v text; begin
  v := pg_temp.ap('OW', 'A1'); perform pg_temp.r('T0 antes de la 295 el owner NO aprueba lo suyo (la prueba distingue)', v like '42501%I16%', v);
end $a$;

-- @@295@@

do $b$ declare v text; begin
  v := pg_temp.ap('OW', 'A1'); perform pg_temp.r('T1 owner aprueba el que mandó con su sesión', v = 'ok', v);
  perform pg_temp.r('T2 queda el rastro: contó y aprobó el mismo perfil', (select aprobado_por = pg_temp.k('OW') and perfil_id = aprobado_por and aprobado_en is not null from public.inv_conteo_envios where id = pg_temp.k('A1')));
  v := pg_temp.ap('OW', 'A2'); perform pg_temp.r('T3 owner aprueba el que contó con su nombre', v = 'ok', v);
  v := pg_temp.ap('MA', 'A3'); perform pg_temp.r('T4 manager NO aprueba el de su sesión', v like '42501%I16%', v);
  v := pg_temp.ap('MA', 'A4'); perform pg_temp.r('T5 manager NO aprueba el que contó con su nombre', v like '42501%I16%', v);
  v := pg_temp.ap('OW', 'A5'); perform pg_temp.r('T6 owner NO aprueba un parcial', v like 'P0001%no se aprueba%', v);
  v := pg_temp.ap('OW', 'A6'); perform pg_temp.r('T7 owner NO aprueba un reemplazado', v like 'P0001%reemplazado%', v);
  v := pg_temp.ap('OW', 'A7'); perform pg_temp.r('T8 owner NO aprueba con números a confirmar', v like 'P0001%sin confirmar%', v);
  v := pg_temp.cf('MA', 'A8'); perform pg_temp.r('T9 manager NO confirma lo suyo', v like '42501%I16%', v);
  v := pg_temp.cf('OW', 'A7'); perform pg_temp.r('T10 owner confirma lo suyo', v = 'ok' and (select fuera_confirmado and fuera_confirmado_por = pg_temp.k('OW') from public.inv_conteo_lineas where envio_id = pg_temp.k('A7')), v);
  v := pg_temp.ap('OW', 'A7'); perform pg_temp.r('T11 y después lo aprueba', v = 'ok', v);
  v := pg_temp.ap('CO', 'A9'); perform pg_temp.r('T12 contador no aprueba', v like '42501%', v);
  v := pg_temp.ap('MB', 'A9'); perform pg_temp.r('T13 manager de otro local no aprueba', v like '42501%aprueba owner%', v);
  v := pg_temp.ap('MA', 'A9'); perform pg_temp.r('T14 manager aprueba el que no contó', v = 'ok', v);
  perform pg_temp.r('T15 permisos de ejecución iguales; anon sin EXECUTE', not exists (select 1 from _acl x join pg_proc p using (oid) where p.proacl::text <> x.a)
    and not has_function_privilege('anon', 'public.inv_conteo_aprobar(uuid)', 'execute') and not has_function_privilege('anon', 'public.inv_conteo_confirmar_fuera(uuid,uuid[])', 'execute'));
end $b$;

-- @@295R@@

do $c$ declare v text; begin
  perform pg_temp.r('R1 rollback: cuerpos de la 254 y la 247',
    (select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc where oid = 'public.inv_conteo_aprobar(uuid)'::regprocedure) = '48e06d55ec747def38341fa4f90e3ecf'
    and (select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc where oid = 'public.inv_conteo_confirmar_fuera(uuid,uuid[])'::regprocedure) = 'bc3283703d03e255ca6f2bceef1c20b4');
  update public.inv_conteo_envios set aprobado_por = null, aprobado_en = null where id = pg_temp.k('A1');
  v := pg_temp.ap('OW', 'A1'); perform pg_temp.r('R2 con el rollback el owner vuelve a no poder', v like '42501%I16%', v);
end $c$;
do $fin$ declare t int; m text; begin
  select count(*), string_agg(caso || ' [' || coalesce(det, '') || ']', ' | ') filter (where not ok) into t, m from _r295;
  if m is null then raise exception '295-OK · pasaron % de %', t, t; else raise exception '295-FALLAN: %', m; end if;
end $fin$;
rollback;
