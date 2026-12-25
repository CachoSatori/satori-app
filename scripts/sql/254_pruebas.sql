-- 254_pruebas · Quién cuenta (por área; el contador no), no pisar lo aprobado y «Pedir reconteo».
-- STAGING (ledger ≥ 252, con 244/247/249 aplicadas) en UNA transacción descartada: aplica la 254, corre la batería,
-- mide P2, aplica el rollback y termina en ROLLBACK. Nunca prod.
-- Se corre con scripts/sql/254_pruebas.py (--armar imprime el SQL para el conector; --mutaciones rompe la 254 a propósito).
--
-- MARCADORES: «-- @@254@@» → cuerpo de la 254 sin begin/commit; «-- @@254R@@» → cuerpo del rollback sin begin/commit;
-- y el marcador MUT (más abajo) es donde corta la corrida de mutaciones.
--
-- Todo ficticio. Locales p254a y p254b. Usuarios (JWT simulado): OW owner (el primero activo) · CO contador (con ficha ECO marcada «Jefe de Barra») · MA manager
-- de A · MB manager de B · BA barman de A · BK barback de A · CK cocina de A · JC cajero de A, «Jefe de Cocina» de A ·
-- SA salonero de A. Empleados: EM (perfil MA) · EBA (BA) · ECK (CK) · EJC (JC) · EX (sin perfil, local A).
-- Productos de A: B1 (barra) y C1 (cocina). Lugares: LB (barra) y LC (cocina). Calendario: D = lun 9-nov-2026.
begin;
-- @@254@@   (aquí va el cuerpo de la 254 sin begin/commit)
create temp table _r254 (n serial, caso text, ok boolean, detalle text) on commit drop;
grant all on _r254 to anon, authenticated;
grant usage on sequence _r254_n_seq to anon, authenticated;
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r254 (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det) $f$;

create temp table _k254 (k text primary key, id uuid, txt text) on commit drop;
grant select on _k254 to anon, authenticated;
create function pg_temp.k(p_k text) returns uuid language sql stable as $f$ select id from _k254 where k = p_k $f$;
create function pg_temp.t(p_k text) returns text language sql stable as $f$ select txt from _k254 where k = p_k $f$;
create function pg_temp.g(p_k text, p jsonb) returns void language sql as $f$ insert into _k254 (k, txt) values (p_k, p::text) $f$;
create function pg_temp.j(p_k text) returns jsonb language sql stable as $f$ select txt::jsonb from _k254 where k = p_k $f$;
insert into _k254 (k, id) values
  ('OW', (select p.id from public.profiles p where p.is_active and p.role::text = 'owner' order by p.id limit 1)),
  ('CO', '00000000-0000-4000-8254-0000000000c0'), ('MA', '00000000-0000-4000-8254-0000000000a1'),
  ('MB', '00000000-0000-4000-8254-0000000000b1'), ('BA', '00000000-0000-4000-8254-0000000000ba'),
  ('BK', '00000000-0000-4000-8254-0000000000bb'), ('CK', '00000000-0000-4000-8254-0000000000cc'),
  ('JC', '00000000-0000-4000-8254-0000000000c2'), ('SA', '00000000-0000-4000-8254-00000000005a');

-- «hoy» de la prueba (la 244 lo lee por _inv_hoy_cr; el reemplazo muere con el ROLLBACK)
create or replace function public._inv_hoy_cr() returns date language sql stable set search_path = public, pg_temp
as $f$ select coalesce(nullif(current_setting('t254.hoy', true), '')::date, (now() at time zone 'America/Costa_Rica')::date) $f$;
create function pg_temp.hoy(p date) returns boolean language sql as $f$ select set_config('t254.hoy', coalesce(p::text, ''), true) is not null $f$;

insert into public.locations (id, name) values ('p254a', 'Local Ficticio A'), ('p254b', 'Local Ficticio B') on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data)
select id, json_build_object('full_name', 'Ficticio ' || k)::jsonb from _k254 where k <> 'OW';
update public.profiles p set role = x.rol::public.user_role, is_active = true
  from (values ('CO', 'contador'), ('MA', 'manager'), ('MB', 'manager'), ('BA', 'barman'), ('BK', 'barback'),
               ('CK', 'cocina'), ('JC', 'cajero'), ('SA', 'salonero')) x(k, rol)
 where p.id = pg_temp.k(x.k);
