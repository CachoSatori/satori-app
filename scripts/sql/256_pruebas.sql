-- 256_pruebas · Menores de la 254: el reconteo de un aprobado entra solo completo (M3), las áreas de la sesión (M1) y la
-- huella de las vueltas atrás de la 254 y la 256 (M2).
-- STAGING (ledger ≥ 254, con la 254 aplicada) en UNA transacción descartada: aplica la 256, corre los casos, cada
-- mutación en un SAVEPOINT, prueba las dos vueltas atrás (cada una dentro de un bloque que se deshace) y termina en
-- ROLLBACK. Nunca prod. Se arma con scripts/sql/256_pruebas.py (imprime el SQL para el conector).
--
-- MARCADORES: «-- @@256@@» → cuerpo de la 256 sin begin/commit · «-- @@256R@@» y «-- @@254R@@» → los rollbacks sin
-- begin/commit, como texto (dollar-quoted) para correrlos dentro de un bloque que se deshace.
--
-- Todo ficticio. Locales p256a y p256b. Usuarios (JWT simulado): OW owner (el primero activo) · CO contador (con ficha
-- marcada «Jefe de Barra») · MA manager de A · MB manager de B · BA barman de A · BK barback de A · CK cocina de A ·
-- JC cajero de A, «Jefe de Cocina» de A · SA salonero de A. Lugares: LB (barra, productos B1 y B2) y LC (cocina, C1).
-- Calendario: D = lun 9-nov-2026.
begin;
-- @@256@@
create temp table _r256 (n serial, caso text, ok boolean, detalle text) on commit drop;
grant all on _r256 to anon, authenticated;
grant usage on sequence _r256_n_seq to anon, authenticated;
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r256 (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det) $f$;

create temp table _k256 (k text primary key, id uuid, txt text) on commit drop;
grant select on _k256 to anon, authenticated;
create function pg_temp.k(p_k text) returns uuid language sql stable as $f$ select id from _k256 where k = p_k $f$;
create function pg_temp.t(p_k text) returns text language sql stable as $f$ select txt from _k256 where k = p_k $f$;
create function pg_temp.g(p_k text, p jsonb) returns void language sql as $f$
  insert into _k256 (k, txt) values (p_k, p::text) on conflict (k) do update set txt = excluded.txt $f$;
create function pg_temp.j(p_k text) returns jsonb language sql stable as $f$ select txt::jsonb from _k256 where k = p_k $f$;
insert into _k256 (k, id) values
  ('OW', (select p.id from public.profiles p where p.is_active and p.role::text = 'owner' order by p.id limit 1)),
  ('CO', '00000000-0000-4000-8256-0000000000c0'), ('MA', '00000000-0000-4000-8256-0000000000a1'),
  ('MB', '00000000-0000-4000-8256-0000000000b1'), ('BA', '00000000-0000-4000-8256-0000000000ba'),
  ('BK', '00000000-0000-4000-8256-0000000000bb'), ('CK', '00000000-0000-4000-8256-0000000000cc'),
  ('JC', '00000000-0000-4000-8256-0000000000c2'), ('SA', '00000000-0000-4000-8256-00000000005a');

create or replace function public._inv_hoy_cr() returns date language sql stable set search_path = public, pg_temp
as $f$ select coalesce(nullif(current_setting('t256.hoy', true), '')::date, (now() at time zone 'America/Costa_Rica')::date) $f$;
create function pg_temp.hoy(p date) returns boolean language sql as $f$ select set_config('t256.hoy', coalesce(p::text, ''), true) is not null $f$;

insert into public.locations (id, name) values ('p256a', 'Local Ficticio A'), ('p256b', 'Local Ficticio B') on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data)
select id, json_build_object('full_name', 'Ficticio ' || k)::jsonb from _k256 where k <> 'OW';
update public.profiles p set role = x.rol::public.user_role, is_active = true
  from (values ('CO', 'contador'), ('MA', 'manager'), ('MB', 'manager'), ('BA', 'barman'), ('BK', 'barback'),
               ('CK', 'cocina'), ('JC', 'cajero'), ('SA', 'salonero')) x(k, rol)
 where p.id = pg_temp.k(x.k);
