-- 251_pruebas · «Ubicar productos»: por confirmar (✓ Va acá · Otro lugar · ✗ No se guarda en esta área), sin ubicar,
-- buscar y mover, Deshacer. STAGING (con 244, 247 y 249 aplicadas) en UNA transacción descartada: aplica la 251, corre
-- los casos, mide P2 con los datos de la planilla (santa-teresa), aplica el rollback y termina en ROLLBACK. Nunca prod.
-- Se arma con scripts/sql/251_pruebas.py (--armar; --mutaciones corre cada mutación en un SAVEPOINT).
--
-- MARCADORES: «-- @@251@@» → cuerpo de la 251 · «-- @@251R@@» → rollback (sin begin/commit) · «-- @@251MUT@@» → mutaciones.
--
-- Todo ficticio. Locales p251a y p251b. Usuarios (JWT simulado): OW owner (el primero activo) · CO contador · MA manager
-- de A · MB manager de B · JB barman «Jefe de Barra» de A · JC cocina «Jefe de Cocina» de A · BA barman de A sin marca.
-- Productos de A: B1, B2, B3 (barra), C1 (cocina), G1, G2 (general). Lugares: LB1, LB2 (barra), LC (cocina).
-- «Importado» (249): B1 en LB1 y C1 en LC con origen_id. Plan «parecido»: B2 → LB2, G2 → LB1.
begin;
-- @@251@@
create temp table _r251 (n serial, caso text, ok boolean, detalle text) on commit drop;
grant all on _r251 to anon, authenticated;
grant usage on sequence _r251_n_seq to anon, authenticated;
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r251 (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det) $f$;
create temp table _k251 (k text primary key, id uuid, txt text) on commit drop;
grant select on _k251 to anon, authenticated;
create function pg_temp.k(p_k text) returns uuid language sql stable as $f$ select id from _k251 where k = p_k $f$;
create function pg_temp.j(p_k text) returns jsonb language sql stable as $f$ select txt::jsonb from _k251 where k = p_k $f$;
create function pg_temp.g(p_k text, p jsonb) returns void language sql as $f$
  insert into _k251 (k, txt) values (p_k, p::text) on conflict (k) do update set txt = excluded.txt $f$;
insert into _k251 (k, id) values
  ('OW', (select p.id from public.profiles p where p.is_active and p.role::text = 'owner' order by p.id limit 1)),
  ('CO', '00000000-0000-4000-8251-0000000000c0'), ('MA', '00000000-0000-4000-8251-0000000000a1'),
  ('MB', '00000000-0000-4000-8251-0000000000b1'), ('JB', '00000000-0000-4000-8251-0000000000b2'),
  ('JC', '00000000-0000-4000-8251-0000000000c2'), ('BA', '00000000-0000-4000-8251-0000000000ba');

insert into public.locations (id, name) values ('p251a', 'Local Ficticio A'), ('p251b', 'Local Ficticio B') on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data)
select id, json_build_object('full_name', 'Ficticio ' || k)::jsonb from _k251 where k <> 'OW';
update public.profiles p set role = x.rol::public.user_role, is_active = true
  from (values ('CO', 'contador'), ('MA', 'manager'), ('MB', 'manager'), ('JB', 'barman'), ('JC', 'cocina'), ('BA', 'barman')) x(k, rol)
 where p.id = pg_temp.k(x.k);
delete from public.profile_locations where profile_id in (select id from _k251 where k <> 'OW');
insert into public.profile_locations (profile_id, location_id, principal) values
  (pg_temp.k('MA'), 'p251a', true), (pg_temp.k('MB'), 'p251b', true), (pg_temp.k('JB'), 'p251a', true),
  (pg_temp.k('JC'), 'p251a', true), (pg_temp.k('BA'), 'p251a', true);