delete from public.profile_locations where profile_id in (select id from _k254 where k <> 'OW');
insert into public.profile_locations (profile_id, location_id, principal)
select pg_temp.k(k), case when k = 'MB' then 'p254b' else 'p254a' end, true from _k254 where k not in ('OW', 'CO');
insert into public.employees (id, full_name, role, profile_id, is_active, location_id) values
  ('00000000-0000-4000-8254-0000000000e1', 'Mana Ficticia', 'manager', pg_temp.k('MA'), true, null),
  ('00000000-0000-4000-8254-0000000000e2', 'Bar Ficticio', 'barman', pg_temp.k('BA'), true, null),
  ('00000000-0000-4000-8254-0000000000e3', 'Coci Ficticia', 'cocina', pg_temp.k('CK'), true, null),
  ('00000000-0000-4000-8254-0000000000e4', 'Jota Cajero', 'cajero', pg_temp.k('JC'), true, null),
  ('00000000-0000-4000-8254-0000000000e5', 'Equis Sinperfil', 'barback', null, true, 'p254a'),
  ('00000000-0000-4000-8254-0000000000e6', 'Conta Ficticia', 'contador', pg_temp.k('CO'), true, 'p254a');
insert into _k254 (k, id) values ('EM', '00000000-0000-4000-8254-0000000000e1'), ('EBA', '00000000-0000-4000-8254-0000000000e2'),
  ('ECK', '00000000-0000-4000-8254-0000000000e3'), ('EJC', '00000000-0000-4000-8254-0000000000e4'),
  ('EX', '00000000-0000-4000-8254-0000000000e5'), ('ECO', '00000000-0000-4000-8254-0000000000e6');

insert into public.inv_productos (location_id, nombre, unidad, area, categoria, cuenta_pl, creado_por, creado_rol)
select 'p254a', n, 'ud', a, 'alimentos', (select x.id from public.pl_cuentas x where x.tipo = 'costo_ventas' and x.activo order by x.orden limit 1),
       pg_temp.k('OW'), 'owner'
  from (values ('Ficticio 254 B1', 'barra'), ('Ficticio 254 C1', 'cocina')) v(n, a);
insert into _k254 (k, id) select right(nombre, 2), id from public.inv_productos where nombre like 'Ficticio 254 __';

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
-- envío armado (lineas: [[producto, cantidad], …])
create function pg_temp.envio(p_id uuid, p_lugar uuid, p_emp uuid, p_tipo text, p_lin jsonb) returns text language sql as $f$
  select quote_literal(jsonb_build_object('id', p_id, 'lugar_id', p_lugar, 'empleado_id', p_emp, 'tipo', p_tipo,
    'enviado_en', '2026-11-09 08:00-06',
    'lineas', coalesce((select jsonb_agg(jsonb_build_object('producto_id', x->>0, 'cantidad', (x->>1)::numeric))
                          from jsonb_array_elements(p_lin) x), '[]'::jsonb))::text) || '::jsonb'
$f$;
-- con sesión: quién, envío nuevo (id), lugar, empleado elegido, producto, cantidad
create function pg_temp.se(p_quien text, p_id text, p_lugar text, p_emp text, p_prod text, p_cant numeric, p_tipo text default 'completo') returns jsonb
language plpgsql as $f$
begin
  insert into _k254 (k, id) values (p_id, gen_random_uuid()) on conflict (k) do nothing;
  return pg_temp.como(pg_temp.k(p_quien), format('public.inv_conteo_enviar(''p254a'', %s)',
    pg_temp.envio(pg_temp.k(p_id), pg_temp.k(p_lugar), pg_temp.k(p_emp), p_tipo, jsonb_build_array(jsonb_build_array(pg_temp.k(p_prod), p_cant)))));
end $f$;
-- desde el aparato (credencial de _k254)
create function pg_temp.ap(p_cred text, p_id text, p_lugar text, p_prod text, p_cant numeric, p_tipo text default 'completo') returns jsonb
language plpgsql as $f$
begin
  insert into _k254 (k, id) values (p_id, gen_random_uuid()) on conflict (k) do nothing;
  return pg_temp.como(null, format('public.inv_aparato_enviar(%L, %s)', pg_temp.t(p_cred),
    pg_temp.envio(pg_temp.k(p_id), pg_temp.k(p_lugar), pg_temp.k('EX'), p_tipo, jsonb_build_array(jsonb_build_array(pg_temp.k(p_prod), p_cant)))));
end $f$;
create function pg_temp.cat(p_quien text, p_area text) returns jsonb language sql as $f$
  select pg_temp.como(pg_temp.k(p_quien), format('public.inv_conteo_catalogo(''p254a'', %L)', p_area)) $f$;
create function pg_temp.reconteo(p_quien text, p_envio text, p_motivo text) returns jsonb language sql as $f$
  select pg_temp.como(pg_temp.k(p_quien), format('public.inv_conteo_pedir_reconteo(%L, %L)', pg_temp.k(p_envio), p_motivo)) $f$;
