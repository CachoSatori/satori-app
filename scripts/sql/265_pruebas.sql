-- 265_pruebas · Conteo: agregar en el momento un producto que falta en el lugar (aparato), «por confirmar» y sus toques.
-- STAGING (con la 244, 247, 251 y 254 aplicadas) en UNA transacción descartada: aplica la 265, corre los casos, cada
-- MUTACIÓN (función rota a propósito con pg_get_functiondef + replace, en una subtransacción que se deshace), mide P2
-- sobre el dato real, aplica el rollback y termina en ROLLBACK. Nunca prod.
-- Se arma con scripts/sql/265_pruebas.py (pega la 265 y su rollback en los marcadores) y se corre con el conector.
-- Resultado: el error final «265-OK …» o «265-FALLAN …» (la transacción se descarta igual).
--
-- MARCADORES: «-- @@265@@» → cuerpo de la 265 sin begin/commit; «-- @@265R@@» → cuerpo del rollback sin begin/commit.
--
-- Todo ficticio. Locales p265a y p265b. OW owner (el primero activo) · MA manager de A · CO contador.
-- Aparatos (credencial conocida): D1 de A solo Barra · D2 de A Barra y Cocina · DR revocado · DV vencido · DB de B.
-- Empleados: E1 de A, EB de B. Productos de A: B1, B2 (barra), C1 (cocina), G1 (general), BX (barra, inactivo); BB de B.
-- Lugares de A: L1 «Estante» y L2 «Heladera» (barra), LC «Cámara» (cocina). B1 ya está en L1. LB en B.
begin;
-- @@265@@   (aquí va el cuerpo de la 265 sin begin/commit)
create temp table _r265 (n serial, caso text, ok boolean, detalle text) on commit drop;
grant all on _r265 to anon, authenticated;
grant usage on sequence _r265_n_seq to anon, authenticated;
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r265 (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det) $f$;
create temp table _k265 (k text primary key, id uuid, txt text) on commit drop;
grant select on _k265 to anon, authenticated;
create function pg_temp.k(p_k text) returns uuid language sql stable as $f$ select id from _k265 where k = p_k $f$;
create function pg_temp.j(p_k text) returns jsonb language sql stable as $f$ select txt::jsonb from _k265 where k = p_k $f$;
create function pg_temp.g(p_k text, p jsonb) returns void language sql as $f$
  insert into _k265 (k, txt) values (p_k, p::text) on conflict (k) do update set txt = excluded.txt $f$;
insert into _k265 (k, id) values
  ('OW', (select p.id from public.profiles p where p.is_active and p.role::text = 'owner' order by p.id limit 1)),
  ('MA', '00000000-0000-4000-8265-0000000000a1'), ('CO', '00000000-0000-4000-8265-0000000000c0'),
  ('E1', '00000000-0000-4000-8265-0000000000e1'), ('EB', '00000000-0000-4000-8265-0000000000eb');

insert into public.locations (id, name) values ('p265a', 'Local Ficticio A'), ('p265b', 'Local Ficticio B') on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data)
select id, json_build_object('full_name', 'Ficticio ' || k)::jsonb from _k265 where k in ('MA', 'CO');
update public.profiles p set role = x.rol::public.user_role, is_active = true
  from (values ('MA', 'manager'), ('CO', 'contador')) x(k, rol) where p.id = pg_temp.k(x.k);
delete from public.profile_locations where profile_id in (pg_temp.k('MA'), pg_temp.k('CO'));
insert into public.profile_locations (profile_id, location_id, principal) values (pg_temp.k('MA'), 'p265a', true), (pg_temp.k('CO'), 'p265a', true);
insert into public.employees (id, full_name, role, is_active, location_id) values
  (pg_temp.k('E1'), 'Ana Ficticia', 'barman', true, 'p265a'), (pg_temp.k('EB'), 'Beto Ficticio', 'barman', true, 'p265b');

