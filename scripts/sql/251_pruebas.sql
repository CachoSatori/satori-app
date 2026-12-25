-- 251_pruebas · Ubicar productos: «por confirmar» (planilla y sugerencia), «sin ubicar», buscar y mover, deshacer.
-- STAGING (con la 244, 247 y 249 aplicadas) en UNA transacción descartada: aplica la 251, corre los casos, después
-- cada MUTACIÓN (función de la 251 rota a propósito con pg_get_functiondef + replace, en una subtransacción que se
-- deshace), mide P2 sobre el dato real del local, aplica el rollback y termina en ROLLBACK. Nunca prod.
-- Se arma con scripts/sql/251_pruebas.py (pega la 251 y su rollback en los marcadores) y se corre con el conector.
-- Resultado: el error final «251-OK …» o «251-FALLAN …» (la transacción se descarta igual).
--
-- MARCADORES: «-- @@251@@» → cuerpo de la 251 sin begin/commit; «-- @@251R@@» → cuerpo del rollback sin begin/commit.
--
-- Todo ficticio. Locales p251a y p251b. Usuarios (JWT simulado): OW owner (el primero activo) · CO contador ·
-- MA manager de A · MB manager de B · JB barman de A, «Jefe de Barra» de A · JC cocina de A, «Jefe de Cocina» de A ·
-- BA barman de A sin marca.
-- Productos de A: B1, B2, B3 (barra), C1 (cocina), S1 (sushi), G1 (general); BB en B.
-- Lugares de A: L1 «Estante» y L2 «Heladera» (barra, «de la planilla»), LC «Cámara» (cocina).
-- Planilla (249): B1 en L1 y G1 en L2. Sugerencia (sin mapear): B2 en L2. Sin ubicar en barra: B3.
begin;
-- @@251@@   (aquí va el cuerpo de la 251 sin begin/commit)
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

insert into public.inv_productos (location_id, nombre, unidad, area, categoria, cuenta_pl, creado_por, creado_rol, costo_manual)
select l, n, u, a, 'alimentos', (select x.id from public.pl_cuentas x where x.tipo = 'costo_ventas' and x.activo order by x.orden limit 1),
       pg_temp.k('OW'), 'owner', 4321
  from (values ('p251a', 'Ficticio 251 B1', 'botella', 'barra'), ('p251a', 'Ficticio 251 B2', 'botella', 'barra'),
               ('p251a', 'Ficticio 251 B3', 'botella', 'barra'), ('p251a', 'Ficticio 251 C1', 'ud', 'cocina'),
               ('p251a', 'Ficticio 251 S1', 'ud', 'sushi'), ('p251a', 'Ficticio 251 G1', 'ud', 'general'),
               ('p251b', 'Ficticio 251 BB', 'ud', 'barra')) v(l, n, u, a);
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
create function pg_temp.err(p jsonb) returns text language sql as $f$ select coalesce(left(p->>'error', 5), 'ACEPTÓ') $f$;
-- un toque: inv_ubicar(local, área, producto, acción, de, a) como X
create function pg_temp.u(p_uid text, p_area text, p_prod text, p_acc text, p_de text, p_a text, p_local text default 'p251a')
returns jsonb language sql as $f$
  select pg_temp.como(pg_temp.k(p_uid), format('public.inv_ubicar(%L, %L, %L::uuid, %L, %L::uuid, %L::uuid)',
                      p_local, p_area, pg_temp.k(p_prod), p_acc, pg_temp.k(p_de), pg_temp.k(p_a))) $f$;
create function pg_temp.des(p_uid text, p_res jsonb) returns jsonb language sql as $f$
  select pg_temp.como(pg_temp.k(p_uid), format('public.inv_ubicar_deshacer(%L::uuid)', p_res->>'accion')) $f$;
create function pg_temp.pend(p_uid text, p_area text) returns jsonb language sql as $f$
  select pg_temp.como(pg_temp.k(p_uid), format('public.inv_ubicar_pendientes(''p251a'', %L)', p_area)) $f$;
create function pg_temp.bus(p_uid text, p_area text) returns jsonb language sql as $f$
  select pg_temp.como(pg_temp.k(p_uid), format('public.inv_ubicar_buscar(''p251a'', %L)', p_area)) $f$;
-- «también está en» de una fila de por confirmar (producto@lugar): claves de lugar
create function pg_temp.ya(p jsonb, p_prod text, p_lugar text) returns text language sql as $f$
  select coalesce(string_agg(kl.k, ',' order by kl.k), '')
    from jsonb_array_elements(p->'por_confirmar') x, jsonb_array_elements(x->'ya_en') y join _k251 kl on kl.id = (y->>'id')::uuid
   where (x->>'producto_id')::uuid = pg_temp.k(p_prod) and (x->>'lugar_id')::uuid = pg_temp.k(p_lugar) $f$;
-- lugares de un producto en la respuesta de «Buscar»
create function pg_temp.bl(p jsonb, p_prod text) returns text language sql as $f$
  select coalesce(string_agg(kl.k, ',' order by kl.k), '')
    from jsonb_array_elements(p) x, jsonb_array_elements(x->'lugares') y join _k251 kl on kl.id = (y->>'id')::uuid
   where (x->>'id')::uuid = pg_temp.k(p_prod) $f$;
