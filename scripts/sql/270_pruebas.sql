-- 270_pruebas · Conteo: «Lugares y orden» en Satori Conteo (aparato, solo el jefe del área).
-- STAGING (ledger 269) en UNA transacción descartada: aplica la 270, corre los casos, cada MUTACIÓN (función rota a
-- propósito con pg_get_functiondef + replace, en una subtransacción que se deshace), mide P2 (dato de staging + volumen
-- sintético), aplica el rollback (los md5 de las tres reemplazadas vuelven a los de antes) y termina en un error que
-- descarta todo. Nunca prod. Se arma con scripts/sql/270_pruebas.py y se corre con el conector.
-- Resultado: «270-OK …» o «270-FALLAN …».
--
-- MARCADORES: «-- @@270@@» → cuerpo de la 270 sin begin/commit; «-- @@270R@@» → cuerpo del rollback sin begin/commit.
--
-- Todo ficticio. Locales p270a y p270b. OW owner (el primero activo) · MB manager de B.
-- Empleados de A: J1 jefe de Barra (sin perfil), J2 jefe de Cocina, E1 no jefe, JX fue jefe de Barra (marca de baja).
-- De B: JB jefe de Barra de B.
-- Aparatos (credencial conocida): DB de A Barra · DC de A Cocina · DD de A Barra+Cocina · DR de A revocado · DX de B Barra.
-- Productos de A: B1..B7 (barra), G1 (general), C1 (cocina). De B: BB.
-- Lugares de A Barra: L1 [B1,B2,B3] · L2 [] · L3 [G1] · LM [B4,B5,B6] · LV [] · de A Cocina: LC [C1] · de B: LB [BB].
-- «Hoy» fijo: lunes 2026-12-14 (fecha de conteo abierta) con la misma sustitución de _inv_hoy_cr que la 267.
begin;
create temp table _md5antes on commit drop as
  select f, md5(pg_get_functiondef(to_regprocedure(f))) h
    from unnest(array['public.inv_lugar_guardar(text,text,uuid,text,integer)', 'public.inv_lugar_baja(uuid)',
                      'public.inv_lugar_productos(uuid,uuid[])']) f;
-- @@270@@   (aquí va el cuerpo de la 270 sin begin/commit)
create temp table _r270 (n serial, caso text, ok boolean, detalle text) on commit drop;
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r270 (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det) $f$;
create temp table _k270 (k text primary key, id uuid) on commit drop;
grant select on _k270 to anon, authenticated;
create function pg_temp.k(p_k text) returns uuid language sql stable as $f$ select id from _k270 where k = p_k $f$;
create function pg_temp.kn(p_id uuid) returns text language sql stable as $f$ select coalesce((select k from _k270 where id = p_id), '?') $f$;
insert into _k270 (k, id) values
  ('OW', (select p.id from public.profiles p where p.is_active and p.role::text = 'owner' order by p.id limit 1)),
  ('MB', '00000000-0000-4000-8270-0000000000b1'),
  ('J1', '00000000-0000-4000-8270-0000000000e1'), ('J2', '00000000-0000-4000-8270-0000000000e2'),
  ('E1', '00000000-0000-4000-8270-0000000000e3'), ('JX', '00000000-0000-4000-8270-0000000000e4'),
  ('JB', '00000000-0000-4000-8270-0000000000e5');

create or replace function public._inv_hoy_cr() returns date language sql stable set search_path = public, pg_temp
as $f$ select coalesce(nullif(current_setting('t270.hoy', true), '')::date, (now() at time zone 'America/Costa_Rica')::date) $f$;
select set_config('t270.hoy', '2026-12-14', true);

insert into public.locations (id, name) values ('p270a', 'Local Ficticio A'), ('p270b', 'Local Ficticio B') on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data) values (pg_temp.k('MB'), '{"full_name": "Ficticio MB"}'::jsonb);
update public.profiles set role = 'manager'::public.user_role, is_active = true where id = pg_temp.k('MB');
delete from public.profile_locations where profile_id = pg_temp.k('MB');
insert into public.profile_locations (profile_id, location_id, principal) values (pg_temp.k('MB'), 'p270b', true);
insert into public.employees (id, full_name, role, is_active, location_id) values
  (pg_temp.k('J1'), 'Juan Ficticio', 'barman', true, 'p270a'), (pg_temp.k('J2'), 'Coco Ficticio', 'barman', true, 'p270a'),
  (pg_temp.k('E1'), 'Ana Ficticia', 'barman', true, 'p270a'), (pg_temp.k('JX'), 'Xavi Ficticio', 'barman', true, 'p270a'),
  (pg_temp.k('JB'), 'Beto Ficticio', 'barman', true, 'p270b');
insert into public.inv_jefes_area (employee_id, location_id, area, marcado_por, vigente) values
  (pg_temp.k('J1'), 'p270a', 'barra', pg_temp.k('OW'), true), (pg_temp.k('J2'), 'p270a', 'cocina', pg_temp.k('OW'), true),
  (pg_temp.k('JX'), 'p270a', 'barra', pg_temp.k('OW'), false), (pg_temp.k('JB'), 'p270b', 'barra', pg_temp.k('OW'), true);

insert into public.inv_productos (location_id, nombre, unidad, area, categoria, cuenta_pl, creado_por, creado_rol)
select l, n, 'ud', a, 'alimentos', (select x.id from public.pl_cuentas x where x.tipo = 'costo_ventas' and x.activo order by x.orden limit 1),
       pg_temp.k('OW'), 'owner'
  from (values ('p270a', 'Ficticio 270 B1', 'barra'), ('p270a', 'Ficticio 270 B2', 'barra'), ('p270a', 'Ficticio 270 B3', 'barra'),
               ('p270a', 'Ficticio 270 B4', 'barra'), ('p270a', 'Ficticio 270 B5', 'barra'), ('p270a', 'Ficticio 270 B6', 'barra'),
               ('p270a', 'Ficticio 270 B7', 'barra'), ('p270a', 'Ficticio 270 G1', 'general'), ('p270a', 'Ficticio 270 C1', 'cocina'),
               ('p270b', 'Ficticio 270 BB', 'barra')) v(l, n, a);
