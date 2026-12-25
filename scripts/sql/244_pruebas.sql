-- 244_pruebas · Conteo físico C1 (Barra y Cocina): esquema, permisos, aparato sin sesión, aprobación (I16) y stock.
-- Staging (o Postgres local) en UNA transacción descartada: aplica la 244, corre la batería, aplica el rollback,
-- comprueba que no quedan funciones y termina en ROLLBACK. Nunca prod.
-- Se corre con scripts/sql/244_pruebas.py (--armar imprime el SQL para el conector de staging; --mutar X rompe la 244
-- a propósito y cada mutación tiene que hacer caer sus casos, R41).
--
-- MARCADORES: «-- @@244@@» → cuerpo de la 244 sin begin/commit; «-- @@244R@@» → cuerpo del rollback sin begin/commit.
--
-- Todo ficticio. Locales p244a y p244b. Usuarios (JWT simulado): OW owner (el primero activo) · CO contador ·
-- MA manager de A · MB manager de B · JB barman de A, «Jefe de Barra» de A · JC cocina de A, «Jefe de Cocina» de A ·
-- BA barman de A sin marca. Empleados: EM (perfil MA) · EMB (perfil MB) · EJB (perfil JB) · EJC (perfil JC) ·
-- EX (sin perfil). Productos de A: P1 (botella, barra), P2 (g, barra), P3 (ud, cocina); PB en B.
-- Calendario: D1 = lun 2-nov-2026, D2 = lun 9-nov, D3 = lun 16-nov. «Hoy» se fija reemplazando _inv_hoy_cr() DENTRO de
-- la transacción (t244.hoy): así el camino real del envío (fecha por calendario, cierre al día siguiente) se prueba.
--
-- Cálculo a mano del stock (conteo a la APERTURA: un flujo del día del conteo va después):
--   D1 aprobado: P1 = 5 (estante) + 2 (heladera) = 7 · P2 = 100.  Flujos P1: +12 (D1), +6 (D1+3), −1 NC (D1+4).
--     P2: +500 el D1−1 (ANTES del conteo: no entra).            → al cierre del 7-nov: P1 = 24 · P2 = 100.
--   D2 aprobado: P1 = 10 + 4 = 14 · P2 = 300. Flujos: P1 +24 (FE emitida D2−2, RECIBIDA D2+1: manda la recepción);
--     P2 −400 NC (D2+2).                                         → al cierre del 12-nov: P1 = 38 · P2 = −100 (negativo).
--   D3: estante completo aprobado (P1 = 8, P2 = 50) y heladera PARCIAL (P1 = 1) → D3 NO ancla.
--     Flujo P1 +3 (D3).                                          → al cierre del 17-nov: P1 = 14 + 24 + 3 = 41 (ancla D2).
--   FE tardía: compra P1 +50 con fecha D1+1 cargada después    → P1 al 12-nov sigue 38; al 7-nov pasa a 74.
--   Heladera D3 completa (P1 = 1) y aprobada                     → D3 ancla: P1 al 17-nov = 8 + 1 + 3 = 12.
begin;
-- un empleado activo SIN local (ni columna ni perfil) para ver la carga; y el conteo exacto que exige la guarda en ESTA base
insert into public.employees (id, full_name, role, profile_id, is_active)
values ('00000000-0000-4000-8244-0000000000e9', 'Sinlocal Ficticio', 'barback', null, true);
select set_config('satori.m244_sin_local', (select count(*) from public.employees e
  where e.is_active and not exists (select 1 from public.profile_locations pl where pl.profile_id = e.profile_id))::text, true);
-- @@244@@   (aquí va el cuerpo de la 244 sin begin/commit)
create temp table _r244 (n serial, caso text, ok boolean, detalle text) on commit drop;
grant all on _r244 to anon, authenticated;
grant usage on sequence _r244_n_seq to anon, authenticated;
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r244 (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det) $f$;

create temp table _k244 (k text primary key, id uuid, txt text) on commit drop;
grant select on _k244 to anon, authenticated;
create function pg_temp.k(p_k text) returns uuid language sql stable as $f$ select id from _k244 where k = p_k $f$;
create function pg_temp.t(p_k text) returns text language sql stable as $f$ select txt from _k244 where k = p_k $f$;
insert into _k244 (k, id) values
  ('OW', (select p.id from public.profiles p where p.is_active and p.role::text = 'owner' order by p.id limit 1)),
  ('CO', '00000000-0000-4000-8244-0000000000c0'), ('MA', '00000000-0000-4000-8244-0000000000a1'),
  ('MB', '00000000-0000-4000-8244-0000000000b1'), ('JB', '00000000-0000-4000-8244-0000000000b2'),
  ('JC', '00000000-0000-4000-8244-0000000000c2'), ('BA', '00000000-0000-4000-8244-0000000000ba'),
  ('M0', '00000000-0000-4000-8244-0000000000a0'), ('B0', '00000000-0000-4000-8244-0000000000b0');

-- «hoy» de la prueba (la 244 lo lee por _inv_hoy_cr)
create or replace function public._inv_hoy_cr() returns date language sql stable set search_path = public, pg_temp
as $f$ select coalesce(nullif(current_setting('t244.hoy', true), '')::date, (now() at time zone 'America/Costa_Rica')::date) $f$;
create function pg_temp.hoy(p date) returns boolean language sql as $f$ select set_config('t244.hoy', coalesce(p::text, ''), true) is not null $f$;
-- guarda el resultado de una llamada (las llamadas con efecto van en sentencias propias: un AND no fija el orden)
create function pg_temp.g(p_k text, p jsonb) returns void language sql as $f$ insert into _k244 (k, txt) values (p_k, p::text) $f$;
create function pg_temp.j(p_k text) returns jsonb language sql stable as $f$ select txt::jsonb from _k244 where k = p_k $f$;

insert into public.locations (id, name) values ('p244a', 'Local Ficticio A'), ('p244b', 'Local Ficticio B') on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data)
select id, json_build_object('full_name', 'Ficticio ' || k)::jsonb from _k244 where k <> 'OW';
update public.profiles p set role = x.rol::public.user_role, is_active = true
  from (values ('CO', 'contador'), ('MA', 'manager'), ('MB', 'manager'), ('JB', 'barman'), ('JC', 'cocina'), ('BA', 'barman'),
               ('M0', 'manager'), ('B0', 'barman')) x(k, rol)
 where p.id = pg_temp.k(x.k);
delete from public.profile_locations where profile_id in (select id from _k244 where k <> 'OW');
insert into public.profile_locations (profile_id, location_id, principal) values
  (pg_temp.k('MA'), 'p244a', true), (pg_temp.k('MB'), 'p244b', true), (pg_temp.k('JB'), 'p244a', true),
  (pg_temp.k('JC'), 'p244a', true), (pg_temp.k('BA'), 'p244a', true);
-- empleados POR LOCAL: los de perfil, por profile_locations; los sin perfil, por employees.location_id
insert into public.employees (id, full_name, role, profile_id, is_active, location_id) values
  ('00000000-0000-4000-8244-0000000000e1', 'Mana Ficticia', 'manager', pg_temp.k('MA'), true, null),
  ('00000000-0000-4000-8244-0000000000e2', 'Mabe Ficticia', 'manager', pg_temp.k('MB'), true, null),
  ('00000000-0000-4000-8244-0000000000e3', 'Jota Barra', 'barman', pg_temp.k('JB'), true, null),
  ('00000000-0000-4000-8244-0000000000e4', 'Jota Cocina', 'cocina', pg_temp.k('JC'), true, null),
  ('00000000-0000-4000-8244-0000000000e5', 'Equis Sinperfil', 'barback', null, true, 'p244a'),
  ('00000000-0000-4000-8244-0000000000e6', 'Equisbe Sinperfil', 'barback', null, true, 'p244b');