create function pg_temp.aprobar(p_quien text, p_envio text) returns jsonb language sql as $f$
  select pg_temp.como(pg_temp.k(p_quien), format('public.inv_conteo_aprobar(%L)', pg_temp.k(p_envio))) $f$;
create function pg_temp.vigente(p_lugar text) returns uuid language sql as $f$
  select id from public.inv_conteo_envios where lugar_id = pg_temp.k(p_lugar) and fecha_conteo = '2026-11-09'
     and estado = 'vigente' and tipo <> 'prueba' $f$;

insert into _k254 (k, txt) values
  ('cash0', (select count(*)::text from public.cash_movements)),
  ('mov0', (select md5(coalesce(string_agg(m.id::text || m.estado || m.cantidad::text, ',' order by m.id), '')) from public.inv_movimientos m));

-- Configuración base (owner): áreas, jefe de Cocina (JC, cajero), lugares, productos y un aparato solo Barra.
select pg_temp.como(pg_temp.k('OW'), 'public.inv_conteo_area_configurar(''p254a'', ''barra'', ''2026-11-01'')');
select pg_temp.como(pg_temp.k('OW'), 'public.inv_conteo_area_configurar(''p254a'', ''cocina'', ''2026-11-01'')');
select pg_temp.como(pg_temp.k('OW'), format('public.inv_jefe_area_marcar(%L, ''p254a'', ''cocina'', true)', pg_temp.k('EJC')));
-- el contador con marca de «Jefe de Barra» (por error o a propósito): igual NO cuenta (lee)
select pg_temp.como(pg_temp.k('OW'), format('public.inv_jefe_area_marcar(%L, ''p254a'', ''barra'', true)', pg_temp.k('ECO')));
insert into _k254 (k, txt) values
  ('LB', pg_temp.como(pg_temp.k('OW'), 'public.inv_lugar_guardar(''p254a'', ''barra'', null, ''Estante ficticio'', 1)')::text),
  ('LC', pg_temp.como(pg_temp.k('OW'), 'public.inv_lugar_guardar(''p254a'', ''cocina'', null, ''Camara ficticia'', 1)')::text);
update _k254 set id = case when txt ~ '^"[0-9a-f-]{36}"$' then trim(both '"' from txt)::uuid end where k in ('LB', 'LC');
update public.inv_lugares set creado_en = '2026-10-01 08:00-06' where location_id = 'p254a';
select pg_temp.como(pg_temp.k('OW'), format('public.inv_lugar_productos(%L, array[%L]::uuid[])', pg_temp.k('LB'), pg_temp.k('B1')));
select pg_temp.como(pg_temp.k('OW'), format('public.inv_lugar_productos(%L, array[%L]::uuid[])', pg_temp.k('LC'), pg_temp.k('C1')));
insert into _k254 (k, txt) values
  ('cod', pg_temp.como(pg_temp.k('OW'), 'public.inv_aparato_codigo(''p254a'', array[''barra''], ''Tablet ficticia'')')->>'codigo');
insert into _k254 (k, txt) values ('cred', pg_temp.como(null, format('public.inv_aparato_activar(%L)', pg_temp.t('cod')))->>'credencial');

-- Casos 01–12 en una función: la corrida normal la llama una vez; la de mutaciones (254_pruebas.py --mutaciones) la
-- llama una vez por mutación, cada una en un SAVEPOINT que se deshace.
create function pg_temp.casos() returns void language plpgsql as $casos$
begin
perform pg_temp.hoy('2026-11-09');

-- ── 1. Quién cuenta ───────────────────────────────────────────────────────────────────────────────────────────────
perform pg_temp.g('co_env', pg_temp.se('CO', 'Eco', 'LB', 'EX', 'B1', 3));
perform pg_temp.r('01 el contador NO cuenta, ni con marca de Jefe de Barra: ni catálogo, ni envío, ni «la vez pasada» (lee la revisión igual)',
  pg_temp.err(pg_temp.cat('CO', 'barra')) = '42501' and pg_temp.err(pg_temp.cat('CO', 'cocina')) = '42501'
  and pg_temp.err(pg_temp.j('co_env')) = '42501'
  and pg_temp.err(pg_temp.como(pg_temp.k('CO'), format('public.inv_conteo_vez_pasada(''p254a'', %L, %L, 1)', pg_temp.k('LB'), pg_temp.k('B1')))) = '42501'
  and jsonb_typeof(pg_temp.como(pg_temp.k('CO'), 'public.inv_conteo_revision(''p254a'', ''barra'', ''2026-11-09'')')) = 'array'
  and not exists (select 1 from public.inv_conteo_envios where id = pg_temp.k('Eco')),
  pg_temp.j('co_env')::text);

