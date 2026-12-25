-- 247_pruebas · Conteo v2: el jefe suma productos (inv_lugar_catalogo), área del producto en inv_lugar_productos, banda
-- fuera del aparato («a_confirmar» del servidor, reintento que confirma, aprobar que frena, confirmar del encargado).
-- STAGING (con la 244 aplicada, ledger ≥ 246) en UNA transacción descartada: aplica la 247, corre la batería, mide P2
-- con el volumen de prod (347 productos activos), aplica el rollback y termina en ROLLBACK. Nunca prod.
-- Se corre con scripts/sql/247_pruebas.py (--armar imprime el SQL para el conector; --mutar X rompe la 247 a propósito).
--
-- MARCADORES: «-- @@247@@» → cuerpo de la 247 sin begin/commit; «-- @@247R@@» → cuerpo del rollback sin begin/commit.
--
-- Todo ficticio. Locales p247a y p247b. Usuarios (JWT simulado): OW owner (el primero activo) · CO contador ·
-- MA manager de A · MB manager de B · JB barman de A, «Jefe de Barra» de A · JC cocina de A, «Jefe de Cocina» de A ·
-- BA barman de A sin marca. Empleados: EM (perfil MA) · EJB (JB) · EJC (JC) · EX (sin perfil, local A).
-- Productos de A: B1 y B2 (barra; B2 en ningún lugar), C1 (cocina), S1 (sushi), G1 (general), N1 (salon); BB en B.
-- Calendario: D1 = lun 2-nov-2026 (conteos aprobados: la «vez pasada»), D2 = lun 9-nov.
begin;
-- @@247@@   (aquí va el cuerpo de la 247 sin begin/commit)
create temp table _r247 (n serial, caso text, ok boolean, detalle text) on commit drop;
grant all on _r247 to anon, authenticated;
grant usage on sequence _r247_n_seq to anon, authenticated;
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r247 (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det) $f$;

create temp table _k247 (k text primary key, id uuid, txt text) on commit drop;
grant select on _k247 to anon, authenticated;
create function pg_temp.k(p_k text) returns uuid language sql stable as $f$ select id from _k247 where k = p_k $f$;
create function pg_temp.t(p_k text) returns text language sql stable as $f$ select txt from _k247 where k = p_k $f$;
create function pg_temp.g(p_k text, p jsonb) returns void language sql as $f$ insert into _k247 (k, txt) values (p_k, p::text) $f$;
create function pg_temp.j(p_k text) returns jsonb language sql stable as $f$ select txt::jsonb from _k247 where k = p_k $f$;
insert into _k247 (k, id) values
  ('OW', (select p.id from public.profiles p where p.is_active and p.role::text = 'owner' order by p.id limit 1)),
  ('CO', '00000000-0000-4000-8247-0000000000c0'), ('MA', '00000000-0000-4000-8247-0000000000a1'),
  ('MB', '00000000-0000-4000-8247-0000000000b1'), ('JB', '00000000-0000-4000-8247-0000000000b2'),
  ('JC', '00000000-0000-4000-8247-0000000000c2'), ('BA', '00000000-0000-4000-8247-0000000000ba');

-- «hoy» de la prueba (la 244 lo lee por _inv_hoy_cr; el reemplazo muere con el ROLLBACK)
create or replace function public._inv_hoy_cr() returns date language sql stable set search_path = public, pg_temp
as $f$ select coalesce(nullif(current_setting('t247.hoy', true), '')::date, (now() at time zone 'America/Costa_Rica')::date) $f$;
create function pg_temp.hoy(p date) returns boolean language sql as $f$ select set_config('t247.hoy', coalesce(p::text, ''), true) is not null $f$;

insert into public.locations (id, name) values ('p247a', 'Local Ficticio A'), ('p247b', 'Local Ficticio B') on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data)
select id, json_build_object('full_name', 'Ficticio ' || k)::jsonb from _k247 where k <> 'OW';
update public.profiles p set role = x.rol::public.user_role, is_active = true
  from (values ('CO', 'contador'), ('MA', 'manager'), ('MB', 'manager'), ('JB', 'barman'), ('JC', 'cocina'), ('BA', 'barman')) x(k, rol)
 where p.id = pg_temp.k(x.k);
delete from public.profile_locations where profile_id in (select id from _k247 where k <> 'OW');
insert into public.profile_locations (profile_id, location_id, principal) values
  (pg_temp.k('MA'), 'p247a', true), (pg_temp.k('MB'), 'p247b', true), (pg_temp.k('JB'), 'p247a', true),
  (pg_temp.k('JC'), 'p247a', true), (pg_temp.k('BA'), 'p247a', true);
insert into public.employees (id, full_name, role, profile_id, is_active, location_id) values
  ('00000000-0000-4000-8247-0000000000e1', 'Mana Ficticia', 'manager', pg_temp.k('MA'), true, null),
  ('00000000-0000-4000-8247-0000000000e3', 'Jota Barra', 'barman', pg_temp.k('JB'), true, null),
  ('00000000-0000-4000-8247-0000000000e4', 'Jota Cocina', 'cocina', pg_temp.k('JC'), true, null),
  ('00000000-0000-4000-8247-0000000000e5', 'Equis Sinperfil', 'barback', null, true, 'p247a');
