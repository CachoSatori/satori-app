-- 243_pruebas · Club por local: cada usuario lee y opera el Club solo en sus locales; sin local, en ninguno.
-- Staging (o Postgres local) en UNA transacción descartada: aplica la 243, corre la batería, aplica el rollback,
-- comprueba que vuelve todo y termina en ROLLBACK. Nunca prod.
-- Se corre con scripts/sql/243_pruebas.py (--armar imprime el SQL para el conector de staging; --mutar X rompe la 243
-- a propósito y cada mutación tiene que hacer caer sus casos).
--
-- MARCADORES que llena el runner: «-- @@243@@» → cuerpo de supabase/migrations/243_club_por_local.sql sin begin/commit
-- (con --mutar, con el arreglo roto); «-- @@243R@@» → cuerpo de scripts/sql/243_rollback.sql sin begin/commit.
--
-- Todo ficticio. Locales p243a y p243b (Club encendido en los dos) y un socio ficticio en santa-teresa (el local que la
-- 091 le da a quien no tiene asignación). Usuarios ficticios (JWT simulado con set_config):
--   OW owner (el primero activo de la base) · CO contador · MA manager de A · MB manager de B · M0 manager SIN local ·
--   CA cajero de A · CB cajero de B · CAB cajero de A y B · C0 cajero SIN local · CI cajero de A INACTIVO ·
--   SA salonero de A.
-- En cada local: un negocio, un anfitrión (referente) con un movimiento, un socio, un cupón y una visita (club_visitas).
-- Además un movimiento en B del anfitrión de A (la RLS de movimientos también deja ver por el local del miembro).
begin;
-- @@243@@   (aquí va el cuerpo de la 243 sin begin/commit)
create temp table _r243 (n serial, caso text, ok boolean, detalle text) on commit drop;
grant all on _r243 to anon, authenticated;
grant usage on sequence _r243_n_seq to anon, authenticated;

create temp table _u243 (k text primary key, id uuid) on commit drop;
grant select on _u243 to anon, authenticated;
insert into _u243 values
  ('OW', (select p.id from public.profiles p where p.is_active and p.role::text = 'owner' order by p.id limit 1)),
  ('CO', '00000000-0000-4000-8243-0000000000c0'), ('MA', '00000000-0000-4000-8243-0000000000a1'),
  ('MB', '00000000-0000-4000-8243-0000000000b1'), ('M0', '00000000-0000-4000-8243-0000000000a0'),
  ('CA', '00000000-0000-4000-8243-0000000000ca'), ('CB', '00000000-0000-4000-8243-0000000000cb'),
  ('CAB', '00000000-0000-4000-8243-0000000000cc'), ('C0', '00000000-0000-4000-8243-0000000000c9'),
  ('CI', '00000000-0000-4000-8243-0000000000c8'), ('SA', '00000000-0000-4000-8243-0000000000d1'),
  ('CST', '00000000-0000-4000-8243-0000000000c7');
create function pg_temp.u(p_k text) returns uuid language sql stable as $f$ select id from _u243 where k = p_k $f$;

insert into public.locations (id, name) values ('p243a', 'Local Ficticio A'), ('p243b', 'Local Ficticio B')
on conflict (id) do nothing;
insert into public.club_config (location_id, nombre, club_activo) values
  ('p243a', 'Club Ficticio A', true), ('p243b', 'Club Ficticio B', true);

insert into auth.users (id, raw_user_meta_data)
select id, json_build_object('full_name', 'Ficticio ' || k)::jsonb from _u243 where k <> 'OW';
select set_config('request.jwt.claims', json_build_object('sub', pg_temp.u('OW'), 'role', 'authenticated')::text, true);
update public.profiles p set role = x.rol::public.user_role, is_active = x.activo
  from (values ('CO', 'contador', true), ('MA', 'manager', true), ('MB', 'manager', true), ('M0', 'manager', true),
               ('CA', 'cajero', true), ('CB', 'cajero', true), ('CAB', 'cajero', true), ('C0', 'cajero', true),
               ('CI', 'cajero', false), ('SA', 'salonero', true), ('CST', 'cajero', true)) x(k, rol, activo)
 where p.id = pg_temp.u(x.k);