perform pg_temp.g('ba_c', pg_temp.se('BA', 'Ebac', 'LC', 'EBA', 'C1', 2, 'parcial'));
perform pg_temp.g('ck_b', pg_temp.se('CK', 'Eckb', 'LB', 'ECK', 'B1', 2, 'parcial'));
perform pg_temp.r('02 por rol: barman y barback cuentan Barra y NO Cocina; cocina cuenta Cocina y NO Barra (catálogo y envío, con su motivo)',
  pg_temp.cat('BA', 'barra')->>'area' = 'barra' and pg_temp.cat('BK', 'barra')->>'area' = 'barra'
  and pg_temp.cat('CK', 'cocina')->>'area' = 'cocina'
  and pg_temp.err(pg_temp.cat('BA', 'cocina')) = '42501' and pg_temp.err(pg_temp.cat('BK', 'cocina')) = '42501'
  and pg_temp.err(pg_temp.cat('CK', 'barra')) = '42501'
  and pg_temp.err(pg_temp.j('ba_c')) = '42501' and pg_temp.j('ba_c')->>'error' like '%no contás cocina%'
  and pg_temp.err(pg_temp.j('ck_b')) = '42501'
  and not exists (select 1 from public.inv_conteo_envios where id in (pg_temp.k('Ebac'), pg_temp.k('Eckb'))),
  concat_ws(' | ', pg_temp.j('ba_c')::text, pg_temp.j('ck_b')::text));

perform pg_temp.r('03 jefe vigente de Cocina (rol cajero) cuenta Cocina y no Barra; salonero sin marca, ninguna; manager de A y owner, las dos; manager de B y anon, ninguna',
  pg_temp.cat('JC', 'cocina')->>'area' = 'cocina' and pg_temp.err(pg_temp.cat('JC', 'barra')) = '42501'
  and pg_temp.err(pg_temp.cat('SA', 'barra')) = '42501' and pg_temp.err(pg_temp.cat('SA', 'cocina')) = '42501'
  and pg_temp.err(pg_temp.se('SA', 'Esa', 'LB', 'EX', 'B1', 1, 'parcial')) = '42501'
  and pg_temp.cat('MA', 'barra')->>'area' = 'barra' and pg_temp.cat('MA', 'cocina')->>'area' = 'cocina'
  and pg_temp.cat('OW', 'cocina')->>'area' = 'cocina'
  and pg_temp.err(pg_temp.cat('MB', 'barra')) = '42501'
  and pg_temp.err(pg_temp.como(null, 'public.inv_conteo_catalogo(''p254a'', ''barra'')')) = '42501'
  and pg_temp.err(pg_temp.como(null, format('public.inv_conteo_pedir_reconteo(%L, ''x y z'')', gen_random_uuid()))) = '42501');

perform pg_temp.g('ap_c', pg_temp.ap('cred', 'Eapc', 'LC', 'C1', 2, 'parcial'));
perform pg_temp.r('04 el aparato sigue limitado a las áreas de su código (solo Barra: Cocina 42501)',
  pg_temp.err(pg_temp.j('ap_c')) = '42501'
  and pg_temp.err(pg_temp.como(null, format('public.inv_aparato_catalogo(%L, ''cocina'')', pg_temp.t('cred')))) = '42501'
  and pg_temp.como(null, format('public.inv_aparato_catalogo(%L, ''barra'')', pg_temp.t('cred')))->>'area' = 'barra',
  pg_temp.j('ap_c')::text);