insert into _k247 (k, id) values ('EM', '00000000-0000-4000-8247-0000000000e1'), ('EJB', '00000000-0000-4000-8247-0000000000e3'),
  ('EJC', '00000000-0000-4000-8247-0000000000e4'), ('EX', '00000000-0000-4000-8247-0000000000e5');

insert into public.inv_productos (location_id, nombre, unidad, area, categoria, cuenta_pl, creado_por, creado_rol, costo_manual)
select l, n, u, a, 'alimentos', (select x.id from public.pl_cuentas x where x.tipo = 'costo_ventas' and x.activo order by x.orden limit 1),
       pg_temp.k('OW'), 'owner', 4321
  from (values ('p247a', 'Ficticio 247 B1', 'botella', 'barra'), ('p247a', 'Ficticio 247 B2', 'botella', 'barra'),
               ('p247a', 'Ficticio 247 C1', 'ud', 'cocina'), ('p247a', 'Ficticio 247 S1', 'ud', 'sushi'),
               ('p247a', 'Ficticio 247 G1', 'ud', 'general'), ('p247a', 'Ficticio 247 N1', 'ud', 'salon'),
               ('p247b', 'Ficticio 247 BB', 'ud', 'barra')) v(l, n, u, a);
insert into _k247 (k, id) select right(nombre, 2), id from public.inv_productos where nombre like 'Ficticio 247 __';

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
-- envío armado (lineas: [[producto, cantidad, fuera_confirmado?], …])
create function pg_temp.envio(p_id uuid, p_lugar uuid, p_emp uuid, p_tipo text, p_en timestamptz, p_lin jsonb) returns text
language sql as $f$
  select quote_literal(jsonb_build_object('id', p_id, 'lugar_id', p_lugar, 'empleado_id', p_emp, 'tipo', p_tipo, 'enviado_en', p_en,
    'lineas', coalesce((select jsonb_agg(jsonb_build_object('producto_id', x->>0, 'cantidad', (x->>1)::numeric,
                                                            'fuera_confirmado', coalesce((x->>2)::boolean, false)))
                          from jsonb_array_elements(p_lin) x), '[]'::jsonb))::text) || '::jsonb'
$f$;
create function pg_temp.lin(p_k text, p_c numeric, p_conf boolean default false) returns jsonb language sql as $f$
  select jsonb_build_array(pg_temp.k(p_k), p_c, p_conf) $f$;
create function pg_temp.ap(p_cred text, p_envio text) returns jsonb language sql as $f$
  select pg_temp.como(null, format('public.inv_aparato_enviar(%L, %s)', p_cred, p_envio)) $f$;
-- ids de los productos de un catálogo de lugares (inv_lugar_catalogo)
create function pg_temp.ids(p jsonb) returns text language sql as $f$
  select coalesce(string_agg(k.k, ',' order by k.k), '') from jsonb_array_elements(p) x join _k247 k on k.id = (x->>'id')::uuid $f$;

insert into _k247 (k, txt) values
  ('cash0', (select count(*)::text from public.cash_movements)),
  ('mov0', (select md5(coalesce(string_agg(m.id::text || m.estado || m.cantidad::text, ',' order by m.id), '')) from public.inv_movimientos m));

-- Casos 01–15 en una función: la corrida normal la llama una vez; la de mutaciones (247_pruebas.py --mutaciones) la
-- llama una vez por mutación, cada una en un SAVEPOINT que se deshace.
create function pg_temp.casos() returns void language plpgsql as $casos$
begin
-- ── 0. Configuración base (con las funciones de la 244) ────────────────────────────────────────────────────────────
perform pg_temp.como(pg_temp.k('OW'), 'public.inv_conteo_area_configurar(''p247a'', ''barra'', ''2026-11-01'')');
perform pg_temp.como(pg_temp.k('OW'), 'public.inv_conteo_area_configurar(''p247a'', ''cocina'', ''2026-11-01'')');
perform pg_temp.como(pg_temp.k('OW'), format('public.inv_jefe_area_marcar(%L, ''p247a'', ''barra'', true)', pg_temp.k('EJB')));
perform pg_temp.como(pg_temp.k('OW'), format('public.inv_jefe_area_marcar(%L, ''p247a'', ''cocina'', true)', pg_temp.k('EJC')));
insert into _k247 (k, txt) values
  ('L1', pg_temp.como(pg_temp.k('JB'), 'public.inv_lugar_guardar(''p247a'', ''barra'', null, ''Estante ficticio'', 1)')::text),
  ('L2', pg_temp.como(pg_temp.k('JB'), 'public.inv_lugar_guardar(''p247a'', ''barra'', null, ''Heladera ficticia'', 2)')::text),
  ('LC', pg_temp.como(pg_temp.k('JC'), 'public.inv_lugar_guardar(''p247a'', ''cocina'', null, ''Camara ficticia'', 1)')::text);
update _k247 set id = case when txt ~ '^"[0-9a-f-]{36}"$' then trim(both '"' from txt)::uuid end where k in ('L1', 'L2', 'LC');
update public.inv_lugares set creado_en = '2026-10-01 08:00-06' where location_id = 'p247a';
perform pg_temp.como(pg_temp.k('JB'), format('public.inv_lugar_productos(%L, array[%L]::uuid[])', pg_temp.k('L1'), pg_temp.k('B1')));

