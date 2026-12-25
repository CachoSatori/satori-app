-- 269_pruebas · Conteo: «Encuesta de ubicación» (propuestas de dónde va cada producto sin lugar).
-- STAGING (con la 244, 247, 251, 254 y 265 aplicadas) en UNA transacción descartada: aplica la 269, corre los casos,
-- cada MUTACIÓN (función rota a propósito con pg_get_functiondef + replace, en una subtransacción que se deshace), mide
-- P2 (dato de staging + volumen sintético), aplica el rollback y termina en un error que descarta todo. Nunca prod.
-- Se arma con scripts/sql/269_pruebas.py y se corre con el conector. Resultado: «269-OK …» o «269-FALLAN …».
--
-- MARCADORES: «-- @@269@@» → cuerpo de la 269 sin begin/commit; «-- @@269R@@» → cuerpo del rollback sin begin/commit.
--
-- Todo ficticio. Locales p269a y p269b. OW owner (el primero activo) · MA manager de A · MB manager de B · CO contador.
-- Aparatos (credencial conocida): DB de A Barra · DC de A Cocina · DR de A revocado · DX y DY de B Barra.
-- Empleados: E1 y E2 de A, EZ de B. Productos de A: B1, B2 (barra), C1, C2 (cocina), S1 (sushi), G1 (general),
-- U1 (barra, se ubica a mitad), BF (barra, marcado «no va en barra» en la 251), BX (barra, inactivo); BB y BP de B.
-- Preguntan presentación (inv_encuesta_presentacion): G1 de A y BP de B, con tres opciones ficticias.
-- Compras (inv_movimientos): todos los de A con una compra vigente hace 10 días, salvo BV (hace 120), BR (reciente pero
-- «reemplazado») y BN (solo una NC reciente). Ventana (inv_encuesta_config): A 90 días; B sin ventana (null).
-- Lugares de A: L1, L2 (barra), LC (cocina). B2 ya está en L1. LB en B.
begin;
-- @@269@@   (aquí va el cuerpo de la 269 sin begin/commit)
create temp table _r269 (n serial, caso text, ok boolean, detalle text) on commit drop;
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r269 (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det) $f$;
create temp table _k269 (k text primary key, id uuid) on commit drop;
grant select on _k269 to anon, authenticated;
create function pg_temp.k(p_k text) returns uuid language sql stable as $f$ select id from _k269 where k = p_k $f$;
insert into _k269 (k, id) values
  ('OW', (select p.id from public.profiles p where p.is_active and p.role::text = 'owner' order by p.id limit 1)),
  ('MA', '00000000-0000-4000-8269-0000000000a1'), ('MB', '00000000-0000-4000-8269-0000000000b1'),
  ('CO', '00000000-0000-4000-8269-0000000000c0'),
  ('E1', '00000000-0000-4000-8269-0000000000e1'), ('E2', '00000000-0000-4000-8269-0000000000e2'),
  ('EZ', '00000000-0000-4000-8269-0000000000ef');

insert into public.locations (id, name) values ('p269a', 'Local Ficticio A'), ('p269b', 'Local Ficticio B') on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data)
select id, json_build_object('full_name', 'Ficticio ' || k)::jsonb from _k269 where k in ('MA', 'MB', 'CO');
update public.profiles p set role = x.rol::public.user_role, is_active = true
  from (values ('MA', 'manager'), ('MB', 'manager'), ('CO', 'contador')) x(k, rol) where p.id = pg_temp.k(x.k);
delete from public.profile_locations where profile_id in (pg_temp.k('MA'), pg_temp.k('MB'), pg_temp.k('CO'));
insert into public.profile_locations (profile_id, location_id, principal) values
  (pg_temp.k('MA'), 'p269a', true), (pg_temp.k('MB'), 'p269b', true), (pg_temp.k('CO'), 'p269a', true);
insert into public.employees (id, full_name, role, is_active, location_id) values
  (pg_temp.k('E1'), 'Ana Ficticia', 'barman', true, 'p269a'), (pg_temp.k('E2'), 'Caro Ficticia', 'barman', true, 'p269a'),
  (pg_temp.k('EZ'), 'Beto Ficticio', 'barman', true, 'p269b');

insert into public.inv_productos (location_id, nombre, unidad, area, categoria, cuenta_pl, creado_por, creado_rol, activo)
select l, n, u, a, 'alimentos', (select x.id from public.pl_cuentas x where x.tipo = 'costo_ventas' and x.activo order by x.orden limit 1),
       pg_temp.k('OW'), 'owner', act
  from (values ('p269a', 'Ficticio 269 B1', 'botella', 'barra', true), ('p269a', 'Ficticio 269 B2', 'botella', 'barra', true),
               ('p269a', 'Ficticio 269 C1', 'ud', 'cocina', true), ('p269a', 'Ficticio 269 C2', 'ud', 'cocina', true),
               ('p269a', 'Ficticio 269 S1', 'ud', 'sushi', true), ('p269a', 'Ficticio 269 G1', 'ud', 'general', true),
               ('p269a', 'Ficticio 269 U1', 'ud', 'barra', true), ('p269a', 'Ficticio 269 BF', 'ud', 'barra', true),
               ('p269a', 'Ficticio 269 BX', 'ud', 'barra', false), ('p269b', 'Ficticio 269 BB', 'ud', 'barra', true),
               ('p269b', 'Ficticio 269 BP', 'ud', 'barra', true),
               ('p269a', 'Ficticio 269 BV', 'ud', 'barra', true), ('p269a', 'Ficticio 269 BR', 'ud', 'barra', true),
               ('p269a', 'Ficticio 269 BN', 'ud', 'barra', true)) v(l, n, u, a, act);