-- ── 2. No pisar lo aprobado ───────────────────────────────────────────────────────────────────────────────────────
perform pg_temp.g('e1', pg_temp.se('BA', 'E1', 'LB', 'EBA', 'B1', 10));
perform pg_temp.g('a1', pg_temp.aprobar('MA', 'E1'));
perform pg_temp.g('p_bk', pg_temp.se('BK', 'Ebk', 'LB', 'EX', 'B1', 11));
perform pg_temp.g('p_ap', pg_temp.ap('cred', 'Eap', 'LB', 'B1', 12));
perform pg_temp.g('p_par', pg_temp.ap('cred', 'Epar', 'LB', 'B1', 12, 'parcial'));
perform pg_temp.g('p_ow', pg_temp.se('OW', 'Eow', 'LB', 'EM', 'B1', 13));
perform pg_temp.r('05 un envío nuevo (sesión, aparato, parcial, owner) NO reemplaza un conteo aprobado: P0001 con el motivo; el aprobado sigue vigente',
  pg_temp.j('e1')->>'tipo' = 'completo' and pg_temp.j('a1')->>'aprobado' = 'true'
  and pg_temp.err(pg_temp.j('p_bk')) = 'P0001' and pg_temp.j('p_bk')->>'error' like '%ya tiene un conteo aprobado%pida reconteo%'
  and pg_temp.err(pg_temp.j('p_ap')) = 'P0001' and pg_temp.err(pg_temp.j('p_par')) = 'P0001' and pg_temp.err(pg_temp.j('p_ow')) = 'P0001'
  and pg_temp.vigente('LB') = pg_temp.k('E1')
  and (select count(*) from public.inv_conteo_envios where lugar_id = pg_temp.k('LB') and fecha_conteo = '2026-11-09') = 1
  and pg_temp.como(pg_temp.k('BA'), format('public.inv_conteo_enviar(''p254a'', %s)',
        pg_temp.envio(pg_temp.k('E1'), pg_temp.k('LB'), pg_temp.k('EBA'), 'completo', jsonb_build_array(jsonb_build_array(pg_temp.k('B1'), 10)))))->>'repetido' = 'true',
  concat_ws(' | ', pg_temp.j('p_bk')::text, pg_temp.j('p_ap')::text, pg_temp.j('p_ow')::text));

-- ── 3. Pedir reconteo ─────────────────────────────────────────────────────────────────────────────────────────────
perform pg_temp.g('rc_ok', pg_temp.reconteo('MA', 'E1', '  Faltó la heladera de abajo  '));
perform pg_temp.g('rc_rep', pg_temp.reconteo('OW', 'E1', 'otro motivo'));
perform pg_temp.r('06 pedir reconteo: barman, contador, manager de otro local → 42501; motivo vacío o corto → 22023; el manager del local sí (motivo sin espacios); repetirlo deja el primero',
  pg_temp.err(pg_temp.reconteo('BA', 'E1', 'quiero recontar')) = '42501'
  and pg_temp.err(pg_temp.reconteo('CO', 'E1', 'quiero recontar')) = '42501'
  and pg_temp.err(pg_temp.reconteo('MB', 'E1', 'quiero recontar')) = '42501'
  and pg_temp.err(pg_temp.reconteo('OW', 'E1', '   ')) = '22023' and pg_temp.err(pg_temp.reconteo('OW', 'E1', 'ab')) = '22023'
  and pg_temp.j('rc_ok')->>'reconteo' = 'true' and pg_temp.j('rc_ok')->>'aprobado' = 'true'
  and pg_temp.j('rc_rep')->>'repetido' = 'true' and pg_temp.j('rc_rep')->>'motivo' = 'Faltó la heladera de abajo'
  and (select reconteo_motivo = 'Faltó la heladera de abajo' and reconteo_por = pg_temp.k('MA') and reconteo_en is not null
         and aprobado_en is not null and estado = 'vigente' from public.inv_conteo_envios where id = pg_temp.k('E1')),
  concat_ws(' | ', pg_temp.j('rc_ok')::text, pg_temp.j('rc_rep')::text));
perform pg_temp.g('rev1', pg_temp.como(pg_temp.k('CO'), 'public.inv_conteo_revision(''p254a'', ''barra'', ''2026-11-09'')'));
perform pg_temp.g('cat1', pg_temp.como(null, format('public.inv_aparato_catalogo(%L, ''barra'')', pg_temp.t('cred'))));
perform pg_temp.r('07 la revisión dice quién pidió reconteo, cuándo y por qué; el catálogo para contar lo marca con el motivo',
  (select x->'reconteo'->>'motivo' = 'Faltó la heladera de abajo' and x->'reconteo'->'por'->>'id' = pg_temp.k('MA')::text
          and x->'reconteo'->>'en' is not null
     from jsonb_array_elements(pg_temp.j('rev1')) x where (x->>'id')::uuid = pg_temp.k('E1'))
  and (select l->'envio'->>'reconteo' = 'true' and l->'envio'->>'reconteo_motivo' = 'Faltó la heladera de abajo' and l->'envio'->>'aprobado' = 'true'
     from jsonb_array_elements(pg_temp.j('cat1')->'lugares') l where (l->>'id')::uuid = pg_temp.k('LB')),
  pg_temp.j('cat1')::text);