select set_config('request.jwt.claims', '', true);
delete from public.profile_locations where profile_id in (select id from _u243 where k <> 'OW');
insert into public.profile_locations (profile_id, location_id, principal) values
  (pg_temp.u('MA'), 'p243a', true), (pg_temp.u('MB'), 'p243b', true), (pg_temp.u('CA'), 'p243a', true),
  (pg_temp.u('CB'), 'p243b', true), (pg_temp.u('CAB'), 'p243a', true), (pg_temp.u('CAB'), 'p243b', false),
  (pg_temp.u('CI'), 'p243a', true), (pg_temp.u('SA'), 'p243a', true), (pg_temp.u('CST'), 'santa-teresa', true);

-- como X (null = anon); un error vuelve como {"error": "<sqlstate>:<mensaje>"} y el caso que lo mira cae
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
-- cuántas filas ficticias de cada local ve X en una tabla: {"a": n, "b": n, "st": n}
create function pg_temp.ve(p_k text, p_tabla text, p_where text default 'true') returns jsonb language sql as $f$
  select pg_temp.como(pg_temp.u(p_k), format(
    'select jsonb_build_object(''a'', count(t.id) filter (where t.location_id = ''p243a''), '
    '''b'', count(t.id) filter (where t.location_id = ''p243b''), '
    '''st'', count(t.id) filter (where t.location_id = ''santa-teresa'' and t.id in (select id from _m243))) '
    'from public.%I t where %s', p_tabla, p_where)) $f$;

create temp table _m243 (k text primary key, id uuid) on commit drop;
grant select on _m243 to anon, authenticated;
create function pg_temp.m(p_k text) returns uuid language sql stable as $f$ select id from _m243 where k = p_k $f$;

do $$
declare
  l text; s text; v uuid; neg uuid;
begin
  foreach l in array array['a', 'b'] loop
    s := upper(l);
    insert into public.club_negocios (location_id, nombre, tipo) values ('p243' || l, 'Negocio Ficticio 243' || s, 'hotel') returning id into neg;
    insert into _m243 values ('neg' || l, neg);
    insert into public.club_miembros (location_id, tipo, nombre, negocio_id, codigo)
      values ('p243' || l, 'referente', 'Anfitrion Ficticio 243' || s, neg, 'QZQZ243' || s) returning id into v;
    insert into _m243 values ('ref' || l, v);
    insert into public.club_miembros (location_id, tipo, nombre)
      values ('p243' || l, 'socio', 'Socio Ficticio 243' || s) returning id into v;
    insert into _m243 values ('soc' || l, v);
    insert into public.club_movimientos (location_id, miembro_id, tipo, personas, creditos, personas_por_credito, valor_credito_crc, pos_ref)
      values ('p243' || l, pg_temp.m('ref' || l), 'tarjeta', 2, null, 1, 1000, '{"modo":"pedido"}'::jsonb);
    insert into public.club_cupones (location_id, referente_id, codigo, vence_en)
      values ('p243' || l, pg_temp.m('ref' || l), 'QZQZQZ243' || s, now() + interval '10 days');
    insert into public.club_visitas (location_id, miembro_id) values ('p243' || l, pg_temp.m('ref' || l));
  end loop;
  -- movimiento en B del anfitrión de A
  insert into public.club_movimientos (location_id, miembro_id, tipo, personas, creditos, personas_por_credito, valor_credito_crc, pos_ref)
    values ('p243b', pg_temp.m('refa'), 'tarjeta', 1, null, 1, 1000, '{"modo":"pedido"}'::jsonb);
  -- socio ficticio en santa-teresa (el local por defecto de la 091 para quien no tiene asignación)
  insert into public.club_miembros (location_id, tipo, nombre)
    values ('santa-teresa', 'socio', 'Socio Ficticio 243ST') returning id into v;
  insert into _m243 values ('socst', v);
end $$;