insert into _k269 (k, id) select right(nombre, 2), id from public.inv_productos where nombre like 'Ficticio 269 __';
insert into public.inv_lugares (location_id, area, nombre, orden, creado_por) values
  ('p269a', 'barra', 'Estante 269', 1, pg_temp.k('OW')), ('p269a', 'barra', 'Heladera 269', 2, pg_temp.k('OW')),
  ('p269a', 'cocina', 'Cámara 269', 1, pg_temp.k('OW')), ('p269b', 'barra', 'Estante B 269', 1, pg_temp.k('OW'));
insert into _k269 (k, id) select case nombre when 'Estante 269' then 'L1' when 'Heladera 269' then 'L2' when 'Cámara 269' then 'LC' else 'LB' end, id
  from public.inv_lugares where nombre like '% 269' and location_id like 'p269%';
insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, por) values
  ('p269a', pg_temp.k('L1'), pg_temp.k('B2'), 1, pg_temp.k('OW'));
insert into public.inv_ubicar_propuestas (location_id, area, producto_id, fuente, estado, creado_por, resuelto_por, resuelto_en)
values ('p269a', 'barra', pg_temp.k('BF'), 'fuera_area', 'descartada', pg_temp.k('OW'), pg_temp.k('OW'), now());
create function pg_temp.mov(prod text, dias integer, est text default 'vigente', tipo text default 'compra') returns void language sql as $f$
  insert into public.inv_movimientos (location_id, tipo, producto_id, cantidad, costo_unitario, moneda, tipo_cambio, fecha, proveedor,
                                      origen, origen_linea, idem_key, factor_usado, cantidad_original, estado)
  select p.location_id, tipo, p.id, case when tipo = 'compra' then 1 else -1 end, 1000, 'CRC', 1,
         (now() at time zone 'America/Costa_Rica')::date - dias, 'ficticio-269', 'foto', 'p269-' || gen_random_uuid(),
         'p269-' || gen_random_uuid(), 1, 1, est
    from public.inv_productos p where p.id = pg_temp.k(prod) $f$;
select pg_temp.mov(x, 10) from unnest(array['B1', 'B2', 'C1', 'C2', 'S1', 'G1', 'U1', 'BF', 'BX', 'BB', 'BP']) x;
select pg_temp.mov('BV', 120), pg_temp.mov('BR', 5, 'reemplazado'), pg_temp.mov('BN', 5, 'vigente', 'nc');
insert into public.inv_encuesta_config (location_id, dias_compra) values ('p269a', 90), ('p269b', null);
insert into public.inv_encuesta_presentacion (location_id, producto_id, opciones, creado_por)
values ('p269a', pg_temp.k('G1'), array['Paquete 5 kg', 'Pieza 10 kg', 'Suelto, por kg'], pg_temp.k('OW')),
       ('p269b', pg_temp.k('BP'), array['Paquete 5 kg', 'Pieza 10 kg', 'Suelto, por kg'], pg_temp.k('OW'));
insert into public.inv_dispositivos (location_id, nombre, areas, huella, habilitado_por, habilitado_en, vence_en, revocado_en, ultimo_uso)
select l, n, a, encode(sha256(convert_to(c, 'UTF8')), 'hex'), pg_temp.k('OW'), now(), now() + interval '180 days', rv, now()
  from (values ('p269a', 'Tablet 269 DB', array['barra'], repeat('6', 40), null::timestamptz),
               ('p269a', 'Tablet 269 DC', array['cocina'], repeat('7', 40), null),
               ('p269a', 'Tablet 269 DR', array['barra'], repeat('8', 40), now()),
               ('p269b', 'Tablet 269 DX', array['barra'], repeat('9', 40), null),
               ('p269b', 'Tablet 269 DY', array['barra'], repeat('5', 40), null)) v(l, n, a, c, rv);