insert into public.employees (id, full_name, role, profile_id, is_active, location_id) values
  ('00000000-0000-4000-8251-0000000000e3', 'Jota Barra', 'barman', pg_temp.k('JB'), true, null),
  ('00000000-0000-4000-8251-0000000000e4', 'Jota Cocina', 'cocina', pg_temp.k('JC'), true, null);
insert into _k251 (k, id) values ('EJB', '00000000-0000-4000-8251-0000000000e3'), ('EJC', '00000000-0000-4000-8251-0000000000e4');
insert into public.inv_productos (location_id, nombre, unidad, area, categoria, cuenta_pl, creado_por, creado_rol, costo_manual)
select 'p251a', n, 'ud', a, 'alimentos', (select x.id from public.pl_cuentas x where x.tipo = 'costo_ventas' and x.activo order by x.orden limit 1),
       pg_temp.k('OW'), 'owner', 4321
  from (values ('Ficticio 251 B1', 'barra'), ('Ficticio 251 B2', 'barra'), ('Ficticio 251 B3', 'barra'),
               ('Ficticio 251 C1', 'cocina'), ('Ficticio 251 G1', 'general'), ('Ficticio 251 G2', 'general')) v(n, a);
insert into _k251 (k, id) select right(nombre, 2), id from public.inv_productos where nombre like 'Ficticio 251 __';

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
create function pg_temp.err(p jsonb) returns text language sql as $f$ select left(p->>'error', 5) $f$;
create function pg_temp.uid(p jsonb) returns uuid language sql as $f$ select case when jsonb_typeof(p) = 'string' then (p #>> '{}')::uuid end $f$;
-- llamadas
create function pg_temp.est(p_u text, p_area text) returns jsonb language sql as $f$
  select pg_temp.como(pg_temp.k(p_u), format('public.inv_ubicar_estado(''p251a'', %L)', p_area)) $f$;
create function pg_temp.dec(p_u text, p_prop uuid, p_acc text, p_lugar uuid default null) returns jsonb language sql as $f$
  select pg_temp.como(pg_temp.k(p_u), format('public.inv_ubicar_decidir(%L::uuid, %L, %L::uuid)', p_prop, p_acc, p_lugar)) $f$;
create function pg_temp.pro(p_u text, p_area text, p_prod text, p_acc text, p_lugar text default null, p_desde text default null) returns jsonb
language sql as $f$
  select pg_temp.como(pg_temp.k(p_u), format('public.inv_ubicar_producto(''p251a'', %L, %L::uuid, %L, %L::uuid, %L::uuid)',
                                              p_area, pg_temp.k(p_prod), p_acc, pg_temp.k(p_lugar), pg_temp.k(p_desde))) $f$;
create function pg_temp.des(p_u text, p_acc jsonb) returns jsonb language sql as $f$
  select pg_temp.como(pg_temp.k(p_u), format('public.inv_ubicar_deshacer(%L::uuid)', pg_temp.uid(p_acc))) $f$;
-- propuesta pendiente o no de un producto
create function pg_temp.prop(p_prod text) returns uuid language sql as $f$
  select id from public.inv_ubicar_propuestas where producto_id = pg_temp.k(p_prod) order by creado_en, origen_id limit 1 $f$;
-- lugares activos de un producto (claves de _k251, ordenadas)
create function pg_temp.donde(p_prod text) returns text language sql as $f$
  select coalesce(string_agg(k.k, ',' order by k.k), '') from public.inv_producto_lugar pl join _k251 k on k.id = pl.lugar_id
   where pl.producto_id = pg_temp.k(p_prod) and pl.activo $f$;
-- claves de productos en una lista de inv_ubicar_estado
create function pg_temp.ids(p jsonb) returns text language sql as $f$
  select coalesce(string_agg(k.k, ',' order by x.o), '') from jsonb_array_elements(p) with ordinality x(e, o)
    join _k251 k on k.id = (x.e->>'producto_id')::uuid $f$;
-- foto de TODO lo que la 251 puede tocar en el local A (filas completas)
create function pg_temp.foto() returns text language sql as $f$
  select md5(coalesce((select string_agg(to_jsonb(pl)::text, '|' order by pl.id) from public.inv_producto_lugar pl where pl.location_id = 'p251a'), '')
          || '#' || coalesce((select string_agg(to_jsonb(u)::text, '|' order by u.id) from public.inv_ubicar_propuestas u where u.location_id = 'p251a'), '')
          || '#' || coalesce((select string_agg(to_jsonb(f)::text, '|' order by f.id) from public.inv_area_fuera f where f.location_id = 'p251a'), '')) $f$;

insert into _k251 (k, txt) values
  ('cash0', (select count(*)::text from public.cash_movements)),
  ('mov0', (select md5(coalesce(string_agg(m.id::text || m.estado || m.cantidad::text, ',' order by m.id), '')) from public.inv_movimientos m));

-- ── Configuración base (funciones de la 244) + lo «importado» de la 249 + propuestas ────────────────────────────────
do $base$ begin
perform pg_temp.como(pg_temp.k('OW'), format('public.inv_jefe_area_marcar(%L, ''p251a'', ''barra'', true)', pg_temp.k('EJB')));
perform pg_temp.como(pg_temp.k('OW'), format('public.inv_jefe_area_marcar(%L, ''p251a'', ''cocina'', true)', pg_temp.k('EJC')));
insert into _k251 (k, id) values
  ('LB1', pg_temp.uid(pg_temp.como(pg_temp.k('JB'), 'public.inv_lugar_guardar(''p251a'', ''barra'', null, ''Estante ficticio'', 1)'))),
  ('LB2', pg_temp.uid(pg_temp.como(pg_temp.k('JB'), 'public.inv_lugar_guardar(''p251a'', ''barra'', null, ''Heladera ficticia'', 2)'))),
  ('LC', pg_temp.uid(pg_temp.como(pg_temp.k('JC'), 'public.inv_lugar_guardar(''p251a'', ''cocina'', null, ''Camara ficticia'', 1)')));
insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, por, origen_id) values
  ('p251a', pg_temp.k('LB1'), pg_temp.k('B1'), 1, pg_temp.k('OW'), 'p251|barra|1'),
  ('p251a', pg_temp.k('LC'), pg_temp.k('C1'), 1, pg_temp.k('OW'), 'p251|cocina|1');