-- ── 1. El jefe suma productos nuevos (inv_lugar_catalogo) ───────────────────────────────────────────────────────────
perform pg_temp.g('cb', pg_temp.como(pg_temp.k('JB'), 'public.inv_lugar_catalogo(''p247a'', ''barra'')'));
perform pg_temp.g('cc', pg_temp.como(pg_temp.k('JC'), 'public.inv_lugar_catalogo(''p247a'', ''cocina'')'));
perform pg_temp.r('01 catálogo del jefe: Barra ve B1, B2 y G1 (con el lugar de hoy de B1); Cocina ve C1, S1 y G1; nada de B, ni salon',
  pg_temp.ids(pg_temp.j('cb')) = 'B1,B2,G1' and pg_temp.ids(pg_temp.j('cc')) = 'C1,G1,S1'
  and (select x->'lugares'->0->>'id' from jsonb_array_elements(pg_temp.j('cb')) x where (x->>'id')::uuid = pg_temp.k('B1')) = pg_temp.k('L1')::text
  and (select jsonb_array_length(x->'lugares') from jsonb_array_elements(pg_temp.j('cb')) x where (x->>'id')::uuid = pg_temp.k('B2')) = 0,
  pg_temp.j('cb')::text);
perform pg_temp.r('02 catálogo del jefe: SOLO id, nombre, unidad, área y lugares (ni costo, ni proveedor, ni stock)',
  not exists (select 1 from jsonb_array_elements(pg_temp.j('cb') || pg_temp.j('cc')) x, jsonb_object_keys(x) k
               where k not in ('id', 'nombre', 'unidad', 'area', 'lugares'))
  and not exists (select 1 from jsonb_array_elements(pg_temp.j('cb') || pg_temp.j('cc')) x, jsonb_array_elements(x->'lugares') l,
                  jsonb_object_keys(l) k where k not in ('id', 'nombre', 'area'))
  and jsonb_array_length(pg_temp.j('cb')) = 3,
  pg_temp.j('cb')::text);
perform pg_temp.r('03 el jefe de Barra NO lee el catálogo de Cocina; sin marca, contador, manager de otro local y anon tampoco',
  pg_temp.err(pg_temp.como(pg_temp.k('JB'), 'public.inv_lugar_catalogo(''p247a'', ''cocina'')')) = '42501'
  and pg_temp.err(pg_temp.como(pg_temp.k('JC'), 'public.inv_lugar_catalogo(''p247a'', ''barra'')')) = '42501'
  and pg_temp.err(pg_temp.como(pg_temp.k('BA'), 'public.inv_lugar_catalogo(''p247a'', ''barra'')')) = '42501'
  and pg_temp.err(pg_temp.como(pg_temp.k('CO'), 'public.inv_lugar_catalogo(''p247a'', ''barra'')')) = '42501'
  and pg_temp.err(pg_temp.como(pg_temp.k('MB'), 'public.inv_lugar_catalogo(''p247a'', ''barra'')')) = '42501'
  and pg_temp.err(pg_temp.como(null, 'public.inv_lugar_catalogo(''p247a'', ''barra'')')) = '42501'
  and pg_temp.ids(pg_temp.como(pg_temp.k('MA'), 'public.inv_lugar_catalogo(''p247a'', ''barra'')')) = 'B1,B2,G1'
  and pg_temp.ids(pg_temp.como(pg_temp.k('OW'), 'public.inv_lugar_catalogo(''p247a'', ''cocina'')')) = 'C1,G1,S1');
perform pg_temp.r('04 el jefe de Barra suma B2 (que no estaba en ningún lugar) al estante y el catálogo lo muestra ahí',
  pg_temp.como(pg_temp.k('JB'), format('public.inv_lugar_productos(%L, array[%L, %L]::uuid[])', pg_temp.k('L1'), pg_temp.k('B1'), pg_temp.k('B2'))) = '2'
  and (select x->'lugares'->0->>'id' from jsonb_array_elements(pg_temp.como(pg_temp.k('JB'), 'public.inv_lugar_catalogo(''p247a'', ''barra'')')) x
        where (x->>'id')::uuid = pg_temp.k('B2')) = pg_temp.k('L1')::text);

-- ── 2. Área del producto ────────────────────────────────────────────────────────────────────────────────────────────
perform pg_temp.r('05 un producto de Cocina (o sushi, o salon) no va en un lugar de Barra; uno de Barra no va en Cocina (ni el owner)',
  pg_temp.err(pg_temp.como(pg_temp.k('JB'), format('public.inv_lugar_productos(%L, array[%L, %L, %L]::uuid[])', pg_temp.k('L1'), pg_temp.k('B1'), pg_temp.k('B2'), pg_temp.k('C1')))) = '22023'
  and pg_temp.err(pg_temp.como(pg_temp.k('OW'), format('public.inv_lugar_productos(%L, array[%L]::uuid[])', pg_temp.k('L2'), pg_temp.k('S1')))) = '22023'
  and pg_temp.err(pg_temp.como(pg_temp.k('OW'), format('public.inv_lugar_productos(%L, array[%L]::uuid[])', pg_temp.k('LC'), pg_temp.k('B1')))) = '22023'
  and pg_temp.err(pg_temp.como(pg_temp.k('OW'), format('public.inv_lugar_productos(%L, array[%L]::uuid[])', pg_temp.k('LC'), pg_temp.k('N1')))) = '22023'
  and pg_temp.como(pg_temp.k('JB'), format('public.inv_lugar_productos(%L, array[%L, %L, %L]::uuid[])', pg_temp.k('L1'), pg_temp.k('B1'), pg_temp.k('B2'), pg_temp.k('C1')))->>'error' like '%es de cocina: no va en un lugar de barra%'
  and (select count(*) from public.inv_producto_lugar where lugar_id = pg_temp.k('L1') and activo) = 2,
  pg_temp.como(pg_temp.k('JB'), format('public.inv_lugar_productos(%L, array[%L]::uuid[])', pg_temp.k('L1'), pg_temp.k('C1')))::text);