insert into _k270 (k, id) select right(nombre, 2), id from public.inv_productos where nombre like 'Ficticio 270 __';
insert into public.inv_lugares (location_id, area, nombre, orden, creado_por)
select l, a, n, o, pg_temp.k('OW')
  from (values ('p270a', 'barra', 'Estante 270', 1), ('p270a', 'barra', 'Heladera 270', 2), ('p270a', 'barra', 'Repisa 270', 3),
               ('p270a', 'barra', 'Bodega 270', 4), ('p270a', 'barra', 'Vacío 270', 5), ('p270a', 'cocina', 'Cámara 270', 1),
               ('p270b', 'barra', 'Estante B 270', 1)) v(l, a, n, o);
insert into _k270 (k, id) select case nombre when 'Estante 270' then 'L1' when 'Heladera 270' then 'L2' when 'Repisa 270' then 'L3'
                                             when 'Bodega 270' then 'LM' when 'Vacío 270' then 'LV' when 'Cámara 270' then 'LC' else 'LB' end, id
  from public.inv_lugares where location_id like 'p270_' and nombre like '% 270';
insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, por)
select case when x.l = 'LB' then 'p270b' else 'p270a' end, pg_temp.k(x.l), pg_temp.k(x.p), x.o, pg_temp.k('OW')
  from (values ('L1', 'B1', 1), ('L1', 'B2', 2), ('L1', 'B3', 3), ('L3', 'G1', 1), ('LM', 'B4', 1), ('LM', 'B5', 2), ('LM', 'B6', 3),
               ('LC', 'C1', 1), ('LB', 'BB', 1)) x(l, p, o);
insert into public.inv_dispositivos (location_id, nombre, areas, huella, habilitado_por, habilitado_en, vence_en, revocado_en, ultimo_uso)
select l, n, a, encode(sha256(convert_to(c, 'UTF8')), 'hex'), pg_temp.k('OW'), now(), now() + interval '180 days', rv, now()
  from (values ('p270a', 'Tablet 270 DB', array['barra'], repeat('1', 40), null::timestamptz),
               ('p270a', 'Tablet 270 DC', array['cocina'], repeat('2', 40), null),
               ('p270a', 'Tablet 270 DD', array['barra', 'cocina'], repeat('3', 40), null),
               ('p270a', 'Tablet 270 DR', array['barra'], repeat('4', 40), now()),
               ('p270b', 'Tablet 270 DX', array['barra'], repeat('5', 40), null)) v(l, n, a, c, rv);
insert into _k270 (k, id) select right(nombre, 2), id from public.inv_dispositivos where nombre like 'Tablet 270 %';
create function pg_temp.cred(p_k text) returns text language sql immutable as $f$
  select repeat(case p_k when 'DB' then '1' when 'DC' then '2' when 'DD' then '3' when 'DR' then '4' else '5' end, 40) $f$;

-- como X (null = anon); un error vuelve como {"error": "<sqlstate>:<mensaje>"}
create function pg_temp.como(p_uid uuid, p_sql text) returns jsonb language plpgsql as $f$
declare r jsonb;
begin
  if p_uid is null then
    perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
    set local role anon;
  else
    perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
    set local role authenticated;
  end if;
  execute 'select to_jsonb((' || p_sql || '))' into r;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return r;
exception when others then
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return jsonb_build_object('error', sqlstate || ':' || sqlerrm);
end $f$;
create function pg_temp.err(p jsonb) returns text language sql as $f$ select coalesce(left(p->>'error', 5), 'ACEPTÓ') $f$;
create function pg_temp.ids(p_k text[]) returns text language sql as $f$
  select format('%L::uuid[]', coalesce((select array_agg(pg_temp.k(x) order by o) from unnest(p_k) with ordinality u(x, o)), '{}')::text) $f$;
-- llamadas del aparato (anon con la credencial)
create function pg_temp.leer(ap text, area text, emp text) returns jsonb language sql as $f$
  select pg_temp.como(null, format('public.inv_aparato_lugares(%L, %L, %L)', pg_temp.cred(ap), area, pg_temp.k(emp))) $f$;
create function pg_temp.guardar(ap text, area text, emp text, lugar text, nombre text) returns jsonb language sql as $f$
  select pg_temp.como(null, format('public.inv_aparato_lugar_guardar(%L, %L, %L, %L, %L)', pg_temp.cred(ap), area, pg_temp.k(emp),
                                   pg_temp.k(lugar), nombre)) $f$;
create function pg_temp.ordl(ap text, area text, emp text, lugares text[]) returns jsonb language sql as $f$
  select pg_temp.como(null, format('public.inv_aparato_lugares_ordenar(%L, %L, %L, %s)', pg_temp.cred(ap), area, pg_temp.k(emp),
                                   pg_temp.ids(lugares))) $f$;
create function pg_temp.baja(ap text, area text, emp text, lugar text) returns jsonb language sql as $f$
  select pg_temp.como(null, format('public.inv_aparato_lugar_baja(%L, %L, %L, %L)', pg_temp.cred(ap), area, pg_temp.k(emp), pg_temp.k(lugar))) $f$;
create function pg_temp.ordp(ap text, area text, emp text, lugar text, prods text[]) returns jsonb language sql as $f$
  select pg_temp.como(null, format('public.inv_aparato_lugar_ordenar(%L, %L, %L, %L, %s)', pg_temp.cred(ap), area, pg_temp.k(emp),
                                   pg_temp.k(lugar), pg_temp.ids(prods))) $f$;
create function pg_temp.sacar(ap text, area text, emp text, lugar text, prod text, destino text default null) returns jsonb language sql as $f$
  select pg_temp.como(null, format('public.inv_aparato_lugar_sacar(%L, %L, %L, %L, %L, %L)', pg_temp.cred(ap), area, pg_temp.k(emp),
                                   pg_temp.k(lugar), pg_temp.k(prod), pg_temp.k(destino))) $f$;
-- lo que ve el CONTEO (catálogo de la 267): lugares en orden y productos de un lugar en orden
create function pg_temp.cat_lugares(loc text default 'p270a') returns text language sql as $f$
  select string_agg(pg_temp.kn((l->>'id')::uuid), ',' order by o)
    from jsonb_array_elements(public._inv_conteo_catalogo(loc, 'barra')->'lugares') with ordinality u(l, o) $f$;
create function pg_temp.cat_prods(lugar text) returns text language sql as $f$
  select coalesce(string_agg(pg_temp.kn((p->>'id')::uuid), ',' order by o), '')
    from jsonb_array_elements(public._inv_conteo_catalogo('p270a', 'barra')->'lugares') l,
         jsonb_array_elements(l->'productos') with ordinality u(p, o)
   where (l->>'id')::uuid = pg_temp.k(lugar) $f$;