-- ── 1. club_mis_locales ─────────────────────────────────────────────────────────────────────────────────────────
insert into _r243 (caso, ok, detalle)
select '01 club_mis_locales: CA {p243a}, CAB {p243a,p243b}, C0 {}, CI (inactivo) {}, SA {p243a}',
       x.ca = '["p243a"]'::jsonb and x.cab = '["p243a", "p243b"]'::jsonb and x.c0 = '[]'::jsonb and x.ci = '[]'::jsonb
       and x.sa = '["p243a"]'::jsonb, x::text
  from (select pg_temp.como(pg_temp.u('CA'), 'select public.club_mis_locales()') ca,
               pg_temp.como(pg_temp.u('CAB'), 'select public.club_mis_locales()') cab,
               pg_temp.como(pg_temp.u('C0'), 'select public.club_mis_locales()') c0,
               pg_temp.como(pg_temp.u('CI'), 'select public.club_mis_locales()') ci,
               pg_temp.como(pg_temp.u('SA'), 'select public.club_mis_locales()') sa) x;
insert into _r243 (caso, ok, detalle)
select '02 club_mis_locales: OW y CO todos los locales (p243a, p243b y santa-teresa); M0 (manager sin local) {}',
       (x.ow ? 'p243a') and (x.ow ? 'p243b') and (x.ow ? 'santa-teresa') and (x.co ? 'p243a') and (x.co ? 'santa-teresa')
       and x.m0 = '[]'::jsonb, x::text
  from (select pg_temp.como(pg_temp.u('OW'), 'select public.club_mis_locales()') ow,
               pg_temp.como(pg_temp.u('CO'), 'select public.club_mis_locales()') co,
               pg_temp.como(pg_temp.u('M0'), 'select public.club_mis_locales()') m0) x;
insert into _r243 (caso, ok, detalle)
select '03 club_mis_locales: anon sin EXECUTE (42501)', (x->>'error') like '42501:%', x::text
  from (select pg_temp.como(null, 'select public.club_mis_locales()') x) y;

-- ── 2. RLS directo: fichas, roles, saldos, movimientos, negocios, visitas ───────────────────────────────────────
insert into _r243 (caso, ok, detalle)
select '04 club_miembros: CA solo A; CB solo B; CAB A y B (2 fichas por local)',
       pg_temp.ve('CA', 'club_miembros') = '{"a": 2, "b": 0, "st": 0}' and pg_temp.ve('CB', 'club_miembros') = '{"a": 0, "b": 2, "st": 0}'
       and pg_temp.ve('CAB', 'club_miembros') = '{"a": 2, "b": 2, "st": 0}',
       concat_ws(' · ', pg_temp.ve('CA', 'club_miembros'), pg_temp.ve('CB', 'club_miembros'), pg_temp.ve('CAB', 'club_miembros'));
insert into _r243 (caso, ok, detalle)
select '05 club_miembros: cajero SIN local (C0) no ve ninguna (tampoco santa-teresa)',
       pg_temp.ve('C0', 'club_miembros') = '{"a": 0, "b": 0, "st": 0}', pg_temp.ve('C0', 'club_miembros')::text;
insert into _r243 (caso, ok, detalle)
select '06 club_miembros: manager SIN local (M0) no ve ninguna (antes: santa-teresa por la 091)',
       pg_temp.ve('M0', 'club_miembros') = '{"a": 0, "b": 0, "st": 0}', pg_temp.ve('M0', 'club_miembros')::text;
insert into _r243 (caso, ok, detalle)
select '07 club_miembros: manager de otro local (MB) no ve las de A; MA no ve las de B',
       pg_temp.ve('MB', 'club_miembros') = '{"a": 0, "b": 2, "st": 0}' and pg_temp.ve('MA', 'club_miembros') = '{"a": 2, "b": 0, "st": 0}',
       concat_ws(' · ', pg_temp.ve('MA', 'club_miembros'), pg_temp.ve('MB', 'club_miembros'));
insert into _r243 (caso, ok, detalle)
select '08 club_miembros: OW y CO ven todo (A, B y santa-teresa)',
       pg_temp.ve('OW', 'club_miembros') = '{"a": 2, "b": 2, "st": 1}' and pg_temp.ve('CO', 'club_miembros') = '{"a": 2, "b": 2, "st": 1}',
       concat_ws(' · ', pg_temp.ve('OW', 'club_miembros'), pg_temp.ve('CO', 'club_miembros'));