perform public.inv_ubicar_proponer('p251a', 'barra', jsonb_build_array(
  jsonb_build_object('producto_id', pg_temp.k('B2'), 'lugar', 'heladera FICTICIA', 'origen_id', 'p251|par|B2'),
  jsonb_build_object('producto_id', pg_temp.k('G2'), 'lugar', 'Estante ficticio', 'origen_id', 'p251|par|G2')));
perform public.inv_ubicar_proponer('p251a', 'cocina');
perform public.inv_ubicar_proponer('p251a', 'barra');   -- repetible: no duplica
end $base$;

create function pg_temp.casos() returns void language plpgsql as $casos$
declare f0 text; a jsonb; b jsonb; x jsonb;
begin
-- 01 · Por confirmar y sin ubicar del jefe de Barra
perform pg_temp.g('eb', pg_temp.est('JB', 'barra'));
perform pg_temp.r('01 jefe de Barra: por confirmar B1 y G2 (Estante) y B2 (Heladera), ordenado por lugar; sin ubicar B3 y G1; nada de Cocina',
  pg_temp.ids(pg_temp.j('eb')->'por_confirmar') = 'B1,G2,B2' and pg_temp.ids(pg_temp.j('eb')->'sin_ubicar') = 'B3,G1'
  and (pg_temp.j('eb')->>'puede')::boolean and jsonb_array_length(pg_temp.j('eb')->'lugares') = 2
  and (select count(*) from public.inv_ubicar_propuestas where location_id = 'p251a') = 4,
  pg_temp.j('eb')::text);