insert into _k269 (k, id) select right(nombre, 2), id from public.inv_dispositivos where nombre like 'Tablet 269 %';
create function pg_temp.cred(p_k text) returns text language sql immutable as $f$
  select repeat(case p_k when 'DB' then '6' when 'DC' then '7' when 'DR' then '8' when 'DY' then '5' else '9' end, 40) $f$;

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
-- (16-dic, menor de #554) corre UNA sentencia (lectura o escritura) con ese rol y devuelve su sqlstate ('00000' = pasó).
-- Lo que haya escrito se deshace siempre (subtransacción).
create function pg_temp.estado_como(p_uid uuid, p_sql text) returns text language plpgsql as $f$
declare v text := '00000';
begin
  begin
    perform set_config('request.jwt.claims', case when p_uid is null then json_build_object('role', 'anon')
                                                  else json_build_object('sub', p_uid, 'role', 'authenticated') end::text, true);
    if p_uid is null then set local role anon; else set local role authenticated; end if;
    execute p_sql;
    raise exception using errcode = 'XX269';
  exception when others then
    if sqlstate <> 'XX269' then v := sqlstate; end if;
  end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return v;
end $f$;
-- lista de la encuesta (anon con la credencial del aparato)
create function pg_temp.enc(ap text, area text) returns jsonb language sql as $f$
  select pg_temp.como(null, format('public.inv_encuesta_ubicacion(%L, %L)', pg_temp.cred(ap), area)) $f$;
create function pg_temp.ids(p jsonb) returns text language sql as $f$
  select coalesce(string_agg(k.k, ',' order by k.k), '') from jsonb_array_elements(p->'productos') e join _k269 k on k.id = (e->>'id')::uuid $f$;
create function pg_temp.resp(ap text, area text, prod text, emp text, elegida text, lugares text[], no_usa boolean default false,
                             no_se boolean default false, pres text default null, otra boolean default false) returns jsonb language sql as $f$
  select pg_temp.como(null, format('public.inv_encuesta_responder(%L, %L, %L, %L, %L, %L::uuid[], %L, %L, %L, %L)', pg_temp.cred(ap), area,
         pg_temp.k(prod), pg_temp.k(emp), elegida,
         (select coalesce(array_agg(pg_temp.k(x)), '{}') from unnest(lugares) x), no_usa, no_se, pres, otra)) $f$;
-- evalúa p_sql DESPUÉS de p_antes (un AND con subconsultas puede leer antes de que corra la llamada)
create function pg_temp.luego(p_antes jsonb, p_sql text) returns boolean language plpgsql as $f$
declare v boolean;
begin
  execute 'select (' || p_sql || ')' into v;
  return v;
end $f$;
create function pg_temp.enviar(ap text, area text, emp text) returns jsonb language sql as $f$
  select pg_temp.como(null, format('public.inv_encuesta_enviar(%L, %L, %L)', pg_temp.cred(ap), area, pg_temp.k(emp))) $f$;
create function pg_temp.prop(quien text, loc text default 'p269a', est text default 'pendiente') returns jsonb language sql as $f$
  select pg_temp.como(pg_temp.k(quien), format('public.inv_encuesta_propuestas(%L, %L)', loc, est)) $f$;
-- marcas de conflicto de un producto en la lista de la gerencia (unión de todas sus filas)
create function pg_temp.marcas(prod text) returns text language sql as $f$
  select coalesce(string_agg(distinct c, ',' order by c), '') from jsonb_array_elements(pg_temp.prop('OW')) e,
         jsonb_array_elements_text(e->'conflictos') c where (e->>'producto_id')::uuid = pg_temp.k(prod) $f$;
create function pg_temp.pl_a() returns bigint language sql as $f$
  select count(*) from public.inv_producto_lugar where location_id = 'p269a' $f$;
create function pg_temp.up_a() returns bigint language sql as $f$
  select count(*) from public.inv_ubicar_propuestas where location_id = 'p269a' $f$;
create temp table _antes269 on commit drop as select pg_temp.pl_a() pl, pg_temp.up_a() up;

-- ── lista ──────────────────────────────────────────────────────────────────────────────────────────────────────────
select pg_temp.r('C01 barra: sin lugar, activos, del área y general (sin B2 ubicado, BX inactivo ni BF «no va en barra»)',
  pg_temp.ids(pg_temp.enc('DB', 'barra')) = 'B1,G1,U1', pg_temp.ids(pg_temp.enc('DB', 'barra')));
select pg_temp.r('C02 cocina: cocina, sushi y general', pg_temp.ids(pg_temp.enc('DC', 'cocina')) = 'C1,C2,G1,S1', pg_temp.ids(pg_temp.enc('DC', 'cocina')));
select pg_temp.r('C03 lugares de Barra y Cocina del local (no los de B)', (select count(*) from jsonb_array_elements(pg_temp.enc('DB', 'barra')->'lugares')) = 3
  and not (pg_temp.enc('DB', 'barra')->'lugares') @> jsonb_build_array(jsonb_build_object('id', pg_temp.k('LB'))));
select pg_temp.r('C04 personal del local (sin el de B)', (pg_temp.enc('DB', 'barra')->'empleados') @> jsonb_build_array(jsonb_build_object('id', pg_temp.k('E1')))
  and not (pg_temp.enc('DB', 'barra')->'empleados') @> jsonb_build_array(jsonb_build_object('id', pg_temp.k('EZ'))));
select pg_temp.r('C05 lista blanca: solo id, nombre, unidad y contenido (nada de costo, proveedor ni stock)',
  not exists (select 1 from jsonb_array_elements(pg_temp.enc('DB', 'barra')->'productos') e, jsonb_object_keys(e) k
               where k not in ('id', 'nombre', 'unidad', 'contenido', 'unidad_base', 'presentaciones')));
select pg_temp.r('C06 el aparato de B no ve productos de A', pg_temp.ids(pg_temp.enc('DX', 'barra')) = 'BB,BP');

-- ── RLS y credencial ───────────────────────────────────────────────────────────────────────────────────────────────
select pg_temp.r('C07 anon sin credencial: 42501', pg_temp.err(pg_temp.como(null, $$public.inv_encuesta_ubicacion('corta', 'barra')$$)) = '42501');
select pg_temp.r('C08 aparato revocado: 42501', pg_temp.err(pg_temp.enc('DR', 'barra')) = '42501');
select pg_temp.r('C09 aparato de Barra pidiendo Cocina: 42501', pg_temp.err(pg_temp.enc('DB', 'cocina')) = '42501');
select pg_temp.r('C10 aparato de Barra no responde ni envía Cocina', pg_temp.err(pg_temp.resp('DB', 'cocina', 'C1', 'E1', 'cocina', array['LC'])) = '42501'
  and pg_temp.err(pg_temp.enviar('DB', 'cocina', 'E1')) = '42501');
select pg_temp.r('C11 anon no lee la tabla', pg_temp.err(pg_temp.como(null, 'select count(*) from public.inv_ubicacion_propuestas')) = '42501');
select pg_temp.r('C12 authenticated (manager) no lee ni escribe la tabla directo',
  pg_temp.err(pg_temp.como(pg_temp.k('MA'), 'select count(*) from public.inv_ubicacion_propuestas')) = '42501'
  and pg_temp.como(pg_temp.k('MA'), format($q$(with x as (insert into public.inv_ubicacion_propuestas (location_id, encuesta_area, producto_id, no_se, empleado_id, aparato_id) values ('p269a', 'barra', %L, true, %L, %L) returning 1) select count(*) from x)$q$, pg_temp.k('B1'), pg_temp.k('E1'), pg_temp.k('DB'))) ? 'error');
select pg_temp.r('C13 anon no llama la lista de la gerencia', pg_temp.err(pg_temp.como(null, $$public.inv_encuesta_propuestas('p269a', 'pendiente')$$)) = '42501');

-- ── responder, corregir y retomar ──────────────────────────────────────────────────────────────────────────────────
select pg_temp.r('C14 responder B1 → Barra, Estante', (pg_temp.resp('DB', 'barra', 'B1', 'E1', 'barra', array['L1'])->>'ok')::boolean);
select pg_temp.r('C15 corregir («Volver»): B1 → Heladera y Estante, sigue siendo UN borrador',
  pg_temp.luego(pg_temp.resp('DB', 'barra', 'B1', 'E1', 'barra', array['L2', 'L1', 'L2']),
    $$(select count(*) from public.inv_ubicacion_propuestas where producto_id = pg_temp.k('B1')) = 1
      and (select cardinality(lugares) from public.inv_ubicacion_propuestas where producto_id = pg_temp.k('B1')) = 2$$));
select pg_temp.r('C16 retomar a mitad: la lista vuelve con el borrador de B1 (área y lugares) y siguen los demás',
  (select (b->>'area') = 'barra' and (b->'lugares') @> to_jsonb(array[pg_temp.k('L1'), pg_temp.k('L2')])
     from jsonb_array_elements(pg_temp.enc('DB', 'barra')->'borrador') b where (b->>'producto_id')::uuid = pg_temp.k('B1'))
  and jsonb_array_length(pg_temp.enc('DB', 'barra')->'borrador') = 1 and pg_temp.ids(pg_temp.enc('DB', 'barra')) = 'B1,G1,U1');
select pg_temp.r('C17 el borrador de un aparato no sale en otro', jsonb_array_length(pg_temp.enc('DC', 'cocina')->'borrador') = 0);
select pg_temp.r('C18 dos respuestas a la vez: 22023', pg_temp.err(pg_temp.resp('DB', 'barra', 'G1', 'E1', 'barra', array['L1'], false, true)) = '22023');
select pg_temp.r('C19 lugar de otra área: 22023', pg_temp.err(pg_temp.resp('DB', 'barra', 'G1', 'E1', 'barra', array['LC'])) = '22023');
select pg_temp.r('C20 lugar de otro local: 22023', pg_temp.err(pg_temp.resp('DB', 'barra', 'G1', 'E1', 'barra', array['LB'])) = '22023');
select pg_temp.r('C21 área sin lugares: 22023', pg_temp.err(pg_temp.resp('DB', 'barra', 'G1', 'E1', 'barra', array[]::text[])) = '22023');
select pg_temp.r('C22 empleado de otro local: 22023', pg_temp.err(pg_temp.resp('DB', 'barra', 'G1', 'EZ', null, array[]::text[], false, true)) = '22023');
select pg_temp.r('C23 «No sé» con lugares: 22023', pg_temp.err(pg_temp.resp('DB', 'barra', 'G1', 'E1', null, array['L1'], false, true)) = '22023');
select pg_temp.r('C24 producto de otro local: ya_no_esta, sin guardar', (pg_temp.resp('DB', 'barra', 'BB', 'E1', null, array[]::text[], true)->>'ya_no_esta')::boolean
  and not exists (select 1 from public.inv_ubicacion_propuestas where producto_id = pg_temp.k('BB')));

-- ── ventana de compras (decisión del dueño: compra vigente en los últimos N días, configurable) ──────────────────────
select pg_temp.r('C51 sin compra vigente en 90 días no aparece (vieja, reemplazada, solo NC)',
  pg_temp.ids(pg_temp.enc('DB', 'barra')) not similar to '%(BV|BR|BN)%' and pg_temp.ids(pg_temp.enc('DB', 'barra')) = 'B1,G1,U1');
update public.inv_encuesta_config set dias_compra = 150 where location_id = 'p269a';
select pg_temp.r('C52 la ventana se cambia con la fila (150 días: aparece la de hace 120)', pg_temp.ids(pg_temp.enc('DB', 'barra')) = 'B1,BV,G1,U1',
  pg_temp.ids(pg_temp.enc('DB', 'barra')));
update public.inv_encuesta_config set dias_compra = null where location_id = 'p269a';
select pg_temp.r('C53 sin ventana (null): todos los sin lugar', pg_temp.ids(pg_temp.enc('DB', 'barra')) = 'B1,BN,BR,BV,G1,U1', pg_temp.ids(pg_temp.enc('DB', 'barra')));
update public.inv_encuesta_config set dias_compra = 90 where location_id = 'p269a';
delete from public.inv_encuesta_config where location_id = 'p269b';
select pg_temp.r('C54 local sin fila de configuración: la encuesta no muestra nada', pg_temp.ids(pg_temp.enc('DX', 'barra')) = '');
insert into public.inv_encuesta_config (location_id, dias_compra) values ('p269b', null);

-- ── «¿En qué presentación lo guardan?» (configurable por fila) ────────────────────────────────────────────────────
select pg_temp.r('C43 la lista trae las opciones solo del configurado (G1), no de B1',
  (select e->'presentaciones' = '["Paquete 5 kg", "Pieza 10 kg", "Suelto, por kg"]'::jsonb from jsonb_array_elements(pg_temp.enc('DB', 'barra')->'productos') e where (e->>'id')::uuid = pg_temp.k('G1'))
  and (select jsonb_typeof(e->'presentaciones') = 'null' from jsonb_array_elements(pg_temp.enc('DB', 'barra')->'productos') e where (e->>'id')::uuid = pg_temp.k('B1')));
select pg_temp.r('C44 configurado con lugar y sin presentación: 22023', pg_temp.err(pg_temp.resp('DB', 'barra', 'G1', 'E1', 'barra', array['L1'])) = '22023');
select pg_temp.r('C45 opción que no está en la lista: 22023', pg_temp.err(pg_temp.resp('DB', 'barra', 'G1', 'E1', 'barra', array['L1'], false, false, 'Caja 2 kg')) = '22023');
select pg_temp.r('C46 producto sin configurar con presentación: 22023', pg_temp.err(pg_temp.resp('DB', 'barra', 'B1', 'E1', 'barra', array['L1'], false, false, 'Pieza 10 kg')) = '22023');
select pg_temp.r('C47 «Otra: ___» con texto libre se guarda y no toca el catálogo', pg_temp.luego(
  pg_temp.resp('DB', 'barra', 'G1', 'E1', 'barra', array['L1'], false, false, '  Bolsa ficticia 3 kg ', true),
  $$(select presentacion = 'Bolsa ficticia 3 kg' and presentacion_otra from public.inv_ubicacion_propuestas where producto_id = pg_temp.k('G1') and aparato_id = pg_temp.k('DB'))
    and (select p.nombre = 'Ficticio 269 G1' and p.unidad = 'ud' and p.contenido_base is null from public.inv_productos p where p.id = pg_temp.k('G1'))$$));
select pg_temp.r('C48 «No sé» en un configurado no lleva presentación', pg_temp.err(pg_temp.resp('DB', 'barra', 'G1', 'E1', null, array[]::text[], false, true, 'Pieza 10 kg')) = '22023');
-- C49 (16-dic, menor de #554): las DOS tablas de configuración (presentación y ventana de días), lectura y escritura,
-- con anon (el aparato), un manager del local y el owner: todo 42501 (solo se cambian con una fila, desde el SQL del dueño).
select pg_temp.r('C49 la configuración (presentación y ventana) no la leen ni la escriben anon ni authenticated',
  (select bool_and(pg_temp.estado_como(u.id, s.q) = '42501') from (values (null::uuid), (pg_temp.k('MA')), (pg_temp.k('OW'))) u(id),
     (values ('select count(*) from public.inv_encuesta_presentacion'),
             ('insert into public.inv_encuesta_presentacion (location_id, producto_id, opciones) values (''p269a'', gen_random_uuid(), array[''x''])'),
             ('select count(*) from public.inv_encuesta_config'),
             ('update public.inv_encuesta_config set dias_compra = 1'),
             ('insert into public.inv_encuesta_config (location_id, dias_compra) values (''p269a'', 1)'),
             ('delete from public.inv_encuesta_config')) s(q))
  and (select dias_compra = 90 from public.inv_encuesta_config where location_id = 'p269a'),
  (select string_agg(coalesce(u.id::text, 'anon') || ': ' || left(s.q, 40) || ' → ' || pg_temp.estado_como(u.id, s.q), ' · ')
     from (values (null::uuid), (pg_temp.k('MA')), (pg_temp.k('OW'))) u(id),
          (values ('select count(*) from public.inv_encuesta_config'), ('update public.inv_encuesta_config set dias_compra = 1')) s(q)
    where pg_temp.estado_como(u.id, s.q) <> '42501'));

-- ── un producto ubicado después ya no aparece ──────────────────────────────────────────────────────────────────────
select pg_temp.r('C25a U1 respondido como borrador', (pg_temp.resp('DB', 'barra', 'U1', 'E1', null, array[]::text[], false, true)->>'ok')::boolean);
insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, por) values ('p269a', pg_temp.k('L2'), pg_temp.k('U1'), 1, pg_temp.k('OW'));
update _antes269 set pl = pl + 1;   -- esta fila la puso la prueba (alguien lo ubicó), no la 269
select pg_temp.r('C25 ubicado después: sale de la lista y de su borrador', pg_temp.ids(pg_temp.enc('DB', 'barra')) = 'B1,G1'
  and not exists (select 1 from jsonb_array_elements(pg_temp.enc('DB', 'barra')->'borrador') b where (b->>'producto_id')::uuid = pg_temp.k('U1')));
select pg_temp.r('C26 responder un ubicado: ya_no_esta', (pg_temp.resp('DB', 'barra', 'U1', 'E1', null, array[]::text[], true)->>'ya_no_esta')::boolean);

-- ── el caso de las dos encuestas ───────────────────────────────────────────────────────────────────────────────────
select pg_temp.resp('DB', 'barra', 'G1', 'E1', 'barra', array['L1'], false, false, 'Pieza 10 kg');
select pg_temp.resp('DC', 'cocina', 'G1', 'E2', 'cocina', array['LC'], false, false, 'Paquete 5 kg');
select pg_temp.resp('DC', 'cocina', 'C1', 'E2', null, array[]::text[], false, true);
select pg_temp.resp('DC', 'cocina', 'S1', 'E2', null, array[]::text[], true);
select pg_temp.resp('DC', 'cocina', 'C2', 'E2', 'barra', array['L2']);
select pg_temp.r('C27 nada para la gerencia hasta «Enviar»', jsonb_array_length(pg_temp.prop('OW')) = 0);
select pg_temp.r('C28 enviar Barra: 3 (B1, G1 y U1 que quedó de borrador)', (pg_temp.enviar('DB', 'barra', 'E1')->>'enviadas')::int = 3);
select pg_temp.r('C29 enviar Cocina: 4', (pg_temp.enviar('DC', 'cocina', 'E2')->>'enviadas')::int = 4);
select pg_temp.r('C30 enviado: sale de la lista de su encuesta', pg_temp.ids(pg_temp.enc('DB', 'barra')) = '' and pg_temp.ids(pg_temp.enc('DC', 'cocina')) = '');
select pg_temp.r('C31 hora del servidor y quién', (select bool_and(enviado_en = now() and respondido_en = now()) from public.inv_ubicacion_propuestas where location_id = 'p269a')
  and (select bool_and(empleado_id = pg_temp.k('E2')) from public.inv_ubicacion_propuestas where aparato_id = pg_temp.k('DC')));
select pg_temp.r('C32 conflicto Barra/Cocina en G1', pg_temp.marcas('G1') = 'barra_y_cocina', pg_temp.marcas('G1'));
select pg_temp.r('C33 «No sé» marcado', pg_temp.marcas('C1') = 'no_se', pg_temp.marcas('C1'));
select pg_temp.r('C34 «No se usa» marcado', pg_temp.marcas('S1') = 'no_se_usa', pg_temp.marcas('S1'));
select pg_temp.r('C35 producto de cocina en Barra: area_no_admite', pg_temp.marcas('C2') = 'area_no_admite', pg_temp.marcas('C2'));
select pg_temp.r('C36 B1 sin conflicto', pg_temp.marcas('B1') = '', pg_temp.marcas('B1'));
select pg_temp.r('C37 U1 (ubicado antes de enviar): ya_tiene_lugar', pg_temp.marcas('U1') = 'no_se,ya_tiene_lugar', pg_temp.marcas('U1'));
select pg_temp.r('C38 la lista trae lugares con nombre, quién y aparato', (select (e->'lugares'->0->>'nombre') = 'Estante 269' and e->>'quien' = 'Ana F.' and e->>'aparato' = 'Tablet 269 DB'
  from jsonb_array_elements(pg_temp.prop('OW')) e where (e->>'producto_id')::uuid = pg_temp.k('G1') and e->>'encuesta_area' = 'barra'));
select pg_temp.r('C50 la gerencia ve la presentación elegida', (select e->>'presentacion' = 'Pieza 10 kg' and not (e->>'presentacion_otra')::boolean
  from jsonb_array_elements(pg_temp.prop('OW')) e where (e->>'producto_id')::uuid = pg_temp.k('G1') and e->>'encuesta_area' = 'barra'));
select pg_temp.r('C39 manager de A lee (7)', jsonb_array_length(pg_temp.prop('MA')) = 7);
select pg_temp.r('C40 manager de B no lee A; contador no lee', pg_temp.err(pg_temp.prop('MB')) = '42501' and pg_temp.err(pg_temp.prop('CO')) = '42501');

-- ── NO aplica nada ─────────────────────────────────────────────────────────────────────────────────────────────────
select pg_temp.r('C41 inv_producto_lugar y inv_ubicar_propuestas sin cambios por la 269',
  pg_temp.pl_a() = (select pl from _antes269) and pg_temp.up_a() = (select up from _antes269),
  pg_temp.pl_a() || '/' || (select pl from _antes269));
select pg_temp.r('C42 ninguna función de la 269 escribe inv_producto_lugar, inv_ubicar_propuestas ni cash_movements', not exists (
  select 1 from pg_proc p where p.proname like any (array['inv_encuesta_%', '_inv_encuesta_%'])
     and p.prosrc ~* '(insert\s+into|update|delete\s+from)\s+public\.(inv_producto_lugar|inv_ubicar_propuestas|cash_movements|inv_productos)'));

-- ── mutaciones (cada una en una subtransacción que se deshace) ─────────────────────────────────────────────────────
create temp table _m269 (mut text, cae boolean) on commit drop;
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
    insert into _m269 values (p_nombre || case when sqlerrm like 'MUT:%' then '' else ' (' || left(sqlerrm, 80) || ')' end,
                              case sqlerrm when 'MUT:cae' then true when 'MUT:se_cumple' then false end);
  end;
end $f$;
select pg_temp.mutar('m1 sin el filtro «sin lugar»', 'public._inv_encuesta_productos(text,text)',
  'where pl.producto_id = p.id and pl.activo and lg.baja_en is null and lg.location_id = p_local)', 'where false)',
  $$pg_temp.ids(pg_temp.enc('DB', 'barra')) = ''$$);
select pg_temp.mutar('m2 responder escribe inv_producto_lugar', 'public.inv_encuesta_responder(text,text,uuid,uuid,text,uuid[],boolean,boolean,text,boolean)',
  'returning id into v_id;',
  'returning id into v_id; insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, por) select d.location_id, x, p_producto, 99, d.habilitado_por from unnest(v_lugares) x;',
  $$pg_temp.luego(pg_temp.resp('DX', 'barra', 'BB', 'EZ', 'barra', array['LB']), 'not exists (select 1 from public.inv_producto_lugar where producto_id = pg_temp.k(''BB''))')$$);
select pg_temp.mutar('m3 sin conflicto Barra/Cocina', 'public.inv_encuesta_propuestas(text,text)',
  'and y.area_elegida is not null and y.area_elegida <> x.area_elegida)', 'and false)',
  $$pg_temp.marcas('G1') = 'barra_y_cocina'$$);
select pg_temp.mutar('m4 contador lee la gerencia', 'public.inv_encuesta_propuestas(text,text)',
  'v_rol = ''owner'' or', 'v_rol in (''owner'', ''contador'') or', $$pg_temp.err(pg_temp.prop('CO')) = '42501'$$);
select pg_temp.mutar('m5 manager de cualquier local', 'public.inv_encuesta_propuestas(text,text)',
  '(v_rol = ''manager'' and public.puede_ver_local_estricto(p_local))', '(v_rol = ''manager'')', $$pg_temp.err(pg_temp.prop('MB')) = '42501'$$);
select pg_temp.mutar('m6 retomar sin borrador', 'public.inv_encuesta_ubicacion(text,text)',
  'b.encuesta_area = p_area and b.estado = ''borrador''', 'b.encuesta_area = p_area and b.estado = ''nada''',
  $$(pg_temp.resp('DX', 'barra', 'BB', 'EZ', null, array[]::text[], false, true)->>'ok')::boolean and jsonb_array_length(pg_temp.enc('DX', 'barra')->'borrador') = 1$$);
select pg_temp.mutar('m7 borrador de cualquier aparato', 'public.inv_encuesta_ubicacion(text,text)',
  'where b.aparato_id = d.id and', 'where true and',
  $$(pg_temp.resp('DX', 'barra', 'BB', 'EZ', null, array[]::text[], false, true)->>'ok')::boolean and jsonb_array_length(pg_temp.enc('DY', 'barra')->'borrador') = 0$$);
select pg_temp.mutar('m8 aparato responde fuera de su área', 'public._inv_encuesta_area(public.inv_dispositivos,text)',
  'if p_area is null or not (p_area = any (d.areas)) then', 'if p_area is null then', $$pg_temp.err(pg_temp.enc('DB', 'cocina')) = '42501'$$);
select pg_temp.mutar('m9 lo enviado sigue en la lista', 'public._inv_encuesta_productos(text,text)',
  'and e.estado = ''pendiente''', 'and e.estado = ''nada''', $$pg_temp.ids(pg_temp.enc('DB', 'barra')) = ''$$);
select pg_temp.mutar('m10 responder no mira si sigue en la lista', 'public.inv_encuesta_responder(text,text,uuid,uuid,text,uuid[],boolean,boolean,text,boolean)',
  'if not exists (select 1 from public._inv_encuesta_productos(d.location_id, p_area) q where q.id = p_producto) then',
  'if false then', $$(pg_temp.resp('DB', 'barra', 'B2', 'E1', null, array[]::text[], false, true)->>'ya_no_esta')::boolean$$);
select pg_temp.mutar('m11 lugar de otra área', 'public.inv_encuesta_responder(text,text,uuid,uuid,text,uuid[],boolean,boolean,text,boolean)',
  'and lg.area = p_area_elegida and lg.baja_en is null', 'and lg.baja_en is null',
  $$pg_temp.err(pg_temp.resp('DX', 'barra', 'BB', 'EZ', 'cocina', array['LB'])) = '22023'$$);

select pg_temp.mutar('m12 presentación fuera de la lista', 'public.inv_encuesta_responder(text,text,uuid,uuid,text,uuid[],boolean,boolean,text,boolean)',
  'elsif not (v_pres = any (v_opciones)) then', 'elsif false then',
  $$pg_temp.err(pg_temp.resp('DX', 'barra', 'BP', 'EZ', 'barra', array['LB'], false, false, 'Caja 2 kg')) = '22023'$$);
select pg_temp.mutar('m13 presentación no obligatoria', 'public.inv_encuesta_responder(text,text,uuid,uuid,text,uuid[],boolean,boolean,text,boolean)',
  'elsif v_pres is null then', 'elsif false then',
  $$pg_temp.err(pg_temp.resp('DX', 'barra', 'BP', 'EZ', 'barra', array['LB'])) = '22023'$$);
select pg_temp.mutar('m14 la lista no manda las opciones', 'public.inv_encuesta_ubicacion(text,text)',
  'where c.producto_id = p.id and c.activo', 'where false and c.producto_id = p.id and c.activo',
  $$(select jsonb_typeof(e->'presentaciones') = 'array' from jsonb_array_elements(pg_temp.enc('DX', 'barra')->'productos') e where (e->>'id')::uuid = pg_temp.k('BP'))$$);

select pg_temp.mutar('m15 sin ventana de días', 'public._inv_encuesta_productos(text,text)',
  'and m.fecha >= (now() at time zone ''America/Costa_Rica'')::date - k.dias_compra', '',
  $$pg_temp.ids(pg_temp.enc('DB', 'barra')) = ''$$);
select pg_temp.mutar('m16 cuenta compras reemplazadas', 'public._inv_encuesta_productos(text,text)',
  'and m.estado = ''vigente''', '', $$pg_temp.ids(pg_temp.enc('DB', 'barra')) = ''$$);
select pg_temp.mutar('m17 cuenta notas de crédito', 'public._inv_encuesta_productos(text,text)',
  'and m.tipo = ''compra''', '', $$pg_temp.ids(pg_temp.enc('DB', 'barra')) = ''$$);
select pg_temp.mutar('m18 sin fila de configuración = sin filtro', 'public._inv_encuesta_productos(text,text)',
  'and exists (select 1 from public.inv_encuesta_config k', 'and (select true) or exists (select 1 from public.inv_encuesta_config k',
  $$pg_temp.ids(pg_temp.enc('DB', 'barra')) = ''$$);

-- ── P2: dato de staging (cada local real con un aparato de prueba) y volumen sintético ─────────────────────────────
do $$
declare t0 timestamptz; v jsonb; x record; v_res text := ''; v_max numeric := 0; v_ms numeric; c text;
begin
  for x in select distinct lg.location_id l, lg.area a from public.inv_lugares lg
            where lg.baja_en is null and lg.area in ('barra', 'cocina') and lg.location_id not like 'p269%' loop
    c := md5(x.l || x.a) || md5(x.a || x.l);
    insert into public.inv_dispositivos (location_id, nombre, areas, huella, habilitado_por, ultimo_uso)
    values (x.l, 'P2 269 ' || x.a, array[x.a], encode(sha256(convert_to(c, 'UTF8')), 'hex'), pg_temp.k('OW'), now());
    t0 := clock_timestamp();
    v := pg_temp.como(null, format('public.inv_encuesta_ubicacion(%L, %L)', c, x.a));
    v_ms := round(extract(epoch from clock_timestamp() - t0) * 1000); v_max := greatest(v_max, v_ms);
    v_res := v_res || format('%s/%s: %s sin lugar · %s ms; ', x.l, x.a, jsonb_array_length(coalesce(v->'productos', '[]')), v_ms);
  end loop;
  perform set_config('t269.p2', v_res, true);
  perform set_config('t269.p2max', v_max::text, true);
end $$;
-- sintético: 1500 productos activos, 40 lugares, 1200 ubicados, 300 sin lugar, 600 propuestas enviadas
insert into public.inv_lugares (location_id, area, nombre, orden, creado_por)
select 'p269b', case when i % 2 = 0 then 'barra' else 'cocina' end, 'P2 lugar ' || i, i, pg_temp.k('OW') from generate_series(1, 40) i;
insert into public.inv_productos (location_id, nombre, unidad, area, categoria, cuenta_pl, creado_por, creado_rol)
select 'p269b', 'P2 producto ' || i, 'ud', case i % 3 when 0 then 'barra' when 1 then 'cocina' else 'general' end, 'alimentos',
       (select x.id from public.pl_cuentas x where x.tipo = 'costo_ventas' and x.activo order by x.orden limit 1), pg_temp.k('OW'), 'owner'
  from generate_series(1, 1500) i;
insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, por)
select 'p269b', (select lg.id from public.inv_lugares lg where lg.location_id = 'p269b' and lg.nombre = 'P2 lugar ' || (1 + (n % 40))), p.id, n, pg_temp.k('OW')
  from (select p.id, row_number() over (order by p.id) n from public.inv_productos p where p.nombre like 'P2 producto %') p where n <= 1200;