insert into _k244 (k, id) values ('EM', '00000000-0000-4000-8244-0000000000e1'), ('EMB', '00000000-0000-4000-8244-0000000000e2'),
  ('EJB', '00000000-0000-4000-8244-0000000000e3'), ('EJC', '00000000-0000-4000-8244-0000000000e4'),
  ('EX', '00000000-0000-4000-8244-0000000000e5'), ('EXB', '00000000-0000-4000-8244-0000000000e6'),
  ('ESL', '00000000-0000-4000-8244-0000000000e9');

insert into public.inv_productos (location_id, nombre, unidad, area, categoria, cuenta_pl, creado_por, creado_rol,
                                  unidad_base, contenido_base, contenido_origen)
select l, n, u, a, c, (select x.id from public.pl_cuentas x where x.tipo = 'costo_ventas' and x.activo order by x.orden limit 1),
       pg_temp.k('OW'), 'owner', case when u = 'g' then 'g' end, case when u = 'g' then 1 end, case when u = 'g' then 'medida' end
  from (values ('p244a', 'Ficticio 244 P1', 'botella', 'barra', 'licores'), ('p244a', 'Ficticio 244 P2', 'g', 'barra', 'alimentos'),
               ('p244a', 'Ficticio 244 P3', 'ud', 'cocina', 'alimentos'), ('p244b', 'Ficticio 244 PB', 'ud', 'barra', 'licores')) v(l, n, u, a, c);
insert into _k244 (k, id) select 'P' || right(nombre, 1), id from public.inv_productos where nombre like 'Ficticio 244 P_';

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
create function pg_temp.envio(p_id uuid, p_lugar uuid, p_emp uuid, p_tipo text, p_en timestamptz, p_lin jsonb) returns text
language sql as $f$
  select quote_literal(jsonb_build_object('id', p_id, 'lugar_id', p_lugar, 'empleado_id', p_emp, 'tipo', p_tipo, 'enviado_en', p_en,
    'lineas', coalesce((select jsonb_agg(jsonb_build_object('producto_id', x->>0, 'cantidad', (x->>1)::numeric)) from jsonb_array_elements(p_lin) x), '[]'::jsonb))::text) || '::jsonb'
$f$;
create function pg_temp.ap(p_k text, p_cred text, p_envio text) returns jsonb language sql as $f$
  select pg_temp.como(null, format('public.inv_aparato_enviar(%L, %s)', p_cred, p_envio)) $f$;
create function pg_temp.stock(p_k text, p_area text, p_fecha date) returns jsonb language sql as $f$
  select pg_temp.como(pg_temp.k(p_k), format('public.inv_stock(''p244a'', %L, %L::date)', p_area, p_fecha)) $f$;
create function pg_temp.st(p jsonb, p_prod text) returns jsonb language sql as $f$
  select x from jsonb_array_elements(p->'productos') x where (x->>'producto_id')::uuid = pg_temp.k(p_prod) $f$;

-- I5 / ledger: huella de lo ajeno al principio
insert into _k244 (k, txt) values
  ('cash0', (select count(*)::text from public.cash_movements)),
  ('mov0', (select md5(coalesce(string_agg(m.id::text || m.estado || m.cantidad::text, ',' order by m.id), '')) from public.inv_movimientos m));

-- ── 1. Configuración: áreas, jefes, lugares ─────────────────────────────────────────────────────────────────────
select pg_temp.g('a1', pg_temp.como(pg_temp.k('OW'), 'public.inv_conteo_area_configurar(''p244a'', ''barra'', ''2026-11-01'')'));
select pg_temp.g('a2', pg_temp.como(pg_temp.k('MA'), 'public.inv_conteo_area_configurar(''p244a'', ''cocina'', ''2026-11-01'')'));
select pg_temp.g('a3', pg_temp.como(pg_temp.k('MB'), 'public.inv_conteo_area_configurar(''p244b'', ''barra'', ''2026-12-01'')'));
select pg_temp.g('a4', pg_temp.como(pg_temp.k('MB'), 'public.inv_conteo_area_configurar(''p244a'', ''barra'', ''2026-11-01'')'));
select pg_temp.r('01 owner y manager de su local configuran áreas (A barra y cocina; B barra, arranque 1-dic); manager de B no toca A',
  pg_temp.j('a1') ? 'arranque' and pg_temp.j('a2') ? 'arranque' and pg_temp.j('a3') ? 'arranque' and pg_temp.err(pg_temp.j('a4')) = '42501');

select pg_temp.g('j1', pg_temp.como(pg_temp.k('OW'), format('public.inv_jefe_area_marcar(%L, ''p244a'', ''barra'', true)', pg_temp.k('EJB'))));
select pg_temp.g('j2', pg_temp.como(pg_temp.k('OW'), format('public.inv_jefe_area_marcar(%L, ''p244a'', ''cocina'', true)', pg_temp.k('EJC'))));
select pg_temp.g('j3', pg_temp.como(pg_temp.k('MA'), format('public.inv_jefe_area_marcar(%L, ''p244a'', ''barra'', true)', pg_temp.k('EX'))));
select pg_temp.r('02 solo el owner marca jefes: owner marca JB (barra A) y JC (cocina A); el manager no puede',
  pg_temp.j('j1') ? 'jefe' and pg_temp.j('j2') ? 'jefe' and pg_temp.err(pg_temp.j('j3')) = '42501'
  and (select count(*) from public.inv_jefes_area where vigente and location_id = 'p244a') = 2);

insert into _k244 (k, txt) values
  ('L1', pg_temp.como(pg_temp.k('JB'), 'public.inv_lugar_guardar(''p244a'', ''barra'', null, ''Estante ficticio'', 1)')::text),
  ('L2', pg_temp.como(pg_temp.k('JB'), 'public.inv_lugar_guardar(''p244a'', ''barra'', null, ''Heladera ficticia'', 2)')::text),
  ('LC', pg_temp.como(pg_temp.k('JC'), 'public.inv_lugar_guardar(''p244a'', ''cocina'', null, ''Camara ficticia'', 1)')::text),
  ('LB', pg_temp.como(pg_temp.k('MB'), 'public.inv_lugar_guardar(''p244b'', ''barra'', null, ''Barra ficticia B'', 1)')::text);
update _k244 set id = case when txt ~ '^"[0-9a-f-]{36}"$' then trim(both '"' from txt)::uuid end where k in ('L1', 'L2', 'LC', 'LB');
select pg_temp.r('03 jefe de Barra y jefe de Cocina crean lugares de SU área; manager de B en B',
  (select count(*) from _k244 where k in ('L1', 'L2', 'LC', 'LB') and id is not null) = 4,
  (select string_agg(k || '=' || txt, ' ') from _k244 where k in ('L1', 'L2', 'LC', 'LB')));
-- los lugares existen desde antes del calendario de la prueba
update public.inv_lugares set creado_en = '2026-10-01 08:00-06' where location_id in ('p244a', 'p244b');

select pg_temp.r('04 jefe de Barra NO crea, renombra ni carga productos en lugares de Cocina',
  pg_temp.err(pg_temp.como(pg_temp.k('JB'), 'public.inv_lugar_guardar(''p244a'', ''cocina'', null, ''Otro'', 9)')) = '42501'
  and pg_temp.err(pg_temp.como(pg_temp.k('JB'), format('public.inv_lugar_guardar(null, null, %L, ''Renombrado'', 3)', pg_temp.k('LC')))) = '42501'
  and pg_temp.err(pg_temp.como(pg_temp.k('JB'), format('public.inv_lugar_productos(%L, array[%L]::uuid[])', pg_temp.k('LC'), pg_temp.k('P3')))) = '42501'
  and pg_temp.err(pg_temp.como(pg_temp.k('JB'), format('public.inv_lugar_baja(%L)', pg_temp.k('LC')))) = '42501');