-- 02 · El jefe de Barra no ve ni toca Cocina (y las tablas, directo, solo la gerencia)
perform pg_temp.r('02 jefe de Barra: Cocina 42501 al leer, decidir, sumar y sacar; la tabla directo no (el manager sí)',
  pg_temp.err(pg_temp.est('JB', 'cocina')) = '42501'
  and pg_temp.err(pg_temp.dec('JB', pg_temp.prop('C1'), 'aca')) = '42501'
  and pg_temp.err(pg_temp.pro('JB', 'cocina', 'G1', 'sumar', 'LC')) = '42501'
  and pg_temp.err(pg_temp.pro('JB', 'cocina', 'C1', 'sacar', null, 'LC')) = '42501'
  and pg_temp.como(pg_temp.k('JB'), '(select count(*) from public.inv_ubicar_propuestas where location_id = ''p251a'')') = '0'::jsonb
  and pg_temp.como(pg_temp.k('MA'), '(select count(*) from public.inv_ubicar_propuestas where location_id = ''p251a'')') = '4'::jsonb
  and pg_temp.err(pg_temp.est('BA', 'barra')) = '42501' and pg_temp.err(pg_temp.est('MB', 'barra')) = '42501'
  and pg_temp.err(pg_temp.como(null, 'public.inv_ubicar_estado(''p251a'', ''barra'')')) = '42501'
  and pg_temp.donde('C1') = 'LC',
  concat_ws(' · ', pg_temp.est('JB', 'cocina'), pg_temp.dec('JB', pg_temp.prop('C1'), 'aca')));

-- 03 · ✓ Va acá asigna EXACTAMENTE ese lugar (B2 no estaba en ningún lado) · 04 · Deshacer deja todo como estaba
f0 := pg_temp.foto();
a := pg_temp.dec('JB', pg_temp.prop('B2'), 'aca');
perform pg_temp.r('03 ✓ Va acá: B2 queda solo en la Heladera, propuesta confirmada con ese lugar, el resto igual',
  pg_temp.uid(a) is not null and pg_temp.donde('B2') = 'LB2' and pg_temp.donde('B1') = 'LB1' and pg_temp.donde('C1') = 'LC'
  and (select estado = 'confirmada' and lugar_final = pg_temp.k('LB2') and decidido_por = pg_temp.k('JB')
         from public.inv_ubicar_propuestas where id = pg_temp.prop('B2'))
  and pg_temp.ids(pg_temp.est('JB', 'barra')->'por_confirmar') = 'B1,G2'
  and (select count(*) from public.inv_producto_lugar where location_id = 'p251a' and activo) = 3
  and pg_temp.err(pg_temp.dec('JB', pg_temp.prop('B2'), 'aca')) = 'P0001',
  a::text);
b := pg_temp.des('JB', a);
perform pg_temp.r('04 Deshacer de ✓ Va acá: foto idéntica (asignaciones, propuestas y marcas, fila por fila); no se deshace dos veces',
  b->>'ok' = 'true' and pg_temp.foto() = f0 and pg_temp.err(pg_temp.des('JB', a)) = 'P0001', b::text);

-- 05 · Un producto de Cocina no se ubica en un lugar de Barra (y otras reglas de área)
x := pg_temp.dec('OW', pg_temp.prop('G2'), 'otro', pg_temp.k('LC'));
perform pg_temp.r('05 área: C1 no va a Barra (sumar); B1 no va a Cocina (otro); G2 «otro» a un lugar de Cocina no; G1 ya en Cocina no va a Barra',
  pg_temp.err(pg_temp.pro('OW', 'barra', 'C1', 'sumar', 'LB1')) = '22023'
  and pg_temp.err(pg_temp.dec('OW', pg_temp.prop('B1'), 'otro', pg_temp.k('LC'))) = '22023'
  and pg_temp.err(x) = '22023'
  and pg_temp.uid(pg_temp.pro('JC', 'cocina', 'G1', 'sumar', 'LC')) is not null
  and pg_temp.err(pg_temp.pro('JB', 'barra', 'G1', 'sumar', 'LB1')) = '23505'
  and pg_temp.donde('C1') = 'LC' and pg_temp.donde('G2') = '' and pg_temp.donde('G1') = 'LC',
  concat_ws(' · ', x, pg_temp.pro('OW', 'barra', 'C1', 'sumar', 'LB1')));