perform pg_temp.g('r3', pg_temp.ap('cred', 'E3', 'LB', 'B1', 14));
perform pg_temp.g('r4', pg_temp.se('BK', 'E4', 'LB', 'EX', 'B1', 15));
perform pg_temp.g('a4', pg_temp.aprobar('MA', 'E4'));
perform pg_temp.g('r5', pg_temp.ap('cred', 'E5', 'LB', 'B1', 16));
perform pg_temp.r('08 con el pedido, el aparato manda uno nuevo que reemplaza al aprobado; después «vale el último» hasta aprobar; aprobado el nuevo, otro envío vuelve a rechazarse (el pedido no queda abierto)',
  pg_temp.j('r3')->>'tipo' = 'completo' and (pg_temp.j('r3')->>'reemplazo_a')::uuid = pg_temp.k('E1') and pg_temp.j('r3')->>'reconteo' = 'true'
  and (select estado = 'reemplazado' and reemplazado_por = pg_temp.k('E3') from public.inv_conteo_envios where id = pg_temp.k('E1'))
  and (pg_temp.j('r4')->>'reemplazo_a')::uuid = pg_temp.k('E3') and pg_temp.j('r4')->>'reconteo' = 'false'
  and pg_temp.j('a4')->>'aprobado' = 'true'
  and pg_temp.err(pg_temp.j('r5')) = 'P0001' and pg_temp.vigente('LB') = pg_temp.k('E4'),
  concat_ws(' | ', pg_temp.j('r3')::text, pg_temp.j('r4')::text, pg_temp.j('a4')::text, pg_temp.j('r5')::text));

perform pg_temp.g('r6', pg_temp.se('CK', 'E6', 'LC', 'ECK', 'C1', 5));
perform pg_temp.g('rc6', pg_temp.reconteo('OW', 'E6', 'número raro'));
perform pg_temp.g('a6', pg_temp.aprobar('MA', 'E6'));
perform pg_temp.g('r7', pg_temp.se('JC', 'E7', 'LC', 'EJC', 'C1', 6));
perform pg_temp.r('09 un envío SIN aprobar con reconteo pedido no se aprueba (se aprueba el nuevo); el nuevo del jefe de Cocina entra y se aprueba',
  pg_temp.j('r6')->>'tipo' = 'completo' and pg_temp.j('rc6')->>'aprobado' = 'false'
  and pg_temp.err(pg_temp.j('a6')) = 'P0001' and pg_temp.j('a6')->>'error' like '%reconteo%'
  and (select aprobado_en is null from public.inv_conteo_envios where id = pg_temp.k('E6'))
  and (pg_temp.j('r7')->>'reemplazo_a')::uuid = pg_temp.k('E6')
  and pg_temp.aprobar('MA', 'E7')->>'aprobado' = 'true',
  concat_ws(' | ', pg_temp.j('a6')::text, pg_temp.j('r7')::text));

insert into _k254 (k, id) values ('EP', gen_random_uuid());
perform pg_temp.como(pg_temp.k('BA'), format('public.inv_conteo_enviar(''p254a'', %s)',
  pg_temp.envio(pg_temp.k('EP'), pg_temp.k('LB'), pg_temp.k('EBA'), 'prueba', jsonb_build_array(jsonb_build_array(pg_temp.k('B1'), 1)))));
perform pg_temp.hoy('2026-11-11');
perform pg_temp.g('rc_tarde', pg_temp.reconteo('MA', 'E4', 'tarde'));
perform pg_temp.hoy('2026-11-09');
perform pg_temp.r('10 reconteo: de un reemplazado, de uno de prueba o de una fecha ya cerrada → P0001; envío desconocido → 22023',
  pg_temp.err(pg_temp.reconteo('MA', 'E1', 'otra vez')) = 'P0001'
  and pg_temp.err(pg_temp.reconteo('MA', 'EP', 'otra vez')) = 'P0001'
  and pg_temp.err(pg_temp.j('rc_tarde')) = 'P0001'
  and pg_temp.err(pg_temp.como(pg_temp.k('MA'), format('public.inv_conteo_pedir_reconteo(%L, ''motivo'')', gen_random_uuid()))) = '22023'
  and (select reconteo_en is null from public.inv_conteo_envios where id = pg_temp.k('E4')),
  pg_temp.j('rc_tarde')::text);

perform pg_temp.r('11 permisos: anon nada nuevo; nadie ejecuta _inv_puede_contar_area; reconteo solo authenticated',
  not has_function_privilege('anon', 'public.inv_conteo_pedir_reconteo(uuid,text)', 'execute')
  and has_function_privilege('authenticated', 'public.inv_conteo_pedir_reconteo(uuid,text)', 'execute')
  and not has_function_privilege('anon', 'public._inv_puede_contar_area(text,text)', 'execute')
  and not has_function_privilege('authenticated', 'public._inv_puede_contar_area(text,text)', 'execute')
  and not has_function_privilege('anon', 'public.inv_conteo_enviar(text,jsonb)', 'execute')
  and not has_function_privilege('anon', 'public.inv_conteo_catalogo(text,text)', 'execute')
  and has_function_privilege('anon', 'public.inv_aparato_enviar(text,jsonb)', 'execute'));