insert into _r243 (caso, ok, detalle)
select '09 club_miembros: salonero (rol vecino) e inactivo no ven nada',
       pg_temp.ve('SA', 'club_miembros') = '{"a": 0, "b": 0, "st": 0}' and pg_temp.ve('CI', 'club_miembros') = '{"a": 0, "b": 0, "st": 0}',
       concat_ws(' · ', pg_temp.ve('SA', 'club_miembros'), pg_temp.ve('CI', 'club_miembros'));
insert into _r243 (caso, ok, detalle)
select '10 club_movimientos: CA ve los de A y el de B de su anfitrión de A; no el de B de un miembro de B',
       pg_temp.ve('CA', 'club_movimientos') = '{"a": 1, "b": 1, "st": 0}' and pg_temp.ve('C0', 'club_movimientos') = '{"a": 0, "b": 0, "st": 0}',
       concat_ws(' · ', pg_temp.ve('CA', 'club_movimientos'), pg_temp.ve('C0', 'club_movimientos'));
insert into _r243 (caso, ok, detalle)
select '11 club_miembro_roles (por el miembro): CA ve los roles de fichas de A (los mismos que OW) y ninguno de B; C0 ninguno',
       x.ca_b = 0 and x.ca_a = x.ow_a and x.ow_b > 0 and x.c0 = 0, x::text
  from (select (pg_temp.como(pg_temp.u('CA'), format('select count(*) from public.club_miembro_roles r where r.miembro_id in (%L, %L)', pg_temp.m('refb'), pg_temp.m('socb'))))::int ca_b,
               (pg_temp.como(pg_temp.u('OW'), format('select count(*) from public.club_miembro_roles r where r.miembro_id in (%L, %L)', pg_temp.m('refb'), pg_temp.m('socb'))))::int ow_b,
               (pg_temp.como(pg_temp.u('CA'), format('select count(*) from public.club_miembro_roles r where r.miembro_id in (%L, %L)', pg_temp.m('refa'), pg_temp.m('soca'))))::int ca_a,
               (pg_temp.como(pg_temp.u('OW'), format('select count(*) from public.club_miembro_roles r where r.miembro_id in (%L, %L)', pg_temp.m('refa'), pg_temp.m('soca'))))::int ow_a,
               (pg_temp.como(pg_temp.u('C0'), 'select count(*) from public.club_miembro_roles r where r.miembro_id in (select id from _m243)'))::int c0) x;