-- 06 · Otro lugar (B1 importado: Estante → Heladera) y Deshacer devuelve la MISMA fila (con su origen de la planilla)
f0 := pg_temp.foto();
a := pg_temp.dec('JB', pg_temp.prop('B1'), 'otro', pg_temp.k('LB2'));
-- (cada paso en su sentencia: una subconsulta directa ve la foto del comienzo de la sentencia)
x := to_jsonb(pg_temp.donde('B1') = 'LB2' and (select estado = 'movida' and lugar_final = pg_temp.k('LB2') from public.inv_ubicar_propuestas where id = pg_temp.prop('B1')));
b := pg_temp.des('JB', a);
perform pg_temp.r('06 Otro lugar: B1 sale del Estante y queda en la Heladera (movida); Deshacer: foto idéntica, la misma fila de la planilla',
  x = 'true'::jsonb and b->>'ok' = 'true' and pg_temp.foto() = f0
  and exists (select 1 from public.inv_producto_lugar where producto_id = pg_temp.k('B1') and activo and origen_id = 'p251|barra|1'),
  concat_ws(' · ', a, x, b));

-- 07 · ✗ No se guarda en esta área (sin ubicar B3; G2 propuesta): sale de la lista de Barra, no de la de Cocina
perform pg_temp.pro('JC', 'cocina', 'G1', 'sacar', null, 'LC');
a := pg_temp.pro('JB', 'barra', 'B3', 'fuera');
b := pg_temp.dec('JB', pg_temp.prop('G2'), 'fuera');
perform pg_temp.r('07 ✗: B3 y G2 salen de Barra (marca y propuesta descartada); G1 sigue en sin ubicar; Cocina sigue viendo G2 y G1; Deshacer vuelve',
  pg_temp.ids(pg_temp.est('JB', 'barra')->'sin_ubicar') = 'G1' and pg_temp.ids(pg_temp.est('JB', 'barra')->'por_confirmar') = 'B1,B2'
  and pg_temp.ids(pg_temp.est('JC', 'cocina')->'sin_ubicar') = 'G1,G2'
  and (select estado from public.inv_ubicar_propuestas where id = pg_temp.prop('G2')) = 'descartada'
  and (select count(*) from public.inv_area_fuera where location_id = 'p251a' and activo) = 2
  and (pg_temp.des('JB', b))->>'ok' = 'true' and (pg_temp.des('JB', a))->>'ok' = 'true'
  and pg_temp.ids(pg_temp.est('JB', 'barra')->'por_confirmar') = 'B1,G2,B2' and pg_temp.ids(pg_temp.est('JB', 'barra')->'sin_ubicar') = 'B3,G1',
  concat_ws(' · ', a, b, pg_temp.est('JB', 'barra')));
perform pg_temp.pro('JC', 'cocina', 'G1', 'sumar', 'LC');