select pg_temp.r('05 sin marca de jefe (barman), contador y jefe en otro local: no configuran',
  pg_temp.err(pg_temp.como(pg_temp.k('BA'), 'public.inv_lugar_guardar(''p244a'', ''barra'', null, ''X'', 9)')) = '42501'
  and pg_temp.err(pg_temp.como(pg_temp.k('CO'), 'public.inv_lugar_guardar(''p244a'', ''barra'', null, ''X'', 9)')) = '42501'
  and pg_temp.err(pg_temp.como(pg_temp.k('JB'), 'public.inv_lugar_guardar(''p244b'', ''barra'', null, ''X'', 9)')) = '42501'
  and pg_temp.err(pg_temp.como(pg_temp.k('MA'), 'public.inv_lugar_guardar(''p244b'', ''barra'', null, ''X'', 9)')) = '42501');

select pg_temp.r('06 productos y orden por lugar: JB carga estante [P1, P2] y heladera [P1]; JC la cámara [P3]',
  pg_temp.como(pg_temp.k('JB'), format('public.inv_lugar_productos(%L, array[%L, %L]::uuid[])', pg_temp.k('L1'), pg_temp.k('P1'), pg_temp.k('P2'))) = '2'
  and pg_temp.como(pg_temp.k('JB'), format('public.inv_lugar_productos(%L, array[%L]::uuid[])', pg_temp.k('L2'), pg_temp.k('P1'))) = '1'
  and pg_temp.como(pg_temp.k('JC'), format('public.inv_lugar_productos(%L, array[%L]::uuid[])', pg_temp.k('LC'), pg_temp.k('P3'))) = '1'
  and pg_temp.como(pg_temp.k('MB'), format('public.inv_lugar_productos(%L, array[%L]::uuid[])', pg_temp.k('LB'), pg_temp.k('PB'))) = '1');

select pg_temp.r('07 un producto se cuenta en UNA área por local; y un producto de otro local no entra',
  pg_temp.err(pg_temp.como(pg_temp.k('OW'), format('public.inv_lugar_productos(%L, array[%L, %L, %L]::uuid[])', pg_temp.k('L1'), pg_temp.k('P1'), pg_temp.k('P2'), pg_temp.k('P3')))) = '23505'
  and pg_temp.err(pg_temp.como(pg_temp.k('OW'), format('public.inv_lugar_productos(%L, array[%L]::uuid[])', pg_temp.k('L2'), pg_temp.k('PB')))) = '22023');

-- ── 2. Aparatos ───────────────────────────────────────────────────────────────────────────────────────────────────
insert into _k244 (k, txt) values
  ('codA', pg_temp.como(pg_temp.k('OW'), 'public.inv_aparato_codigo(''p244a'', array[''barra'', ''cocina''], ''Tablet ficticia A'')')->>'codigo'),
  ('codB', pg_temp.como(pg_temp.k('MB'), 'public.inv_aparato_codigo(''p244b'', array[''barra''], ''Tablet ficticia B'')')->>'codigo');
insert into _k244 (k, txt) values
  ('credA', pg_temp.como(null, format('public.inv_aparato_activar(%L)', lower(pg_temp.t('codA'))))->>'credencial'),
  ('credB', pg_temp.como(null, format('public.inv_aparato_activar(%L)', pg_temp.t('codB')))->>'credencial');
select pg_temp.r('08 habilitar aparato: código de 8 de un solo uso (anon lo canjea una vez); el manager de A no habilita en B',
  length(pg_temp.t('credA')) = 64 and length(pg_temp.t('credB')) = 64
  and pg_temp.como(null, format('public.inv_aparato_activar(%L)', pg_temp.t('codA')))->>'ok' = 'false'
  and pg_temp.err(pg_temp.como(pg_temp.k('MA'), 'public.inv_aparato_codigo(''p244b'', array[''barra''], ''X'')')) = '42501'
  and (select count(*) from public.inv_dispositivos where location_id in ('p244a', 'p244b')) = 2
  and not exists (select 1 from public.inv_dispositivos where huella = pg_temp.t('credA')),
  pg_temp.t('codA'));

-- ── 3. D1 (lun 2-nov) ─────────────────────────────────────────────────────────────────────────────────────────────
select pg_temp.hoy('2026-11-02');
insert into _k244 (k, id) values ('E1a', gen_random_uuid()), ('E1b', gen_random_uuid()), ('E2a', gen_random_uuid()),
  ('E2b', gen_random_uuid()), ('E3a', gen_random_uuid()), ('E3b', gen_random_uuid()), ('E3c', gen_random_uuid()),
  ('E3d', gen_random_uuid()), ('E9', gen_random_uuid()), ('E10', gen_random_uuid());
insert into _k244 (k, txt) values
  ('r1a', pg_temp.ap('A', pg_temp.t('credA'), pg_temp.envio(pg_temp.k('E1a'), pg_temp.k('L1'), pg_temp.k('EX'), 'completo', '2026-11-02 08:00-06',
          jsonb_build_array(jsonb_build_array(pg_temp.k('P1'), 5), jsonb_build_array(pg_temp.k('P2'), 100))))::text),
  ('r1b', pg_temp.como(pg_temp.k('MA'), format('public.inv_conteo_enviar(''p244a'', %s)', pg_temp.envio(pg_temp.k('E1b'), pg_temp.k('L2'), pg_temp.k('EM'), 'completo', '2026-11-02 08:10-06',
          jsonb_build_array(jsonb_build_array(pg_temp.k('P1'), 2)))))::text);
select pg_temp.r('09 envíos de D1: aparato (nombre EX) y sesión (MA con su nombre); fecha = lun 2-nov por calendario',
  pg_temp.t('r1a')::jsonb->>'fecha_conteo' = '2026-11-02' and pg_temp.t('r1a')::jsonb->>'tipo' = 'completo'
  and pg_temp.t('r1b')::jsonb->>'fecha_conteo' = '2026-11-02'
  and (select perfil_id from public.inv_conteo_envios where id = pg_temp.k('E1b')) = pg_temp.k('MA'),
  pg_temp.t('r1a') || ' ' || pg_temp.t('r1b'));
select pg_temp.r('10 reintento: el mismo envío dos veces = una fila',
  pg_temp.ap('A', pg_temp.t('credA'), pg_temp.envio(pg_temp.k('E1a'), pg_temp.k('L1'), pg_temp.k('EX'), 'completo', '2026-11-02 08:00-06',
    jsonb_build_array(jsonb_build_array(pg_temp.k('P1'), 5), jsonb_build_array(pg_temp.k('P2'), 100))))->>'repetido' = 'true'
  and (select count(*) from public.inv_conteo_envios where lugar_id = pg_temp.k('L1')) = 1
  and (select count(*) from public.inv_conteo_lineas where envio_id = pg_temp.k('E1a')) = 2);