-- la fila de la planilla (origen de la 249) activa y sin baja; y cuántas filas activas SIN origen tiene el producto.
-- Funciones (volátiles) y no subconsultas sueltas: una subconsulta en el mismo «perform» que llama a des() ve la foto
-- de ANTES del deshacer (snapshot de la sentencia) — eso hacía fallar 09 y 13 en la ronda 2.
create function pg_temp.origen_ok(p_origen text) returns boolean language sql as $f$
  select coalesce((select activo and baja_en is null and baja_por is null from public.inv_producto_lugar where origen_id = p_origen), false) $f$;
create function pg_temp.sin_origen(p_prod text) returns int language sql as $f$
  select count(*)::int from public.inv_producto_lugar where producto_id = pg_temp.k(p_prod) and activo and origen_id is null $f$;
-- filas (activas o no) de inv_producto_lugar de un producto: deshacer no inserta filas nuevas
create function pg_temp.filas(p_prod text) returns int language sql as $f$
  select count(*)::int from public.inv_producto_lugar where producto_id = pg_temp.k(p_prod) $f$;
-- claves (B1@L1, …) de «por confirmar» y de «sin ubicar»
create function pg_temp.pc(p jsonb) returns text language sql as $f$
  select coalesce(string_agg(kp.k || '@' || kl.k || ':' || left(x->>'fuente', 1), ',' order by kp.k, kl.k), '')
    from jsonb_array_elements(p->'por_confirmar') x join _k251 kp on kp.id = (x->>'producto_id')::uuid
    join _k251 kl on kl.id = (x->>'lugar_id')::uuid $f$;
create function pg_temp.su(p jsonb) returns text language sql as $f$
  select coalesce(string_agg(kp.k, ',' order by kp.k), '')
    from jsonb_array_elements(p->'sin_ubicar') x join _k251 kp on kp.id = (x->>'producto_id')::uuid $f$;
-- dónde está un producto hoy (claves de lugar)
create function pg_temp.donde(p_prod text) returns text language sql as $f$
  select coalesce(string_agg(kl.k, ',' order by kl.k), '')
    from public.inv_producto_lugar pl join _k251 kl on kl.id = pl.lugar_id
   where pl.producto_id = pg_temp.k(p_prod) and pl.activo $f$;
-- foto del local A: pares activos (lugar, producto, orden) + estado de cada propuesta (sin ids nuevos)
create function pg_temp.foto() returns text language sql as $f$
  select md5(coalesce((select string_agg(pl.lugar_id::text || pl.producto_id::text || pl.orden, ',' order by pl.lugar_id, pl.producto_id)
                         from public.inv_producto_lugar pl where pl.location_id = 'p251a' and pl.activo), '')
          || '|' || coalesce((select string_agg(coalesce(r.lugar_id::text, '-') || r.producto_id::text || r.fuente || r.estado
                                                || coalesce(r.lugar_final::text, '-'), ',' order by r.fuente, r.producto_id, r.lugar_id, r.estado)
                                from public.inv_ubicar_propuestas r where r.location_id = 'p251a' and r.estado <> 'anulada'
                                  and not (r.fuente = 'planilla' and r.estado = 'pendiente')), '')) $f$;

-- ── Configuración base ─────────────────────────────────────────────────────────────────────────────────────────────
select pg_temp.como(pg_temp.k('OW'), 'public.inv_conteo_area_configurar(''p251a'', ''barra'', ''2026-11-01'')');
select pg_temp.como(pg_temp.k('OW'), 'public.inv_conteo_area_configurar(''p251a'', ''cocina'', ''2026-11-01'')');
select pg_temp.como(pg_temp.k('OW'), 'public.inv_jefe_area_marcar(''00000000-0000-4000-8251-0000000000e3'', ''p251a'', ''barra'', true)');
select pg_temp.como(pg_temp.k('OW'), 'public.inv_jefe_area_marcar(''00000000-0000-4000-8251-0000000000e4'', ''p251a'', ''cocina'', true)');
insert into _k251 (k, txt) values
  ('L1', pg_temp.como(pg_temp.k('OW'), 'public.inv_lugar_guardar(''p251a'', ''barra'', null, ''Estante ficticio'', 1)')::text),
  ('L2', pg_temp.como(pg_temp.k('OW'), 'public.inv_lugar_guardar(''p251a'', ''barra'', null, ''Heladera ficticia'', 2)')::text),
  ('LC', pg_temp.como(pg_temp.k('OW'), 'public.inv_lugar_guardar(''p251a'', ''cocina'', null, ''Camara ficticia'', 1)')::text);