perform pg_temp.r('06 cocina admite cocina, sushi y general; un general ya en Cocina sigue sin ir a Barra (una área por local)',
  pg_temp.como(pg_temp.k('JC'), format('public.inv_lugar_productos(%L, array[%L, %L, %L]::uuid[])', pg_temp.k('LC'), pg_temp.k('C1'), pg_temp.k('S1'), pg_temp.k('G1'))) = '3'
  and pg_temp.err(pg_temp.como(pg_temp.k('JB'), format('public.inv_lugar_productos(%L, array[%L]::uuid[])', pg_temp.k('L2'), pg_temp.k('G1')))) = '23505');

-- ── 3. Banda fuera del aparato ──────────────────────────────────────────────────────────────────────────────────────
insert into _k247 (k, txt) values
  ('cod1', pg_temp.como(pg_temp.k('OW'), 'public.inv_aparato_codigo(''p247a'', array[''barra'', ''cocina''], ''Tablet ficticia 1'')')->>'codigo'),
  ('cod2', pg_temp.como(pg_temp.k('OW'), 'public.inv_aparato_codigo(''p247a'', array[''barra''], ''Tablet ficticia 2'')')->>'codigo');
insert into _k247 (k, txt) values
  ('cred1', pg_temp.como(null, format('public.inv_aparato_activar(%L)', pg_temp.t('cod1')))->>'credencial'),
  ('cred2', pg_temp.como(null, format('public.inv_aparato_activar(%L)', pg_temp.t('cod2')))->>'credencial');
-- D1: la vez pasada (estante B1 = 10, B2 = 5 por aparato; cámara C1 = 4, S1 = 2, G1 = 1 con sesión), aprobadas por MA
perform pg_temp.hoy('2026-11-02');
insert into _k247 (k, id) values ('E1', gen_random_uuid()), ('E1c', gen_random_uuid()), ('E2', gen_random_uuid()), ('E2c', gen_random_uuid());
perform pg_temp.g('r1', pg_temp.ap(pg_temp.t('cred1'), pg_temp.envio(pg_temp.k('E1'), pg_temp.k('L1'), pg_temp.k('EX'), 'completo', '2026-11-02 08:00-06',
  jsonb_build_array(pg_temp.lin('B1', 10), pg_temp.lin('B2', 5)))));
perform pg_temp.g('r1c', pg_temp.como(pg_temp.k('JC'), format('public.inv_conteo_enviar(''p247a'', %s)', pg_temp.envio(pg_temp.k('E1c'), pg_temp.k('LC'), pg_temp.k('EJC'), 'completo', '2026-11-02 08:00-06',
  jsonb_build_array(pg_temp.lin('C1', 4), pg_temp.lin('S1', 2), pg_temp.lin('G1', 1))))));
perform pg_temp.g('a1', pg_temp.como(pg_temp.k('MA'), format('public.inv_conteo_aprobar(%L)', pg_temp.k('E1'))));
perform pg_temp.g('a1c', pg_temp.como(pg_temp.k('MA'), format('public.inv_conteo_aprobar(%L)', pg_temp.k('E1c'))));

perform pg_temp.hoy('2026-11-09');
perform pg_temp.g('cat_ap', pg_temp.como(null, format('public.inv_aparato_catalogo(%L, ''barra'')', pg_temp.t('cred1'))));
perform pg_temp.g('cat_se', pg_temp.como(pg_temp.k('JB'), 'public.inv_conteo_catalogo(''p247a'', ''cocina'')'));
perform pg_temp.r('07 el catálogo para contar (aparato y sesión) NO trae banda: solo id, nombre, unidad y orden',
  pg_temp.j('r1')->>'tipo' = 'completo' and pg_temp.j('a1')->>'aprobado' = 'true' and pg_temp.j('a1c')->>'aprobado' = 'true'
  and (select count(*) from jsonb_array_elements(pg_temp.j('cat_ap')->'lugares') l, jsonb_array_elements(l->'productos') p) = 2
  and (select count(*) from jsonb_array_elements(pg_temp.j('cat_se')->'lugares') l, jsonb_array_elements(l->'productos') p) = 3
  and not exists (select 1 from jsonb_array_elements((pg_temp.j('cat_ap')->'lugares') || (pg_temp.j('cat_se')->'lugares')) l,
                  jsonb_array_elements(l->'productos') p, jsonb_object_keys(p) k where k not in ('id', 'nombre', 'unidad', 'orden'))
  and pg_temp.j('cat_ap')::text !~ '(banda|stock|costo|proveedor)',
  pg_temp.j('cat_ap')::text);