insert into public.inv_ubicacion_propuestas (location_id, encuesta_area, producto_id, no_se, empleado_id, aparato_id, estado, enviado_en)
select 'p269b', case when n % 2 = 0 then 'barra' else 'cocina' end, p.id, true, pg_temp.k('EZ'), pg_temp.k('DX'), 'pendiente', now()
  from (select p.id, row_number() over (order by p.id) n from public.inv_productos p where p.nombre like 'P2 producto %') p where n <= 600;
insert into public.inv_movimientos (location_id, tipo, producto_id, cantidad, costo_unitario, moneda, tipo_cambio, fecha, proveedor,
                                    origen, origen_linea, idem_key, factor_usado, cantidad_original)
select 'p269b', 'compra', p.id, 1, 1000, 'CRC', 1, (now() at time zone 'America/Costa_Rica')::date - ((n * 7 + g) % 200)::int, 'ficticio-269',
       'foto', 'p269-' || gen_random_uuid(), 'p269-' || gen_random_uuid(), 1, 1
  from (select p.id, row_number() over (order by p.id) n from public.inv_productos p where p.nombre like 'P2 producto %') p, generate_series(1, 4) g;
update public.inv_encuesta_config set dias_compra = 90 where location_id = 'p269b';
do $$
declare t0 timestamptz; v jsonb; t1 numeric; t2 numeric;
begin
  t0 := clock_timestamp();
  v := pg_temp.enc('DX', 'barra');
  t1 := round(extract(epoch from clock_timestamp() - t0) * 1000);
  t0 := clock_timestamp();
  v := pg_temp.prop('MB', 'p269b');
  t2 := round(extract(epoch from clock_timestamp() - t0) * 1000);
  perform set_config('t269.p2', current_setting('t269.p2', true) || format('sintético (1500 productos, 6000 compras, ventana 90, 600 propuestas): lista %s ms, gerencia %s ms (%s filas)', t1, t2, jsonb_array_length(v)), true);
  perform set_config('t269.p2max', greatest(current_setting('t269.p2max', true)::numeric, t1, t2)::text, true);