update _k251 set id = case when txt ~ '^"[0-9a-f-]{36}"$' then trim(both '"' from txt)::uuid end where k in ('L1', 'L2', 'LC');
-- lo que deja la 249: lugares con origen y asignaciones importadas
update public.inv_lugares set origen_id = 't251|lugar|' || nombre where id in (pg_temp.k('L1'), pg_temp.k('L2'), pg_temp.k('LC'));
insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, por, origen_id) values
  ('p251a', pg_temp.k('L1'), pg_temp.k('B1'), 1, pg_temp.k('OW'), 't251|R1|Estante'),
  ('p251a', pg_temp.k('L2'), pg_temp.k('G1'), 1, pg_temp.k('OW'), 't251|R2|Heladera');
-- sugerencia de un «sin mapear» (B2 en la Heladera) cargada como lo hace el dueño de la base
select pg_temp.g('carga1', public.inv_ubicar_propuestas_cargar('p251a', 'barra', pg_temp.k('OW'), jsonb_build_object(
  'version', 1, 'local', 'p251a', 'area', 'barra', 'propuestas', jsonb_build_array(
    jsonb_build_object('origen', 't251|R3|Heladera', 'producto_id', pg_temp.k('B2'), 'lugar_origen', 't251|lugar|Heladera ficticia', 'nombre', 'Planilla ficticia B2'),
    jsonb_build_object('origen', 't251|R4|Heladera', 'producto_id', pg_temp.k('C1'), 'lugar_origen', 't251|lugar|Heladera ficticia', 'nombre', 'x'),
    jsonb_build_object('origen', 't251|R5|Nada', 'producto_id', pg_temp.k('B3'), 'lugar_origen', 't251|lugar|No existe', 'nombre', 'x')))));

insert into _k251 (k, txt) values
  ('cash0', (select count(*)::text from public.cash_movements)),
  ('mov0', (select md5(coalesce(string_agg(m.id::text || m.estado || m.cantidad::text, ',' order by m.id), '')) from public.inv_movimientos m));

-- Casos en una función: la corrida normal la llama una vez y cada mutación otra vez, en una subtransacción.
create function pg_temp.casos() returns void language plpgsql as $casos$
declare a jsonb; b jsonb; f0 text;
begin
-- 01 lo que ve el jefe de Barra
a := pg_temp.pend('JB', 'barra');
perform pg_temp.r('01 jefe de Barra: por confirmar B1@L1 (planilla), B2@L2 (sugerencia), G1@L2 (planilla); sin ubicar B3; ni cocina ni sushi; puede tocar',
  pg_temp.pc(a) = 'B1@L1:p,B2@L2:s,G1@L2:p' and pg_temp.su(a) = 'B3' and jsonb_array_length(a->'lugares') = 2
  and (a->>'puede')::boolean is true and pg_temp.ya(a, 'B1', 'L1') = '', a::text);

-- 02 el jefe de Barra no ve ni toca Cocina; sin marca, contador, manager de otro local y anon tampoco
f0 := pg_temp.foto();
perform pg_temp.r('02 jefe de Barra NO ve ni toca Cocina (42501); BA sin marca, MB y anon no ven ni buscan; CO no toca; nada cambia',
  pg_temp.err(pg_temp.pend('JB', 'cocina')) = '42501' and pg_temp.err(pg_temp.bus('JB', 'cocina')) = '42501'
  and pg_temp.err(pg_temp.u('JB', 'cocina', 'C1', 'aca', null, 'LC')) = '42501'
  and pg_temp.err(pg_temp.pend('BA', 'barra')) = '42501' and pg_temp.err(pg_temp.bus('BA', 'barra')) = '42501'
  and pg_temp.err(pg_temp.u('CO', 'barra', 'B3', 'aca', null, 'L1')) = '42501'
  and pg_temp.err(pg_temp.pend('MB', 'barra')) = '42501' and pg_temp.err(pg_temp.bus('MB', 'barra')) = '42501'
  and pg_temp.como(null, 'public.inv_ubicar_buscar(''p251a'', ''barra'')') ? 'error'
  and pg_temp.err(pg_temp.u('MB', 'barra', 'B3', 'aca', null, 'L1')) = '42501'
  and pg_temp.como(null, 'public.inv_ubicar_pendientes(''p251a'', ''barra'')') ? 'error'
  and pg_temp.err(pg_temp.u('BA', 'barra', 'B3', 'aca', null, 'L1')) = '42501'
  and pg_temp.foto() = f0 and pg_temp.donde('C1') = '');