-- ronda 2: BA (barman sin marca) manda un envío de prueba a la cámara de COCINA con C1 = 0 (fuera: la vez pasada fue 4)
insert into _k247 (k, id) values ('EBA', gen_random_uuid());
perform pg_temp.g('rba', pg_temp.como(pg_temp.k('BA'), format('public.inv_conteo_enviar(''p247a'', %s)', pg_temp.envio(pg_temp.k('EBA'), pg_temp.k('LC'), pg_temp.k('EX'), 'prueba', '2026-11-09 08:00-06',
  jsonb_build_array(pg_temp.lin('C1', 0))))));
perform pg_temp.r('08 «la vez pasada» con sesión: solo fuera de banda (50 → 10; 12 → nada); otro local y anon no; solo de un área que cuenta o configura (BA no lee cocina, ni por vez_pasada ni por a_confirmar)',
  pg_temp.err(pg_temp.como(pg_temp.k('BA'), format('public.inv_conteo_vez_pasada(''p247a'', %L, %L, 0)', pg_temp.k('LC'), pg_temp.k('C1')))) = '42501'
  and pg_temp.err(pg_temp.como(pg_temp.k('JB'), format('public.inv_conteo_vez_pasada(''p247a'', %L, %L, 0)', pg_temp.k('LC'), pg_temp.k('C1')))) = '42501'
  and pg_temp.err(pg_temp.como(pg_temp.k('CO'), format('public.inv_conteo_vez_pasada(''p247a'', %L, %L, 50)', pg_temp.k('L1'), pg_temp.k('B1')))) = '42501'
  and pg_temp.como(pg_temp.k('JC'), format('public.inv_conteo_vez_pasada(''p247a'', %L, %L, 0)', pg_temp.k('LC'), pg_temp.k('C1')))->>'cantidad' = '4'
  and pg_temp.como(pg_temp.k('MA'), format('public.inv_conteo_vez_pasada(''p247a'', %L, %L, 0)', pg_temp.k('LC'), pg_temp.k('C1')))->>'cantidad' = '4'
  and jsonb_array_length(pg_temp.j('rba')->'a_confirmar') = 1
  and (pg_temp.j('rba')->'a_confirmar'->0->>'cantidad')::numeric = 0
  and pg_temp.j('rba')->'a_confirmar'->0->'vez_pasada' = 'null'::jsonb and pg_temp.j('rba')->'a_confirmar'->0->'fecha' = 'null'::jsonb
  and
  pg_temp.como(pg_temp.k('BA'), format('public.inv_conteo_vez_pasada(''p247a'', %L, %L, 50)', pg_temp.k('L1'), pg_temp.k('B1'))) = '{"fuera": true, "fecha": "2026-11-02", "cantidad": 10}'::jsonb
  and pg_temp.como(pg_temp.k('BA'), format('public.inv_conteo_vez_pasada(''p247a'', %L, %L, 12)', pg_temp.k('L1'), pg_temp.k('B1'))) = '{"fuera": false}'::jsonb
  and pg_temp.err(pg_temp.como(pg_temp.k('MB'), format('public.inv_conteo_vez_pasada(''p247a'', %L, %L, 50)', pg_temp.k('L1'), pg_temp.k('B1')))) = '42501'
  and pg_temp.err(pg_temp.como(pg_temp.k('MB'), format('public.inv_conteo_vez_pasada(''p247b'', %L, %L, 50)', pg_temp.k('L1'), pg_temp.k('B1')))) = '42501'
  and pg_temp.err(pg_temp.como(null, format('public.inv_conteo_vez_pasada(''p247a'', %L, %L, 50)', pg_temp.k('L1'), pg_temp.k('B1')))) = '42501'
  and pg_temp.como(null, format('public.inv_aparato_vez_pasada(%L, %L, %L, 50)', pg_temp.t('cred1'), pg_temp.k('L1'), pg_temp.k('B1')))->>'cantidad' = '10',
  pg_temp.j('rba')::text);

-- D2 sin señal: el aparato manda B1 = 50 (fuera) sin confirmar → se guarda y la respuesta lo pide
perform pg_temp.g('r2', pg_temp.ap(pg_temp.t('cred1'), pg_temp.envio(pg_temp.k('E2'), pg_temp.k('L1'), pg_temp.k('EX'), 'completo', '2026-11-09 08:00-06',
  jsonb_build_array(pg_temp.lin('B1', 50), pg_temp.lin('B2', 5)))));
perform pg_temp.r('09 sin señal: el envío se guarda igual (nada se pierde) y responde a_confirmar con B1 y su vez pasada',
  pg_temp.j('r2')->>'tipo' = 'completo' and jsonb_array_length(pg_temp.j('r2')->'a_confirmar') = 1
  and (pg_temp.j('r2')->'a_confirmar'->0->>'producto_id')::uuid = pg_temp.k('B1')
  and (pg_temp.j('r2')->'a_confirmar'->0->>'vez_pasada')::numeric = 10 and (pg_temp.j('r2')->'a_confirmar'->0->>'cantidad')::numeric = 50
  and (select fuera_banda and not fuera_confirmado from public.inv_conteo_lineas where envio_id = pg_temp.k('E2') and producto_id = pg_temp.k('B1')),
  pg_temp.j('r2')::text);