end $$;
select pg_temp.r('P2 cada llamada < 1500 ms', current_setting('t269.p2max', true)::numeric < 1500, current_setting('t269.p2max', true) || ' ms');

-- ── vuelta atrás ───────────────────────────────────────────────────────────────────────────────────────────────────
-- @@269R@@   (aquí va el cuerpo del rollback sin begin/commit)
select pg_temp.r('R1 rollback: nada de la 269 queda', to_regclass('public.inv_ubicacion_propuestas') is null
  and to_regclass('public.inv_encuesta_presentacion') is null and to_regclass('public.inv_encuesta_config') is null
  and not exists (select 1 from pg_proc where proname like any (array['inv_encuesta_%', '_inv_encuesta_%'])));

do $fin$
declare v_ok int; v_esp int; v_mal text; v_mut text; v_mut_mal int;
begin
  select count(*) filter (where ok), count(*), string_agg(caso || coalesce(' [' || detalle || ']', ''), ' | ') filter (where not ok)
    into v_ok, v_esp, v_mal from _r269;
  select string_agg(mut || '=' || case when cae is null then 'ERROR' when cae then 'muerde' else 'NO muerde' end, ', '), count(*) filter (where cae is not true)
    into v_mut, v_mut_mal from _m269;
  if v_ok < v_esp or v_esp <> 57 or v_mut_mal > 0 then
    raise exception '269-FALLAN: pasaron % de % (esperados 57) · fallan: % · mutaciones: % · P2: %', v_ok, v_esp, v_mal, v_mut, current_setting('t269.p2', true);
  end if;
  raise exception '269-OK: pasaron % de % · mutaciones: % · P2: % · rollback ok', v_ok, v_esp, v_mut, current_setting('t269.p2', true);
end
$fin$;