-- 03 nada de costo ni stock en las respuestas
b := pg_temp.u('JB', 'barra', 'B3', 'aca', null, 'L2');
perform pg_temp.r('03 respuestas SOLO con id, nombre, unidad, lugar, fuente y nombre de la planilla (ni costo, ni proveedor, ni stock)',
  not exists (select 1 from jsonb_object_keys(a) k where k not in ('puede', 'lugares', 'por_confirmar', 'sin_ubicar'))
  and not exists (select 1 from jsonb_array_elements(a->'por_confirmar') x, jsonb_object_keys(x) k
                   where k not in ('producto_id', 'nombre', 'unidad', 'lugar_id', 'fuente', 'nombre_origen', 'ya_en'))
  and not exists (select 1 from jsonb_array_elements(a->'por_confirmar') x, jsonb_array_elements(x->'ya_en') y, jsonb_object_keys(y) k
                   where k not in ('id', 'nombre', 'area'))
  and not exists (select 1 from jsonb_array_elements(pg_temp.bus('JB', 'barra')) x, jsonb_object_keys(x) k
                   where k not in ('id', 'nombre', 'unidad', 'area', 'lugares'))
  and pg_temp.bus('JB', 'barra')::text !~* '(costo|precio|stock|proveedor|4321)'
  and not exists (select 1 from jsonb_array_elements(a->'sin_ubicar') x, jsonb_object_keys(x) k where k not in ('producto_id', 'nombre', 'unidad'))
  and not exists (select 1 from jsonb_array_elements(a->'lugares') x, jsonb_object_keys(x) k where k not in ('id', 'nombre', 'orden'))
  and not exists (select 1 from jsonb_object_keys(b) k where k not in ('accion', 'producto_id', 'lugares'))
  and not exists (select 1 from jsonb_array_elements(b->'lugares') x, jsonb_object_keys(x) k where k not in ('id', 'nombre', 'area'))
  and a::text !~* '(costo|precio|stock|proveedor|supplier|4321)' and b::text !~* '(costo|precio|stock|proveedor|4321)',
  b::text);
perform pg_temp.des('JB', b);

-- 04 ✓ Va acá (planilla): asigna exactamente ese lugar
f0 := pg_temp.foto();
b := pg_temp.u('JB', 'barra', 'B1', 'aca', 'L1', 'L1');
a := pg_temp.pend('JB', 'barra');
perform pg_temp.r('04 «✓ Va acá» de la planilla: B1 queda SOLO en L1 (una fila), sale de por confirmar, propuesta confirmada',
  pg_temp.donde('B1') = 'L1'
  and (select count(*) from public.inv_producto_lugar where producto_id = pg_temp.k('B1') and activo) = 1
  and pg_temp.pc(a) = 'B2@L2:s,G1@L2:p'
  and exists (select 1 from public.inv_ubicar_propuestas where producto_id = pg_temp.k('B1') and fuente = 'planilla'
                and lugar_id = pg_temp.k('L1') and estado = 'confirmada' and lugar_final = pg_temp.k('L1') and resuelto_por = pg_temp.k('JB')),
  coalesce(b::text, '') || ' · ' || pg_temp.donde('B1'));
perform pg_temp.r('05 «Deshacer» del ✓ de la planilla: todo como estaba (foto igual) y B1@L1 vuelve a por confirmar',
  pg_temp.des('JB', b) ? 'accion' and pg_temp.foto() = f0 and pg_temp.pc(pg_temp.pend('JB', 'barra')) = 'B1@L1:p,B2@L2:s,G1@L2:p');

-- 06 ✓ Va acá (sugerencia): suma B2 SOLO a L2; deshacer lo deja como estaba
f0 := pg_temp.foto();
b := pg_temp.u('JB', 'barra', 'B2', 'aca', 'L2', 'L2');
perform pg_temp.r('06 «✓ Va acá» de una sugerencia: B2 queda exactamente en L2, al final de la lista; nadie más cambia',
  pg_temp.donde('B2') = 'L2' and pg_temp.donde('B1') = 'L1' and pg_temp.donde('G1') = 'L2'
  and (select orden from public.inv_producto_lugar where producto_id = pg_temp.k('B2') and activo) = 2
  and (select estado from public.inv_ubicar_propuestas where origen_id = 't251|R3|Heladera') = 'confirmada', b::text);
a := pg_temp.des('JB', b);
perform pg_temp.r('07 «Deshacer» de la sugerencia: B2 en ningún lugar, sugerencia pendiente otra vez, foto igual',
  a ? 'accion' and pg_temp.donde('B2') = '' and pg_temp.foto() = f0
  and (select estado from public.inv_ubicar_propuestas where origen_id = 't251|R3|Heladera') = 'pendiente',
  coalesce(a::text, '') || ' · ' || pg_temp.donde('B2') || ' · ' || (pg_temp.foto() = f0)::text);

-- 08 Otro lugar: G1 sale de L2 y va a L1; deshacer lo devuelve
f0 := pg_temp.foto();
b := pg_temp.u('JB', 'barra', 'G1', 'otro', 'L2', 'L1');
perform pg_temp.r('08 «Otro lugar»: G1 queda SOLO en L1, propuesta de L2 «movida» a L1',
  pg_temp.donde('G1') = 'L1'
  and exists (select 1 from public.inv_ubicar_propuestas where producto_id = pg_temp.k('G1') and lugar_id = pg_temp.k('L2')
                and estado = 'movida' and lugar_final = pg_temp.k('L1')), b::text);
