-- 249_pruebas · Inventario C4: carga de lugares y conteos importados desde las planillas (inv_conteo_importar).
-- Postgres local o staging en UNA transacción descartada: aplica la 249, corre la batería, aplica el rollback, comprueba
-- que volvió todo y termina en ROLLBACK. Nunca prod. Se corre con scripts/sql/249_pruebas.py (--mutar X rompe la 249 a
-- propósito y cada mutación tiene que hacer caer sus casos, R41).
-- MARCADORES: «-- @@249@@» → cuerpo de la 249 · «-- @@249R@@» → cuerpo del rollback (ambos sin begin/commit).
--
-- Todo ficticio. Local p249a. OW owner ficticio · MA manager de p249a (empleado EM). Productos de p249a: P1 (botella,
-- barra) · P2 (ud, barra) · P3 (ud, general) · PC (ud, cocina) · PX (ud, barra, INACTIVO).
-- Plan base (barra): Estante = P1, P2 · Heladera = P1, P3. Conteos: 2-nov (Estante P1 5, P2 10 · Heladera P1 2, P3 4)
-- y 9-nov (Estante P1 3, P2 8 · Heladera P1 1, P3 6; esta, con las líneas en otro orden que el del lugar).
-- Cálculo a mano (sin flujos): ancla 9-nov, importada → P1 = 3 + 1 = 4 · P2 = 8 · P3 = 6. Banda Estante/P1 = 3 → 1 a 9.
begin;
-- Como en Supabase (privilegios por defecto del esquema): las funciones nuevas nacen con EXECUTE para service_role. Sin
-- esto, en Postgres local el caso 26 pasaría solo (ronda 2). Se descarta con el ROLLBACK.
alter default privileges in schema public grant execute on functions to service_role;
-- @@249@@   (aquí va el cuerpo de la 249 sin begin/commit)
create temp table _r249 (n serial, caso text, ok boolean, detalle text) on commit drop;
grant all on _r249 to anon, authenticated;
grant usage on sequence _r249_n_seq to anon, authenticated;
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r249 (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det) $f$;
create temp table _k249 (k text primary key, id uuid, txt text) on commit drop;
grant select on _k249 to anon, authenticated;
create function pg_temp.k(p_k text) returns uuid language sql stable as $f$ select id from _k249 where k = p_k $f$;
create function pg_temp.g(p_k text, p jsonb) returns void language sql as $f$ insert into _k249 (k, txt) values (p_k, p::text) on conflict (k) do update set txt = excluded.txt $f$;
create function pg_temp.j(p_k text) returns jsonb language sql stable as $f$ select txt::jsonb from _k249 where k = p_k $f$;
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
-- la carga como el dueño de la base (así la corre el conector); un error vuelve como {"error": …}
create function pg_temp.imp(p_area text, p_plan jsonb) returns jsonb language plpgsql as $f$
begin
  return public.inv_conteo_importar('p249a', p_area, pg_temp.k('OW'), p_plan);
exception when others then
  return jsonb_build_object('error', sqlstate || ':' || sqlerrm);
end $f$;
create function pg_temp.sql_err(p_sql text) returns text language plpgsql as $f$
begin
  execute p_sql;
  return 'ACEPTÓ';
exception when others then
  return sqlstate || ':' || sqlerrm;
end $f$;

insert into _k249 (k, id) values ('OW', '00000000-0000-4000-8249-0000000000aa'), ('MA', '00000000-0000-4000-8249-0000000000a1');
insert into public.locations (id, name) values ('p249a', 'Local Ficticio 249') on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data) select id, json_build_object('full_name', 'Ficticio ' || k)::jsonb from _k249;
update public.profiles p set role = x.rol::public.user_role, is_active = true
  from (values ('OW', 'owner'), ('MA', 'manager')) x(k, rol) where p.id = pg_temp.k(x.k);