-- 08 · Buscar y mover (jefe en su área; manager del local en todas; manager de otro local no; contador solo lee)
a := pg_temp.pro('JB', 'barra', 'B3', 'sumar', 'LB1');
b := pg_temp.pro('JB', 'barra', 'B3', 'mover', 'LB2', 'LB1');
perform pg_temp.r('08 sumar / mover / sacar: B3 Estante → Heladera → +Estante → sin Heladera; manager de A en Cocina sí; B y contador no',
  pg_temp.uid(a) is not null and pg_temp.uid(b) is not null and pg_temp.donde('B3') = 'LB2'
  and pg_temp.uid(pg_temp.pro('JB', 'barra', 'B3', 'sumar', 'LB1')) is not null and pg_temp.donde('B3') = 'LB1,LB2'
  and pg_temp.uid(pg_temp.pro('JB', 'barra', 'B3', 'sacar', null, 'LB2')) is not null and pg_temp.donde('B3') = 'LB1'
  and pg_temp.err(pg_temp.pro('JB', 'barra', 'B3', 'sacar', null, 'LB2')) = '22023'
  and pg_temp.uid(pg_temp.pro('MA', 'cocina', 'C1', 'sumar', 'LC')) is not null
  and pg_temp.err(pg_temp.pro('MB', 'barra', 'B3', 'sumar', 'LB2')) = '42501'
  and pg_temp.err(pg_temp.pro('CO', 'barra', 'B3', 'sumar', 'LB2')) = '42501'
  and (pg_temp.est('CO', 'barra')->>'puede')::boolean = false
  and pg_temp.err(pg_temp.como(null, format('public.inv_ubicar_producto(''p251a'', ''barra'', %L::uuid, ''sumar'', %L::uuid, null)', pg_temp.k('B3'), pg_temp.k('LB2')))) = '42501',
  concat_ws(' · ', a, b));

-- 09 · Deshacer: solo quien lo hizo y solo lo último del producto
a := pg_temp.pro('JB', 'barra', 'B3', 'sumar', 'LB2');
perform pg_temp.r('09 Deshacer: el barman sin marca no, el owner tampoco (no lo hizo); con otro cambio después, no; el último sí',
  pg_temp.err(pg_temp.des('BA', a)) = '42501' and pg_temp.err(pg_temp.des('OW', a)) = '42501'
  and pg_temp.uid(pg_temp.pro('MA', 'barra', 'B3', 'sacar', null, 'LB1')) is not null
  and pg_temp.err(pg_temp.des('JB', a)) = 'P0001' and pg_temp.donde('B3') = 'LB2',
  pg_temp.des('BA', a)::text);

-- 10 · Nada de costo, proveedor ni stock en las respuestas (lista blanca de claves)
perform pg_temp.pro('MA', 'barra', 'B3', 'sacar', null, 'LB2');   -- B3 sin ubicar: las tres listas con algo
x := pg_temp.est('OW', 'barra');
perform pg_temp.r('10 respuesta: solo claves de la lista blanca; ni costo, ni proveedor, ni stock',
  (select bool_and(k in ('puede', 'lugares', 'por_confirmar', 'sin_ubicar')) from jsonb_object_keys(x) k)
  and (select coalesce(bool_and(k in ('id', 'nombre')), true) from jsonb_array_elements(x->'lugares') e, jsonb_object_keys(e) k)
  and (select coalesce(bool_and(k in ('propuesta_id', 'producto_id', 'nombre', 'unidad', 'lugar_id', 'lugar', 'lugar_activo', 'ya_en')), true)
         from jsonb_array_elements(x->'por_confirmar') e, jsonb_object_keys(e) k)
  and (select coalesce(bool_and(k in ('producto_id', 'nombre', 'unidad')), true) from jsonb_array_elements(x->'sin_ubicar') e, jsonb_object_keys(e) k)
  and x::text !~* '(costo|4321|stock|proveedor|precio)'
  and jsonb_array_length(x->'por_confirmar') > 0 and jsonb_array_length(x->'sin_ubicar') > 0,
  x::text);