a := pg_temp.des('JB', b);   -- primero el deshacer; después, en otra sentencia, lo que quedó
perform pg_temp.r('09 «Deshacer» de «Otro lugar»: G1 vuelve SOLO a L2 y a por confirmar con LA MISMA fila (origen de la 249), sin filas nuevas; foto igual',
  a ? 'accion' and pg_temp.donde('G1') = 'L2' and pg_temp.foto() = f0
  and pg_temp.pc(pg_temp.pend('JB', 'barra')) like '%G1@L2:p%'
  and pg_temp.origen_ok('t251|R2|Heladera') and pg_temp.sin_origen('G1') = 0 and pg_temp.filas('G1') = 2,
  coalesce(a::text, '') || ' · ' || pg_temp.donde('G1') || ' · filas ' || pg_temp.filas('G1') || ' · foto ' || (pg_temp.foto() = f0)::text
  || ' · origen ' || pg_temp.origen_ok('t251|R2|Heladera')::text || ' · sin origen ' || pg_temp.sin_origen('G1'));

-- 10 área del producto (247): cocina o sushi no van en Barra; tampoco un producto que ya está en la otra área
f0 := pg_temp.foto();
perform pg_temp.r('10 C1 (cocina) y S1 (sushi) NO van en un lugar de Barra (22023), ni siendo owner; nada cambia',
  pg_temp.err(pg_temp.u('OW', 'barra', 'C1', 'aca', null, 'L1')) = '22023'
  and pg_temp.err(pg_temp.u('OW', 'barra', 'S1', 'otro', null, 'L2')) = '22023'
  and pg_temp.err(pg_temp.u('JB', 'barra', 'C1', 'aca', null, 'L1')) = '22023'
  and pg_temp.donde('C1') = '' and pg_temp.donde('S1') = '' and pg_temp.foto() = f0);
perform pg_temp.r('11 G1 (general, ya en Barra) NO se ubica en Cocina (23505); un lugar de otra área como destino tampoco (22023)',
  pg_temp.err(pg_temp.u('JC', 'cocina', 'G1', 'aca', null, 'LC')) = '23505'
  and pg_temp.err(pg_temp.u('JB', 'barra', 'B3', 'aca', null, 'LC')) = '22023'
  and pg_temp.err(pg_temp.u('OW', 'barra', 'BB', 'aca', null, 'L1')) = '22023'
  and pg_temp.foto() = f0);

-- 12 ✗ No se guarda en esta área (sin ubicar y por confirmar)
f0 := pg_temp.foto();
b := pg_temp.u('JB', 'barra', 'B3', 'fuera', null, null);
a := pg_temp.pend('JB', 'barra');
perform pg_temp.r('12 «✗ No se guarda en esta área» saca B3 de sin ubicar; deshacer lo devuelve (foto igual)',
  pg_temp.su(a) = '' and pg_temp.des('JB', b) ? 'accion' and pg_temp.su(pg_temp.pend('JB', 'barra')) = 'B3' and pg_temp.foto() = f0);
b := pg_temp.u('JB', 'barra', 'G1', 'fuera', 'L2', null);
perform pg_temp.g('13antes', to_jsonb(pg_temp.donde('G1') = '' and pg_temp.pc(pg_temp.pend('JB', 'barra')) = 'B1@L1:p,B2@L2:s'
                                       and not pg_temp.origen_ok('t251|R2|Heladera')));
a := pg_temp.des('JB', b);
perform pg_temp.r('13 «✗» de un producto de la planilla: sale de todos los lugares de Barra y de por confirmar; deshacer = como estaba (misma fila)',
  pg_temp.j('13antes') = 'true'::jsonb
  and a ? 'accion' and pg_temp.donde('G1') = 'L2' and pg_temp.foto() = f0
  and pg_temp.origen_ok('t251|R2|Heladera') and pg_temp.sin_origen('G1') = 0 and pg_temp.filas('G1') = 2,
  pg_temp.j('13antes')::text || ' · ' || coalesce(a::text, '') || ' · ' || pg_temp.donde('G1') || ' · filas ' || pg_temp.filas('G1')
  || ' · foto ' || (pg_temp.foto() = f0)::text || ' · origen ' || pg_temp.origen_ok('t251|R2|Heladera')::text);

-- 14 Deshacer: solo quien lo hizo y solo si nada cambió después
b := pg_temp.u('JB', 'barra', 'B3', 'aca', null, 'L1');
a := pg_temp.u('JB', 'barra', 'B3', 'aca', null, 'L2');
perform pg_temp.r('14 Deshacer: otro usuario NO (42501); el toque viejo con uno posterior NO (40001); el último sí, y después el viejo',
  pg_temp.err(pg_temp.des('OW', a)) = '42501' and pg_temp.err(pg_temp.des('JB', b)) = '40001'
  and pg_temp.des('JB', a) ? 'accion' and pg_temp.donde('B3') = 'L1'
  and pg_temp.des('JB', b) ? 'accion' and pg_temp.donde('B3') = ''
  and pg_temp.err(pg_temp.des('JB', b)) = '22023' and pg_temp.foto() = f0);