delete from public.profile_locations where profile_id in (select id from _k256 where k <> 'OW');
insert into public.profile_locations (profile_id, location_id, principal)
select pg_temp.k(k), case when k = 'MB' then 'p256b' else 'p256a' end, true from _k256 where k <> 'OW';
insert into public.employees (id, full_name, role, profile_id, is_active, location_id) values
  ('00000000-0000-4000-8256-0000000000e1', 'Mana Ficticia', 'manager', pg_temp.k('MA'), true, null),
  ('00000000-0000-4000-8256-0000000000e2', 'Bar Ficticio', 'barman', pg_temp.k('BA'), true, null),
  ('00000000-0000-4000-8256-0000000000e3', 'Coci Ficticia', 'cocina', pg_temp.k('CK'), true, null),
  ('00000000-0000-4000-8256-0000000000e4', 'Jota Cajero', 'cajero', pg_temp.k('JC'), true, null),
  ('00000000-0000-4000-8256-0000000000e5', 'Equis Sinperfil', 'barback', null, true, 'p256a'),
  ('00000000-0000-4000-8256-0000000000e6', 'Conta Ficticia', 'contador', pg_temp.k('CO'), true, 'p256a');
insert into _k256 (k, id) values ('EM', '00000000-0000-4000-8256-0000000000e1'), ('EBA', '00000000-0000-4000-8256-0000000000e2'),
  ('ECK', '00000000-0000-4000-8256-0000000000e3'), ('EJC', '00000000-0000-4000-8256-0000000000e4'),
  ('EX', '00000000-0000-4000-8256-0000000000e5'), ('ECO', '00000000-0000-4000-8256-0000000000e6');

insert into public.inv_productos (location_id, nombre, unidad, area, categoria, cuenta_pl, creado_por, creado_rol)
select 'p256a', n, 'ud', a, 'alimentos', (select x.id from public.pl_cuentas x where x.tipo = 'costo_ventas' and x.activo order by x.orden limit 1),
       pg_temp.k('OW'), 'owner'
  from (values ('Ficticio 256 B1', 'barra'), ('Ficticio 256 B2', 'barra'), ('Ficticio 256 C1', 'cocina')) v(n, a);
insert into _k256 (k, id) select right(nombre, 2), id from public.inv_productos where nombre like 'Ficticio 256 __';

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
create function pg_temp.envio(p_id uuid, p_lugar uuid, p_emp uuid, p_tipo text, p_lin jsonb) returns text language sql as $f$
  select quote_literal(jsonb_build_object('id', p_id, 'lugar_id', p_lugar, 'empleado_id', p_emp, 'tipo', p_tipo,
    'enviado_en', '2026-11-09 08:00-06',
    'lineas', coalesce((select jsonb_agg(jsonb_build_object('producto_id', x->>0, 'cantidad', (x->>1)::numeric))
                          from jsonb_array_elements(p_lin) x), '[]'::jsonb))::text) || '::jsonb'
$f$;
-- con sesión: quién, envío nuevo (id), lugar, empleado, líneas [[prod, cant], …], tipo
create function pg_temp.se(p_quien text, p_id text, p_lugar text, p_emp text, p_lin jsonb, p_tipo text default 'completo') returns jsonb
language plpgsql as $f$
begin
  insert into _k256 (k, id) values (p_id, gen_random_uuid()) on conflict (k) do nothing;
  return pg_temp.como(pg_temp.k(p_quien), format('public.inv_conteo_enviar(''p256a'', %s)',
    pg_temp.envio(pg_temp.k(p_id), pg_temp.k(p_lugar), pg_temp.k(p_emp), p_tipo,
      (select jsonb_agg(jsonb_build_array(pg_temp.k(x->>0), (x->>1)::numeric)) from jsonb_array_elements(p_lin) x))));
end $f$;
create function pg_temp.ap(p_cred text, p_id text, p_lugar text, p_lin jsonb, p_tipo text default 'completo') returns jsonb
language plpgsql as $f$
begin
  insert into _k256 (k, id) values (p_id, gen_random_uuid()) on conflict (k) do nothing;
  return pg_temp.como(null, format('public.inv_aparato_enviar(%L, %s)', pg_temp.t(p_cred),
    pg_temp.envio(pg_temp.k(p_id), pg_temp.k(p_lugar), pg_temp.k('EX'), p_tipo,
      (select jsonb_agg(jsonb_build_array(pg_temp.k(x->>0), (x->>1)::numeric)) from jsonb_array_elements(p_lin) x))));