select pg_temp.g('ap1', pg_temp.como(pg_temp.k('MA'), format('public.inv_conteo_aprobar(%L)', pg_temp.k('E1b'))));
select pg_temp.g('ap2', pg_temp.como(pg_temp.k('MB'), format('public.inv_conteo_aprobar(%L)', pg_temp.k('E1b'))));
select pg_temp.g('ap3', pg_temp.como(pg_temp.k('MA'), format('public.inv_conteo_aprobar(%L)', pg_temp.k('E1a'))));
select pg_temp.g('ap4', pg_temp.como(pg_temp.k('OW'), format('public.inv_conteo_aprobar(%L)', pg_temp.k('E1b'))));
select pg_temp.r('11 I16: quien contó NO aprueba (MA contó la heladera con su sesión); manager de B tampoco; owner sí y D1 ancla',
  pg_temp.err(pg_temp.j('ap1')) = '42501' and pg_temp.err(pg_temp.j('ap2')) = '42501'
  and pg_temp.j('ap3')->>'area_anclada' = 'false' and pg_temp.j('ap4')->>'area_anclada' = 'true',
  pg_temp.j('ap1')::text || ' ' || pg_temp.j('ap4')::text);

-- un envío del aparato a NOMBRE de MA: MA tampoco lo aprueba (el nombre elegido cuenta como quien contó)
insert into _k244 (k, txt) values ('r9', pg_temp.ap('A', pg_temp.t('credA'), pg_temp.envio(pg_temp.k('E9'), pg_temp.k('LC'), pg_temp.k('EM'), 'completo', '2026-11-02 08:20-06',
          jsonb_build_array(jsonb_build_array(pg_temp.k('P3'), 4))))::text);
select pg_temp.r('12 I16 por nombre: envío del aparato con el nombre de MA → MA no lo aprueba; JC (barman/cocina) tampoco (no es gerencia)',
  pg_temp.err(pg_temp.como(pg_temp.k('MA'), format('public.inv_conteo_aprobar(%L)', pg_temp.k('E9')))) = '42501'
  and pg_temp.err(pg_temp.como(pg_temp.k('JC'), format('public.inv_conteo_aprobar(%L)', pg_temp.k('E9')))) = '42501',
  pg_temp.t('r9'));

insert into public.inv_movimientos (location_id, tipo, producto_id, cantidad, costo_unitario, moneda, tipo_cambio, fecha, recibido_en,
                                    proveedor, origen, origen_linea, idem_key, factor_usado, cantidad_original, estado)
select 'p244a', t, pg_temp.k(p), c, 1000, 'CRC', 1, f::date, r::timestamptz, '000000244', 'foto', 'foto:t244:' || n, 'foto:t244:' || n, 1, c, e
  from (values (1, 'compra', 'P1', 12, '2026-11-02', null, 'vigente'), (2, 'compra', 'P1', 6, '2026-11-05', null, 'vigente'),
               (3, 'nc', 'P1', -1, '2026-11-06', null, 'vigente'), (4, 'compra', 'P2', 500, '2026-11-01', null, 'vigente'),
               (5, 'compra', 'P1', 24, '2026-11-07', '2026-11-10 10:00-06', 'vigente'), (6, 'nc', 'P2', -400, '2026-11-11', null, 'vigente'),
               (7, 'compra', 'P1', 3, '2026-11-16', null, 'vigente')) v(n, t, p, c, f, r, e);

select pg_temp.r('13 stock al cierre del 7-nov (ancla D1, apertura): P1 = 7+12+6−1 = 24 · P2 = 100 (la compra del 1-nov no entra)',
  pg_temp.st(pg_temp.stock('CO', 'barra', '2026-11-07'), 'P1')->>'stock' = '24'
  and pg_temp.st(pg_temp.stock('CO', 'barra', '2026-11-07'), 'P2')->>'stock' = '100',
  pg_temp.stock('CO', 'barra', '2026-11-07')::text);

-- ── 4. D2 (lun 9-nov) ─────────────────────────────────────────────────────────────────────────────────────────────
select pg_temp.hoy('2026-11-10');
insert into _k244 (k, txt) values
  ('r2a', pg_temp.ap('A', pg_temp.t('credA'), pg_temp.envio(pg_temp.k('E2a'), pg_temp.k('L1'), pg_temp.k('EX'), 'completo', '2026-11-09 08:00-06',
          jsonb_build_array(jsonb_build_array(pg_temp.k('P1'), 10), jsonb_build_array(pg_temp.k('P2'), 300))))::text),
  ('r2b', pg_temp.ap('A', pg_temp.t('credA'), pg_temp.envio(pg_temp.k('E2b'), pg_temp.k('L2'), pg_temp.k('EX'), 'completo', '2026-11-09 08:05-06',
          jsonb_build_array(jsonb_build_array(pg_temp.k('P1'), 4))))::text);
select pg_temp.como(pg_temp.k('MA'), format('public.inv_conteo_aprobar(%L)', k)) from (values (pg_temp.k('E2a')), (pg_temp.k('E2b'))) v(k);
select pg_temp.r('14 stock al cierre del 12-nov (ancla D2): P1 = 14 + 24 (FE recibida el 10) = 38 · P2 = 300 − 400 = −100, negativo y no bloquea',
  pg_temp.st(pg_temp.stock('CO', 'barra', '2026-11-12'), 'P1')->>'stock' = '38'
  and pg_temp.st(pg_temp.stock('CO', 'barra', '2026-11-12'), 'P2')->>'stock' = '-100'
  and pg_temp.st(pg_temp.stock('CO', 'barra', '2026-11-12'), 'P2')->>'negativo' = 'true'
  and pg_temp.st(pg_temp.stock('CO', 'barra', '2026-11-12'), 'P1')->>'ancla' = '2026-11-09',
  pg_temp.stock('CO', 'barra', '2026-11-12')::text);

-- ── 5. D3 (lun 16-nov), enviado el martes ─────────────────────────────────────────────────────────────────────────
select pg_temp.hoy('2026-11-17');
insert into _k244 (k, txt) values
  ('r3a', pg_temp.ap('A', pg_temp.t('credA'), pg_temp.envio(pg_temp.k('E3a'), pg_temp.k('L1'), pg_temp.k('EX'), 'completo', '2026-11-17 08:00-06',
          jsonb_build_array(jsonb_build_array(pg_temp.k('P1'), 8), jsonb_build_array(pg_temp.k('P2'), 50))))::text),
  ('r3b', pg_temp.ap('A', pg_temp.t('credA'), pg_temp.envio(pg_temp.k('E3b'), pg_temp.k('L2'), pg_temp.k('EX'), 'parcial', '2026-11-17 08:05-06',
          jsonb_build_array(jsonb_build_array(pg_temp.k('P1'), 1))))::text),
  ('r3c', pg_temp.ap('A', pg_temp.t('credA'), pg_temp.envio(pg_temp.k('E3c'), pg_temp.k('LC'), pg_temp.k('EX'), 'completo', '2026-11-17 08:10-06',
          '[]'::jsonb))::text);
select pg_temp.como(pg_temp.k('MA'), format('public.inv_conteo_aprobar(%L)', pg_temp.k('E3a')));
select pg_temp.r('15 el martes cuenta para el lunes 16 (calendario); completo al que le falta un producto se guarda PARCIAL',
  pg_temp.t('r3a')::jsonb->>'fecha_conteo' = '2026-11-16' and pg_temp.t('r3c')::jsonb->>'tipo' = 'parcial'
  and (pg_temp.t('r3c')::jsonb->>'faltan')::int = 1,
  pg_temp.t('r3c'));
select pg_temp.r('16 un parcial no se aprueba',
  pg_temp.err(pg_temp.como(pg_temp.k('OW'), format('public.inv_conteo_aprobar(%L)', pg_temp.k('E3b')))) = 'P0001');