-- 15 Buscar y mover: sacar, sumar a otro lugar; manager del local y owner en todas las áreas
b := pg_temp.u('MA', 'barra', 'B1', 'aca', null, 'L2');
perform pg_temp.r('15b «también está en»: B1@L1 (por confirmar) dice L2 y no L1; «Buscar» (jefe y contador) da L1 y L2',
  pg_temp.ya(pg_temp.pend('JB', 'barra'), 'B1', 'L1') = 'L2' and pg_temp.ya(pg_temp.pend('CO', 'barra'), 'B1', 'L1') = 'L2'
  and pg_temp.bl(pg_temp.bus('JB', 'barra'), 'B1') = 'L1,L2' and pg_temp.bl(pg_temp.bus('CO', 'barra'), 'B1') = 'L1,L2'
  and pg_temp.ya(pg_temp.pend('JB', 'barra'), 'B2', 'L2') = '',
  pg_temp.pend('JB', 'barra')::text);
a := pg_temp.u('MA', 'barra', 'B1', 'sacar', 'L1', null);
perform pg_temp.r('15 buscar: el manager suma B1 a L2 (sigue en L1) y después lo saca de L1 → solo L2; el owner ubica C1 en Cocina',
  pg_temp.donde('B1') = 'L2'
  and (b->'lugares') @> jsonb_build_array(jsonb_build_object('id', pg_temp.k('L1'))) and jsonb_array_length(b->'lugares') = 2
  and pg_temp.u('OW', 'cocina', 'C1', 'aca', null, 'LC') ? 'accion' and pg_temp.donde('C1') = 'LC'
  and pg_temp.u('JC', 'cocina', 'S1', 'aca', null, 'LC') ? 'accion' and pg_temp.donde('S1') = 'LC',
  coalesce(b::text, '') || ' · ' || coalesce(a::text, ''));

-- 16 carga de sugerencias (dueño de la base): repetible, saltea lo que no cumple; sin EXECUTE para la API
a := public.inv_ubicar_propuestas_cargar('p251a', 'barra', pg_temp.k('OW'), jsonb_build_object(
  'version', 1, 'local', 'p251a', 'area', 'barra', 'propuestas', jsonb_build_array(
    jsonb_build_object('origen', 't251|R3|Heladera', 'producto_id', pg_temp.k('B2'), 'lugar_origen', 't251|lugar|Heladera ficticia', 'nombre', 'x'))));
perform pg_temp.r('16 carga: 1.ª vez 1 cargada, cocina en barra y lugar desconocido salteados; 2.ª vez «ya estaba»; la API no la ejecuta',
  pg_temp.j('carga1') @> '{"cargadas": 1, "area_distinta": 1, "sin_lugar": 1}' and a @> '{"cargadas": 0, "ya_estaban": 1}'
  and not has_function_privilege('authenticated', 'public.inv_ubicar_propuestas_cargar(text,text,uuid,jsonb)', 'execute')
  and not has_function_privilege('anon', 'public.inv_ubicar(text,text,uuid,text,uuid,uuid)', 'execute')
  and not has_table_privilege('authenticated', 'public.inv_ubicar_propuestas', 'select')
  and pg_temp.err(pg_temp.como(pg_temp.k('OW'), 'public.inv_ubicar_propuestas_cargar(''p251a'', ''barra'', null, ''{}''::jsonb)')) = '42501',
  pg_temp.j('carga1')::text || ' · ' || a::text);

-- 18 el contador lee todo (sin botones: «puede» = false) y no toca ni deshace
b := pg_temp.u('JB', 'barra', 'B3', 'aca', null, 'L1');
a := pg_temp.pend('CO', 'barra');
perform pg_temp.r('18 contador: lee por confirmar, sin ubicar y Buscar de las dos áreas con «puede» = false; tocar y deshacer dan 42501',
  not (a ? 'error') and (a->>'puede')::boolean is false and pg_temp.pc(a) = pg_temp.pc(pg_temp.pend('JB', 'barra'))
  and pg_temp.su(a) = pg_temp.su(pg_temp.pend('JB', 'barra'))
  and not (pg_temp.pend('CO', 'cocina') ? 'error') and (pg_temp.pend('CO', 'cocina')->>'puede')::boolean is false
  and jsonb_typeof(pg_temp.bus('CO', 'barra')) = 'array' and jsonb_typeof(pg_temp.bus('CO', 'cocina')) = 'array'
  and (pg_temp.pend('MA', 'barra')->>'puede')::boolean is true
  and pg_temp.err(pg_temp.u('CO', 'barra', 'B3', 'sacar', 'L1', null)) = '42501'
  and pg_temp.err(pg_temp.des('CO', b)) = '42501' and pg_temp.donde('B3') = 'L1',
  a::text);
perform pg_temp.des('JB', b);

-- 17 ni Caja ni movimientos de stock
perform pg_temp.r('17 nada en cash_movements (I5) ni en inv_movimientos',
  (select count(*)::text from public.cash_movements) = (select txt from _k251 where k = 'cash0')
  and (select md5(coalesce(string_agg(m.id::text || m.estado || m.cantidad::text, ',' order by m.id), '')) from public.inv_movimientos m)
      = (select txt from _k251 where k = 'mov0'));
end $casos$;