perform pg_temp.r('10 un fuera de banda sin confirmar no ancla: el manager no puede aprobar; la revisión lo cuenta «a confirmar»',
  pg_temp.err(pg_temp.como(pg_temp.k('MA'), format('public.inv_conteo_aprobar(%L)', pg_temp.k('E2')))) = 'P0001'
  and (select aprobado_en is null from public.inv_conteo_envios where id = pg_temp.k('E2'))
  and (select (x->>'a_confirmar')::int from jsonb_array_elements(pg_temp.como(pg_temp.k('MA'), 'public.inv_conteo_revision(''p247a'', ''barra'', ''2026-11-09'')')) x
        where (x->>'id')::uuid = pg_temp.k('E2')) = 1);
-- reintento: otro aparato del local no confirma; el mismo con otra cantidad tampoco; el mismo con la misma cantidad sí
perform pg_temp.g('r2b', pg_temp.ap(pg_temp.t('cred2'), pg_temp.envio(pg_temp.k('E2'), pg_temp.k('L1'), pg_temp.k('EX'), 'completo', '2026-11-09 08:00-06',
  jsonb_build_array(pg_temp.lin('B1', 50, true), pg_temp.lin('B2', 5)))));
perform pg_temp.g('r2c', pg_temp.ap(pg_temp.t('cred1'), pg_temp.envio(pg_temp.k('E2'), pg_temp.k('L1'), pg_temp.k('EX'), 'completo', '2026-11-09 08:00-06',
  jsonb_build_array(pg_temp.lin('B1', 49, true), pg_temp.lin('B2', 5)))));
insert into _k247 (k, txt) values ('conf_c', (select fuera_confirmado::text from public.inv_conteo_lineas where envio_id = pg_temp.k('E2') and producto_id = pg_temp.k('B1')));
perform pg_temp.g('r2d', pg_temp.ap(pg_temp.t('cred1'), pg_temp.envio(pg_temp.k('E2'), pg_temp.k('L1'), pg_temp.k('EX'), 'completo', '2026-11-09 08:00-06',
  jsonb_build_array(pg_temp.lin('B1', 50, true), pg_temp.lin('B2', 5)))));
perform pg_temp.r('11 reenvío con el mismo id: otro aparato u otra cantidad no confirman; el mismo aparato con la misma cantidad sí',
  pg_temp.j('r2b')->>'repetido' = 'true' and pg_temp.j('r2b')->'a_confirmar' = '[]'::jsonb
  and pg_temp.j('r2c')->>'repetido' = 'true' and jsonb_array_length(pg_temp.j('r2c')->'a_confirmar') = 1 and pg_temp.t('conf_c') = 'false'
  and pg_temp.j('r2d')->>'repetido' = 'true' and pg_temp.j('r2d')->'a_confirmar' = '[]'::jsonb
  and (select fuera_confirmado and fuera_confirmado_por is null from public.inv_conteo_lineas where envio_id = pg_temp.k('E2') and producto_id = pg_temp.k('B1'))
  and (select count(*) from public.inv_conteo_envios where id = pg_temp.k('E2')) = 1,
  concat_ws(' | ', pg_temp.j('r2b')::text, pg_temp.j('r2c')::text, pg_temp.j('r2d')::text));
perform pg_temp.r('12 confirmado por quien contó, el manager aprueba',
  pg_temp.como(pg_temp.k('MA'), format('public.inv_conteo_aprobar(%L)', pg_temp.k('E2')))->>'aprobado' = 'true');

-- con sesión: MA cuenta la cámara (C1 = 40, fuera) sin confirmar → el encargado (otro) confirma
perform pg_temp.g('r3', pg_temp.como(pg_temp.k('MA'), format('public.inv_conteo_enviar(''p247a'', %s)', pg_temp.envio(pg_temp.k('E2c'), pg_temp.k('LC'), pg_temp.k('EM'), 'completo', '2026-11-09 08:00-06',
  jsonb_build_array(pg_temp.lin('C1', 40), pg_temp.lin('S1', 2), pg_temp.lin('G1', 1))))));
perform pg_temp.g('k3a', pg_temp.como(pg_temp.k('MA'), format('public.inv_conteo_confirmar_fuera(%L, array[%L]::uuid[])', pg_temp.k('E2c'), pg_temp.k('C1'))));
perform pg_temp.g('k3b', pg_temp.como(pg_temp.k('JC'), format('public.inv_conteo_confirmar_fuera(%L, array[%L]::uuid[])', pg_temp.k('E2c'), pg_temp.k('C1'))));
perform pg_temp.g('k3c', pg_temp.como(pg_temp.k('OW'), format('public.inv_conteo_confirmar_fuera(%L, array[%L]::uuid[])', pg_temp.k('E2c'), pg_temp.k('C1'))));
perform pg_temp.r('13 encargado: quien contó (I16) y un no-gerente no confirman; el owner sí, con rastro; después se aprueba',
  jsonb_array_length(pg_temp.j('r3')->'a_confirmar') = 1
  and pg_temp.err(pg_temp.j('k3a')) = '42501' and pg_temp.err(pg_temp.j('k3b')) = '42501'
  and (pg_temp.j('k3c')->>'confirmadas')::int = 1 and pg_temp.j('k3c')->'a_confirmar' = '[]'::jsonb
  and (select fuera_confirmado_por = pg_temp.k('OW') and fuera_confirmado_en is not null from public.inv_conteo_lineas
        where envio_id = pg_temp.k('E2c') and producto_id = pg_temp.k('C1'))
  and pg_temp.como(pg_temp.k('OW'), format('public.inv_conteo_aprobar(%L)', pg_temp.k('E2c')))->>'aprobado' = 'true',
  concat_ws(' | ', pg_temp.j('r3')::text, pg_temp.j('k3a')::text, pg_temp.j('k3c')::text));