insert into public.inv_productos (location_id, nombre, unidad, area, categoria, cuenta_pl, creado_por, creado_rol, costo_manual, activo)
select l, n, u, a, 'alimentos', (select x.id from public.pl_cuentas x where x.tipo = 'costo_ventas' and x.activo order by x.orden limit 1),
       pg_temp.k('OW'), 'owner', 4321, act
  from (values ('p265a', 'Ficticio 265 B1', 'botella', 'barra', true), ('p265a', 'Ficticio 265 B2', 'botella', 'barra', true),
               ('p265a', 'Ficticio 265 C1', 'ud', 'cocina', true), ('p265a', 'Ficticio 265 G1', 'ud', 'general', true),
               ('p265a', 'Ficticio 265 BX', 'ud', 'barra', false), ('p265b', 'Ficticio 265 BB', 'ud', 'barra', true)) v(l, n, u, a, act);
insert into _k265 (k, id) select right(nombre, 2), id from public.inv_productos where nombre like 'Ficticio 265 __';
insert into public.inv_lugares (location_id, area, nombre, orden, creado_por) values
  ('p265a', 'barra', 'Estante 265', 1, pg_temp.k('OW')), ('p265a', 'barra', 'Heladera 265', 2, pg_temp.k('OW')),
  ('p265a', 'cocina', 'Cámara 265', 1, pg_temp.k('OW')), ('p265b', 'barra', 'Estante B 265', 1, pg_temp.k('OW'));
insert into _k265 (k, id) select case nombre when 'Estante 265' then 'L1' when 'Heladera 265' then 'L2' when 'Cámara 265' then 'LC' else 'LB' end, id
  from public.inv_lugares where nombre like '% 265' and location_id like 'p265%';
insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, por) values
  ('p265a', pg_temp.k('L1'), pg_temp.k('B1'), 1, pg_temp.k('OW'));
insert into public.inv_conteo_areas (location_id, area, arranque, activo, por) values
  ('p265a', 'barra', current_date - 30, true, pg_temp.k('OW')), ('p265a', 'cocina', current_date - 30, true, pg_temp.k('OW')),
  ('p265b', 'barra', current_date - 30, true, pg_temp.k('OW'))
  on conflict (location_id, area) do update set activo = true;
-- aparatos con credencial conocida (la base guarda solo la huella)
insert into public.inv_dispositivos (location_id, nombre, areas, huella, habilitado_por, habilitado_en, vence_en, revocado_en, ultimo_uso)
select l, n, a, encode(sha256(convert_to(c, 'UTF8')), 'hex'), pg_temp.k('OW'), he, ve, rv, now()
  from (values ('p265a', 'Tablet 265 D1', array['barra'], repeat('1', 40), now(), now() + interval '180 days', null::timestamptz),
               ('p265a', 'Tablet 265 D2', array['barra', 'cocina'], repeat('2', 40), now(), now() + interval '180 days', null),
               ('p265a', 'Tablet 265 DR', array['barra'], repeat('3', 40), now(), now() + interval '180 days', now()),
               ('p265a', 'Tablet 265 DV', array['barra'], repeat('4', 40), now() - interval '200 days', now() - interval '1 day', null),
               ('p265b', 'Tablet 265 DB', array['barra'], repeat('5', 40), now(), now() + interval '180 days', null)) v(l, n, a, c, he, ve, rv);
insert into _k265 (k, id) select right(nombre, 2), id from public.inv_dispositivos where nombre like 'Tablet 265 %';
create function pg_temp.cred(p_k text) returns text language sql immutable as $f$
  select repeat(case p_k when 'D1' then '1' when 'D2' then '2' when 'DR' then '3' when 'DV' then '4' else '5' end, 40) $f$;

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
-- agregar como anon (el aparato no tiene sesión)
create function pg_temp.ag(p_ap text, p_lugar text, p_prod text, p_emp text default 'E1') returns jsonb language sql as $f$
  select pg_temp.como(null, format('public.inv_aparato_agregar(%L, %L::uuid, %L::uuid, %L::uuid)',
                      pg_temp.cred(p_ap), pg_temp.k(p_lugar), pg_temp.k(p_prod), pg_temp.k(p_emp))) $f$;
create function pg_temp.prods(p_ap text, p_area text) returns jsonb language sql as $f$
  select pg_temp.como(null, format('public.inv_aparato_productos(%L, %L)', pg_temp.cred(p_ap), p_area)) $f$;