select pg_temp.r('17 lugar parcial ⇒ D3 sin total: P1 al 17-nov sigue anclado en D2 = 14 + 24 + 3 = 41; cocina (solo parcial) sin total',
  pg_temp.st(pg_temp.stock('CO', 'barra', '2026-11-17'), 'P1')->>'stock' = '41'
  and pg_temp.stock('CO', 'barra', '2026-11-17')->>'ultima_ancla' = '2026-11-09'
  and pg_temp.st(pg_temp.stock('CO', 'barra', '2026-11-17'), 'P2')->>'stock' = '-100'
  and pg_temp.st(pg_temp.stock('CO', 'cocina', '2026-11-17'), 'P3')->>'sin_total' = 'true'
  and pg_temp.st(pg_temp.stock('CO', 'cocina', '2026-11-17'), 'P3')->'stock' = 'null'::jsonb,
  pg_temp.stock('CO', 'barra', '2026-11-17')::text);

-- FE tardía con fecha anterior al ancla D2; y una compra a confirmar
insert into public.inv_movimientos (location_id, tipo, producto_id, cantidad, costo_unitario, moneda, tipo_cambio, fecha,
                                    proveedor, origen, origen_linea, idem_key, factor_usado, cantidad_original, estado)
values ('p244a', 'compra', pg_temp.k('P1'), 50, 1000, 'CRC', 1, '2026-11-03', '000000244', 'foto', 'foto:t244:8', 'foto:t244:8', 1, 50, 'vigente'),
       ('p244a', 'compra', pg_temp.k('P1'), 1000, 1000, 'CRC', 1, '2026-11-10', '000000244', 'foto', 'foto:t244:9', 'foto:t244:9', 1, 1000, 'a_confirmar');
select pg_temp.r('18 FE tardía con fecha anterior (3-nov) NO cambia el stock posterior (12-nov = 38); sí el del intervalo viejo (7-nov = 74); a confirmar no suma',
  pg_temp.st(pg_temp.stock('CO', 'barra', '2026-11-12'), 'P1')->>'stock' = '38'
  and pg_temp.st(pg_temp.stock('CO', 'barra', '2026-11-07'), 'P1')->>'stock' = '74'
  and pg_temp.st(pg_temp.stock('CO', 'barra', '2026-11-12'), 'P1')->>'compras_a_confirmar' = '1',
  pg_temp.st(pg_temp.stock('CO', 'barra', '2026-11-12'), 'P1')::text);

-- ── 6. Aparato sin sesión: qué recibe ────────────────────────────────────────────────────────────────────────────
insert into _k244 (k, txt) values ('cat', pg_temp.como(null, format('public.inv_aparato_catalogo(%L, ''barra'')', pg_temp.t('credA')))::text);
create function pg_temp.llaves(p jsonb) returns setof text language sql as $f$
  with recursive r(v) as (select p union all
    select c.v from r cross join lateral (
      select e.value from jsonb_each(case when jsonb_typeof(r.v) = 'object' then r.v else '{}' end) e
      union all select a.value from jsonb_array_elements(case when jsonb_typeof(r.v) = 'array' then r.v else '[]' end) a) c(v))
  select distinct k from r, jsonb_object_keys(case when jsonb_typeof(r.v) = 'object' then r.v else '{}' end) k $f$;
select pg_temp.r('19 el aparato recibe SOLO nombre, unidad, orden y banda: ninguna llave de stock, costo, proveedor ni cantidad',
  (select array_agg(x order by x) from pg_temp.llaves(pg_temp.t('cat')::jsonb) x)
    <@ array['abierta', 'aprobado', 'area', 'banda_max', 'banda_min', 'empleados', 'envio', 'fecha_conteo', 'hoy', 'id', 'local',
             'lugares', 'nombre', 'orden', 'productos', 'tipo', 'unidad']
  and pg_temp.t('cat') not like '%000000244%',
  (select string_agg(x, ',' order by x) from pg_temp.llaves(pg_temp.t('cat')::jsonb) x));
select pg_temp.r('20 banda de P1 en el estante: ⅓ y ×3 del último aprobado (8) = 2,667 / 24; nombres: EX y EM, ni los de B (con o sin perfil)',
  (select (x->>'banda_min')::numeric = 2.667 and (x->>'banda_max')::numeric = 24
     from jsonb_array_elements(pg_temp.t('cat')::jsonb->'lugares') l, jsonb_array_elements(l->'productos') x
    where (l->>'id')::uuid = pg_temp.k('L1') and (x->>'id')::uuid = pg_temp.k('P1'))
  and (select count(*) from jsonb_array_elements(pg_temp.t('cat')::jsonb->'empleados') e where (e->>'id')::uuid in (pg_temp.k('EX'), pg_temp.k('EM'))) = 2
  and not exists (select 1 from jsonb_array_elements(pg_temp.t('cat')::jsonb->'empleados') e where (e->>'id')::uuid in (pg_temp.k('EMB'), pg_temp.k('EXB')))
  and exists (select 1 from jsonb_array_elements(pg_temp.t('cat')::jsonb->'empleados') e where e->>'nombre' = 'Equis S.'));
select pg_temp.r('21 «la vez pasada» solo fuera de banda: 10 → nada; 30 → 8 del 16-nov',
  pg_temp.como(null, format('public.inv_aparato_vez_pasada(%L, %L, %L, 10)', pg_temp.t('credA'), pg_temp.k('L1'), pg_temp.k('P1'))) = '{"fuera": false}'
  and pg_temp.como(null, format('public.inv_aparato_vez_pasada(%L, %L, %L, 30)', pg_temp.t('credA'), pg_temp.k('L1'), pg_temp.k('P1')))
      = '{"fuera": true, "fecha": "2026-11-16", "cantidad": 8}'::jsonb);
select pg_temp.r('22 aparato de B: no lee lugares de A, no cuenta cocina; credencial falsa o revocada: nada',
  pg_temp.err(pg_temp.como(null, format('public.inv_aparato_vez_pasada(%L, %L, %L, 30)', pg_temp.t('credB'), pg_temp.k('L1'), pg_temp.k('P1')))) = '42501'
  and pg_temp.err(pg_temp.como(null, format('public.inv_aparato_catalogo(%L, ''cocina'')', pg_temp.t('credB')))) = '42501'
  and pg_temp.err(pg_temp.ap('B', pg_temp.t('credB'), pg_temp.envio(gen_random_uuid(), pg_temp.k('L1'), pg_temp.k('EX'), 'completo', now(), '[]'))) = '42501'
  and pg_temp.err(pg_temp.como(null, format('public.inv_aparato_catalogo(%L, ''barra'')', repeat('f', 64)))) = '42501'
  and pg_temp.como(null, format('public.inv_aparato_catalogo(%L, ''barra'')', pg_temp.t('credB'))) ? 'lugares');
select pg_temp.g('rv', pg_temp.como(pg_temp.k('MB'), format('public.inv_aparato_revocar(%L)', (select id from public.inv_dispositivos where location_id = 'p244b'))));
select pg_temp.r('22b revocado: el aparato de B deja de leer al instante',
  pg_temp.err(pg_temp.j('rv')) = 'ACEPTÓ'
  and pg_temp.err(pg_temp.como(null, format('public.inv_aparato_catalogo(%L, ''barra'')', pg_temp.t('credB')))) = '42501');
select pg_temp.hoy('2026-11-18');
select pg_temp.g('b9', pg_temp.ap('A', pg_temp.t('credA'), pg_temp.envio(pg_temp.k('E10'), pg_temp.k('L2'), pg_temp.k('EX'), 'completo', '2026-11-17 22:00-06',
        jsonb_build_array(jsonb_build_array(pg_temp.k('P1'), 1)))));