perform pg_temp.r('12 I5 y ajeno: cash_movements e inv_movimientos sin cambios',
  (select count(*)::text from public.cash_movements) = pg_temp.t('cash0')
  and (select md5(coalesce(string_agg(m.id::text || m.estado || m.cantidad::text, ',' order by m.id), '')) from public.inv_movimientos m) = pg_temp.t('mov0'));
end $casos$;
-- @@254MUT@@   (la corrida de mutaciones corta acá)
select pg_temp.casos();

-- ── 4. P2: volumen de prod (347 productos activos) + historia de envíos ─────────────────────────────────────────────
-- Prod al 11-dic: 0 envíos, ninguna área habilitada. Se mide con un lugar de 211 productos y 60 semanas de envíos
-- aprobados (el índice único lugar+fecha es el que usa el chequeo nuevo).
do $p2$
declare l uuid; e uuid; f date;
begin
  insert into public.inv_productos (location_id, nombre, unidad, area, categoria, cuenta_pl, creado_por, creado_rol)
  select 'p254a', 'P2 ficticio ' || lpad(i::text, 3, '0'), 'ud', case when i <= 211 then 'barra' else 'general' end, 'alimentos',
         (select x.id from public.pl_cuentas x where x.tipo = 'costo_ventas' and x.activo order by x.orden limit 1), pg_temp.k('OW'), 'owner'
    from generate_series(1, 347) i;
  insert into public.inv_lugares (location_id, area, nombre, orden, creado_por, creado_en)
  values ('p254a', 'barra', 'P2 ficticio barra', 9, pg_temp.k('OW'), '2025-01-01 08:00-06') returning id into l;
  insert into _k254 (k, id) values ('LP', l);
  insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, por)
  select 'p254a', l, p.id, row_number() over (order by p.nombre), pg_temp.k('OW') from public.inv_productos p
   where p.nombre like 'P2 ficticio %' and p.area = 'barra';
  for f in select d::date from generate_series('2025-09-01'::date, '2026-11-02'::date, '7 days') d loop
    insert into public.inv_conteo_envios (id, location_id, area, lugar_id, fecha_conteo, empleado_id, perfil_id, tipo, enviado_en, aprobado_por, aprobado_en)
    values (gen_random_uuid(), 'p254a', 'barra', l, f, pg_temp.k('EX'), pg_temp.k('MA'), 'completo', f, pg_temp.k('OW'), now())
    returning id into e;
    insert into public.inv_conteo_lineas (envio_id, producto_id, cantidad)
    select e, pl.producto_id, 10 from public.inv_producto_lugar pl where pl.lugar_id = l and pl.activo;
  end loop;
end $p2$;
analyze public.inv_conteo_lineas;
analyze public.inv_conteo_envios;
create function pg_temp.ms(p_k text, p_sql text) returns jsonb language plpgsql as $f$
declare t0 timestamptz := clock_timestamp(); r jsonb;
begin
  r := pg_temp.como(case when p_k is null then null else pg_temp.k(p_k) end, p_sql);
  return jsonb_build_object('err', r->>'error', 'ms', round(extract(epoch from clock_timestamp() - t0) * 1000));
end $f$;
insert into _k254 (k, id) values ('EP1', gen_random_uuid()), ('EP2', gen_random_uuid());
select pg_temp.hoy('2026-11-09');
select pg_temp.g('p2', jsonb_build_object(
  'envios_hist', (select count(*) from public.inv_conteo_envios where lugar_id = pg_temp.k('LP')),
  'lineas_hist', (select count(*) from public.inv_conteo_lineas l join public.inv_conteo_envios e on e.id = l.envio_id where e.lugar_id = pg_temp.k('LP')),
  'catalogo_barra', pg_temp.ms('BA', 'public.inv_conteo_catalogo(''p254a'', ''barra'')'),
  'envio_211_lineas', pg_temp.ms('BA', format('public.inv_conteo_enviar(''p254a'', %s)',
       pg_temp.envio(pg_temp.k('EP1'), pg_temp.k('LP'), pg_temp.k('EBA'), 'completo',
         (select jsonb_agg(jsonb_build_array(pl.producto_id, 10)) from public.inv_producto_lugar pl where pl.lugar_id = pg_temp.k('LP') and pl.activo)))),
  'aprobar', pg_temp.ms('MA', format('public.inv_conteo_aprobar(%L)', pg_temp.k('EP1'))),
  'rechazo_aprobado_211', pg_temp.ms('BK', format('public.inv_conteo_enviar(''p254a'', %s)',
       pg_temp.envio(pg_temp.k('EP2'), pg_temp.k('LP'), pg_temp.k('EX'), 'completo',
         (select jsonb_agg(jsonb_build_array(pl.producto_id, 10)) from public.inv_producto_lugar pl where pl.lugar_id = pg_temp.k('LP') and pl.activo)))),
  'pedir_reconteo', pg_temp.ms('OW', format('public.inv_conteo_pedir_reconteo(%L, ''P2 ficticio'')', pg_temp.k('EP1'))),
  'revision_barra', pg_temp.ms('MA', 'public.inv_conteo_revision(''p254a'', ''barra'', ''2026-11-09'')')));