create function pg_temp.cat(p_ap text, p_area text) returns jsonb language sql as $f$
  select pg_temp.como(null, format('public.inv_aparato_catalogo(%L, %L)', pg_temp.cred(p_ap), p_area)) $f$;
create function pg_temp.pend(p_uid text, p_area text) returns jsonb language sql as $f$
  select pg_temp.como(pg_temp.k(p_uid), format('public.inv_ubicar_pendientes(''p265a'', %L)', p_area)) $f$;
create function pg_temp.u(p_uid text, p_area text, p_prod text, p_acc text, p_de text, p_a text) returns jsonb language sql as $f$
  select pg_temp.como(pg_temp.k(p_uid), format('public.inv_ubicar(''p265a'', %L, %L::uuid, %L, %L::uuid, %L::uuid)',
                      p_area, pg_temp.k(p_prod), p_acc, pg_temp.k(p_de), pg_temp.k(p_a))) $f$;
create function pg_temp.des(p_uid text, p_res jsonb) returns jsonb language sql as $f$
  select pg_temp.como(pg_temp.k(p_uid), format('public.inv_ubicar_deshacer(%L::uuid)', p_res->>'accion')) $f$;
-- claves de «por confirmar» (producto@lugar:fuente) y productos de un lugar en el catálogo del conteo
create function pg_temp.pc(p jsonb) returns text language sql as $f$
  select coalesce(string_agg(kp.k || '@' || kl.k || ':' || left(x->>'fuente', 1), ',' order by kp.k, kl.k), '')
    from jsonb_array_elements(p->'por_confirmar') x join _k265 kp on kp.id = (x->>'producto_id')::uuid
    join _k265 kl on kl.id = (x->>'lugar_id')::uuid $f$;
create function pg_temp.enlugar(p jsonb, p_lugar text) returns text language sql as $f$
  select coalesce(string_agg(kp.k, ',' order by (y->>'orden')::int), '')
    from jsonb_array_elements(p->'lugares') x, jsonb_array_elements(x->'productos') y join _k265 kp on kp.id = (y->>'id')::uuid
   where (x->>'id')::uuid = pg_temp.k(p_lugar) $f$;
create function pg_temp.pk(p jsonb) returns text language sql as $f$
  select coalesce(string_agg(kp.k, ',' order by kp.k), '') from jsonb_array_elements(p) x join _k265 kp on kp.id = (x->>'id')::uuid $f$;
create function pg_temp.donde(p_prod text) returns text language sql as $f$
  select coalesce(string_agg(kl.k, ',' order by kl.k), '') from public.inv_producto_lugar pl join _k265 kl on kl.id = pl.lugar_id
   where pl.producto_id = pg_temp.k(p_prod) and pl.activo $f$;
create function pg_temp.props(p_prod text) returns int language sql as $f$
  select count(*)::int from public.inv_ubicar_propuestas where producto_id = pg_temp.k(p_prod) and fuente = 'aparato' $f$;

insert into _k265 (k, txt) values ('cash0', (select count(*)::text from public.cash_movements));

create function pg_temp.casos() returns void language plpgsql as $casos$
declare a jsonb; b jsonb; c jsonb;
begin
-- 01 catálogo del área para agregar: barra admite barra y general (no cocina, no inactivo, no otro local); sin costo
a := pg_temp.prods('D1', 'barra');
perform pg_temp.r('01 productos del área (D1 barra): B1,B2,G1; sin C1, BX ni BB; nunca costo ni stock',
  pg_temp.pk(a) = 'B1,B2,G1' and a::text not like '%4321%' and a::text not like '%costo%' and a::text not like '%stock%', a::text);