select pg_temp.hoy('2026-11-17');
select pg_temp.g('arr', pg_temp.como(pg_temp.k('MB'), format('public.inv_conteo_enviar(''p244b'', %s)', pg_temp.envio(gen_random_uuid(), pg_temp.k('LB'), pg_temp.k('EMB'), 'completo', '2026-11-17 08:00-06',
        jsonb_build_array(jsonb_build_array(pg_temp.k('PB'), 1))))));
select pg_temp.r('23 fechas: el miércoles ya no entra lo del lunes (B9); antes del arranque del área tampoco',
  pg_temp.err(pg_temp.j('b9')) = 'P0001' and pg_temp.err(pg_temp.j('arr')) = 'P0001', pg_temp.j('b9')::text || ' ' || pg_temp.j('arr')::text);

-- ── 7. «Vale el último»: la heladera de D3 completa reemplaza al parcial y, aprobada, ancla D3 ────────────────────
insert into _k244 (k, txt) values
  ('r3d', pg_temp.ap('A', pg_temp.t('credA'), pg_temp.envio(pg_temp.k('E3d'), pg_temp.k('L2'), pg_temp.k('EJB'), 'completo', '2026-11-17 09:00-06',
          jsonb_build_array(jsonb_build_array(pg_temp.k('P1'), 1))))::text);
select pg_temp.como(pg_temp.k('OW'), format('public.inv_conteo_aprobar(%L)', pg_temp.k('E3d')));
select pg_temp.r('24 reemplazo: el parcial queda «reemplazado»; D3 ancla y P1 al 17-nov = 8 + 1 + 3 = 12; P2 = 50',
  (select estado from public.inv_conteo_envios where id = pg_temp.k('E3b')) = 'reemplazado'
  and pg_temp.st(pg_temp.stock('CO', 'barra', '2026-11-17'), 'P1')->>'stock' = '12'
  and pg_temp.st(pg_temp.stock('CO', 'barra', '2026-11-17'), 'P2')->>'stock' = '50'
  and pg_temp.stock('CO', 'barra', '2026-11-17')->>'ultima_ancla' = '2026-11-16',
  pg_temp.t('r3d'));

-- ── 8. Permisos de lectura ────────────────────────────────────────────────────────────────────────────────────────
select pg_temp.r('25 anon no lee ninguna tabla nueva ni llama funciones de sesión',
  (select bool_and(coalesce(pg_temp.err(pg_temp.como(null, format('select count(*) from public.%I', t))) = '42501', false))
     from unnest(array['inv_conteo_areas', 'inv_jefes_area', 'inv_lugares', 'inv_producto_lugar', 'inv_dispositivos',
                       'inv_dispositivo_codigos', 'inv_conteo_envios', 'inv_conteo_lineas', 'inv_aparato_intentos']) t)
  and pg_temp.err(pg_temp.como(null, 'public.inv_stock(''p244a'', ''barra'', null)')) = '42501'
  and pg_temp.err(pg_temp.como(null, 'public.inv_lugares(''p244a'', ''barra'')')) = '42501');
select pg_temp.r('26 stock y conteos: barman no; manager de B no ve A; contador y manager de A sí; huellas de aparatos: nadie',
  pg_temp.err(pg_temp.stock('BA', 'barra', '2026-11-17')) = '42501'
  and pg_temp.err(pg_temp.stock('MB', 'barra', '2026-11-17')) = '42501'
  and pg_temp.stock('MA', 'barra', '2026-11-17') ? 'productos'
  and pg_temp.como(pg_temp.k('BA'), 'select count(*) from public.inv_conteo_envios') = '0'
  and pg_temp.como(pg_temp.k('MB'), 'select count(*) from public.inv_conteo_lineas l join public.inv_conteo_envios e on e.id = l.envio_id where e.location_id = ''p244a''') = '0'
  and (pg_temp.como(pg_temp.k('CO'), 'select count(*) from public.inv_conteo_envios where location_id = ''p244a''')::text)::int >= 8
  and pg_temp.err(pg_temp.como(pg_temp.k('OW'), 'select count(*) from public.inv_dispositivos')) = '42501');
select pg_temp.r('27 jefe de barra lee la configuración de su área; contador la lee; barman sin marca no',
  jsonb_array_length(pg_temp.como(pg_temp.k('JB'), 'public.inv_lugares(''p244a'', ''barra'')')) = 2
  and jsonb_array_length(pg_temp.como(pg_temp.k('CO'), 'public.inv_lugares(''p244a'', ''cocina'')')) = 1
  and pg_temp.err(pg_temp.como(pg_temp.k('BA'), 'public.inv_lugares(''p244a'', ''barra'')')) = '42501'
  and pg_temp.err(pg_temp.como(pg_temp.k('JB'), 'public.inv_lugares(''p244a'', ''cocina'')')) = '42501');

-- ── 8b. Ronda 2: locales estrictos, producto del lugar, empleados por local, vencimiento, tope, revisión ──────────
select pg_temp.g('s1', pg_temp.como(pg_temp.k('M0'), 'public.inv_stock(''santa-teresa'', ''barra'', null)'));
select pg_temp.g('s2', pg_temp.como(pg_temp.k('M0'), 'public.inv_conteo_area_configurar(''santa-teresa'', ''barra'', ''2026-11-01'')'));
select pg_temp.g('s3', pg_temp.como(pg_temp.k('M0'), 'public.inv_aparato_codigo(''santa-teresa'', array[''barra''], ''X'')'));
select pg_temp.g('s4', pg_temp.como(pg_temp.k('B0'), 'public.inv_conteo_catalogo(''santa-teresa'', ''barra'')'));
select pg_temp.g('s5', pg_temp.como(pg_temp.k('M0'), 'public.mis_locales_estricto()'));
select pg_temp.g('s6', pg_temp.como(pg_temp.k('MA'), 'public.mis_locales_estricto()'));
select pg_temp.r('32 sin local = ningún local (D-G28-3): manager sin local no lee stock, no configura área ni saca código; barman sin local no lee catálogo',
  pg_temp.err(pg_temp.j('s1')) = '42501' and pg_temp.err(pg_temp.j('s2')) = '42501' and pg_temp.err(pg_temp.j('s3')) = '42501'
  and pg_temp.err(pg_temp.j('s4')) = '42501' and pg_temp.j('s5') = '[]'::jsonb and pg_temp.j('s6') = '["p244a"]'::jsonb,
  concat_ws(' ', pg_temp.j('s1')::text, pg_temp.j('s2')::text, pg_temp.j('s3')::text, pg_temp.j('s4')::text, pg_temp.j('s5')::text));

select pg_temp.g('f1', pg_temp.ap('A', pg_temp.t('credA'), pg_temp.envio(gen_random_uuid(), pg_temp.k('L1'), pg_temp.k('EX'), 'completo', '2026-11-17 10:00-06',
        jsonb_build_array(jsonb_build_array(pg_temp.k('P1'), 8), jsonb_build_array(pg_temp.k('P2'), 50), jsonb_build_array(pg_temp.k('P3'), 2)))));
select pg_temp.g('f2', pg_temp.ap('A', pg_temp.t('credA'), pg_temp.envio(gen_random_uuid(), pg_temp.k('L2'), pg_temp.k('EX'), 'completo', '2026-11-17 10:05-06',
        jsonb_build_array(jsonb_build_array(pg_temp.k('P1'), 1), jsonb_build_array(pg_temp.k('P2'), 5)))));