create function pg_temp.bit(accion text) returns bigint language sql as $f$
  select count(*) from public.inv_lugares_bitacora where location_id = 'p270a' and accion = $1 $f$;
-- evalúa p_sql DESPUÉS de p_antes (un AND con subconsultas puede leer antes de que corra la llamada)
create function pg_temp.luego(p_antes jsonb, p_sql text) returns boolean language plpgsql as $f$
declare v boolean;
begin
  execute 'select (' || p_sql || ')' into v;
  return v;
end $f$;
-- conteo: área abierta desde el 1-dic; envío directo a _inv_conteo_guardar como el aparato DB
create function pg_temp.como_ow(p_sql text) returns jsonb language plpgsql as $f$
declare r jsonb;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.k('OW'), 'role', 'authenticated')::text, true);
  set local role authenticated;
  execute 'select to_jsonb((' || p_sql || '))' into r;
  reset role; perform set_config('request.jwt.claims', '', true);
  return r;
exception when others then
  reset role; perform set_config('request.jwt.claims', '', true);
  return jsonb_build_object('error', sqlstate || ':' || sqlerrm);
end $f$;
select pg_temp.como_ow('public.inv_conteo_area_configurar(''p270a'', ''barra'', ''2026-12-01'')');
create function pg_temp.env(p_lugar text, p_lin jsonb) returns jsonb language plpgsql as $f$
begin
  return public._inv_conteo_guardar('p270a', array['barra'], pg_temp.k('DB'), null, jsonb_build_object(
    'id', gen_random_uuid(), 'lugar_id', pg_temp.k(p_lugar), 'empleado_id', pg_temp.k('E1'), 'tipo', 'parcial',
    'enviado_en', now(),
    'lineas', (select jsonb_agg(jsonb_build_object('producto_id', pg_temp.k(x->>0), 'cantidad', (x->>1)::numeric)) from jsonb_array_elements(p_lin) x)));
exception when others then
  return jsonb_build_object('error', sqlstate || ':' || sqlerrm);
end $f$;
create function pg_temp.vig(p_lugar text) returns uuid language sql as $f$
  select id from public.inv_conteo_envios where lugar_id = pg_temp.k(p_lugar) and estado = 'vigente' and tipo <> 'prueba' $f$;
create function pg_temp.cant(p_env uuid, p_prod text) returns numeric language sql as $f$
  select cantidad from public.inv_conteo_lineas where envio_id = p_env and producto_id = pg_temp.k(p_prod) $f$;

-- ══ A. Quién puede (leer) ══════════════════════════════════════════════════════════════════════════════════════════
select pg_temp.r('A1 el jefe de Barra lee sus lugares en orden',
  (select string_agg(pg_temp.kn((l->>'id')::uuid), ',' order by o) from jsonb_array_elements(pg_temp.leer('DB', 'barra', 'J1')->'lugares') with ordinality u(l, o))
  = 'L1,L2,L3,LM,LV', pg_temp.leer('DB', 'barra', 'J1')::text);
select pg_temp.r('A2 el que no es jefe: rechazado con el texto para el personal',
  pg_temp.leer('DB', 'barra', 'E1')->>'error' = '42501:solo el jefe de Barra puede cambiar los lugares', pg_temp.leer('DB', 'barra', 'E1')::text);
select pg_temp.r('A3 el jefe de Cocina no cambia Barra', pg_temp.err(pg_temp.leer('DB', 'barra', 'J2')) = '42501');
select pg_temp.r('A4 aparato de Barra no abre Cocina (otra área)', pg_temp.err(pg_temp.leer('DB', 'cocina', 'J2')) = '42501');
select pg_temp.r('A5 aparato de dos áreas: el jefe de Barra no abre Cocina', pg_temp.err(pg_temp.leer('DD', 'cocina', 'J1')) = '42501'
  and pg_temp.leer('DD', 'cocina', 'J2') ? 'lugares');
select pg_temp.r('A6 aparato revocado', pg_temp.err(pg_temp.leer('DR', 'barra', 'J1')) = '42501');
select pg_temp.r('A7 jefe con la marca dada de baja', pg_temp.err(pg_temp.leer('DB', 'barra', 'JX')) = '42501');
select pg_temp.r('A8 jefe de otro local con un aparato de A', pg_temp.err(pg_temp.leer('DB', 'barra', 'JB')) = '22023');
select pg_temp.r('A9 el aparato de B solo ve B',
  (select string_agg(pg_temp.kn((l->>'id')::uuid), ',') from jsonb_array_elements(pg_temp.leer('DX', 'barra', 'JB')->'lugares') l) = 'LB');
select pg_temp.r('A10 lista blanca del producto (id, nombre, unidad, orden, contado)',
  (select bool_and((select array_agg(k order by k) from jsonb_object_keys(p) k) = array['contado', 'id', 'nombre', 'orden', 'unidad'])
     from jsonb_array_elements(pg_temp.leer('DB', 'barra', 'J1')->'lugares') l, jsonb_array_elements(l->'productos') p));
select pg_temp.r('A11 anon no lee la bitácora', pg_temp.err(pg_temp.como(null, '(select count(*) from public.inv_lugares_bitacora)')) = '42501');
select pg_temp.r('A12 anon no llama a las internas', pg_temp.err(pg_temp.como(null, format(
  'public._inv_lugar_guardar_hacer(%L, %L, null, %L, 1, %L)', 'p270a', 'barra', 'X', pg_temp.k('J1')))) = '42501'
  and pg_temp.err(pg_temp.como(null, format('public._inv_lugar_productos_hacer(%L, %L::uuid[], %L)', pg_temp.k('L1'), '{}', pg_temp.k('J1')))) = '42501'
  and pg_temp.err(pg_temp.como(null, format('public._inv_lugares_aparato(%L, %L, %L)', pg_temp.cred('DB'), 'barra', pg_temp.k('J1')))) = '42501');
select pg_temp.r('A13 anon sin credencial', pg_temp.err(pg_temp.como(null, format('public.inv_aparato_lugares(%L, %L, %L)', 'x', 'barra', pg_temp.k('J1')))) = '42501');
select pg_temp.r('A14 authenticated (manager de B) tampoco sin credencial', pg_temp.err(pg_temp.como(pg_temp.k('MB'),
  format('public.inv_aparato_lugar_guardar(%L, %L, %L, null, %L)', 'x', 'barra', pg_temp.k('J1'), 'Nuevo'))) = '42501');