end $f$;
create function pg_temp.reconteo(p_quien text, p_envio text, p_motivo text) returns jsonb language sql as $f$
  select pg_temp.como(pg_temp.k(p_quien), format('public.inv_conteo_pedir_reconteo(%L, %L)', pg_temp.k(p_envio), p_motivo)) $f$;
create function pg_temp.aprobar(p_quien text, p_envio text) returns jsonb language sql as $f$
  select pg_temp.como(pg_temp.k(p_quien), format('public.inv_conteo_aprobar(%L)', pg_temp.k(p_envio))) $f$;
create function pg_temp.vigente(p_lugar text) returns uuid language sql as $f$
  select id from public.inv_conteo_envios where lugar_id = pg_temp.k(p_lugar) and fecha_conteo = '2026-11-09'
     and estado = 'vigente' and tipo <> 'prueba' $f$;
create function pg_temp.areas(p_quien text, p_local text default 'p256a') returns jsonb language sql as $f$
  select pg_temp.como(case when p_quien is null then null else pg_temp.k(p_quien) end,
                      format('public.inv_conteo_mis_areas(%L)', p_local)) $f$;
create function pg_temp.md5f(p_nombre text) returns text language sql as $f$
  select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = p_nombre $f$;
-- corre un script (un rollback) y una consulta de control DENTRO de un bloque que se deshace: devuelve el error del
-- script («ERR:…») o el resultado del control («OK:…»). Nada de lo que hace el script queda.
create function pg_temp.probar(p_script text, p_control text) returns text language plpgsql as $f$
declare v text;
begin
  begin
    execute p_script;
  exception when others then
    return 'ERR:' || sqlerrm;
  end;
  execute p_control into v;
  raise exception using errcode = 'XX256', message = 'OK:' || coalesce(v, '(null)');
exception when sqlstate 'XX256' then
  return sqlerrm;
end $f$;

insert into _k256 (k, txt) values ('cash0', (select count(*)::text from public.cash_movements));

-- Configuración base (owner): áreas, jefes, lugares, productos y un aparato solo Barra.
select pg_temp.como(pg_temp.k('OW'), 'public.inv_conteo_area_configurar(''p256a'', ''barra'', ''2026-11-01'')');
select pg_temp.como(pg_temp.k('OW'), 'public.inv_conteo_area_configurar(''p256a'', ''cocina'', ''2026-11-01'')');
select pg_temp.como(pg_temp.k('OW'), format('public.inv_jefe_area_marcar(%L, ''p256a'', ''cocina'', true)', pg_temp.k('EJC')));
select pg_temp.como(pg_temp.k('OW'), format('public.inv_jefe_area_marcar(%L, ''p256a'', ''barra'', true)', pg_temp.k('ECO')));
insert into _k256 (k, txt) values
  ('LB', pg_temp.como(pg_temp.k('OW'), 'public.inv_lugar_guardar(''p256a'', ''barra'', null, ''Estante ficticio'', 1)')::text),
  ('LC', pg_temp.como(pg_temp.k('OW'), 'public.inv_lugar_guardar(''p256a'', ''cocina'', null, ''Camara ficticia'', 1)')::text);
update _k256 set id = case when txt ~ '^"[0-9a-f-]{36}"$' then trim(both '"' from txt)::uuid end where k in ('LB', 'LC');
update public.inv_lugares set creado_en = '2026-10-01 08:00-06' where location_id = 'p256a';
select pg_temp.como(pg_temp.k('OW'), format('public.inv_lugar_productos(%L, array[%L, %L]::uuid[])', pg_temp.k('LB'), pg_temp.k('B1'), pg_temp.k('B2')));
select pg_temp.como(pg_temp.k('OW'), format('public.inv_lugar_productos(%L, array[%L]::uuid[])', pg_temp.k('LC'), pg_temp.k('C1')));
insert into _k256 (k, txt) values
  ('cod', pg_temp.como(pg_temp.k('OW'), 'public.inv_aparato_codigo(''p256a'', array[''barra''], ''Tablet ficticia'')')->>'codigo');