-- 02 aparato revocado, vencido y área que no es del aparato: 42501 (productos y agregar)
perform pg_temp.r('02 revocado / vencido / área ajena: 42501; nada se agrega',
  pg_temp.err(pg_temp.prods('DR', 'barra')) = '42501' and pg_temp.err(pg_temp.prods('DV', 'barra')) = '42501'
  and pg_temp.err(pg_temp.prods('D1', 'cocina')) = '42501'
  and pg_temp.err(pg_temp.ag('DR', 'L2', 'B2')) = '42501' and pg_temp.err(pg_temp.ag('DV', 'L2', 'B2')) = '42501'
  and pg_temp.err(pg_temp.ag('D1', 'LC', 'G1')) = '42501' and pg_temp.err(pg_temp.ag('DB', 'L2', 'B2')) = '42501'
  and pg_temp.donde('B2') = '' and pg_temp.props('B2') = 0, null);

-- 03 producto que no corresponde: de cocina en barra, inactivo, de otro local, empleado de otro local: 22023
perform pg_temp.r('03 cocina en barra / inactivo / de otro local / empleado ajeno: 22023',
  pg_temp.err(pg_temp.ag('D1', 'L2', 'C1')) = '22023' and pg_temp.err(pg_temp.ag('D1', 'L2', 'BX')) = '22023'
  and pg_temp.err(pg_temp.ag('D1', 'L2', 'BB')) = '22023' and pg_temp.err(pg_temp.ag('D1', 'L2', 'B2', 'EB')) = '22023'
  and pg_temp.donde('C1') = '' and pg_temp.props('B2') = 0, null);

-- 04 agregar B2 a la Heladera: queda en el lugar YA (catálogo del conteo, al final), en «por confirmar» con rastro
a := pg_temp.ag('D1', 'L2', 'B2');
b := pg_temp.cat('D2', 'barra');
c := pg_temp.pend('OW', 'barra');
perform pg_temp.r('04 agregar: en L2 para contar (en otro aparato también) y «por confirmar» B2@L2 con quién, aparato y cuándo',
  (a->>'ya_estaba')::boolean is false and (a->'producto'->>'orden')::int = 1 and pg_temp.enlugar(b, 'L2') = 'B2'
  and pg_temp.pc(c) = 'B2@L2:a'
  and (select x->>'agregado_por' = 'Ana F.' and x->>'aparato' = 'Tablet 265 D1' and x->>'agregado_en' is not null
         from jsonb_array_elements(c->'por_confirmar') x limit 1)
  and (select empleado_id = pg_temp.k('E1') and aparato_id = pg_temp.k('D1') and creado_por is null and estado = 'pendiente'
         from public.inv_ubicar_propuestas where fuente = 'aparato' and producto_id = pg_temp.k('B2')),
  a::text || ' · ' || c::text);

-- 05 duplicado: agregar otra vez el mismo producto al mismo lugar no crea filas
a := pg_temp.ag('D2', 'L2', 'B2');
perform pg_temp.r('05 duplicado: ya_estaba, una sola fila y una sola propuesta',
  (a->>'ya_estaba')::boolean is true and pg_temp.props('B2') = 1
  and (select count(*) from public.inv_producto_lugar where producto_id = pg_temp.k('B2') and activo) = 1, a::text);

-- 06 dos estantes: B1 (ya en L1) se puede sumar a L2; queda en los dos
a := pg_temp.ag('D1', 'L2', 'B1');
perform pg_temp.r('06 un producto en dos estantes: B1 en L1 y L2', pg_temp.donde('B1') = 'L1,L2' and (a->'producto'->>'orden')::int = 2, a::text);

-- 07 otra área: G1 en la Cámara (cocina) no se agrega a barra (23505) y no sale en el catálogo de barra
insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, por)
select 'p265a', pg_temp.k('LC'), pg_temp.k('G1'), 1, pg_temp.k('OW')
 where not exists (select 1 from public.inv_producto_lugar where lugar_id = pg_temp.k('LC') and producto_id = pg_temp.k('G1') and activo);
perform pg_temp.r('07 producto que se cuenta en la otra área: 23505 y fuera del catálogo para agregar',
  pg_temp.err(pg_temp.ag('D1', 'L2', 'G1')) = '23505' and pg_temp.pk(pg_temp.prods('D1', 'barra')) = 'B1,B2', null);