-- ══ B. Crear, renombrar, ordenar lugares ═══════════════════════════════════════════════════════════════════════════
create temp table _b1 on commit drop as select pg_temp.guardar('DB', 'barra', 'E1', null, 'Freezer 270') r;
select pg_temp.r('B1 no jefe no crea', (select r->>'error' like '42501:%' from _b1)
  and not exists (select 1 from public.inv_lugares where nombre = 'Freezer 270'), (select r::text from _b1));
create temp table _b2 on commit drop as select pg_temp.guardar('DB', 'barra', 'J1', null, 'Freezer 270') r;
insert into _k270 (k, id) select 'LN', id from public.inv_lugares where location_id = 'p270a' and nombre = 'Freezer 270' and baja_en is null;
select pg_temp.r('B2 el jefe crea: al final, con quién (sin perfil = su id) y bitácora con empleado y aparato',
  (select orden = 6 and area = 'barra' and location_id = 'p270a' and creado_por = pg_temp.k('J1') from public.inv_lugares where id = pg_temp.k('LN'))
  and exists (select 1 from public.inv_lugares_bitacora where accion = 'crear' and lugar_id = pg_temp.k('LN')
                and empleado_id = pg_temp.k('J1') and aparato_id = pg_temp.k('DB')), (select r::text from _b2));
select pg_temp.r('B3 nombre repetido (sin importar mayúsculas)', pg_temp.err(pg_temp.guardar('DB', 'barra', 'J1', null, 'estante 270')) = '22023');
select pg_temp.r('B4 nombre vacío', pg_temp.err(pg_temp.guardar('DB', 'barra', 'J1', null, '   ')) = '22023');
create temp table _b5 on commit drop as select pg_temp.guardar('DB', 'barra', 'J1', 'L2', 'Heladera chica 270') r;
select pg_temp.r('B5 renombrar', (select r->>'accion' from _b5) = 'renombrar'
  and (select nombre from public.inv_lugares where id = pg_temp.k('L2')) = 'Heladera chica 270'
  and exists (select 1 from public.inv_lugares_bitacora where accion = 'renombrar' and lugar_id = pg_temp.k('L2')
                and antes->>'nombre' = 'Heladera 270' and despues->>'nombre' = 'Heladera chica 270'), (select r::text from _b5));
select pg_temp.r('B6 renombrar un lugar de otro local', pg_temp.err(pg_temp.guardar('DB', 'barra', 'J1', 'LB', 'Mío')) = '42501'
  and (select nombre from public.inv_lugares where id = pg_temp.k('LB')) = 'Estante B 270');
select pg_temp.r('B7 renombrar un lugar de Cocina desde Barra', pg_temp.err(pg_temp.guardar('DB', 'barra', 'J1', 'LC', 'Mío')) = '42501'
  and pg_temp.err(pg_temp.guardar('DD', 'barra', 'J1', 'LC', 'Mío')) = '42501');
select pg_temp.r('B8 ordenar lugares: el conteo los muestra en el orden nuevo',
  pg_temp.luego(pg_temp.ordl('DB', 'barra', 'J1', array['LM', 'L1', 'L3', 'L2', 'LV', 'LN']),
    'pg_temp.cat_lugares() = ''LM,L1,L3,L2,LV,LN'' and pg_temp.bit(''ordenar_lugares'') = 1'), pg_temp.cat_lugares());
select pg_temp.r('B9 ordenar con la lista vieja (falta uno) no toca nada',
  pg_temp.ordl('DB', 'barra', 'J1', array['L1', 'LM', 'L3', 'L2', 'LV'])->>'error' like 'P0001:%' and pg_temp.cat_lugares() = 'LM,L1,L3,L2,LV,LN');
select pg_temp.r('B10 ordenar metiendo un lugar de B', pg_temp.ordl('DB', 'barra', 'J1', array['LM', 'L1', 'L3', 'L2', 'LV', 'LN', 'LB'])->>'error' like 'P0001:%');
select pg_temp.r('B11 el no jefe no ordena', pg_temp.err(pg_temp.ordl('DB', 'barra', 'E1', array['L1', 'LM', 'L3', 'L2', 'LV', 'LN'])) = '42501'
  and pg_temp.cat_lugares() = 'LM,L1,L3,L2,LV,LN');

-- ══ C. Productos de un lugar: ordenar, sacar, mover; baja ══════════════════════════════════════════════════════════
select pg_temp.r('C1 ordenar productos: el conteo los muestra en el orden nuevo',
  pg_temp.luego(pg_temp.ordp('DB', 'barra', 'J1', 'L1', array['B3', 'B1', 'B2']), 'pg_temp.cat_prods(''L1'') = ''B3,B1,B2'''), pg_temp.cat_prods('L1'));
select pg_temp.r('C2 ordenar con otro juego de productos (sumar o sacar no va por acá)',
  pg_temp.ordp('DB', 'barra', 'J1', 'L1', array['B3', 'B1'])->>'error' like 'P0001:%'
  and pg_temp.ordp('DB', 'barra', 'J1', 'L1', array['B3', 'B1', 'B2', 'B7'])->>'error' like 'P0001:%'
  and pg_temp.cat_prods('L1') = 'B3,B1,B2');
select pg_temp.r('C3 el no jefe no ordena productos', pg_temp.err(pg_temp.ordp('DB', 'barra', 'E1', 'L1', array['B1', 'B2', 'B3'])) = '42501');
select pg_temp.r('C4 sacar un producto', pg_temp.luego(pg_temp.sacar('DB', 'barra', 'J1', 'L1', 'B3'),
  'pg_temp.cat_prods(''L1'') = ''B1,B2'' and pg_temp.bit(''sacar_producto'') = 1'));
select pg_temp.r('C5 pasar a otro lugar: queda al final del destino',
  pg_temp.luego(pg_temp.sacar('DB', 'barra', 'J1', 'L1', 'B2', 'L3'),
    'pg_temp.cat_prods(''L1'') = ''B1'' and pg_temp.cat_prods(''L3'') = ''G1,B2'' and exists (select 1 from public.inv_lugares_bitacora where accion = ''mover_producto'' and destino_id = pg_temp.k(''L3'') and producto_id = pg_temp.k(''B2''))'));
select pg_temp.r('C6 pasar a un lugar de Cocina o de otro local', pg_temp.err(pg_temp.sacar('DB', 'barra', 'J1', 'L1', 'B1', 'LC')) = '42501'
  and pg_temp.err(pg_temp.sacar('DB', 'barra', 'J1', 'L1', 'B1', 'LB')) = '42501' and pg_temp.cat_prods('L1') = 'B1');