insert into _k256 (k, txt) values ('cred', pg_temp.como(null, format('public.inv_aparato_activar(%L)', pg_temp.t('cod')))->>'credencial');

-- Casos 01–06 en una función: la corrida normal la llama una vez; cada mutación, otra vez en un SAVEPOINT.
create function pg_temp.casos() returns void language plpgsql as $casos$
begin
perform pg_temp.hoy('2026-11-09');

-- ── M3: el reconteo de un aprobado entra solo completo ─────────────────────────────────────────────────────────────
perform pg_temp.g('e1', pg_temp.se('BA', 'E1', 'LB', 'EBA', '[["B1", 10], ["B2", 4]]'));
perform pg_temp.g('a1', pg_temp.aprobar('MA', 'E1'));
perform pg_temp.g('p_sin', pg_temp.se('BK', 'Esin', 'LB', 'EX', '[["B1", 9]]', 'parcial'));
perform pg_temp.r('01 sin reconteo pedido, un parcial sobre lo aprobado sigue rechazado con el motivo de la 254',
  pg_temp.j('a1')->>'aprobado' = 'true'
  and pg_temp.err(pg_temp.j('p_sin')) = 'P0001' and pg_temp.j('p_sin')->>'error' like '%salvo que el encargado pida reconteo%',
  concat_ws(' | ', pg_temp.j('e1')::text, pg_temp.j('a1')::text, pg_temp.j('p_sin')::text));

perform pg_temp.g('rc1', pg_temp.reconteo('MA', 'E1', 'Faltó la heladera de abajo'));
perform pg_temp.g('p_ap', pg_temp.ap('cred', 'Epap', 'LB', '[["B1", 11]]'));               -- «completo» al que le falta B2
perform pg_temp.g('p_se', pg_temp.se('BA', 'Epse', 'LB', 'EBA', '[["B1", 11], ["B2", 5]]', 'parcial'));   -- «Seguir después»
perform pg_temp.r('02 M3: con reconteo pedido sobre un APROBADO, un parcial (o un completo incompleto) NO lo reemplaza: P0001 con el motivo; el aprobado sigue vigente y anclando',
  pg_temp.j('rc1')->>'reconteo' = 'true'
  and pg_temp.err(pg_temp.j('p_ap')) = 'P0001' and pg_temp.j('p_ap')->>'error' like '%se manda completo%sigue valiendo el aprobado%'
  and pg_temp.err(pg_temp.j('p_se')) = 'P0001'
  and pg_temp.vigente('LB') = pg_temp.k('E1')
  and (select aprobado_en is not null and reconteo_en is not null from public.inv_conteo_envios where id = pg_temp.k('E1'))
  and not exists (select 1 from public.inv_conteo_envios where id in (pg_temp.k('Epap'), pg_temp.k('Epse')))
  and exists (select 1 from public._inv_anclas('p256a', 'barra', '2026-11-09') a where a.fecha = '2026-11-09'),
  concat_ws(' | ', pg_temp.j('rc1')::text, pg_temp.j('p_ap')::text, pg_temp.j('p_se')::text));

perform pg_temp.g('c_ok', pg_temp.ap('cred', 'Eok', 'LB', '[["B1", 12], ["B2", 6]]'));
perform pg_temp.g('p_nuevo', pg_temp.se('BK', 'Epn', 'LB', 'EX', '[["B1", 13]]', 'parcial'));
perform pg_temp.r('03 el completo del reconteo sí reemplaza al aprobado; sobre ese nuevo SIN aprobar, un parcial sigue reemplazándolo («vale el último», sin cambios)',
  pg_temp.j('c_ok')->>'tipo' = 'completo' and (pg_temp.j('c_ok')->>'reemplazo_a')::uuid = pg_temp.k('E1') and pg_temp.j('c_ok')->>'reconteo' = 'true'
  and (select estado = 'reemplazado' from public.inv_conteo_envios where id = pg_temp.k('E1'))
  and pg_temp.j('p_nuevo')->>'tipo' = 'parcial' and (pg_temp.j('p_nuevo')->>'reemplazo_a')::uuid = pg_temp.k('Eok')
  and pg_temp.vigente('LB') = pg_temp.k('Epn'),
  concat_ws(' | ', pg_temp.j('c_ok')::text, pg_temp.j('p_nuevo')::text));