-- 11 · Sin efectos fuera (Caja e inventario) y sin EXECUTE de la API a los internos y al cargador
perform pg_temp.r('11 sin cash_movements ni inv_movimientos; internos y cargador sin EXECUTE para authenticated/anon',
  (select count(*)::text from public.cash_movements) = (select txt from _k251 where k = 'cash0')
  and (select md5(coalesce(string_agg(m.id::text || m.estado || m.cantidad::text, ',' order by m.id), '')) from public.inv_movimientos m) = (select txt from _k251 where k = 'mov0')
  and not has_function_privilege('authenticated', 'public.inv_ubicar_proponer(text,text,jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'public._inv_ubicar_poner(uuid,uuid,jsonb)', 'execute')
  and not has_function_privilege('anon', 'public.inv_ubicar_decidir(uuid,text,uuid)', 'execute')
  and not has_table_privilege('authenticated', 'public.inv_ubicar_acciones', 'select')
  and not has_table_privilege('authenticated', 'public.inv_ubicar_propuestas', 'insert'));
end $casos$;

-- @@251MUT@@
select pg_temp.casos();

-- ── P2: estado real de santa-teresa (datos de la planilla, 249) como owner ──────────────────────────────────────────
do $p2$
declare t0 timestamptz; v jsonb; w jsonb; ms numeric;
begin
  t0 := clock_timestamp();
  v := pg_temp.como(pg_temp.k('OW'), 'public.inv_ubicar_estado(''santa-teresa'', ''barra'')');
  w := pg_temp.como(pg_temp.k('OW'), 'public.inv_ubicar_estado(''santa-teresa'', ''cocina'')');
  ms := round(extract(epoch from clock_timestamp() - t0) * 1000, 1);
  perform pg_temp.r('12 P2', v ? 'por_confirmar' and w ? 'por_confirmar' and ms < 1500,
    format('barra: %s por confirmar · %s sin ubicar · cocina: %s · %s · las dos en %s ms',
      jsonb_array_length(v->'por_confirmar'), jsonb_array_length(v->'sin_ubicar'),
      jsonb_array_length(w->'por_confirmar'), jsonb_array_length(w->'sin_ubicar'), ms));
end $p2$;

-- ── Rollback de la 251 (con decisiones: se fuerza) ─────────────────────────────────────────────────────────────────
set local r251.forzar = 'si';
-- @@251R@@
select pg_temp.r('13 rollback: sin tablas ni funciones de la 251; la 247 y la 249 intactas',
  to_regclass('public.inv_ubicar_propuestas') is null and to_regclass('public.inv_area_fuera') is null
  and to_regclass('public.inv_ubicar_acciones') is null and to_regprocedure('public.inv_ubicar_estado(text,text)') is null
  and to_regprocedure('public._inv_ubicar_poner(uuid,uuid,jsonb)') is null
  and to_regprocedure('public.inv_lugar_catalogo(text,text)') is not null
  and to_regprocedure('public.inv_conteo_importar(text,text,uuid,jsonb)') is not null);

do $$
declare r record; v_esp constant int := 13; v_tot int; v_ok int; v_lista text;
begin
  for r in select caso, detalle from _r251 where ok is not true order by n loop
    raise warning '251 FALLA % — %', r.caso, left(coalesce(r.detalle, '(sin detalle)'), 600);
  end loop;
  select count(*), count(*) filter (where ok is true), string_agg(split_part(caso, ' ', 1), ',' order by n) filter (where ok is not true)
    into v_tot, v_ok, v_lista from _r251;
  if v_tot <> v_esp or v_ok <> v_tot then
    raise exception '251-FALLAN: [%] · pasaron % de % (esperados %) · P2 % · % · detalle: %', v_lista, v_ok, v_tot, v_esp,
      (select detalle from _r251 where caso like '12 %'), coalesce(current_setting('t251.mut', true), 'sin mutaciones'),
      (select left(string_agg(caso || ' => ' || coalesce(detalle, ''), ' || '), 1500) from _r251 where ok is not true);
  end if;
  raise exception '251-OK: pasaron % de % · P2 % · %', v_ok, v_esp, (select detalle from _r251 where caso like '12 %'),
    coalesce(current_setting('t251.mut', true), 'sin mutaciones');
end $$;
rollback;