select pg_temp.r('C7 baja con productos: no', pg_temp.baja('DB', 'barra', 'J1', 'L1')->>'error' like 'P0001:%todavía tiene 1 productos%'
  and (select baja_en is null from public.inv_lugares where id = pg_temp.k('L1')));
select pg_temp.r('C8 baja de un lugar vacío: queda con baja_en, no se borra',
  pg_temp.luego(pg_temp.baja('DB', 'barra', 'J1', 'LN'),
    '(select baja_en is not null and baja_por = pg_temp.k(''J1'') from public.inv_lugares where id = pg_temp.k(''LN'')) and pg_temp.cat_lugares() = ''LM,L1,L3,L2,LV'' and pg_temp.bit(''baja'') = 1'));
select pg_temp.r('C9 baja de un lugar de otro local o del no jefe', pg_temp.err(pg_temp.baja('DB', 'barra', 'J1', 'LB')) = '42501'
  and pg_temp.err(pg_temp.baja('DB', 'barra', 'E1', 'LV')) = '42501');
select pg_temp.r('C10 mover tras vaciar y dar de baja (el camino de la pantalla)',
  (pg_temp.sacar('DB', 'barra', 'J1', 'L1', 'B1', 'L2')->>'accion') = 'mover' and (pg_temp.baja('DB', 'barra', 'J1', 'L1')->>'accion') = 'baja'
  and pg_temp.cat_prods('L2') = 'B1' and pg_temp.cat_lugares() = 'LM,L3,L2,LV');
select pg_temp.r('C11 los datos de B no cambiaron', (select count(*) from public.inv_producto_lugar where location_id = 'p270b' and activo) = 1
  and (select count(*) from public.inv_lugares where location_id = 'p270b' and baja_en is null) = 1);

-- ══ D. Conteo a medias ═════════════════════════════════════════════════════════════════════════════════════════════
create temp table _d0 on commit drop as select pg_temp.env('LM', '[["B4", 3]]') r;
select pg_temp.r('D0 parcial de LM con B4 = 3', (select r->>'tipo' from _d0) = 'parcial', (select r::text from _d0));
select pg_temp.r('D1 la pantalla ve el conteo abierto y lo contado',
  (select (l->>'conteo_abierto')::boolean and (select string_agg(pg_temp.kn((p->>'id')::uuid) || '=' || (p->>'contado'), ',' order by pg_temp.kn((p->>'id')::uuid))
                                               from jsonb_array_elements(l->'productos') p) = 'B4=true,B5=false,B6=false'
     from jsonb_array_elements(pg_temp.leer('DB', 'barra', 'J1')->'lugares') l where (l->>'id')::uuid = pg_temp.k('LM')));
select pg_temp.r('D2 reordenar con el conteo a medias', (pg_temp.ordp('DB', 'barra', 'J1', 'LM', array['B6', 'B5', 'B4'])->>'accion') = 'ordenar_productos'
  and pg_temp.cat_prods('LM') = 'B6,B5,B4');
select pg_temp.r('D3 el parcial siguiente conserva lo ya contado (B4 = 3) y suma B6 = 2',
  pg_temp.luego(pg_temp.env('LM', '[["B6", 2]]'), 'pg_temp.cant(pg_temp.vig(''LM''), ''B4'') = 3 and pg_temp.cant(pg_temp.vig(''LM''), ''B6'') = 2'));
select pg_temp.r('D4 el catálogo del conteo trae lo ya contado del lugar',
  (select jsonb_array_length(l->'envio'->'lineas') = 2 from jsonb_array_elements(public._inv_conteo_catalogo('p270a', 'barra')->'lugares') l
    where (l->>'id')::uuid = pg_temp.k('LM')));
select pg_temp.r('D5 no se saca ni se mueve lo ya contado sin aprobar',
  pg_temp.sacar('DB', 'barra', 'J1', 'LM', 'B4')->>'error' like 'P0001:%ya se contó%'
  and pg_temp.sacar('DB', 'barra', 'J1', 'LM', 'B6', 'L2')->>'error' like 'P0001:%ya se contó%' and pg_temp.cat_prods('LM') = 'B6,B5,B4');
select pg_temp.r('D6 lo no contado sí se mueve', (pg_temp.sacar('DB', 'barra', 'J1', 'LM', 'B5', 'L2')->>'accion') = 'mover'
  and pg_temp.cat_prods('LM') = 'B6,B4');
-- LV vacío con un envío completo sin aprobar (sin líneas; solo un completo se aprueba): no se da de baja hasta aprobarlo
insert into public.inv_conteo_envios (id, location_id, area, lugar_id, fecha_conteo, empleado_id, dispositivo_id, tipo, estado, enviado_en)
values (gen_random_uuid(), 'p270a', 'barra', pg_temp.k('LV'), '2026-12-14', pg_temp.k('E1'), pg_temp.k('DB'), 'completo', 'vigente', now());
select pg_temp.r('D7 baja de un lugar vacío con conteo sin aprobar: no', pg_temp.baja('DB', 'barra', 'J1', 'LV')->>'error' like 'P0001:%sin aprobar%');
update public.inv_conteo_envios set aprobado_en = now(), aprobado_por = pg_temp.k('OW') where lugar_id = pg_temp.k('LV');
select pg_temp.r('D8 aprobado: ya se da de baja', (pg_temp.baja('DB', 'barra', 'J1', 'LV')->>'accion') = 'baja'
  and exists (select 1 from public.inv_conteo_envios where lugar_id = pg_temp.k('LV')));
select pg_temp.r('D9 un conteo de una fecha ya cerrada no frena', pg_temp.luego(
  (select to_jsonb(set_config('t270.hoy', '2026-12-17', true))),
  '(pg_temp.sacar(''DB'', ''barra'', ''J1'', ''LM'', ''B4'', ''L2'')->>''accion'') = ''mover'''));
select set_config('t270.hoy', '2026-12-14', true);