perform pg_temp.g('e6', pg_temp.se('CK', 'E6', 'LC', 'ECK', '[["C1", 5]]'));
perform pg_temp.g('rc6', pg_temp.reconteo('OW', 'E6', 'número raro'));
perform pg_temp.g('p6', pg_temp.se('CK', 'E7', 'LC', 'ECK', '[["C1", 6]]', 'parcial'));
perform pg_temp.r('04 reconteo pedido sobre uno SIN aprobar: un parcial lo reemplaza como antes (no había ancla que perder)',
  pg_temp.j('rc6')->>'aprobado' = 'false'
  and pg_temp.j('p6')->>'tipo' = 'parcial' and (pg_temp.j('p6')->>'reemplazo_a')::uuid = pg_temp.k('E6')
  and pg_temp.vigente('LC') = pg_temp.k('E7'),
  concat_ws(' | ', pg_temp.j('rc6')::text, pg_temp.j('p6')::text));

-- ── M1: qué áreas cuenta la sesión ─────────────────────────────────────────────────────────────────────────────────
perform pg_temp.r('05 M1: inv_conteo_mis_areas = las de _inv_puede_contar_area (barman y barback: barra; cocina: cocina; jefe de Cocina cajero: cocina; manager y owner: las dos; contador aun marcado jefe, salonero y manager de otro local: ninguna; anon: 42501)',
  pg_temp.areas('BA') = '["barra"]' and pg_temp.areas('BK') = '["barra"]' and pg_temp.areas('CK') = '["cocina"]'
  and pg_temp.areas('JC') = '["cocina"]' and pg_temp.areas('MA') = '["barra", "cocina"]' and pg_temp.areas('OW') = '["barra", "cocina"]'
  and pg_temp.areas('CO') = '[]' and pg_temp.areas('SA') = '[]' and pg_temp.areas('MB') = '[]'
  and pg_temp.areas('MB', 'p256b') = '["barra", "cocina"]'
  and pg_temp.err(pg_temp.areas(null)) = '42501',
  concat_ws(' | ', pg_temp.areas('BA')::text, pg_temp.areas('CK')::text, pg_temp.areas('JC')::text, pg_temp.areas('CO')::text, pg_temp.areas(null)::text));

perform pg_temp.r('06 permisos e I5: mis_areas solo authenticated; cash_movements igual',
  not has_function_privilege('anon', 'public.inv_conteo_mis_areas(text)', 'execute')
  and has_function_privilege('authenticated', 'public.inv_conteo_mis_areas(text)', 'execute')
  and (select count(*)::text from public.cash_movements) = pg_temp.t('cash0'));
end $casos$;

-- @@256MUT@@
select pg_temp.casos();

-- ── M2: huella de las vueltas atrás ────────────────────────────────────────────────────────────────────────────────
insert into _k256 (k, txt) values ('rb256', $texto256$
-- @@256R@@
$texto256$), ('rb254', $texto254$
-- @@254R@@
$texto254$);
insert into _k256 (k, txt) values
  ('x_254_con_256', pg_temp.probar(pg_temp.t('rb254'), 'select ''no paró'''));
insert into _k256 (k, txt) values
  ('x_256', pg_temp.probar(pg_temp.t('rb256'),
     'select pg_temp.md5f(''_inv_conteo_guardar'') || '' mis_areas='' || coalesce(to_regprocedure(''public.inv_conteo_mis_areas(text)'')::text, ''no'')'));
insert into _k256 (k, txt) values
  ('x_256_dos', pg_temp.probar(pg_temp.t('rb256') || ';' || pg_temp.t('rb254'),
     $c$select string_agg(p.proname || '=' || left(md5(regexp_replace(p.prosrc, '\s', '', 'g')), 8), ' ' order by p.proname)
          || ' nuevas=' || (to_regprocedure('public._inv_puede_contar_area(text,text)') is not null)::text
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname in ('_inv_puede_contar', 'inv_conteo_catalogo', 'inv_conteo_enviar', '_inv_conteo_guardar',
                                                     '_inv_conteo_catalogo', 'inv_conteo_aprobar', 'inv_conteo_revision')$c$));