select pg_temp.r('33 el envío acepta solo productos activos de ESE lugar: tablet de Barra con un producto de Cocina → rechazo; de Barra fuera del lugar → rechazo; nada cambia',
  pg_temp.err(pg_temp.j('f1')) = '22023' and pg_temp.err(pg_temp.j('f2')) = '22023'
  and (select estado from public.inv_conteo_envios where id = pg_temp.k('E3a')) = 'vigente'
  and (select estado from public.inv_conteo_envios where id = pg_temp.k('E3d')) = 'vigente',
  pg_temp.j('f1')::text || ' ' || pg_temp.j('f2')::text);

select pg_temp.r('34 empleados por local: la 244 cargó santa-teresa al activo sin local; ningún activo quedó sin local',
  (select location_id from public.employees where id = pg_temp.k('ESL')) = 'santa-teresa'
  and not exists (select 1 from public.employees e where e.is_active and e.location_id is null
                   and not exists (select 1 from public.profile_locations pl where pl.profile_id = e.profile_id))
  and (select location_id from public.employees where id = pg_temp.k('EX')) = 'p244a');

update public.inv_dispositivos set ultimo_uso = now() - interval '40 days' where location_id = 'p244a';
select pg_temp.g('v1', pg_temp.como(null, format('public.inv_aparato_catalogo(%L, ''barra'')', pg_temp.t('credA'))));
update public.inv_dispositivos set ultimo_uso = now(), vence_en = now() - interval '1 minute' where location_id = 'p244a';
select pg_temp.g('v2', pg_temp.como(null, format('public.inv_aparato_catalogo(%L, ''barra'')', pg_temp.t('credA'))));
update public.inv_dispositivos set vence_en = now() + interval '180 days' where location_id = 'p244a';
select pg_temp.g('v3', pg_temp.como(null, format('public.inv_aparato_catalogo(%L, ''barra'')', pg_temp.t('credA'))));
select pg_temp.r('35 credencial: 40 días sin uso → no anda; vencida → no anda; al día → anda',
  pg_temp.err(pg_temp.j('v1')) = '42501' and pg_temp.err(pg_temp.j('v2')) = '42501' and pg_temp.j('v3') ? 'lugares');

insert into _k244 (k, txt) values ('codC', pg_temp.como(pg_temp.k('OW'), 'public.inv_aparato_codigo(''p244a'', array[''barra''], ''Tablet ficticia C'')')->>'codigo');
select pg_temp.g('t1', (select jsonb_agg(pg_temp.como(null, format('public.inv_aparato_activar(%L)', 'ZZZZZZ' || g)) order by g) from generate_series(1, 20) g));
select pg_temp.g('t2', pg_temp.como(null, format('public.inv_aparato_activar(%L)', pg_temp.t('codC'))));
select pg_temp.r('36 tope de activación: 20 fallos en 15 minutos frenan hasta el código correcto (no se crea aparato)',
  (select bool_and(x->>'ok' = 'false') from jsonb_array_elements(pg_temp.j('t1')) x)
  and pg_temp.j('t2')->>'ok' = 'false' and pg_temp.j('t2')->>'motivo' like 'demasiados intentos%'
  and (select count(*) from public.inv_dispositivos where nombre = 'Tablet ficticia C') = 0,
  pg_temp.j('t2')::text);

select pg_temp.g('rv1', pg_temp.como(pg_temp.k('MA'), 'public.inv_conteo_revision(''p244a'', ''barra'', ''2026-11-02'')'));
select pg_temp.g('rv2', pg_temp.como(pg_temp.k('BA'), 'public.inv_conteo_revision(''p244a'', ''barra'', ''2026-11-02'')'));
select pg_temp.r('37 revisión (I16 desde el aparato): se ve quién habilitó la tablet y cuándo, y la sesión si contó con sesión; también al aprobar; barman no lee',
  (select (x->'aparato'->>'habilitado_por')::uuid = pg_temp.k('OW') and x->>'origen' = 'aparato' and x->'aparato' ? 'habilitado_en'
     from jsonb_array_elements(pg_temp.j('rv1')) x where (x->>'id')::uuid = pg_temp.k('E1a'))
  and (select (x->'sesion'->>'id')::uuid = pg_temp.k('MA') and x->>'origen' = 'sesion'
     from jsonb_array_elements(pg_temp.j('rv1')) x where (x->>'id')::uuid = pg_temp.k('E1b'))
  and (pg_temp.j('ap3')->'aparato'->>'habilitado_por')::uuid = pg_temp.k('OW')
  and pg_temp.err(pg_temp.j('rv2')) = '42501');

select pg_temp.r('28 ACL: toda función nueva SECURITY DEFINER (menos los dos cálculos puros) con search_path fijo; anon ejecuta solo las 4 del aparato',
  (select bool_and((p.prosecdef or p.proname in ('_inv_conteo_fecha', '_inv_hoy_cr'))
                   and p.proconfig is not distinct from array['search_path=public, pg_temp']
                   and has_function_privilege('anon', p.oid, 'execute') = (p.proname in ('inv_aparato_activar', 'inv_aparato_catalogo', 'inv_aparato_vez_pasada', 'inv_aparato_enviar'))
                   and has_function_privilege('authenticated', p.oid, 'execute') = (p.proname !~ '^_'))
     from pg_proc p where p.pronamespace = 'public'::regnamespace
      and (p.proname ~ '^_?inv_(conteo|lugar|aparato|jefe|stock|banda|anclas|puede_c|hoy_cr)' or p.proname = 'inv_lugares' or p.proname = 'inv_aparatos'))
  and (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace
        and (p.proname ~ '^_?inv_(conteo|lugar|aparato|jefe|stock|banda|anclas|puede_c|hoy_cr)' or p.proname = 'inv_lugares' or p.proname = 'inv_aparatos')) = 29
  and (select bool_and(p.prosecdef and p.proconfig is not distinct from array['search_path=public, pg_temp'] and has_function_privilege('authenticated', p.oid, 'execute')
                       and not has_function_privilege('anon', p.oid, 'execute'))
         from pg_proc p where p.oid in (to_regprocedure('public.mis_locales_estricto()'), to_regprocedure('public.puede_ver_local_estricto(text)'))),
  (select string_agg(p.proname, ',' order by p.proname) from pg_proc p where p.pronamespace = 'public'::regnamespace
      and (p.proname ~ '^_?inv_(conteo|lugar|aparato|jefe|stock|banda|anclas|puede_c|hoy_cr)' or p.proname = 'inv_lugares' or p.proname = 'inv_aparatos')));
select pg_temp.r('29 I5 y ledger: cash_movements igual; inv_movimientos ajeno a la prueba igual (la 244 solo lee el ledger)',
  (select count(*)::text from public.cash_movements) = pg_temp.t('cash0')
  and (select md5(coalesce(string_agg(m.id::text || m.estado || m.cantidad::text, ',' order by m.id), '')) from public.inv_movimientos m
        where m.location_id <> 'p244a') = pg_temp.t('mov0')
  and (select count(*) from public.inv_movimientos where location_id = 'p244a') = 9);