-- 08 «✓ Va acá» (owner): confirma; sale de «por confirmar»; sigue en el lugar; deshacer lo devuelve a pendiente
a := pg_temp.u('OW', 'barra', 'B2', 'aca', 'L2', 'L2');
b := pg_temp.pend('OW', 'barra');
c := pg_temp.des('OW', a);
perform pg_temp.r('08 «Va acá» confirma (sin fila nueva); «Deshacer» la vuelve a «por confirmar»',
  a ? 'accion' and position('B2@L2' in pg_temp.pc(b)) = 0 and pg_temp.donde('B2') = 'L2'
  and c ? 'accion' and position('B2@L2:a' in pg_temp.pc(pg_temp.pend('OW', 'barra'))) > 0, a::text || ' · ' || c::text);

-- 09 «Sacar» (manager del local): sale del lugar y de «por confirmar» (descartada)
a := pg_temp.u('MA', 'barra', 'B1', 'sacar', 'L2', null);
perform pg_temp.r('09 manager saca B1 de L2: deja de estar ahí y la propuesta queda descartada',
  a ? 'accion' and pg_temp.donde('B1') = 'L1' and position('B1@L2' in pg_temp.pc(pg_temp.pend('OW', 'barra'))) = 0
  and (select estado from public.inv_ubicar_propuestas where fuente = 'aparato' and producto_id = pg_temp.k('B1')) = 'descartada', a::text);

-- 10 «Otro lugar»: B2 de L2 a L1 → movida
a := pg_temp.u('OW', 'barra', 'B2', 'otro', 'L2', 'L1');
perform pg_temp.r('10 «Otro lugar»: B2 pasa a L1 y la propuesta queda movida',
  pg_temp.donde('B2') = 'L1' and (select estado from public.inv_ubicar_propuestas where fuente = 'aparato' and producto_id = pg_temp.k('B2')) = 'movida', a::text);

-- 11 el contador lee «por confirmar» pero no toca; anon no lee
perform pg_temp.r('11 contador no toca (42501); anon no lee pendientes (42501)',
  pg_temp.err(pg_temp.u('CO', 'barra', 'B2', 'aca', 'L1', 'L1')) = '42501' and pg_temp.err(pg_temp.como(null, 'public.inv_ubicar_pendientes(''p265a'', ''barra'')')) = '42501', null);

-- 12 sacado por «Lugares» (sin pasar por Ubicar): la propuesta pendiente deja de salir
perform pg_temp.ag('D1', 'L2', 'B2');
update public.inv_producto_lugar set activo = false, baja_en = now(), baja_por = pg_temp.k('OW') where lugar_id = pg_temp.k('L2') and producto_id = pg_temp.k('B2') and activo;
perform pg_temp.r('12 si ya no está en el lugar, no sale en «por confirmar»', position('B2@L2' in pg_temp.pc(pg_temp.pend('OW', 'barra'))) = 0, null);

-- 13 anti-abuso: un aparato con 30 agregados en 24 h no agrega más (54000); otro aparato sí
insert into public.inv_ubicar_propuestas (location_id, area, producto_id, lugar_id, fuente, aparato_id, empleado_id, estado)
select 'p265a', 'barra', pg_temp.k('B2'), pg_temp.k('L2'), 'aparato', pg_temp.k('D2'), pg_temp.k('E1'), 'confirmada' from generate_series(1, 30);
b := pg_temp.ag('D2', 'L2', 'B1');
a := pg_temp.ag('D1', 'L2', 'B1');
perform pg_temp.r('13 anti-abuso: D2 con 30 en 24 h → 54000; D1 sí agrega',
  pg_temp.err(b) = '54000' and (a->>'ya_estaba')::boolean is false, b::text || ' · ' || a::text);

-- 14 permisos: las de aparato son de anon/authenticated; sin EXECUTE a public; I5 sin cash_movements
perform pg_temp.r('14 EXECUTE: aparato a anon y authenticated (no public); ubicar solo authenticated; cash_movements igual',
  has_function_privilege('anon', 'public.inv_aparato_agregar(text,uuid,uuid,uuid)', 'execute')
  and has_function_privilege('anon', 'public.inv_aparato_productos(text,text)', 'execute')
  and not has_function_privilege('anon', 'public.inv_ubicar_pendientes(text,text)', 'execute')
  and not has_function_privilege('anon', 'public.inv_ubicar(text,text,uuid,text,uuid,uuid)', 'execute')
  and (select count(*)::text from public.cash_movements) = (select txt from _k265 where k = 'cash0'), null);