-- tocar a mano una función de la 254 (o de la 256) → su vuelta atrás se para sin pisar
insert into _k256 (k, txt) values
  ('x_256_tocada', pg_temp.probar(
     'create or replace function public.inv_conteo_mis_areas(p_local text) returns jsonb language sql stable security definer set search_path = public, pg_temp as $m$ select ''[]''::jsonb $m$;'
     || pg_temp.t('rb256'), 'select ''no paró''')),
  ('x_254_tocada', pg_temp.probar(
     pg_temp.t('rb256') || ';'
     || 'create or replace function public._inv_puede_contar(p_local text) returns boolean language sql stable security definer set search_path = public, pg_temp as $m$ select true $m$;'
     || pg_temp.t('rb254'), 'select ''no paró'''));
select pg_temp.r('07 M2: la vuelta atrás de la 254 con la 256 aplicada se para sin tocar nada',
  pg_temp.t('x_254_con_256') like 'ERR:254_rollback: la 256 está aplicada%', pg_temp.t('x_254_con_256'));
select pg_temp.r('08 la vuelta atrás de la 256 deja _inv_conteo_guardar = la 254 (2649a7fe) y saca mis_areas',
  pg_temp.t('x_256') = 'OK:2649a7feb4e68311d56d76d921cd2de6 mis_areas=no', pg_temp.t('x_256'));
select pg_temp.r('09 256 y después 254: las siete vuelven al md5 de la 244/247/249 y las nuevas de la 254 salen',
  pg_temp.t('x_256_dos') = 'OK:_inv_conteo_catalogo=97b73a20 _inv_conteo_guardar=ab6f49c8 _inv_puede_contar=eaf34a36 inv_conteo_aprobar=6bdffdd0 inv_conteo_catalogo=0403a87b inv_conteo_enviar=7111e7a9 inv_conteo_revision=0971c392 nuevas=false',
  pg_temp.t('x_256_dos'));
select pg_temp.r('10 M2: con una función tocada a mano (md5 distinto), cada vuelta atrás se para sin pisar',
  pg_temp.t('x_256_tocada') like 'ERR:256_rollback: public.inv_conteo_mis_areas no es la de la 256%'
  and pg_temp.t('x_254_tocada') like 'ERR:254_rollback: public._inv_puede_contar no es la de la 254%',
  concat_ws(' | ', pg_temp.t('x_256_tocada'), pg_temp.t('x_254_tocada')));
select pg_temp.r('11 la 256 aplicada tiene el md5 que exige su vuelta atrás',
  pg_temp.md5f('_inv_conteo_guardar') = '3b059344dc6e9f7627d51000dabcb64c' and pg_temp.md5f('inv_conteo_mis_areas') = '89a957b24d118120fdfef4133ca32c29',
  pg_temp.md5f('_inv_conteo_guardar') || ' ' || pg_temp.md5f('inv_conteo_mis_areas'));

do $$
declare
  v_esp constant int := 11;
  v_tot int; v_ok int; v_mal int; v_lista text;
begin
  select count(*), count(*) filter (where ok is true), string_agg(split_part(caso, ' ', 1), ',' order by n) filter (where ok is not true)
    into v_tot, v_ok, v_lista from _r256;
  v_mal := v_tot - v_ok;
  if v_tot <> v_esp then v_mal := v_mal + greatest(v_esp - v_tot, 1); v_lista := concat_ws(',', v_lista, 'cantidad'); end if;
  if coalesce(current_setting('t256.mut', true), '') ~ '(NO MUERDE|MAL)' then v_mal := v_mal + 1; v_lista := concat_ws(',', v_lista, 'mutaciones'); end if;
  if v_mal > 0 then raise exception '256-FALLAN: % · pasaron % / fallaron % · % · fallas: %', v_lista, v_ok, v_mal,
    coalesce(current_setting('t256.mut', true), 'sin mutaciones'),
    (select string_agg(left(caso, 3) || ': ' || left(coalesce(detalle, '-'), 400), ' ## ') from _r256 where ok is not true); end if;
  raise exception '256-OK: pasaron % de % · %', v_ok, v_esp, coalesce(current_setting('t256.mut', true), 'sin mutaciones');
end $$;
rollback;