perform pg_temp.r('14 anon no ejecuta lo nuevo con sesión; nadie ejecuta los ayudantes internos',
  pg_temp.err(pg_temp.como(null, format('public.inv_conteo_confirmar_fuera(%L, array[]::uuid[])', pg_temp.k('E2c')))) = '42501'
  and pg_temp.err(pg_temp.como(pg_temp.k('OW'), 'public._inv_area_admite(''barra'', ''barra'')')) = '42501'
  and pg_temp.err(pg_temp.como(pg_temp.k('OW'), format('public._inv_conteo_a_confirmar(%L, true)', pg_temp.k('E2')))) = '42501'
  and pg_temp.err(pg_temp.como(pg_temp.k('OW'), 'public._inv_ve_vez_pasada(''p247a'', ''barra'')')) = '42501');
perform pg_temp.r('15 I5 y ajeno: cash_movements e inv_movimientos sin cambios',
  (select count(*)::text from public.cash_movements) = pg_temp.t('cash0')
  and (select md5(coalesce(string_agg(m.id::text || m.estado || m.cantidad::text, ',' order by m.id), '')) from public.inv_movimientos m) = pg_temp.t('mov0'));
end $casos$;
-- @@247MUT@@   (la corrida de mutaciones corta acá)
select pg_temp.casos();

-- ── 4. P2: volumen de prod (347 productos activos: 76 barra, 151 cocina, 118 general, 2 sushi) ──────────────────────
do $p2$
declare l uuid; e uuid;
begin
  insert into public.inv_productos (location_id, nombre, unidad, area, categoria, cuenta_pl, creado_por, creado_rol)
  select 'p247a', 'P2 ficticio ' || lpad(i::text, 3, '0'), 'ud',
         case when i <= 76 then 'barra' when i <= 227 then 'cocina' when i <= 345 then 'general' else 'sushi' end, 'alimentos',
         (select x.id from public.pl_cuentas x where x.tipo = 'costo_ventas' and x.activo order by x.orden limit 1), pg_temp.k('OW'), 'owner'
    from generate_series(1, 347) i;
  -- barra: 76 barra + 60 general en la heladera; cocina: 151 cocina + 2 sushi + 58 general en un lugar nuevo
  insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, por)
  select 'p247a', pg_temp.k('L2'), p.id, row_number() over (order by p.nombre), pg_temp.k('OW') from public.inv_productos p
   where p.nombre like 'P2 ficticio %' and (p.area = 'barra' or (p.area = 'general' and p.nombre <= 'P2 ficticio 287'));
  insert into public.inv_lugares (location_id, area, nombre, orden, creado_por, creado_en)
  values ('p247a', 'cocina', 'P2 ficticio cocina', 9, pg_temp.k('OW'), '2026-10-01 08:00-06') returning id into l;
  insert into _k247 (k, id) values ('LP', l);
  insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, por)
  select 'p247a', l, p.id, row_number() over (order by p.nombre), pg_temp.k('OW') from public.inv_productos p
   where p.nombre like 'P2 ficticio %' and (p.area in ('cocina', 'sushi') or (p.area = 'general' and p.nombre > 'P2 ficticio 287'));
  -- la vez pasada de todo (D1 aprobado) para que el envío calcule banda en cada línea
  insert into public.inv_conteo_envios (id, location_id, area, lugar_id, fecha_conteo, empleado_id, perfil_id, tipo, enviado_en, aprobado_por, aprobado_en)
  values (gen_random_uuid(), 'p247a', 'cocina', l, '2026-11-02', pg_temp.k('EX'), pg_temp.k('MA'), 'completo', '2026-11-02', pg_temp.k('OW'), now())
  returning id into e;
  insert into public.inv_conteo_lineas (envio_id, producto_id, cantidad)
  select e, pl.producto_id, 10 from public.inv_producto_lugar pl where pl.lugar_id = l and pl.activo;
end $p2$;
analyze public.inv_productos;
analyze public.inv_producto_lugar;
analyze public.inv_conteo_lineas;
analyze public.inv_conteo_envios;
create function pg_temp.ms(p_k text, p_sql text) returns jsonb language plpgsql as $f$
declare t0 timestamptz := clock_timestamp(); r jsonb;
begin
  r := pg_temp.como(case when p_k is null then null else pg_temp.k(p_k) end, p_sql);
  return jsonb_build_object('n', case jsonb_typeof(r) when 'array' then jsonb_array_length(r)
                                   else coalesce(jsonb_array_length(r->'a_confirmar'), -1) end,
                            'err', r->>'error', 'ms', round(extract(epoch from clock_timestamp() - t0) * 1000));