insert into _r243 (caso, ok, detalle)
select '12 club_saldos (vista security_invoker): CA no ve saldos de miembros de B',
       x.b = 0 and x.a >= 0, x::text
  from (select (pg_temp.como(pg_temp.u('CA'), 'select count(*) from public.club_saldos s where s.miembro_id = ''' || pg_temp.m('refb') || ''''))::int b,
               (pg_temp.como(pg_temp.u('CA'), 'select count(*) from public.club_saldos s where s.miembro_id = ''' || pg_temp.m('refa') || ''''))::int a) x;
insert into _r243 (caso, ok, detalle)
select '13 club_negocios y club_visitas: CA solo A; C0 nada',
       pg_temp.ve('CA', 'club_negocios') = '{"a": 1, "b": 0, "st": 0}' and pg_temp.ve('CA', 'club_visitas') = '{"a": 1, "b": 0, "st": 0}'
       and pg_temp.ve('C0', 'club_negocios') = '{"a": 0, "b": 0, "st": 0}',
       concat_ws(' · ', pg_temp.ve('CA', 'club_negocios'), pg_temp.ve('CA', 'club_visitas'), pg_temp.ve('C0', 'club_negocios'));
insert into _r243 (caso, ok, detalle)
select '14 club_cupones (gerencia): MA solo A; M0 nada; OW todo',
       pg_temp.ve('MA', 'club_cupones') = '{"a": 1, "b": 0, "st": 0}' and pg_temp.ve('M0', 'club_cupones') = '{"a": 0, "b": 0, "st": 0}'
       and pg_temp.ve('OW', 'club_cupones') = '{"a": 1, "b": 1, "st": 0}',
       concat_ws(' · ', pg_temp.ve('MA', 'club_cupones'), pg_temp.ve('M0', 'club_cupones'), pg_temp.ve('OW', 'club_cupones'));

-- ── 3. Funciones (SECURITY DEFINER) ─────────────────────────────────────────────────────────────────────────────
insert into _r243 (caso, ok, detalle)
select '15 club_caja_miembros: CA en A ok, en B 42501; C0 en A 42501; SA en A 42501 (rol vecino)',
       jsonb_typeof(x.ca_a) = 'number' and (x.ca_a)::int >= 2 and (x.ca_b->>'error') like '42501:%'
       and (x.c0->>'error') like '42501:%' and (x.sa->>'error') like '42501:%', x::text
  from (select pg_temp.como(pg_temp.u('CA'), 'select count(*) from public.club_caja_miembros(''p243a'')') ca_a,
               pg_temp.como(pg_temp.u('CA'), 'select count(*) from public.club_caja_miembros(''p243b'')') ca_b,
               pg_temp.como(pg_temp.u('C0'), 'select count(*) from public.club_caja_miembros(''p243a'')') c0,
               pg_temp.como(pg_temp.u('SA'), 'select count(*) from public.club_caja_miembros(''p243a'')') sa) x;
insert into _r243 (caso, ok, detalle)
select '15b club_caja_miembros: cajero SIN local en santa-teresa 42501 (antes: la 091 le daba santa-teresa); OW ok',
       (x.c0->>'error') like '42501:%' and jsonb_typeof(x.ow) = 'number', x::text
  from (select pg_temp.como(pg_temp.u('C0'), 'select count(*) from public.club_caja_miembros(''santa-teresa'')') c0,
               pg_temp.como(pg_temp.u('OW'), 'select count(*) from public.club_caja_miembros(''santa-teresa'')') ow) x;
insert into _r243 (caso, ok, detalle)
select '16 club_caja_miembros: OW en B ok; CAB en B ok',
       jsonb_typeof(x.ow) = 'number' and jsonb_typeof(x.cab) = 'number', x::text
  from (select pg_temp.como(pg_temp.u('OW'), 'select count(*) from public.club_caja_miembros(''p243b'')') ow,
               pg_temp.como(pg_temp.u('CAB'), 'select count(*) from public.club_caja_miembros(''p243b'')') cab) x;
insert into _r243 (caso, ok, detalle)
select '17 club_pedidos_abiertos (envoltorio 170, club_exigir_local): CA en B 42501 «Sin permiso en ese local»; en A pasa el control (resultado o «Puente sin datos», el error del núcleo)',
       (x.b->>'error') = '42501:Sin permiso en ese local'
       and (jsonb_typeof(x.a) = 'number' or (x.a->>'error') = 'P0001:Puente sin datos: elegí la factura'), x::text
  from (select pg_temp.como(pg_temp.u('CA'), 'select count(*) from public.club_pedidos_abiertos(''p243b'')') b,
               pg_temp.como(pg_temp.u('CA'), 'select count(*) from public.club_pedidos_abiertos(''p243a'')') a) x;
insert into _r243 (caso, ok, detalle)
select '18 club_resolver_miembro (envoltorio 172, club_exigir_local_de): CA con ficha de B → «Ficha de otro local»; con ficha de A ok',
       (x.b->>'error') = '42501:Ficha de otro local' and not (x.a ? 'error'), x::text
  from (select pg_temp.como(pg_temp.u('CA'), format('select public.club_resolver_miembro(%L::uuid)', pg_temp.m('refb'))) b,
               pg_temp.como(pg_temp.u('CA'), format('select public.club_resolver_miembro(%L::uuid)', pg_temp.m('refa'))) a) x;
insert into _r243 (caso, ok, detalle)
select '19 club_buscar (lista 176, club_ve_ficha): CA encuentra las de A (las mismas que OW) y ninguna de B; C0 ninguna',
       x.ca_a = x.ow_a and x.ow_a > 0 and x.ca_b = 0 and x.ow_b > 0 and x.c0 = 0, x::text
  from (select (pg_temp.como(pg_temp.u('CA'), format('select count(*) from public.club_buscar(''Ficticio 243'') b where b.id in (select id from _m243 where k like ''%%%s'')', 'a')))::int ca_a,
               (pg_temp.como(pg_temp.u('OW'), format('select count(*) from public.club_buscar(''Ficticio 243'') b where b.id in (select id from _m243 where k like ''%%%s'')', 'a')))::int ow_a,
               (pg_temp.como(pg_temp.u('CA'), format('select count(*) from public.club_buscar(''Ficticio 243'') b where b.id in (select id from _m243 where k like ''%%%s'')', 'b')))::int ca_b,
               (pg_temp.como(pg_temp.u('OW'), format('select count(*) from public.club_buscar(''Ficticio 243'') b where b.id in (select id from _m243 where k like ''%%%s'')', 'b')))::int ow_b,
               (pg_temp.como(pg_temp.u('C0'), 'select count(*) from public.club_buscar(''Ficticio 243'') b where b.id in (select id from _m243)'))::int c0) x;
insert into _r243 (caso, ok, detalle)
select '20 manager (sin cambios): MA en B sigue cortado; MA en A pasa el control; M0 en A cortado',
       (x.mab->>'error') = '42501:Sin permiso en ese local'
       and (jsonb_typeof(x.maa) = 'number' or (x.maa->>'error') = 'P0001:Puente sin datos: elegí la factura')
       and (x.m0->>'error') = '42501:Sin permiso en ese local', x::text
  from (select pg_temp.como(pg_temp.u('MA'), 'select count(*) from public.club_pedidos_abiertos(''p243b'')') mab,
               pg_temp.como(pg_temp.u('MA'), 'select count(*) from public.club_pedidos_abiertos(''p243a'')') maa,
               pg_temp.como(pg_temp.u('M0'), 'select count(*) from public.club_pedidos_abiertos(''p243a'')') m0) x;
insert into _r243 (caso, ok, detalle)
select '21 club_tablero_mes (160, puede_ver_local → club_puede_ver_local): M0 en santa-teresa 42501; CO en B ok',
       (x.m0->>'error') like '42501:%' and not (x.co ? 'error'), left(x::text, 300)
  from (select pg_temp.como(pg_temp.u('M0'), 'select public.club_tablero_mes(current_date, ''santa-teresa'')') m0,
               pg_temp.como(pg_temp.u('CO'), 'select public.club_tablero_mes(current_date, ''p243b'')') co) x;
insert into _r243 (caso, ok, detalle)
select '22 seis funciones: sin puede_ver_local ni mis_locales de la 091; con club_puede_ver_local / club_mis_locales',
       bool_and(p.prosrc !~ '(^|[^_])puede_ver_local\(' and p.prosrc !~ '(^|[^_])mis_locales\(' and p.prosrc ~ 'club_(puede_ver_local|mis_locales)\('),
       string_agg(p.proname, ',') filter (where p.prosrc ~ '(^|[^_])(puede_ver_local|mis_locales)\(')
  from pg_proc p
 where p.oid in (to_regprocedure('public.club_caja_miembros(text)'), to_regprocedure('public.club_caja_solicitudes_socio(text)'),
                 to_regprocedure('public.club_alertas_inicio(text)'), to_regprocedure('public.club_tablero_mes(date,text)'),
                 to_regprocedure('public.club_embudo_anfitrion(date,text,boolean,uuid)'), to_regprocedure('public.club_locales_de_reporte(text)'));
insert into _r243 (caso, ok, detalle)
select '23 club_mis_locales: SECURITY DEFINER, STABLE, search_path fijo; EXECUTE authenticated, no anon ni public',
       p.prosecdef and p.provolatile = 's' and p.proconfig = array['search_path=public, pg_temp']
       and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute'), null
  from pg_proc p where p.oid = to_regprocedure('public.club_mis_locales()');
insert into _r243 (caso, ok, detalle)
select '24 ACL sin cambios: club_exigir_local/_de y club_ve_ficha sin EXECUTE para authenticated; club_puede_ver_local sí',
       not has_function_privilege('authenticated', 'public.club_exigir_local(text)', 'execute')
       and not has_function_privilege('authenticated', 'public.club_exigir_local_de(text)', 'execute')
       and not has_function_privilege('authenticated', 'public.club_ve_ficha(text)', 'execute')
       and has_function_privilege('authenticated', 'public.club_puede_ver_local(text)', 'execute')
       and not has_function_privilege('anon', 'public.club_puede_ver_local(text)', 'execute'), null;

-- ── P2: volumen. CST = cajero ficticio de santa-teresa (en staging, el local con el volumen de prod): lee TODO lo que
-- su RLS le deja de fichas, roles, saldos y movimientos, y las dos funciones del «Miembros» del cajero. Tiempo en ms.
create function pg_temp.ms(p_k text, p_sql text) returns jsonb language plpgsql as $f$
declare t0 timestamptz := clock_timestamp(); r jsonb;
begin
  r := pg_temp.como(pg_temp.u(p_k), p_sql);
  return jsonb_build_object('filas', r, 'ms', round(extract(epoch from clock_timestamp() - t0) * 1000));
end $f$;
insert into _r243 (caso, ok, detalle)
select '26 P2 (volumen de santa-teresa): lecturas del cajero por RLS y funciones de caja, cada una < 2000 ms y sin error',
       bool_and((v->>'ms')::numeric < 2000 and jsonb_typeof(v->'filas') = 'number'), jsonb_object_agg(k, v)::text
  from (select 'miembros' k, pg_temp.ms('CST', 'select count(*) from public.club_miembros') v
        union all select 'roles', pg_temp.ms('CST', 'select count(*) from public.club_miembro_roles')
        union all select 'movimientos', pg_temp.ms('CST', 'select count(*) from public.club_movimientos')
        union all select 'saldos', pg_temp.ms('CST', 'select count(*) from public.club_saldos')
        union all select 'negocios', pg_temp.ms('CST', 'select count(*) from public.club_negocios')
        union all select 'caja_miembros', pg_temp.ms('CST', 'select count(*) from public.club_caja_miembros(''santa-teresa'')')
        union all select 'caja_solicitudes', pg_temp.ms('CST', 'select count(*) from public.club_caja_solicitudes_socio(''santa-teresa'')')
        union all select 'owner_movimientos', pg_temp.ms('OW', 'select count(*) from public.club_movimientos')) x;

-- ── 4. Rollback: todo vuelve (md5 los comprueba el propio rollback) y el cajero vuelve a ver B ─────────────────
-- @@243R@@   (aquí va el cuerpo de scripts/sql/243_rollback.sql sin begin/commit)
insert into _r243 (caso, ok, detalle)
select '25 rollback: sin club_mis_locales y el cajero de A vuelve a leer las fichas de B (comportamiento de antes)',
       to_regprocedure('public.club_mis_locales()') is null and pg_temp.ve('CA', 'club_miembros') = '{"a": 2, "b": 2, "st": 1}',
       pg_temp.ve('CA', 'club_miembros')::text;

-- Resultado
select json_agg(json_build_object('caso', caso, 'ok', ok, 'detalle', detalle) order by n) from _r243;

-- ASSERT: cada caso que falla sale como WARNING («243 FALLA <caso> — <detalle>»), después el resumen y, si falla alguno o
-- faltan casos, la transacción ABORTA con «243-FALLAN: <casos> · pasaron X / fallaron Y».
do $$
declare
  r record;
  v_esp constant int := 27;
  v_tot int; v_ok int; v_mal int; v_lista text;
begin
  for r in select caso, detalle from _r243 where ok is not true order by n loop
    raise warning '243 FALLA % — %', r.caso, coalesce(r.detalle, '(sin detalle)');
  end loop;
  select count(*), count(*) filter (where ok is true), string_agg(split_part(caso, ' ', 1), ',' order by n) filter (where ok is not true)
    into v_tot, v_ok, v_lista from _r243;
  v_mal := v_tot - v_ok;
  if v_tot <> v_esp then
    raise warning '243 FALLA cantidad: se esperaban % casos y hay % (NO PROBADO)', v_esp, v_tot;
    v_mal := v_mal + greatest(v_esp - v_tot, 1);
    v_lista := concat_ws(',', v_lista, 'cantidad');
  end if;
  raise notice '243 RESUMEN: pasaron % / fallaron % de %', v_ok, v_mal, v_esp;
  if v_mal > 0 then raise exception '243-FALLAN: % · pasaron % / fallaron %', v_lista, v_ok, v_mal; end if;
end $$;
rollback;