-- ── Corrida normal ─────────────────────────────────────────────────────────────────────────────────────────────────
do $$ declare v jsonb; begin
  begin
    perform pg_temp.casos();
    v := coalesce((select jsonb_agg(jsonb_build_object('caso', caso, 'ok', ok, 'detalle', case when not ok then left(detalle, 400) end) order by n) from _r251), '[]');
    raise exception 'deshacer-corrida';
  exception when others then
    if sqlerrm <> 'deshacer-corrida' then v := jsonb_build_array(jsonb_build_object('caso', 'ERROR', 'ok', false, 'detalle', sqlerrm)); end if;
  end;
  perform pg_temp.g('normal', v);
end $$;

-- ── Mutaciones (función de la 251 rota a propósito; tiene que caer al menos el caso esperado) ─────────────────────
create temp table _m251 (n serial, nombre text, fn text, viejo text, nuevo text, esperado text) on commit drop;
insert into _m251 (nombre, fn, viejo, nuevo, esperado) values
  ('jefe_barra_ve_cocina', 'public.inv_ubicar_pendientes(text,text)',
   'if not (public._inv_puede_configurar(p_local, p_area) or public._inv_conteo_gerencia(p_local)) then',
   'if not (public._inv_puede_configurar(p_local, ''barra'') or public._inv_puede_configurar(p_local, ''cocina'') or public._inv_conteo_gerencia(p_local)) then', '02'),
  ('buscar_sin_permiso', 'public.inv_ubicar_buscar(text,text)',
   'if not (public._inv_puede_configurar(p_local, p_area) or public._inv_conteo_gerencia(p_local)) then', 'if false then', '02'),
  ('contador_no_lee', 'public.inv_ubicar_pendientes(text,text)',
   'or public._inv_conteo_gerencia(p_local)) then', ') then', '18'),
  ('contador_toca', 'public.inv_ubicar(text,text,uuid,text,uuid,uuid)',
   'if not public._inv_puede_configurar(p_local, p_area) then',
   'if not (public._inv_puede_configurar(p_local, p_area) or public._inv_conteo_gerencia(p_local)) then', '18'),
  ('puede_siempre', 'public.inv_ubicar_pendientes(text,text)',
   '''puede'', public._inv_puede_configurar(p_local, p_area),', '''puede'', true,', '18'),
  ('ya_en_incluye_el_mismo_lugar', 'public.inv_ubicar_pendientes(text,text)',
   'and o.location_id = p_local and o.id <> x.lugar_id)', 'and o.location_id = p_local)', '15b'),
  ('jefe_barra_toca_cocina', 'public.inv_ubicar(text,text,uuid,text,uuid,uuid)',
   'if not public._inv_puede_configurar(p_local, p_area) then',
   'if not (public._inv_puede_configurar(p_local, ''barra'') or public._inv_puede_configurar(p_local, ''cocina'')) then', '02'),
  ('pendientes_trae_costo', 'public.inv_ubicar_pendientes(text,text)',
   '''nombre'', p.nombre, ''unidad'', p.unidad) order by p.nombre, p.id)',
   '''nombre'', p.nombre, ''unidad'', p.unidad, ''costo'', p.costo_manual) order by p.nombre, p.id)', '03'),
  ('aca_va_al_primer_lugar', 'public.inv_ubicar(text,text,uuid,text,uuid,uuid)',
   'values (p_local, p_a, p_producto,',
   'values (p_local, (select x.id from public.inv_lugares x where x.location_id = p_local and x.area = p_area and x.baja_en is null order by x.orden limit 1), p_producto,', '06'),
  ('aca_no_resuelve_planilla', 'public.inv_ubicar(text,text,uuid,text,uuid,uuid)',
   'and (p_accion = ''fuera'' or q.lugar_id = coalesce(p_de, p_a))', 'and false', '04'),
  ('deshacer_no_restaura_propuestas', 'public.inv_ubicar_deshacer(uuid)',
   'set estado = x ->> ''estado'',', 'set estado = estado,', '05'),
  ('deshacer_no_restaura_bajas', 'public.inv_ubicar_deshacer(uuid)',
   'where id = any (a.pl_bajas) and not activo;', 'where false;', '09'),
  ('deshacer_inserta_fila_nueva', 'public.inv_ubicar_deshacer(uuid)',
   'update public.inv_producto_lugar set activo = true, baja_por = null, baja_en = null
   where id = any (a.pl_bajas) and not activo;',
   'insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, por)
   select location_id, lugar_id, producto_id, orden, auth.uid() from public.inv_producto_lugar where id = any (a.pl_bajas);', '09'),
  ('deshacer_no_saca_altas', 'public.inv_ubicar_deshacer(uuid)',
   'where id = any (a.pl_altas) and activo;', 'where false;', '07'),
  ('area_del_producto_no_se_controla', 'public.inv_ubicar(text,text,uuid,text,uuid,uuid)',
   'if not public._inv_area_admite(p_area, v_prod.area) then
      raise exception ''el producto', 'if false then
      raise exception ''el producto', '10'),
  ('otra_area_pasa', 'public.inv_ubicar(text,text,uuid,text,uuid,uuid)',
   'and o.location_id = p_local and o.area <> p_area) then
      raise exception ''el producto «%» ya se cuenta', 'and false) then
      raise exception ''el producto «%» ya se cuenta', '11'),
  ('deshacer_sin_control_posterior', 'public.inv_ubicar_deshacer(uuid)', 'and o.deshecha_en is null and o.n > a.n)', 'and false)', '14'),
  ('deshacer_cualquiera', 'public.inv_ubicar_deshacer(uuid)', 'or a.por is distinct from auth.uid() then', 'then', '14'),
  ('fuera_no_saca_de_sin_ubicar', 'public.inv_ubicar_pendientes(text,text)',
   '((r.fuente = ''fuera_area'' and r.estado = ''descartada'')', '((false)', '12');

do $$
declare m record; f text; v_res text := ''; v_caen text;
begin
  for m in select * from _m251 order by n loop
    begin
      f := pg_get_functiondef(m.fn::regprocedure);
      if position(m.viejo in f) = 0 then
        v_res := v_res || m.nombre || ' ANCLA MAL; ';
        raise exception 'deshacer-mutacion';
      end if;
      execute replace(f, m.viejo, m.nuevo);
      delete from _r251;
      perform pg_temp.casos();
      select coalesce(string_agg(split_part(caso, ' ', 1), ',' order by n), '') into v_caen from _r251 where not ok;
      v_res := v_res || m.nombre || ' → caen [' || v_caen || ']'
               || case when (',' || v_caen || ',') like ('%,' || m.esperado || ',%') then '' else ' NO MUERDE (esperado ' || m.esperado || ')' end || '; ';
      raise exception 'deshacer-mutacion';
    exception when others then
      if sqlerrm <> 'deshacer-mutacion' then v_res := v_res || m.nombre || ' ERROR ' || left(sqlerrm, 200) || '; '; end if;
    end;
  end loop;
  perform set_config('t251.mut', v_res, true);
end $$;

-- ── P2: dato real del local (solo lectura, como owner) ─────────────────────────────────────────────────────────────
do $$
declare t0 timestamptz; v jsonb; v_res text := '';
begin
  for v in select to_jsonb(x) from (select distinct location_id l, area a from public.inv_lugares
                                     where baja_en is null and location_id not like 'p251%') x loop
    t0 := clock_timestamp();
    v := pg_temp.como(pg_temp.k('OW'), format('public.inv_ubicar_pendientes(%L, %L)', v->>'l', v->>'a')) || jsonb_build_object('l', v->>'l', 'a', v->>'a');
    v_res := v_res || format('%s/%s: %s lugares · %s por confirmar · %s sin ubicar · %s ms; ', v->>'l', v->>'a',
      jsonb_array_length(v->'lugares'), jsonb_array_length(v->'por_confirmar'), jsonb_array_length(v->'sin_ubicar'),
      round(extract(epoch from clock_timestamp() - t0) * 1000));
  end loop;
  perform set_config('t251.p2', v_res, true);
end $$;

-- ── Vuelta atrás ───────────────────────────────────────────────────────────────────────────────────────────────────
-- @@251R@@   (aquí va el cuerpo del rollback sin begin/commit)
select pg_temp.g('rollback', to_jsonb(to_regclass('public.inv_ubicar_propuestas') is null and to_regclass('public.inv_ubicar_acciones') is null
  and to_regprocedure('public.inv_ubicar(text,text,uuid,text,uuid,uuid)') is null
  and to_regprocedure('public.inv_ubicar_pendientes(text,text)') is null
  and to_regprocedure('public.inv_ubicar_buscar(text,text)') is null
  and to_regprocedure('public.inv_ubicar_deshacer(uuid)') is null
  and to_regprocedure('public.inv_ubicar_propuestas_cargar(text,text,uuid,jsonb)') is null
  and to_regprocedure('public._inv_ubicar_planilla_pendientes(text,text)') is null
  and to_regprocedure('public._inv_area_admite(text,text)') is not null));

do $$
declare
  v_esp constant int := 19; v_n jsonb := pg_temp.j('normal'); v_tot int; v_ok int; v_mal text; v_mut text := current_setting('t251.mut', true);
begin
  select count(*), count(*) filter (where (x->>'ok')::boolean),
         string_agg(x->>'caso' || coalesce(' — ' || (x->>'detalle'), ''), ' | ') filter (where not (x->>'ok')::boolean)
    into v_tot, v_ok, v_mal from jsonb_array_elements(v_n) x;
  if v_tot <> v_esp or v_ok <> v_esp or v_mut ~ '(NO MUERDE|ANCLA MAL|ERROR)' or pg_temp.j('rollback') <> 'true'::jsonb then
    raise exception '251-FALLAN: pasaron % de % · fallan: % · mutaciones: % · rollback: % · P2: %', v_ok, v_esp, v_mal, v_mut,
      pg_temp.j('rollback'), current_setting('t251.p2', true);
  end if;
  raise exception '251-OK: pasaron % de % · mutaciones: % · rollback ok · P2: %', v_ok, v_esp, v_mut, current_setting('t251.p2', true);
end $$;
rollback;