insert into public.profile_locations (profile_id, location_id, principal) values (pg_temp.k('MA'), 'p249a', true);
insert into public.employees (id, full_name, role, profile_id, is_active, location_id)
values ('00000000-0000-4000-8249-0000000000e1', 'Mana Ficticia', 'manager', pg_temp.k('MA'), true, null);
insert into _k249 (k, id) values ('EM', '00000000-0000-4000-8249-0000000000e1');
insert into public.inv_productos (location_id, nombre, unidad, area, categoria, cuenta_pl, creado_por, creado_rol, activo)
select 'p249a', n, u, a, 'alimentos', (select x.id from public.pl_cuentas x where x.tipo = 'costo_ventas' and x.activo order by x.orden limit 1),
       pg_temp.k('OW'), 'owner', act
  from (values ('Ficticio 249 P1', 'botella', 'barra', true), ('Ficticio 249 P2', 'ud', 'barra', true),
               ('Ficticio 249 P3', 'ud', 'general', true), ('Ficticio 249 PC', 'ud', 'cocina', true),
               ('Ficticio 249 PX', 'ud', 'barra', false)) v(n, u, a, act);
insert into _k249 (k, id) select right(nombre, 2), id from public.inv_productos where location_id = 'p249a';

-- plan base (como lo arma scripts/inventario-c4/planillas.ts)
select pg_temp.g('PLAN', jsonb_build_object('version', 1, 'local', 'p249a', 'area', 'barra', 'archivos', jsonb_build_array('arch-ficticio'),
  'productos', jsonb_build_array(pg_temp.k('P1'), pg_temp.k('P2'), pg_temp.k('P3')),
  'lugares', jsonb_build_array(
     jsonb_build_object('nombre', 'Estante', 'orden', 10, 'origen', 'arch-ficticio|Productos|lugar|Estante',
       'productos', jsonb_build_array(jsonb_build_object('p', 0, 'orden', 1, 'origen', 'arch-ficticio|Productos|R8|Estante'),
                                      jsonb_build_object('p', 1, 'orden', 2, 'origen', 'arch-ficticio|Productos|R9|Estante'))),
     jsonb_build_object('nombre', 'Heladera', 'orden', 20, 'origen', 'arch-ficticio|Productos|lugar|Heladera',
       'productos', jsonb_build_array(jsonb_build_object('p', 0, 'orden', 1, 'origen', 'arch-ficticio|Productos|R8|Heladera'),
                                      jsonb_build_object('p', 2, 'orden', 2, 'origen', 'arch-ficticio|Productos|R10|Heladera')))),
  'envios', '[{"l":0,"f":"2026-11-02","a":0,"h":"Conteos","b":"conteos","x":[[0,5,5,7],[1,10,6,7]]},
              {"l":1,"f":"2026-11-02","a":0,"h":"Conteos","b":"conteos","x":[[0,2,7,7],[2,4,8,7]]},
              {"l":0,"f":"2026-11-09","a":0,"h":"Conteos","b":"conteos","x":[[0,3,9,7],[1,8,10,7]]},
              {"l":1,"f":"2026-11-09","a":0,"h":"Conteos","b":"conteos","x":[[2,6,12,7],[0,1,11,7]]}]'::jsonb));
create function pg_temp.filas() returns jsonb language sql stable as $f$
  select jsonb_build_object('lug', (select count(*) from public.inv_lugares where location_id = 'p249a'),
    'asig', (select count(*) from public.inv_producto_lugar where location_id = 'p249a'),
    'env', (select count(*) from public.inv_conteo_envios where location_id = 'p249a'),
    'lin', (select count(*) from public.inv_conteo_lineas l join public.inv_conteo_envios e on e.id = l.envio_id where e.location_id = 'p249a')) $f$;

-- ── 1. Primera corrida y repetición ─────────────────────────────────────────────────────────────────────────────────
select pg_temp.g('C1', pg_temp.imp('barra', pg_temp.j('PLAN')));
select pg_temp.r('01 primera corrida: 2 lugares, 4 asignaciones, 4 conteos y 8 líneas, del 2 al 9 de noviembre',
  pg_temp.j('C1') @> '{"lugares_nuevos":2,"asignaciones_nuevas":4,"conteos_nuevos":4,"lineas_nuevas":8,"desde":"2026-11-02","hasta":"2026-11-09"}'
  and pg_temp.filas() = '{"lug":2,"asig":4,"env":4,"lin":8}', pg_temp.j('C1')::text || ' ' || pg_temp.filas()::text);
select pg_temp.g('C2', pg_temp.imp('barra', pg_temp.j('PLAN')));
select pg_temp.r('02 segunda corrida: nada nuevo, mismas filas (sin duplicados)',
  pg_temp.j('C2') @> '{"lugares_nuevos":0,"lugares_ya":2,"asignaciones_nuevas":0,"asignaciones_ya":4,"conteos_nuevos":0,"conteos_ya":4,"lineas_nuevas":0}'
  and pg_temp.filas() = '{"lug":2,"asig":4,"env":4,"lin":8}', pg_temp.j('C2')::text || ' ' || pg_temp.filas()::text);
select pg_temp.r('03 marca clara: importados sin persona, sin aparato, sin aprobación y con el origen de su fila',
  (select bool_and(origen = 'importado' and empleado_id is null and dispositivo_id is null and perfil_id is null
                   and aprobado_por is null and aprobado_en is null and tipo = 'completo'
                   and id = md5('inv-conteo-importado|' || origen_id)::uuid)
     from public.inv_conteo_envios where location_id = 'p249a')
  and exists (select 1 from public.inv_conteo_lineas where origen_id = 'arch-ficticio|Conteos|R5C7|2026-11-02')
  and (select count(*) from public.inv_conteo_envios where origen_id = 'arch-ficticio|Conteos|conteos|Estante|2026-11-09') = 1);

-- ── 2. Ancla, stock y banda ─────────────────────────────────────────────────────────────────────────────────────────
select pg_temp.g('S1', pg_temp.como(pg_temp.k('OW'), 'public.inv_stock(''p249a'', ''barra'', ''2026-11-10'')'));
select pg_temp.r('04 el importado ancla: al 10-nov P1 = 4 · P2 = 8 · P3 = 6, ancla 9-nov marcada importada',
  pg_temp.j('S1') ->> 'ultima_ancla' = '2026-11-09' and (pg_temp.j('S1') ->> 'ultima_ancla_importada')::boolean
  and (select jsonb_object_agg(right(p ->> 'nombre', 2), (p ->> 'stock')::numeric) from jsonb_array_elements(pg_temp.j('S1') -> 'productos') p)
      = '{"P1":4,"P2":8,"P3":6}', pg_temp.j('S1')::text);
select pg_temp.r('05 banda desde el importado: Estante/P1 (3 el 9-nov) → 1 a 9',
  (select b.minimo = 1 and b.maximo = 9 and b.fecha = '2026-11-09'
     from public._inv_banda((select id from public.inv_lugares where location_id = 'p249a' and nombre = 'Estante'), pg_temp.k('P1')) b));
select pg_temp.r('06 lugar vigente desde la primera fecha importada (2-nov 00:00 CR); creado_en es la hora real de la carga',
  (select bool_and(vigente_desde = ('2026-11-02'::timestamp at time zone 'America/Costa_Rica') and creado_en > vigente_desde)
     from public.inv_lugares where location_id = 'p249a'));

-- ── 3. I16: un importado no se aprueba ──────────────────────────────────────────────────────────────────────────────
select pg_temp.g('A1', pg_temp.como(pg_temp.k('MA'), format('public.inv_conteo_aprobar(%L::uuid)',
  (select id from public.inv_conteo_envios where location_id = 'p249a' order by fecha_conteo desc, id limit 1))));
select pg_temp.r('07 aprobar un importado (manager del local): se frena; nadie figura como aprobador',
  pg_temp.j('A1') ->> 'error' like 'P0001:%importado%'
  and not exists (select 1 from public.inv_conteo_envios where location_id = 'p249a' and (aprobado_por is not null or aprobado_en is not null)),
  pg_temp.j('A1')::text);
select pg_temp.r('08 tampoco por SQL directo',
  pg_temp.sql_err(format('update public.inv_conteo_envios set aprobado_por = %L, aprobado_en = now() where location_id = ''p249a''', pg_temp.k('OW'))) like 'P0001:%importado%');
select pg_temp.r('09 check: un importado con empleado no entra; uno de la app sin empleado tampoco',
  pg_temp.sql_err(format('insert into public.inv_conteo_envios (id, location_id, area, lugar_id, fecha_conteo, empleado_id, tipo, enviado_en, origen, origen_id)
     values (gen_random_uuid(), ''p249a'', ''barra'', %L, ''2026-10-01'', %L, ''completo'', now(), ''importado'', ''x'')',
     (select id from public.inv_lugares where location_id = 'p249a' limit 1), pg_temp.k('EM'))) like '23514:%'
  and pg_temp.sql_err(format('insert into public.inv_conteo_envios (id, location_id, area, lugar_id, fecha_conteo, perfil_id, tipo, enviado_en)
     values (gen_random_uuid(), ''p249a'', ''barra'', %L, ''2026-10-01'', %L, ''completo'', now())',
     (select id from public.inv_lugares where location_id = 'p249a' limit 1), pg_temp.k('MA'))) like '23514:%');

-- ── 4. Lo que no se adivina ─────────────────────────────────────────────────────────────────────────────────────────
select pg_temp.r('10 producto de otra área (cocina en barra): no carga nada',
  pg_temp.imp('barra', jsonb_set(pg_temp.j('PLAN'), '{productos,2}', to_jsonb(pg_temp.k('PC')))) ->> 'error' like '22023:%otra área%'
  and pg_temp.filas() = '{"lug":2,"asig":4,"env":4,"lin":8}');
select pg_temp.r('11 producto inactivo: no carga nada',
  pg_temp.imp('barra', jsonb_set(pg_temp.j('PLAN'), '{productos,1}', to_jsonb(pg_temp.k('PX')))) ->> 'error' like '22023:%');
select pg_temp.r('12 un conteo parcial (falta P2 en el Estante) no se importa: vacío no es cero',
  pg_temp.imp('barra', jsonb_set(pg_temp.j('PLAN'), '{envios}', '[{"l":0,"f":"2026-10-26","a":0,"h":"Conteos","b":"conteos","x":[[0,5,5,7]]}]'::jsonb))
    ->> 'error' like '22023:%parcial%'
  and not exists (select 1 from public.inv_conteo_envios where location_id = 'p249a' and fecha_conteo = '2026-10-26'));
select pg_temp.r('13 una cantidad vacía no entra como cero',
  pg_temp.imp('barra', jsonb_set(pg_temp.j('PLAN'), '{envios}', '[{"l":0,"f":"2026-10-26","a":0,"h":"Conteos","b":"conteos","x":[[0,null,5,7],[1,1,6,7]]}]'::jsonb))
    ->> 'error' like '22023:%vacío%');

-- ── 5. Convivencia con la app ───────────────────────────────────────────────────────────────────────────────────────
-- un conteo de la app vigente para Estante el 19-oct: la carga lo respeta
insert into public.inv_conteo_envios (id, location_id, area, lugar_id, fecha_conteo, empleado_id, perfil_id, tipo, enviado_en)
select '00000000-0000-4000-8249-00000000a001', 'p249a', 'barra', lg.id, '2026-10-19', pg_temp.k('EM'), pg_temp.k('MA'), 'completo', now()
  from public.inv_lugares lg where lg.location_id = 'p249a' and lg.nombre = 'Estante';
select pg_temp.g('C3', pg_temp.imp('barra', jsonb_set(pg_temp.j('PLAN'), '{envios}',
  '[{"l":0,"f":"2026-10-19","a":0,"h":"Conteos","b":"conteos","x":[[0,7,3,7],[1,7,4,7]]},
    {"l":1,"f":"2026-10-19","a":0,"h":"Conteos","b":"conteos","x":[[0,7,1,7],[2,7,2,7]]}]'::jsonb)));
select pg_temp.r('14 ya hay un conteo de la app de ese lugar y fecha: manda el de la app, entra solo el otro lugar',
  pg_temp.j('C3') @> '{"conteos_nuevos":1,"conteos_omitidos_por_app":1}'
  and (select origen from public.inv_conteo_envios where location_id = 'p249a' and fecha_conteo = '2026-10-19'
         and lugar_id = (select id from public.inv_lugares where location_id = 'p249a' and nombre = 'Estante') and estado = 'vigente') = 'app',
  pg_temp.j('C3')::text);
select pg_temp.r('15 el arranque va después de lo importado: 9-nov se frena, 16-nov pasa',
  pg_temp.como(pg_temp.k('OW'), 'public.inv_conteo_area_configurar(''p249a'', ''barra'', ''2026-11-09'')') ->> 'error' like 'P0001:%posterior%'
  and pg_temp.como(pg_temp.k('OW'), 'public.inv_conteo_area_configurar(''p249a'', ''barra'', ''2026-11-16'')') ->> 'error' is null);
select pg_temp.r('16 con el área arrancada, un importado del arranque o después no entra',
  pg_temp.imp('barra', jsonb_set(pg_temp.j('PLAN'), '{envios}', '[{"l":0,"f":"2026-11-16","a":0,"h":"Conteos","b":"conteos","x":[[0,1,1,1],[1,1,2,1]]}]'::jsonb))
    ->> 'error' like 'P0001:%arranque%');
-- el jefe saca P3 de la Heladera en la app; otra corrida no lo vuelve a poner
update public.inv_producto_lugar set activo = false, baja_por = pg_temp.k('MA'), baja_en = now()
 where producto_id = pg_temp.k('P3') and location_id = 'p249a';
select pg_temp.g('C4', pg_temp.imp('barra', pg_temp.j('PLAN')));
select pg_temp.r('17 lo que el jefe ajustó en la app no lo deshace otra corrida',
  pg_temp.j('C4') @> '{"asignaciones_nuevas":0,"conteos_nuevos":0}'
  and not exists (select 1 from public.inv_producto_lugar where producto_id = pg_temp.k('P3') and activo), pg_temp.j('C4')::text);
-- cocina: un lugar «Bodega» hecho en la app y P3 (general) ya contado en barra
insert into public.inv_lugares (location_id, area, nombre, orden, creado_por) values ('p249a', 'cocina', 'Bodega', 10, pg_temp.k('MA'));
select pg_temp.r('18 un lugar con el mismo nombre hecho en la app: se para sin tocar nada',
  pg_temp.imp('cocina', jsonb_build_object('version', 1, 'local', 'p249a', 'area', 'cocina', 'archivos', jsonb_build_array('arch-c'),
    'productos', jsonb_build_array(pg_temp.k('PC')),
    'lugares', jsonb_build_array(jsonb_build_object('nombre', 'bodega', 'orden', 10, 'origen', 'arch-c|Productos|lugar|bodega',
       'productos', jsonb_build_array(jsonb_build_object('p', 0, 'orden', 1, 'origen', 'arch-c|Productos|R8|bodega')))),
    'envios', '[]'::jsonb)) ->> 'error' like '23505:%');
update public.inv_producto_lugar set activo = true, baja_por = null, baja_en = null where producto_id = pg_temp.k('P3') and location_id = 'p249a';
select pg_temp.r('19 un producto que ya se cuenta en otra área (P3 en barra) no se suma a cocina',
  pg_temp.imp('cocina', jsonb_build_object('version', 1, 'local', 'p249a', 'area', 'cocina', 'archivos', jsonb_build_array('arch-c'),
    'productos', jsonb_build_array(pg_temp.k('P3')),
    'lugares', jsonb_build_array(jsonb_build_object('nombre', 'Repisa', 'orden', 10, 'origen', 'arch-c|Productos|lugar|Repisa',
       'productos', jsonb_build_array(jsonb_build_object('p', 0, 'orden', 1, 'origen', 'arch-c|Productos|R9|Repisa')))),
    'envios', '[]'::jsonb)) ->> 'error' like '23505:%otra área%');

-- ── 6. Permisos ─────────────────────────────────────────────────────────────────────────────────────────────────────
select pg_temp.r('20 ningún rol de la API corre la carga (owner, manager, anon)',
  pg_temp.como(pg_temp.k('OW'), format('public.inv_conteo_importar(''p249a'', ''barra'', %L::uuid, %L::jsonb)', pg_temp.k('OW'), pg_temp.j('PLAN'))) ->> 'error' like '42501:%'
  and pg_temp.como(pg_temp.k('MA'), format('public.inv_conteo_importar(''p249a'', ''barra'', %L::uuid, %L::jsonb)', pg_temp.k('OW'), pg_temp.j('PLAN'))) ->> 'error' like '42501:%'
  and pg_temp.como(null, format('public.inv_conteo_importar(''p249a'', ''barra'', %L::uuid, %L::jsonb)', pg_temp.k('OW'), pg_temp.j('PLAN'))) ->> 'error' like '42501:%');
create function pg_temp.imp_por(p_por uuid) returns text language plpgsql as $f$
begin
  perform public.inv_conteo_importar('p249a', 'barra', p_por, pg_temp.j('PLAN'));
  return 'ACEPTÓ';
exception when others then return sqlstate || ':' || sqlerrm;
end $f$;
select pg_temp.r('21 p_por tiene que ser un owner activo (un manager no firma la carga)', pg_temp.imp_por(pg_temp.k('MA')) like '42501:%');

-- ── 6b. Ronda 2 (verificador, 11-dic) ──────────────────────────────────────────────────────────────────────────────
-- La revisión de gerencia no lista importados (no se aprueban: la pantalla mostraría «Aprobar» y daría P0001). El 19-oct
-- hay un conteo de la app (Estante) y uno importado (Heladera): solo sale el de la app. El 9-nov solo hay importados.
select pg_temp.g('RV19', pg_temp.como(pg_temp.k('MA'), 'public.inv_conteo_revision(''p249a'', ''barra'', ''2026-10-19'')'));
select pg_temp.g('RV09', pg_temp.como(pg_temp.k('OW'), 'public.inv_conteo_revision(''p249a'', ''barra'', ''2026-11-09'')'));
select pg_temp.r('23 revisión: los importados no aparecen como pendientes (19-oct solo el de la app; 9-nov nada)',
  jsonb_typeof(pg_temp.j('RV19')) = 'array' and jsonb_array_length(pg_temp.j('RV19')) = 1
  and pg_temp.j('RV19') -> 0 ->> 'lugar' = 'Estante' and pg_temp.j('RV19') -> 0 ->> 'origen' = 'sesion'
  and pg_temp.j('RV09') = '[]'::jsonb
  and (select count(*) from public.inv_conteo_envios where location_id = 'p249a' and origen = 'importado'
         and fecha_conteo in ('2026-10-19', '2026-11-09')) = 3,
  concat_ws(' | ', pg_temp.j('RV19')::text, pg_temp.j('RV09')::text));
select pg_temp.r('24 una cantidad negativa no entra (nada se carga)',
  pg_temp.imp('barra', jsonb_set(pg_temp.j('PLAN'), '{envios}', '[{"l":0,"f":"2026-10-12","a":0,"h":"Conteos","b":"conteos","x":[[0,-1,5,7],[1,1,6,7]]}]'::jsonb))
    ->> 'error' like '22023:%fuera de rango%'
  and not exists (select 1 from public.inv_conteo_envios where location_id = 'p249a' and fecha_conteo = '2026-10-12'));
select pg_temp.r('25 una cantidad de un millón o más no entra (nada se carga)',
  pg_temp.imp('barra', jsonb_set(pg_temp.j('PLAN'), '{envios}', '[{"l":0,"f":"2026-10-12","a":0,"h":"Conteos","b":"conteos","x":[[0,1000000,5,7],[1,1,6,7]]}]'::jsonb))
    ->> 'error' like '22023:%fuera de rango%'
  and not exists (select 1 from public.inv_conteo_envios where location_id = 'p249a' and fecha_conteo = '2026-10-12'));
select pg_temp.r('26 la carga no tiene EXECUTE para anon, authenticated ni service_role',
  not has_function_privilege('anon', 'public.inv_conteo_importar(text,text,uuid,jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'public.inv_conteo_importar(text,text,uuid,jsonb)', 'execute')
  and not has_function_privilege('service_role', 'public.inv_conteo_importar(text,text,uuid,jsonb)', 'execute'));

-- ── 7. Rollback ─────────────────────────────────────────────────────────────────────────────────────────────────────
-- @@249R@@   (aquí va el cuerpo de scripts/sql/249_rollback.sql sin begin/commit)
select pg_temp.r('22 rollback: sin funciones ni columnas de la 249, las tres funciones vuelven a la 244 y la revisión a la 247, sin importados, los lugares quedan',
  to_regprocedure('public.inv_conteo_importar(text,text,uuid,jsonb)') is null
  and not exists (select 1 from information_schema.columns where table_schema = 'public' and column_name in ('origen', 'origen_id', 'vigente_desde')
                   and table_name in ('inv_conteo_envios', 'inv_lugares', 'inv_producto_lugar', 'inv_conteo_lineas'))
  and (select string_agg(md5(regexp_replace(p.prosrc, '\s', '', 'g')), ',' order by p.proname) from pg_proc p
        where p.pronamespace = 'public'::regnamespace and p.proname in ('_inv_anclas', '_inv_banda', 'inv_stock'))
      = '66e42bb3530697ad8ae9e33d11793314,7e63dd08f6137969a08860abd1a19b34,0a3ce1c518bc7ff0894daeb3935d89af'
  and (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p
        where p.pronamespace = 'public'::regnamespace and p.proname = 'inv_conteo_revision') = 'c34ac34de82f16b2a229941637fe428d'
  and (select count(*) from public.inv_conteo_envios where location_id = 'p249a') = 1
  and (select count(*) from public.inv_lugares where location_id = 'p249a' and area = 'barra') = 2);

-- Resultado (corto: el detalle solo si falla)
select json_agg(json_build_object('caso', caso, 'ok', ok, 'detalle', case when ok is not true then detalle end) order by n) from _r249;
do $$
declare r record; v_esp constant int := 26; v_tot int; v_ok int; v_mal int; v_lista text;
begin
  for r in select caso, detalle from _r249 where ok is not true order by n loop
    raise warning '249 FALLA % — %', r.caso, left(coalesce(r.detalle, '(sin detalle)'), 600);
  end loop;
  select count(*), count(*) filter (where ok is true), string_agg(split_part(caso, ' ', 1), ',' order by n) filter (where ok is not true)
    into v_tot, v_ok, v_lista from _r249;
  v_mal := v_tot - v_ok;
  if v_tot <> v_esp then
    raise warning '249 FALLA cantidad: se esperaban % casos y hay % (NO PROBADO)', v_esp, v_tot;
    v_mal := v_mal + greatest(v_esp - v_tot, 1);
    v_lista := concat_ws(',', v_lista, 'cantidad');
  end if;
  raise notice '249 RESUMEN: pasaron % / fallaron % de %', v_ok, v_mal, v_esp;
  if v_mal > 0 then raise exception '249-FALLAN: % · pasaron % / fallaron %', v_lista, v_ok, v_mal; end if;
end $$;
rollback;