end $f$;
insert into _k247 (k, id) values ('EP', gen_random_uuid());
select pg_temp.g('p2', jsonb_build_object(
  'productos_local', (select count(*) from public.inv_productos where location_id = 'p247a' and activo),
  'catalogo_jefe_barra', pg_temp.ms('JB', 'public.inv_lugar_catalogo(''p247a'', ''barra'')'),
  'catalogo_jefe_cocina', pg_temp.ms('JC', 'public.inv_lugar_catalogo(''p247a'', ''cocina'')'),
  'catalogo_contar_cocina', pg_temp.ms('MA', 'public.inv_conteo_catalogo(''p247a'', ''cocina'')'),
  -- envío de 211 líneas, 100 fuera de banda (cantidad 50 contra 10)
  'envio_211_lineas', pg_temp.ms(null, format('public.inv_aparato_enviar(%L, %s)', pg_temp.t('cred1'),
       pg_temp.envio(pg_temp.k('EP'), pg_temp.k('LP'), pg_temp.k('EX'), 'completo', '2026-11-09 08:00-06',
         (select jsonb_agg(jsonb_build_array(pl.producto_id, case when pl.orden <= 100 then 50 else 10 end)) from public.inv_producto_lugar pl
           where pl.lugar_id = pg_temp.k('LP') and pl.activo)))),
  'revision_cocina', pg_temp.ms('MA', 'public.inv_conteo_revision(''p247a'', ''cocina'', ''2026-11-09'')')));
select pg_temp.r('16 P2: 347 productos en el local; catálogo del jefe (barra 194 + 3, cocina 271 + 3), contar y envío de 211 líneas < 2 s cada uno',
  (pg_temp.j('p2')->>'productos_local')::int = 353
  and (pg_temp.j('p2')->'catalogo_jefe_barra'->>'n')::int = 197 and (pg_temp.j('p2')->'catalogo_jefe_cocina'->>'n')::int = 274
  and (pg_temp.j('p2')->'envio_211_lineas'->>'n')::int = 100
  and (select bool_and((v->>'ms')::numeric < 2000 and v->>'err' is null) from jsonb_each(pg_temp.j('p2') - 'productos_local') x(k, v)),
  pg_temp.j('p2')::text);

-- ── 5. Rollback: vuelven los cuerpos de la 244; lo nuevo sale; las columnas con rastro se quedan ─────────────────────
-- @@247R@@   (aquí va el cuerpo de scripts/sql/247_rollback.sql sin begin/commit)
select pg_temp.r('17 rollback: las cinco funciones con el md5 de la 244, sin las nuevas; columnas conservadas (hay una confirmación)',
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and (p.proname, md5(regexp_replace(p.prosrc, '\s', '', 'g'))) in (
      ('inv_lugar_productos', '08e86fdd0d90cd06789417c64e8bc71c'), ('_inv_conteo_catalogo', '733840686f8250740b01d402274c6e6a'),
      ('_inv_conteo_guardar', 'e35dc313d83afd10b81cee70da336d76'), ('inv_conteo_aprobar', '806c6b87140eaefeb377595beb2a2d23'),
      ('inv_conteo_revision', 'd4dd7f523853b4c9d170c2ea36a2e607'))) = 5
  and to_regprocedure('public.inv_lugar_catalogo(text,text)') is null and to_regprocedure('public._inv_area_admite(text,text)') is null
  and to_regprocedure('public.inv_conteo_vez_pasada(text,uuid,uuid,numeric)') is null
  and to_regprocedure('public.inv_conteo_confirmar_fuera(uuid,uuid[])') is null
  and to_regprocedure('public._inv_conteo_a_confirmar(uuid)') is null and to_regprocedure('public._inv_conteo_a_confirmar(uuid,boolean)') is null
  and to_regprocedure('public._inv_ve_vez_pasada(text,text)') is null
  and (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'inv_conteo_lineas'
        and column_name in ('fuera_confirmado_por', 'fuera_confirmado_en')) = 2);

-- Resultado (corto: el detalle solo si falla o es la medición P2)
select json_agg(json_build_object('caso', caso, 'ok', ok, 'detalle', case when ok is not true or caso like '16 %' then detalle end) order by n) from _r247;

do $$
declare
  r record;
  v_esp constant int := 17;
  v_tot int; v_ok int; v_mal int; v_lista text;
begin
  for r in select caso, detalle from _r247 where ok is not true order by n loop
    raise warning '247 FALLA % — %', r.caso, left(coalesce(r.detalle, '(sin detalle)'), 600);
  end loop;
  select count(*), count(*) filter (where ok is true), string_agg(split_part(caso, ' ', 1), ',' order by n) filter (where ok is not true)
    into v_tot, v_ok, v_lista from _r247;
  v_mal := v_tot - v_ok;
  if v_tot <> v_esp then
    v_mal := v_mal + greatest(v_esp - v_tot, 1);
    v_lista := concat_ws(',', v_lista, 'cantidad');
  end if;
  if coalesce(current_setting('t247.mut', true), '') ~ '(NO MUERDE|MAL)' then v_mal := v_mal + 1; v_lista := concat_ws(',', v_lista, 'mutaciones'); end if;
  if v_mal > 0 then raise exception '247-FALLAN: % · pasaron % / fallaron % · P2 % · %', v_lista, v_ok, v_mal,
    (select detalle from _r247 where caso like '16 %'), coalesce(current_setting('t247.mut', true), 'sin mutaciones'); end if;
  raise exception '247-OK: pasaron % de % · P2 % · %', v_ok, v_esp, (select detalle from _r247 where caso like '16 %'),
    coalesce(current_setting('t247.mut', true), 'sin mutaciones');
end $$;
rollback;