-- ── P2: volumen. santa-teresa (en staging, el catálogo y el ledger con volumen de prod): cada producto inventariable
-- en un lugar de su área (barra / el resto a cocina), dos fechas ancladas (2-nov y 30-nov) con todas las líneas; se miden el stock de
-- las dos áreas y el catálogo del aparato. Tiempo en ms.
do $p2$
declare l uuid; ar text; e uuid; f date;
begin
  if not exists (select 1 from public.locations where id = 'santa-teresa') then return; end if;
  -- staging no tiene el volumen de prod (prod 10-dic: 513 productos, 5 597 movimientos): se siembra ~3× de prod,
  -- ficticio y DENTRO de la transacción descartada (1 040 productos, 16 800 movimientos en 120 días, 1 de cada 10 NC)
  if (select count(*) from public.inv_movimientos where location_id = 'santa-teresa') < 5000 then
    insert into public.inv_productos (location_id, nombre, unidad, area, categoria, cuenta_pl, creado_por, creado_rol)
    select 'santa-teresa', 'P2 ficticio 244 ' || g, 'ud', case when g % 3 = 0 then 'barra' else 'cocina' end, 'alimentos',
           (select x.id from public.pl_cuentas x where x.tipo = 'costo_ventas' and x.activo order by x.orden limit 1), pg_temp.k('OW'), 'owner'
      from generate_series(1, 1040) g;
    insert into public.inv_movimientos (location_id, tipo, producto_id, cantidad, costo_unitario, moneda, tipo_cambio, fecha,
                                        proveedor, origen, origen_linea, idem_key, factor_usado, cantidad_original, estado)
    select 'santa-teresa', case when g % 10 = 0 then 'nc' else 'compra' end, pr.id, case when g % 10 = 0 then -1 else 1 + g % 9 end,
           1000, 'CRC', 1, public._inv_hoy_cr() - (g % 120), '000000244', 'foto', 'foto:p2_244:' || g, 'foto:p2_244:' || g, 1,
           case when g % 10 = 0 then -1 else 1 + g % 9 end, 'vigente'
      from generate_series(1, 16800) g
      join lateral (select id from public.inv_productos where location_id = 'santa-teresa' and nombre = 'P2 ficticio 244 ' || (1 + g % 1040)) pr on true;
  end if;
  insert into public.inv_conteo_areas (location_id, area, arranque, por) values ('santa-teresa', 'barra', '2026-11-01', pg_temp.k('OW')),
    ('santa-teresa', 'cocina', '2026-11-01', pg_temp.k('OW')) on conflict do nothing;
  foreach ar in array array['barra', 'cocina'] loop
    insert into public.inv_lugares (location_id, area, nombre, orden, creado_por, creado_en)
    values ('santa-teresa', ar, 'P2 ficticio ' || ar, 99, pg_temp.k('OW'), '2026-10-01 08:00-06') returning id into l;
    insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, por)
    select 'santa-teresa', l, p.id, row_number() over (order by p.nombre), pg_temp.k('OW') from public.inv_productos p
     where p.location_id = 'santa-teresa' and p.activo and (case when ar = 'barra' then p.area = 'barra' else p.area <> 'barra' end)
       and not exists (select 1 from public.inv_producto_lugar x where x.producto_id = p.id and x.activo);
    foreach f in array array['2026-11-02'::date, '2026-11-30'::date] loop
      insert into public.inv_conteo_envios (id, location_id, area, lugar_id, fecha_conteo, empleado_id, perfil_id, tipo, enviado_en, aprobado_por, aprobado_en)
      values (gen_random_uuid(), 'santa-teresa', ar, l, f, pg_temp.k('EX'), pg_temp.k('MA'), 'completo', f, pg_temp.k('OW'), now()) returning id into e;
      insert into public.inv_conteo_lineas (envio_id, producto_id, cantidad)
      select e, pl.producto_id, 1 + (abs(hashtext(pl.producto_id::text)) % 40) from public.inv_producto_lugar pl where pl.lugar_id = l and pl.activo;
    end loop;
  end loop;
end $p2$;
create function pg_temp.ms(p_k text, p_sql text) returns jsonb language plpgsql as $f$
declare t0 timestamptz := clock_timestamp(); r jsonb;
begin
  r := pg_temp.como(case when p_k is null then null else pg_temp.k(p_k) end, p_sql);
  return jsonb_build_object('n', coalesce(jsonb_array_length(r->'productos'), jsonb_array_length(r->'lugares'->0->'productos'), -1),
                            'err', r->>'error', 'ms', round(extract(epoch from clock_timestamp() - t0) * 1000));
end $f$;
-- estadísticas al día (en prod las mantiene el autovacuum; sin esto, justo después de la siembra masiva, el plan es el peor
-- caso: medido 10-dic en staging, stock de cocina 1 005 ms sin ANALYZE y 29 ms con)
analyze public.inv_movimientos;
analyze public.inv_productos;
analyze public.inv_conteo_envios;
analyze public.inv_conteo_lineas;
analyze public.inv_producto_lugar;
analyze public.inv_lugares;
select pg_temp.hoy(null);
select pg_temp.r('30 P2 (santa-teresa, ledger con volumen): stock de barra y cocina y catálogo, cada uno < 2000 ms y sin error',
  not exists (select 1 from public.locations where id = 'santa-teresa')
  or bool_and((v->>'ms')::numeric < 2000 and v->>'err' is null), jsonb_object_agg(k, v)::text)
  from (select 'stock_barra' k, pg_temp.ms('OW', 'public.inv_stock(''santa-teresa'', ''barra'', null)') v
        union all select 'stock_cocina', pg_temp.ms('OW', 'public.inv_stock(''santa-teresa'', ''cocina'', null)')
        union all select 'catalogo_cocina', pg_temp.ms('OW', 'public.inv_conteo_catalogo(''santa-teresa'', ''cocina'')')
        union all select 'movimientos_st', jsonb_build_object('n', (select count(*) from public.inv_movimientos where location_id = 'santa-teresa'), 'ms', 0)
        union all select 'productos_st', jsonb_build_object('n', (select count(*) from public.inv_productos where location_id = 'santa-teresa' and activo), 'ms', 0)) x;

-- ── 9. Rollback: sin funciones; las tablas con datos de personas se quedan ──────────────────────────────────────────
-- @@244R@@   (aquí va el cuerpo de scripts/sql/244_rollback.sql sin begin/commit)
select pg_temp.r('31 rollback: no queda ninguna función de la 244; las tablas con filas se conservan; employees.location_id se queda',
  not exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace
               and (p.proname ~ '^_?inv_(conteo|lugar|aparato|jefe|stock|banda|anclas|puede_c|hoy_cr)' or p.proname in ('inv_lugares', 'inv_aparatos')))
  and to_regclass('public.inv_conteo_envios') is not null and to_regprocedure('public.mis_locales_estricto()') is null
  and to_regclass('public.inv_aparato_intentos') is null
  and (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'employees' and column_name = 'location_id') = 1);

-- Resultado
-- Resultado (corto: el detalle solo si falla o es la medición P2; así la salida de staging no trae datos de la base)
select json_agg(json_build_object('caso', caso, 'ok', ok, 'detalle', case when ok is not true or caso like '30 %' then detalle end) order by n) from _r244;

do $$
declare
  r record;
  v_esp constant int := 38;
  v_tot int; v_ok int; v_mal int; v_lista text;
begin
  for r in select caso, detalle from _r244 where ok is not true order by n loop
    raise warning '244 FALLA % — %', r.caso, left(coalesce(r.detalle, '(sin detalle)'), 600);
  end loop;
  select count(*), count(*) filter (where ok is true), string_agg(split_part(caso, ' ', 1), ',' order by n) filter (where ok is not true)
    into v_tot, v_ok, v_lista from _r244;
  v_mal := v_tot - v_ok;
  if v_tot <> v_esp then
    raise warning '244 FALLA cantidad: se esperaban % casos y hay % (NO PROBADO)', v_esp, v_tot;
    v_mal := v_mal + greatest(v_esp - v_tot, 1);
    v_lista := concat_ws(',', v_lista, 'cantidad');
  end if;
  raise notice '244 RESUMEN: pasaron % / fallaron % de %', v_ok, v_mal, v_esp;
  if v_mal > 0 then raise exception '244-FALLAN: % · pasaron % / fallaron %', v_lista, v_ok, v_mal; end if;
end $$;
rollback;