end $casos$;

-- ── Corrida normal ─────────────────────────────────────────────────────────────────────────────────────────────────
do $$ declare v jsonb; begin
  begin
    perform pg_temp.casos();
    v := coalesce((select jsonb_agg(jsonb_build_object('caso', caso, 'ok', ok, 'detalle', case when not ok then left(detalle, 500) end) order by n) from _r265), '[]');
    raise exception 'deshacer-corrida';
  exception when others then
    if sqlerrm <> 'deshacer-corrida' then v := jsonb_build_array(jsonb_build_object('caso', 'ERROR', 'ok', false, 'detalle', sqlerrm)); end if;
  end;
  perform pg_temp.g('normal', v);
end $$;

-- ── Mutaciones (función rota a propósito; tiene que caer al menos el caso esperado) ─────────────────────────────────
create temp table _m265 (n serial, nombre text, fn text, viejo text, nuevo text, esperado text) on commit drop;
insert into _m265 (nombre, fn, viejo, nuevo, esperado) values
  ('area_ajena_del_lugar', 'public.inv_aparato_agregar(text,uuid,uuid,uuid)',
   'or not (lg.area = any (d.areas)) then', 'then', '02'),
  ('lugar_de_otro_local', 'public.inv_aparato_agregar(text,uuid,uuid,uuid)',
   'or lg.location_id <> d.location_id or', 'or', '02'),
  ('productos_area_ajena', 'public.inv_aparato_productos(text,text)',
   'if p_area is null or not (p_area = any (d.areas)) then', 'if p_area is null then', '02'),
  ('area_del_producto', 'public.inv_aparato_agregar(text,uuid,uuid,uuid)',
   'if not public._inv_area_admite(lg.area, v_prod.area) then', 'if false then', '03'),
  ('empleado_cualquiera', 'public.inv_aparato_agregar(text,uuid,uuid,uuid)',
   'if p_empleado is null or not exists', 'if p_empleado is null and not exists', '03'),
  ('sin_propuesta', 'public.inv_aparato_agregar(text,uuid,uuid,uuid)',
   'insert into public.inv_ubicar_propuestas (location_id, area, producto_id, lugar_id, fuente, aparato_id, empleado_id)
  values (d.location_id, lg.area, p_producto, p_lugar, ''aparato'', d.id, p_empleado)
  returning id into v_prop;', 'v_prop := null;', '04'),
  ('pendientes_sin_aparato', 'public.inv_ubicar_pendientes(text,text)',
   'r.fuente = ''aparato'' and r.estado = ''pendiente''', 'false', '04'),
  ('duplica', 'public.inv_aparato_agregar(text,uuid,uuid,uuid)',
   'where lugar_id = p_lugar and producto_id = p_producto and activo;
  if found then', 'where false;
  if found then', '05'),
  ('otra_area_pasa', 'public.inv_aparato_agregar(text,uuid,uuid,uuid)',
   'and o.location_id = d.location_id and o.area <> lg.area) then', 'and false) then', '07'),
  ('catalogo_con_otra_area', 'public.inv_aparato_productos(text,text)',
   'and o.location_id = d.location_id and o.area <> p_area)), ''[]''::jsonb);', 'and false)), ''[]''::jsonb);', '07'),
  ('ubicar_no_resuelve_aparato', 'public.inv_ubicar(text,text,uuid,text,uuid,uuid)',
   'fuente in (''sugerencia'', ''aparato'')', 'fuente = ''sugerencia''', '08'),
  ('pendientes_aunque_no_este', 'public.inv_ubicar_pendientes(text,text)',
   'where pl.lugar_id = r.lugar_id and pl.producto_id = r.producto_id and pl.activo)) x', 'where true)) x', '12'),
  ('sin_tope_aparato', 'public.inv_aparato_agregar(text,uuid,uuid,uuid)',
   'creado_en > now() - interval ''24 hours'') >= 30 then', 'creado_en > now() - interval ''24 hours'') >= 3000 then', '13');

do $$
declare m record; f text; v_res text := ''; v_caen text;
begin
  for m in select * from _m265 order by n loop
    begin
      f := pg_get_functiondef(m.fn::regprocedure);
      if position(m.viejo in f) = 0 then
        v_res := v_res || m.nombre || ' ANCLA MAL; ';
        raise exception 'deshacer-mutacion';
      end if;
      execute replace(f, m.viejo, m.nuevo);
      delete from _r265;
      perform pg_temp.casos();
      select coalesce(string_agg(split_part(caso, ' ', 1), ',' order by n), '') into v_caen from _r265 where not ok;
      v_res := v_res || m.nombre || ' → caen [' || v_caen || ']'
               || case when (',' || v_caen || ',') like ('%,' || m.esperado || ',%') then '' else ' NO MUERDE (esperado ' || m.esperado || ')' end || '; ';
      raise exception 'deshacer-mutacion';
    exception when others then
      if sqlerrm <> 'deshacer-mutacion' then v_res := v_res || m.nombre || ' ERROR ' || left(sqlerrm, 200) || '; '; end if;
    end;
  end loop;
  perform set_config('t265.mut', v_res, true);
end $$;

-- ── P2: dato real (solo lectura, como owner): «por confirmar» de cada local y área, y catálogo para agregar ───────
do $$
declare t0 timestamptz; v jsonb; x record; v_res text := '';
begin
  for x in select distinct location_id l, area a from public.inv_lugares where baja_en is null and location_id not like 'p265%' loop
    t0 := clock_timestamp();
    v := pg_temp.como(pg_temp.k('OW'), format('public.inv_ubicar_pendientes(%L, %L)', x.l, x.a));
    v_res := v_res || format('%s/%s: %s por confirmar · %s ms; ', x.l, x.a, jsonb_array_length(coalesce(v->'por_confirmar', '[]')),
      round(extract(epoch from clock_timestamp() - t0) * 1000));
  end loop;
  perform set_config('t265.p2', v_res, true);
end $$;

-- ── Vuelta atrás ───────────────────────────────────────────────────────────────────────────────────────────────────
-- @@265R@@   (aquí va el cuerpo del rollback sin begin/commit)
select pg_temp.g('rollback', to_jsonb(to_regprocedure('public.inv_aparato_agregar(text,uuid,uuid,uuid)') is null
  and to_regprocedure('public.inv_aparato_productos(text,text)') is null
  and not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'inv_ubicar_propuestas' and column_name in ('aparato_id', 'empleado_id'))
  and md5(pg_get_functiondef('public.inv_ubicar(text,text,uuid,text,uuid,uuid)'::regprocedure)) = 'f5f137c3ae0a1d5e5867d8a6bf2f350c'
  and md5(pg_get_functiondef('public.inv_ubicar_pendientes(text,text)'::regprocedure)) = '6abcb0d574973731ed74ab9e9673ac42'));

do $$
declare
  v_esp constant int := 14; v_n jsonb := pg_temp.j('normal'); v_tot int; v_ok int; v_mal text; v_mut text := current_setting('t265.mut', true);
begin
  select count(*), count(*) filter (where (x->>'ok')::boolean),
         string_agg(x->>'caso' || coalesce(' — ' || (x->>'detalle'), ''), ' | ') filter (where not (x->>'ok')::boolean)
    into v_tot, v_ok, v_mal from jsonb_array_elements(v_n) x;
  if v_tot <> v_esp or v_ok <> v_esp or v_mut ~ '(NO MUERDE|ANCLA MAL|ERROR)' or pg_temp.j('rollback') <> 'true'::jsonb then
    raise exception '265-FALLAN: pasaron % de % · fallan: % · mutaciones: % · rollback: % · P2: %', v_ok, v_esp, v_mal, v_mut,
      pg_temp.j('rollback'), current_setting('t265.p2', true);
  end if;
  raise exception '265-OK: pasaron % de % · mutaciones: % · rollback ok · P2: %', v_ok, v_esp, v_mut, current_setting('t265.p2', true);
end $$;
rollback;