select pg_temp.r('13 P2: 211 productos, 62 semanas de historia (≈13 mil líneas): catálogo, envío, aprobar, rechazo, reconteo y revisión < 2 s cada uno',
  (pg_temp.j('p2')->>'envios_hist')::int >= 60
  and (pg_temp.j('p2')->'rechazo_aprobado_211'->>'err') like 'P0001%'
  and (select bool_and((v->>'ms')::numeric < 2000 and (v->>'err' is null or k = 'rechazo_aprobado_211'))
         from jsonb_each(pg_temp.j('p2') - 'envios_hist' - 'lineas_hist') x(k, v)),
  pg_temp.j('p2')::text);

-- ── 5. Rollback: vuelven los cuerpos de la 244/247/249; lo nuevo sale; las columnas con rastro se quedan ───────────
-- @@254R@@   (aquí va el cuerpo de scripts/sql/254_rollback.sql sin begin/commit)
select pg_temp.r('14 rollback: las siete funciones con el md5 de prod; sin las nuevas; columnas conservadas (hay reconteos pedidos)',
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and (p.proname, md5(regexp_replace(p.prosrc, '\s', '', 'g'))) in (
      ('_inv_puede_contar', 'eaf34a360458762fcd2b8227231fa15a'), ('inv_conteo_catalogo', '0403a87b836bb7bb547c0ae69af05c7b'),
      ('inv_conteo_enviar', '7111e7a94bdad1f84b2b8d5e383b3712'), ('_inv_conteo_guardar', 'ab6f49c86004211b3a7991a25c7ab039'),
      ('_inv_conteo_catalogo', '97b73a2092acbbc2f7142eea1bec52b8'), ('inv_conteo_aprobar', '6bdffdd0786c8028a294454ea6aee6ee'),
      ('inv_conteo_revision', '0971c392e15275b0b666ac7567cf2a77'))) = 7
  and to_regprocedure('public._inv_puede_contar_area(text,text)') is null
  and to_regprocedure('public.inv_conteo_pedir_reconteo(uuid,text)') is null
  and (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'inv_conteo_envios'
        and column_name in ('reconteo_motivo', 'reconteo_por', 'reconteo_en')) = 3);

-- Resultado (corto: el detalle solo si falla o es la medición P2)
select json_agg(json_build_object('caso', caso, 'ok', ok, 'detalle', case when ok is not true or caso like '13 %' then detalle end) order by n) from _r254;

do $$
declare
  r record;
  v_esp constant int := 14;
  v_tot int; v_ok int; v_mal int; v_lista text;
begin
  for r in select caso, detalle from _r254 where ok is not true order by n loop
    raise warning '254 FALLA % — %', r.caso, left(coalesce(r.detalle, '(sin detalle)'), 600);
  end loop;
  select count(*), count(*) filter (where ok is true), string_agg(split_part(caso, ' ', 1), ',' order by n) filter (where ok is not true)
    into v_tot, v_ok, v_lista from _r254;
  v_mal := v_tot - v_ok;
  if v_tot <> v_esp then
    v_mal := v_mal + greatest(v_esp - v_tot, 1);
    v_lista := concat_ws(',', v_lista, 'cantidad');
  end if;
  if coalesce(current_setting('t254.mut', true), '') ~ '(NO MUERDE|MAL)' then v_mal := v_mal + 1; v_lista := concat_ws(',', v_lista, 'mutaciones'); end if;
  if v_mal > 0 then raise exception '254-FALLAN: % · pasaron % / fallaron % · P2 % · % · fallas: %', v_lista, v_ok, v_mal,
    (select detalle from _r254 where caso like '13 %'), coalesce(current_setting('t254.mut', true), 'sin mutaciones'),
    (select string_agg(left(caso, 3) || ': ' || left(coalesce(detalle, '-'), 300), ' ## ') from _r254 where ok is not true); end if;
  raise exception '254-OK: pasaron % de % · P2 % · %', v_ok, v_esp, (select detalle from _r254 where caso like '13 %'),
    coalesce(current_setting('t254.mut', true), 'sin mutaciones');
end $$;
rollback;