-- ══ E. La app completa sigue igual ═════════════════════════════════════════════════════════════════════════════════
create temp table _e1 on commit drop as select pg_temp.como_ow('public.inv_lugar_guardar(''p270a'', ''barra'', null, ''Repisa owner 270'', 9)') r;
select pg_temp.r('E1 owner crea con la RPC de siempre (creado_por = su perfil)',
  (select creado_por = pg_temp.k('OW') from public.inv_lugares where id = (select (r#>>'{}')::uuid from _e1 where jsonb_typeof(r) = 'string')),
  (select r::text from _e1));
select pg_temp.r('E2 manager de otro local: rechazado como antes',
  pg_temp.err(pg_temp.como(pg_temp.k('MB'), 'public.inv_lugar_guardar(''p270a'', ''barra'', null, ''X 270'', 9)')) = '42501'
  and pg_temp.err(pg_temp.como(pg_temp.k('MB'), format('public.inv_lugar_productos(%L, %L::uuid[])', pg_temp.k('L3'), '{}'))) = '42501'
  and pg_temp.err(pg_temp.como(pg_temp.k('MB'), format('public.inv_lugar_baja(%L)', pg_temp.k('L3')))) = '42501');
create temp table _e3 on commit drop as select pg_temp.como_ow(format('public.inv_lugar_productos(%L, %s)', pg_temp.k('L3'), pg_temp.ids(array['B2', 'G1']))) r;
select pg_temp.r('E3 owner fija productos con la RPC de siempre (por = su perfil, mismos errores)',
  (select r#>>'{}' from _e3) = '2'
  and pg_temp.cat_prods('L3') = 'B2,G1'
  and (select por = pg_temp.k('OW') from public.inv_producto_lugar where lugar_id = pg_temp.k('L3') and producto_id = pg_temp.k('B2') and activo)
  and pg_temp.como_ow(format('public.inv_lugar_productos(%L, %s)', pg_temp.k('L3'), pg_temp.ids(array['C1'])))->>'error' like '22023:el producto%'
  and pg_temp.como_ow(format('public.inv_lugar_productos(%L, %s)', pg_temp.k('L3'), pg_temp.ids(array['B2', 'B2'])))->>'error' like '22023:%repetido%',
  (select r::text from _e3) || ' ' || pg_temp.cat_prods('L3'));
select pg_temp.r('E4 owner da de baja con productos (la app completa sigue pudiendo)',
  pg_temp.luego(pg_temp.como_ow(format('public.inv_lugar_baja(%L)', pg_temp.k('L3'))),
    '(select baja_por = pg_temp.k(''OW'') from public.inv_lugares where id = pg_temp.k(''L3'')) and not exists (select 1 from public.inv_producto_lugar where lugar_id = pg_temp.k(''L3'') and activo)'));
select pg_temp.r('E5 área desconocida: mismo error que antes', pg_temp.como_ow('public.inv_lugar_guardar(''p270a'', ''bodega'', null, ''X'', 1)')->>'error' like '42501:%'
  or pg_temp.como_ow('public.inv_lugar_guardar(''p270a'', ''bodega'', null, ''X'', 1)')->>'error' like '22023:área desconocida');
select pg_temp.r('E6 bitácora: toda acción del aparato con empleado y aparato, ninguna de la app completa',
  (select count(*) = 13 and bool_and(empleado_id = pg_temp.k('J1') and aparato_id = pg_temp.k('DB')) from public.inv_lugares_bitacora where location_id = 'p270a'),
  (select string_agg(accion, ',' order by en, id) from public.inv_lugares_bitacora where location_id = 'p270a'));

-- ══ M. Mutaciones (cada una se deshace) ════════════════════════════════════════════════════════════════════════════
-- LZ: vacío, con un envío sin aprobar de la fecha abierta (para m8)
insert into public.inv_lugares (location_id, area, nombre, orden, creado_por) values ('p270a', 'barra', 'Zeta 270', 20, pg_temp.k('OW'));
insert into _k270 (k, id) select 'LZ', id from public.inv_lugares where nombre = 'Zeta 270' and location_id = 'p270a';
insert into public.inv_conteo_envios (id, location_id, area, lugar_id, fecha_conteo, empleado_id, dispositivo_id, tipo, estado, enviado_en)
values (gen_random_uuid(), 'p270a', 'barra', pg_temp.k('LZ'), '2026-12-14', pg_temp.k('E1'), pg_temp.k('DB'), 'parcial', 'vigente', now());
select pg_temp.r('E7 LZ: baja frenada por el conteo sin aprobar', pg_temp.baja('DB', 'barra', 'J1', 'LZ')->>'error' like 'P0001:%sin aprobar%');
create temp table _m270 (mut text, cae boolean) on commit drop;
create function pg_temp.mutar(p_nombre text, p_fn text, p_de text, p_a text, p_chequeo text) returns void language plpgsql as $f$
declare v_def text; v_ok boolean;
begin
  begin
    select pg_get_functiondef(p_fn::regprocedure) into v_def;
    if position(p_de in v_def) = 0 then raise exception 'ancla no encontrada'; end if;
    execute replace(v_def, p_de, p_a);
    execute 'select (' || p_chequeo || ')' into v_ok;
    raise exception '%', case when v_ok then 'MUT:se_cumple' else 'MUT:cae' end;
  exception when others then
    insert into _m270 values (p_nombre || case when sqlerrm like 'MUT:%' then '' else ' (' || left(sqlerrm, 80) || ')' end,
                              case sqlerrm when 'MUT:cae' then true when 'MUT:se_cumple' then false end);
  end;
end $f$;
select pg_temp.mutar('m1 sin mirar la marca de jefe', 'public._inv_lugares_aparato(text,text,uuid)',
  'and j.employee_id = p_empleado and e.is_active', 'and e.is_active', $$pg_temp.err(pg_temp.leer('DB', 'barra', 'E1')) = '42501'$$);
select pg_temp.mutar('m2 jefe de cualquier área', 'public._inv_lugares_aparato(text,text,uuid)',
  'and j.area = p_area', '', $$pg_temp.err(pg_temp.leer('DD', 'cocina', 'J1')) = '42501'$$);
select pg_temp.mutar('m3 aparato en cualquier área', 'public._inv_lugares_aparato(text,text,uuid)',
  'if p_area is null or not (p_area = any (d.areas)) then', 'if p_area is null then', $$pg_temp.err(pg_temp.leer('DB', 'cocina', 'J2')) = '42501'$$);
select pg_temp.mutar('m4 lugar de cualquier local', 'public._inv_lugares_del_aparato(inv_dispositivos,text,uuid)',
  'or v.location_id <> d.location_id', '', $$pg_temp.err(pg_temp.guardar('DD', 'barra', 'J1', 'LB', 'Mío')) = '42501'$$);
select pg_temp.mutar('m5 lugar de cualquier área', 'public._inv_lugares_del_aparato(inv_dispositivos,text,uuid)',
  'or v.area <> p_area', '', $$pg_temp.err(pg_temp.guardar('DD', 'barra', 'J1', 'LC', 'Mío')) = '42501'$$);
select pg_temp.mutar('m6 reordenar no cambia el orden (conteo)', 'public._inv_lugar_productos_hacer(uuid,uuid[],uuid)',
  'or orden <> array_position(p_productos, producto_id)', 'or false',
  $$pg_temp.luego(pg_temp.ordp('DB', 'barra', 'J1', 'L2', array['B5', 'B1', 'B4']), 'pg_temp.cat_prods(''L2'') = ''B5,B1,B4''')$$);
select pg_temp.mutar('m7 baja con productos', 'public.inv_aparato_lugar_baja(text,text,uuid,uuid)',
  'if v_n > 0 then', 'if false then', $$pg_temp.baja('DB', 'barra', 'J1', 'L2')->>'error' like 'P0001:%'$$);
select pg_temp.mutar('m8 baja con conteo sin aprobar', 'public.inv_aparato_lugar_baja(text,text,uuid,uuid)',
  'if public._inv_lugar_envio_abierto(v.id) is not null then', 'if false then',
  $$pg_temp.baja('DB', 'barra', 'J1', 'LZ')->>'error' like 'P0001:%sin aprobar%'$$);
select pg_temp.mutar('m9 se saca lo ya contado', 'public.inv_aparato_lugar_sacar(text,text,uuid,uuid,uuid,uuid)',
  'and l.producto_id = p_producto) then', 'and false) then', $$pg_temp.sacar('DB', 'barra', 'J1', 'LM', 'B6')->>'error' like 'P0001:%'$$);
select pg_temp.mutar('m10 el conteo abierto ignora la fecha', 'public._inv_lugar_envio_abierto(uuid)',
  'and public._inv_hoy_cr() <= e.fecha_conteo + 1', 'and false', $$pg_temp.sacar('DB', 'barra', 'J1', 'LM', 'B6')->>'error' like 'P0001:%'$$);
select pg_temp.mutar('m11 ordenar sin exigir los mismos productos', 'public.inv_aparato_lugar_ordenar(text,text,uuid,uuid,uuid[])',
  'or not (p_productos @> v_actual and v_actual @> p_productos) then', 'then',
  $$pg_temp.ordp('DB', 'barra', 'J1', 'L2', array['B1'])->>'error' like 'P0001:%'$$);
select pg_temp.mutar('m12 ordenar lugares sin exigir la lista entera', 'public.inv_aparato_lugares_ordenar(text,text,uuid,uuid[])',
  'or not (p_lugares @> v_actual and v_actual @> p_lugares) then', 'then',
  $$pg_temp.ordl('DB', 'barra', 'J1', array['L2'])->>'error' like 'P0001:%'$$);
select pg_temp.mutar('m13 crear sin bitácora', 'public.inv_aparato_lugar_guardar(text,text,uuid,uuid,text)',
  'jsonb_build_object(''nombre'', v_nombre, ''orden'', v_orden), p_empleado, d.id);',
  'jsonb_build_object(''nombre'', v_nombre, ''orden'', v_orden), p_empleado, d.id); delete from public.inv_lugares_bitacora where lugar_id = v_id and accion = ''crear'';',
  $$pg_temp.luego(pg_temp.guardar('DB', 'barra', 'J1', null, 'Otro 270'), 'pg_temp.bit(''crear'') = 2')$$);
select pg_temp.mutar('m14 la app completa sin permiso', 'public.inv_lugar_guardar(text,text,uuid,text,integer)',
  'if not public._inv_puede_configurar(p_local, p_area) then', 'if false then',
  $$pg_temp.err(pg_temp.como(pg_temp.k('MB'), 'public.inv_lugar_guardar(''p270a'', ''barra'', null, ''X 270'', 9)')) = '42501'$$);
select pg_temp.mutar('m15 mover sin sumar al destino', 'public.inv_aparato_lugar_sacar(text,text,uuid,uuid,uuid,uuid)',
  'perform public._inv_lugar_productos_hacer(w.id, v_dest || p_producto, v_por);', 'null;',
  $$pg_temp.luego(pg_temp.sacar('DB', 'barra', 'J1', 'L2', 'B5', 'LM'), 'pg_temp.cat_prods(''LM'') like ''%B5%''')$$);

-- ══ P2: dato de staging (cada local y área real con un jefe y un aparato de prueba) y volumen sintético ═══════════
do $$
declare t0 timestamptz; v jsonb; x record; v_res text := ''; v_max numeric := 0; v_ms numeric; c text; v_emp uuid;
begin
  for x in select distinct lg.location_id l, lg.area a from public.inv_lugares lg
            where lg.baja_en is null and lg.location_id not like 'p270%' loop
    select j.employee_id into v_emp from public.inv_jefes_area j join public.employees e on e.id = j.employee_id and e.is_active
     where j.vigente and j.location_id = x.l and j.area = x.a order by j.marcado_en desc limit 1;
    if v_emp is null then
      select e.id into v_emp from public._inv_conteo_empleados(x.l) e order by e.id limit 1;
      continue when v_emp is null;
      insert into public.inv_jefes_area (employee_id, location_id, area, marcado_por) values (v_emp, x.l, x.a, pg_temp.k('OW'));
    end if;
    c := md5(x.l || x.a) || md5(x.a || x.l);
    insert into public.inv_dispositivos (location_id, nombre, areas, huella, habilitado_por, ultimo_uso)
    values (x.l, 'P2 270 ' || x.a, array[x.a], encode(sha256(convert_to(c, 'UTF8')), 'hex'), pg_temp.k('OW'), now());
    t0 := clock_timestamp();
    v := pg_temp.como(null, format('public.inv_aparato_lugares(%L, %L, %L)', c, x.a, v_emp));
    v_ms := round(extract(epoch from clock_timestamp() - t0) * 1000); v_max := greatest(v_max, v_ms);
    v_res := v_res || format('%s/%s: %s lugares, %s productos · %s ms; ', x.l, x.a, jsonb_array_length(coalesce(v->'lugares', '[]')),
                             (select count(*) from jsonb_array_elements(coalesce(v->'lugares', '[]')) l, jsonb_array_elements(l->'productos') p), v_ms);
  end loop;
  perform set_config('t270.p2', v_res, true);
  perform set_config('t270.p2max', v_max::text, true);
end $$;
-- sintético en B: 40 lugares × 60 productos (2400 asignaciones), con un envío abierto de 60 líneas en cada lugar
insert into public.inv_lugares (location_id, area, nombre, orden, creado_por)
select 'p270b', 'barra', 'P2 lugar ' || i, 10 + i, pg_temp.k('OW') from generate_series(1, 40) i;
insert into public.inv_productos (location_id, nombre, unidad, area, categoria, cuenta_pl, creado_por, creado_rol)
select 'p270b', 'P2 producto ' || i, 'ud', 'barra', 'alimentos',
       (select x.id from public.pl_cuentas x where x.tipo = 'costo_ventas' and x.activo order by x.orden limit 1), pg_temp.k('OW'), 'owner'
  from generate_series(1, 2400) i;
insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, por)
select 'p270b', lg.id, p.id, ((p.n - 1) % 60) + 1, pg_temp.k('OW')
  from (select id, row_number() over (order by nombre, id) n from public.inv_productos where nombre like 'P2 producto %' and location_id = 'p270b') p
  join public.inv_lugares lg on lg.location_id = 'p270b' and lg.nombre = 'P2 lugar ' || (((p.n - 1) / 60) + 1);
insert into public.inv_conteo_envios (id, location_id, area, lugar_id, fecha_conteo, empleado_id, dispositivo_id, tipo, estado, enviado_en)
select gen_random_uuid(), 'p270b', 'barra', id, '2026-12-14', pg_temp.k('JB'), pg_temp.k('DX'), 'parcial', 'vigente', now() from public.inv_lugares where nombre like 'P2 lugar %';
insert into public.inv_conteo_lineas (envio_id, producto_id, cantidad, gramos_confirmado, fuera_banda, fuera_confirmado)
select e.id, pl.producto_id, 1, false, false, false from public.inv_conteo_envios e join public.inv_producto_lugar pl on pl.lugar_id = e.lugar_id and pl.activo
 where e.location_id = 'p270b' and e.lugar_id in (select id from public.inv_lugares where nombre like 'P2 lugar %');
do $$
declare t0 timestamptz; v jsonb; t1 numeric; t2 numeric; t3 numeric; v_l uuid; v_p uuid[];
begin
  t0 := clock_timestamp();
  v := pg_temp.leer('DX', 'barra', 'JB');
  t1 := round(extract(epoch from clock_timestamp() - t0) * 1000);
  select id into v_l from public.inv_lugares where nombre = 'P2 lugar 7' and location_id = 'p270b';
  select array_agg(x order by o desc) into v_p from unnest(public._inv_lugar_productos_ids(v_l)) with ordinality u(x, o);
  t0 := clock_timestamp();
  v := pg_temp.como(null, format('public.inv_aparato_lugar_ordenar(%L, %L, %L, %L, %L::uuid[])', pg_temp.cred('DX'), 'barra', pg_temp.k('JB'), v_l, v_p));
  t2 := round(extract(epoch from clock_timestamp() - t0) * 1000);
  t0 := clock_timestamp();
  v := pg_temp.como(null, format('public.inv_aparato_lugares_ordenar(%L, %L, %L, %L::uuid[])', pg_temp.cred('DX'), 'barra', pg_temp.k('JB'),
         (select array_agg(id order by orden desc) from public.inv_lugares where location_id = 'p270b' and baja_en is null)));
  t3 := round(extract(epoch from clock_timestamp() - t0) * 1000);
  perform set_config('t270.p2', current_setting('t270.p2', true) || format('sintético (41 lugares, 2400 productos, 2400 líneas abiertas): leer %s ms (%s lugares), ordenar 60 productos %s ms, ordenar 41 lugares %s ms',
    t1, jsonb_array_length(pg_temp.leer('DX', 'barra', 'JB')->'lugares'), t2, t3), true);
  perform set_config('t270.p2max', greatest(current_setting('t270.p2max', true)::numeric, t1, t2, t3)::text, true);
end $$;
select pg_temp.r('P2 cada llamada < 1500 ms', current_setting('t270.p2max', true)::numeric < 1500, current_setting('t270.p2max', true) || ' ms');

-- ══ R. Vuelta atrás ════════════════════════════════════════════════════════════════════════════════════════════════
-- @@270R@@   (aquí va el cuerpo del rollback sin begin/commit)
select pg_temp.r('R1 rollback: nada de la 270 queda', to_regclass('public.inv_lugares_bitacora') is null
  and not exists (select 1 from pg_proc where proname like any (array['inv_aparato_lugar%', '_inv_lugar%hacer', '_inv_lugares_%', '_inv_lugar_envio_abierto', '_inv_lugar_productos_ids'])));
select pg_temp.r('R2 rollback: las tres RPC vuelven al md5 de antes (30daf573, 6d372447, c8a16288)',
  (select bool_and(md5(pg_get_functiondef(to_regprocedure(f))) = h) from _md5antes)
  and (select bool_and(h in ('30daf573f26c8502b2faa1d32fc38961', '6d372447f9506455f82a837b9b616e3d', 'c8a162888470e620d4af8a4741414b23')) from _md5antes),
  (select string_agg(f || '=' || md5(pg_get_functiondef(to_regprocedure(f))), ' ') from _md5antes));
select pg_temp.r('R3 después del rollback la app completa sigue andando', (pg_temp.como_ow(format('public.inv_lugar_productos(%L, %s)', pg_temp.k('L2'), pg_temp.ids(array['B1'])))#>>'{}') = '1');

do $fin$
declare v_ok int; v_esp int; v_mal text; v_mut text; v_mut_mal int;
begin
  select count(*) filter (where ok), count(*), string_agg(caso || coalesce(' [' || detalle || ']', ''), ' | ') filter (where not ok)
    into v_ok, v_esp, v_mal from _r270;
  select string_agg(mut || '=' || case when cae is null then 'ERROR' when cae then 'muerde' else 'NO muerde' end, ', '), count(*) filter (where cae is not true)
    into v_mut, v_mut_mal from _m270;
  if v_ok < v_esp or v_esp <> 57 or v_mut_mal > 0 then
    raise exception '270-FALLAN: pasaron % de % (esperados 57) · fallan: % · mutaciones: % · P2: %', v_ok, v_esp, v_mal, v_mut, current_setting('t270.p2', true);
  end if;
  raise exception '270-OK: pasaron % de % · mutaciones: % · P2: % · rollback ok', v_ok, v_esp, v_mut, current_setting('t270.p2', true);
end
$fin$;
