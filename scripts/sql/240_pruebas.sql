-- 240_pruebas · club_socio_visitas: sección «Visitas» de la ficha del socio. Postgres local (nunca prod) o staging en UNA
-- transacción descartada. Aplica la 240, corre la batería y el rollback y termina en ROLLBACK.
-- Corre ANTES de aplicar (R15): base local armada con scripts/sql/local_armar_base.sh (sin la 240).
-- Se corre con scripts/sql/240_pruebas.py (--local … --semilla-local; --mutar todas; --armar para staging).
--
-- MARCADORES que llena el runner: «-- @@240@@» → cuerpo de supabase/migrations/240_… sin begin/commit (con --mutar, con
-- el arreglo roto a propósito); «-- @@240R@@» → cuerpo de scripts/sql/240_rollback.sql sin begin/commit.
-- Locales FICTICIOS prueba240a y prueba240b; un owner activo de la base (en local lo crea --semilla-local) y, ficticios,
-- un manager de prueba240a, un manager de prueba240a y prueba240b, un manager INACTIVO de prueba240a, un cajero de
-- prueba240a y un contador. Local prueba240c (de nadie). Socios «Socio Ficticio N». Facturas «F240-N».
-- Ronda 2 (verificador del #492): cursor compuesto (X1), tope de 100 con 101 visitas (X2), manager inactivo (X3),
-- mensaje exacto «Ficha de otro local» (X4, el de club_exigir_local_de) y manager de dos locales (X5).
begin;
-- @@240@@   (aquí va el cuerpo de la 240 sin begin/commit)
create temp table _r240 (n serial, caso text, ok boolean, detalle text) on commit drop;
grant all on _r240 to anon, authenticated;
grant usage on sequence _r240_n_seq to anon, authenticated;

create temp table _c240 on commit drop as
select (select p.id from public.profiles p where p.is_active and p.role::text = 'owner' order by p.id limit 1) as owner_id,
       '00000000-0000-4000-8240-0000000000a1'::uuid as manager_a,
       '00000000-0000-4000-8240-0000000000c1'::uuid as cajero,
       '00000000-0000-4000-8240-0000000000d1'::uuid as contador,
       '00000000-0000-4000-8240-0000000000a2'::uuid as manager_ab,
       '00000000-0000-4000-8240-0000000000a3'::uuid as manager_inactivo,
       '2026-01-10 12:00:00-06'::timestamptz as t0;
grant select on _c240 to anon, authenticated;

insert into public.locations (id, name) values ('prueba240a', 'Local Ficticio A'), ('prueba240b', 'Local Ficticio B'),
  ('prueba240c', 'Local Ficticio C')
on conflict (id) do nothing;
insert into public.club_config (location_id, nombre, club_activo) values
  ('prueba240a', 'Club Ficticio A', true), ('prueba240b', null, true), ('prueba240c', 'Club Ficticio C', true);

insert into auth.users (id, raw_user_meta_data) values
  ((select manager_a from _c240), '{"full_name":"Manager Ficticio A"}'),
  ((select cajero from _c240), '{"full_name":"Cajero Ficticio A"}'),
  ((select contador from _c240), '{"full_name":"Contador Ficticio"}'),
  ((select manager_ab from _c240), '{"full_name":"Manager Ficticio AB"}'),
  ((select manager_inactivo from _c240), '{"full_name":"Manager Ficticio Inactivo"}');
select set_config('request.jwt.claims', json_build_object('sub', (select owner_id from _c240), 'role', 'authenticated')::text, true);
update public.profiles set role = 'manager', is_active = true where id = (select manager_a from _c240);
update public.profiles set role = 'cajero', is_active = true where id = (select cajero from _c240);
update public.profiles set role = 'contador', is_active = true where id = (select contador from _c240);
update public.profiles set role = 'manager', is_active = true where id = (select manager_ab from _c240);
update public.profiles set role = 'manager', is_active = false where id = (select manager_inactivo from _c240);
select set_config('request.jwt.claims', '', true);
insert into public.profile_locations (profile_id, location_id, principal) values
  ((select manager_a from _c240), 'prueba240a', true), ((select cajero from _c240), 'prueba240a', true),
  ((select manager_ab from _c240), 'prueba240a', true), ((select manager_ab from _c240), 'prueba240b', false),
  ((select manager_inactivo from _c240), 'prueba240a', true);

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
  raise;
end $f$;
-- visitas como X; un error vuelve como {"error": "<sqlstate>:<mensaje>"} (el caso que lo mira cae y la batería sigue)
create function pg_temp.vis(p_uid uuid, p_miembro uuid, p_limite int default 20, p_antes timestamptz default null,
                            p_antes_id uuid default null)
returns jsonb language plpgsql as $f$
begin
  return coalesce(pg_temp.como(p_uid, format('array(select to_jsonb(x) from public.club_socio_visitas(%L::uuid, %s, %L::timestamptz, %L::uuid) x)',
                                              p_miembro, coalesce(p_limite::text, 'null'), p_antes, p_antes_id)), '[]'::jsonb);
exception when others then
  return jsonb_build_object('error', sqlstate || ':' || sqlerrm);
end $f$;
create function pg_temp.arr(j jsonb) returns jsonb language sql immutable as $f$
  select case when jsonb_typeof(j) = 'array' then j else '[]'::jsonb end $f$;
-- ids en el orden en que vinieron
create function pg_temp.ids(j jsonb) returns uuid[] language sql immutable as $f$
  select coalesce(array_agg((e->>'id')::uuid order by o), '{}') from jsonb_array_elements(pg_temp.arr(j)) with ordinality x(e, o) $f$;
create function pg_temp.err(j jsonb) returns text language sql immutable as $f$
  select coalesce(case when jsonb_typeof(j) = 'object' then j->>'error' end, 'ACEPTÓ') $f$;

create temp table _m240 (k text primary key, id uuid) on commit drop;
create temp table _v240 (k text primary key, id uuid) on commit drop;
grant select on _m240, _v240 to anon, authenticated;
create function pg_temp.m(p_k text) returns uuid language sql stable as $f$ select id from _m240 where k = p_k $f$;
create function pg_temp.v(p_k text) returns uuid language sql stable as $f$ select id from _v240 where k = p_k $f$;

-- Datos (como dueño de las tablas):
--   S1 socio de alta en A: v1 (A, t0, factura cruzada F240-1), v2 (A, t0+1d, factura elegida sin ticket F240-9),
--      v3 (B, t0+2d, pedido cruzado con F240-3), v4 (A, t0+3d, sin pos_ref)  → orden esperado v4, v3, v2, v1
--   S2 socio de alta en B con una visita en B · S3 socio de A sin visitas
do $$
declare v uuid; t0 timestamptz := (select t0 from _c240);
begin
  insert into public.club_miembros (location_id, tipo, nombre) values ('prueba240a', 'socio', 'Socio Ficticio 1') returning id into v;
  insert into _m240 values ('s1', v);
  insert into public.club_miembros (location_id, tipo, nombre) values ('prueba240b', 'socio', 'Socio Ficticio 2') returning id into v;
  insert into _m240 values ('s2', v);
  insert into public.club_miembros (location_id, tipo, nombre) values ('prueba240a', 'socio', 'Socio Ficticio 3') returning id into v;
  insert into _m240 values ('s3', v);

  insert into public.pos_ndf_tickets (local, numero_factura, fecha_registra, estado, canal, registrado_por, con_servicio, pax_alerta)
  values ('prueba240a', 'F240-1', t0 + interval '30 minutes', 'C', 'salon', 'sistema', true, 'ok');
  -- el pedido 9240 de v3 se cerró en la factura F240-3 (solo el cruce la encuentra: el pos_ref no trae número)
  insert into public.pos_ndf_tickets (local, numero_factura, numero_pedido, fecha_registra, estado, canal, registrado_por, con_servicio, pax_alerta)
  values ('prueba240b', 'F240-3', '9240', t0 + interval '2 days 40 minutes', 'C', 'salon', 'sistema', true, 'ok');

  insert into public.club_visitas_socio (location_id, miembro_id, fecha, registrada_en, client_op_id, pos_ref, estado_beneficio, aplicar)
  values ('prueba240a', pg_temp.m('s1'), (t0 at time zone 'America/Costa_Rica')::date, t0, gen_random_uuid(),
          '{"modo":"factura","numero_factura":"F240-1"}', 'aplica', '{}') returning id into v;
  insert into _v240 values ('v1', v);
  insert into public.club_visitas_socio (location_id, miembro_id, fecha, registrada_en, client_op_id, pos_ref, estado_beneficio, aplicar)
  values ('prueba240a', pg_temp.m('s1'), ((t0 + interval '1 day') at time zone 'America/Costa_Rica')::date, t0 + interval '1 day',
          gen_random_uuid(), '{"modo":"factura","numero_factura":"F240-9"}', 'aplica', '{}') returning id into v;
  insert into _v240 values ('v2', v);
  insert into public.club_visitas_socio (location_id, miembro_id, fecha, registrada_en, client_op_id, pos_ref, estado_beneficio, aplicar)
  values ('prueba240b', pg_temp.m('s1'), ((t0 + interval '2 days') at time zone 'America/Costa_Rica')::date, t0 + interval '2 days',
          gen_random_uuid(), jsonb_build_object('modo', 'pedido', 'pedido', '9240', 'hora', t0 + interval '2 days'), 'aplica', '{}') returning id into v;
  insert into _v240 values ('v3', v);
  insert into public.club_visitas_socio (location_id, miembro_id, fecha, registrada_en, client_op_id, pos_ref, estado_beneficio, aplicar)
  values ('prueba240a', pg_temp.m('s1'), ((t0 + interval '3 days') at time zone 'America/Costa_Rica')::date, t0 + interval '3 days',
          gen_random_uuid(), null, 'sin_promocion', '{}') returning id into v;
  insert into _v240 values ('v4', v);
  insert into public.club_visitas_socio (location_id, miembro_id, fecha, registrada_en, client_op_id, pos_ref, estado_beneficio, aplicar)
  values ('prueba240b', pg_temp.m('s2'), (t0 at time zone 'America/Costa_Rica')::date, t0, gen_random_uuid(), null, 'aplica', '{}') returning id into v;
  insert into _v240 values ('v5', v);

  -- X1: S4 de A con 3 visitas a la MISMA hora · X2: S5 de A con 101 visitas · X5: S6 de A con visitas en A, B y C
  insert into public.club_miembros (location_id, tipo, nombre) values ('prueba240a', 'socio', 'Socio Ficticio 4') returning id into v;
  insert into _m240 values ('s4', v);
  insert into public.club_visitas_socio (location_id, miembro_id, fecha, registrada_en, client_op_id, estado_beneficio, aplicar)
  select 'prueba240a', v, (t0 at time zone 'America/Costa_Rica')::date, t0, gen_random_uuid(), 'aplica', '{}' from generate_series(1, 3);
  insert into public.club_miembros (location_id, tipo, nombre) values ('prueba240a', 'socio', 'Socio Ficticio 5') returning id into v;
  insert into _m240 values ('s5', v);
  insert into public.club_visitas_socio (location_id, miembro_id, fecha, registrada_en, client_op_id, estado_beneficio, aplicar)
  select 'prueba240a', v, ((t0 + g * interval '1 hour') at time zone 'America/Costa_Rica')::date, t0 + g * interval '1 hour',
         gen_random_uuid(), 'aplica', '{}' from generate_series(1, 101) g;
  insert into public.club_miembros (location_id, tipo, nombre) values ('prueba240a', 'socio', 'Socio Ficticio 6') returning id into v;
  insert into _m240 values ('s6', v);
  insert into public.club_visitas_socio (location_id, miembro_id, fecha, registrada_en, client_op_id, estado_beneficio, aplicar)
  select x.loc, v, (t0 at time zone 'America/Costa_Rica')::date, t0 + x.h * interval '1 hour', gen_random_uuid(), 'aplica', '{}'
    from (values ('prueba240a', 1), ('prueba240b', 2), ('prueba240c', 3)) x(loc, h);
end $$;

create temp table _l240 on commit drop as
select pg_temp.vis(c.owner_id, pg_temp.m('s1')) as own_s1,
       pg_temp.vis(c.manager_a, pg_temp.m('s1')) as man_s1,
       pg_temp.vis(c.manager_a, pg_temp.m('s2')) as man_s2,
       pg_temp.vis(c.cajero, pg_temp.m('s1')) as caj_s1,
       pg_temp.vis(c.contador, pg_temp.m('s1')) as con_s1,
       pg_temp.vis(null, pg_temp.m('s1')) as anon_s1,
       pg_temp.vis(c.owner_id, pg_temp.m('s3')) as own_s3,
       pg_temp.vis(c.owner_id, gen_random_uuid()) as own_nadie,
       pg_temp.vis(c.owner_id, pg_temp.m('s1'), 2) as p1
  from _c240 c;

-- 01. owner: todas las visitas del socio (los dos locales), la más nueva arriba
insert into _r240 (caso, ok, detalle)
select '01 owner: 4 visitas de S1, la más nueva arriba (v4, v3, v2, v1)',
       pg_temp.ids(own_s1) = array[pg_temp.v('v4'), pg_temp.v('v3'), pg_temp.v('v2'), pg_temp.v('v1')], own_s1::text
  from _l240;

-- 02. manager del local de la ficha: solo las visitas de sus locales
insert into _r240 (caso, ok, detalle)
select '02 manager de A sobre S1: solo las de A (v4, v2, v1), no la de B',
       pg_temp.ids(man_s1) = array[pg_temp.v('v4'), pg_temp.v('v2'), pg_temp.v('v1')], man_s1::text
  from _l240;

-- 03. manager de otro local: la ficha no es suya; el mensaje EXACTO de club_exigir_local_de (176), el que la app traduce
insert into _r240 (caso, ok, detalle)
select '03 manager de A sobre S2 (ficha de B): 42501 «Ficha de otro local» (texto exacto)',
       coalesce(pg_temp.err(man_s2) = '42501:Ficha de otro local', false), man_s2::text
  from _l240;

-- 04. roles que no abren la ficha
insert into _r240 (caso, ok, detalle)
select '04 cajero y contador: 42501',
       coalesce(pg_temp.err(caj_s1) like '42501:%', false) and coalesce(pg_temp.err(con_s1) like '42501:%', false),
       concat_ws(' | ', caj_s1, con_s1)
  from _l240;

-- 05. anon: sin EXECUTE
insert into _r240 (caso, ok, detalle)
select '05 anon: 42501 (sin permiso de ejecutar)', coalesce(pg_temp.err(anon_s1) like '42501:%', false), anon_s1::text from _l240;

-- 06. paginación: 2 + 2 por el cursor (p_antes, p_antes_id) de la última, sin repetir ni saltar, en orden; solo con
--     p_antes (sin id, estricto <) da lo mismo cuando no hay empates
insert into _r240 (caso, ok, detalle)
select '06 página de 2 y la siguiente con el cursor de la última: v4, v3 | v2, v1 (y solo con p_antes, igual)',
       pg_temp.ids(p1) = array[pg_temp.v('v4'), pg_temp.v('v3')]
       and pg_temp.ids(p2) = array[pg_temp.v('v2'), pg_temp.v('v1')] and pg_temp.ids(p2s) = pg_temp.ids(p2),
       concat_ws(' | ', p1, p2, p2s)
  from (select l.p1,
               pg_temp.vis(c.owner_id, pg_temp.m('s1'), 2, (pg_temp.arr(l.p1)->1->>'registrada_en')::timestamptz,
                           (pg_temp.arr(l.p1)->1->>'id')::uuid) as p2,
               pg_temp.vis(c.owner_id, pg_temp.m('s1'), 2, (pg_temp.arr(l.p1)->1->>'registrada_en')::timestamptz) as p2s
          from _l240 l, _c240 c) x;

-- 07. socio sin visitas: lista vacía (no error)
insert into _r240 (caso, ok, detalle)
select '07 socio sin visitas: []', own_s3 = '[]'::jsonb, own_s3::text from _l240;

-- 08. facturas: cruzadas (como el Ranking; v3 solo por el pedido), elegida sin ticket (la del pos_ref), sin pos_ref (vacía)
insert into _r240 (caso, ok, detalle)
select '08 facturas: v1 [F240-1] · v3 [F240-3] (cruce por pedido) · v2 [F240-9] (pos_ref) · v4 []',
       (select e->'facturas' = '["F240-1"]' from jsonb_array_elements(pg_temp.arr(own_s1)) e where (e->>'id')::uuid = pg_temp.v('v1'))
       and (select e->'facturas' = '["F240-9"]' from jsonb_array_elements(pg_temp.arr(own_s1)) e where (e->>'id')::uuid = pg_temp.v('v2'))
       and (select e->'facturas' = '["F240-3"]' from jsonb_array_elements(pg_temp.arr(own_s1)) e where (e->>'id')::uuid = pg_temp.v('v3'))
       and (select e->'facturas' = '[]' from jsonb_array_elements(pg_temp.arr(own_s1)) e where (e->>'id')::uuid = pg_temp.v('v4')),
       own_s1::text
  from _l240;

-- 09. local: nombre del Club; sin nombre del Club, el del local; fecha = día CR
insert into _r240 (caso, ok, detalle)
select '09 local y fecha: v1 «Club Ficticio A» · v3 «Local Ficticio B» (club_config sin nombre) · fecha día CR',
       (select e->>'local' = 'Club Ficticio A' and e->>'location_id' = 'prueba240a' and e->>'fecha' = '2026-01-10'
          from jsonb_array_elements(pg_temp.arr(own_s1)) e where (e->>'id')::uuid = pg_temp.v('v1'))
       and (select e->>'local' = 'Local Ficticio B' and e->>'location_id' = 'prueba240b'
          from jsonb_array_elements(pg_temp.arr(own_s1)) e where (e->>'id')::uuid = pg_temp.v('v3')),
       own_s1::text
  from _l240;

-- 10. sin montos ni contacto: exactamente estas columnas
insert into _r240 (caso, ok, detalle)
select '10 columnas: id, registrada_en, fecha, location_id, local, facturas (nada más)',
       coalesce((select bool_and((select array_agg(k order by k) from jsonb_object_keys(e) k)
                                 = array['facturas','fecha','id','local','location_id','registrada_en'])
                   from jsonb_array_elements(pg_temp.arr(own_s1)) e), false),
       (pg_temp.arr(own_s1)->0)::text
  from _l240;

-- 11. ficha que no existe
insert into _r240 (caso, ok, detalle)
select '11 ficha que no existe: P0002', coalesce(pg_temp.err(own_nadie) like 'P0002:%', false), own_nadie::text from _l240;

-- 12. tope de página: 0 y 1000 se acotan a 1 y 100
insert into _r240 (caso, ok, detalle)
select '12 p_limite 0 → 1 fila; p_limite 1000 → todas (tope 100)',
       jsonb_array_length(pg_temp.arr(a)) = 1 and jsonb_array_length(pg_temp.arr(b)) = 4, concat_ws(' | ', a, b)
  from (select pg_temp.vis(c.owner_id, pg_temp.m('s1'), 0) a, pg_temp.vis(c.owner_id, pg_temp.m('s1'), 1000) b from _c240 c) x;

-- 15. X1 empate en el corte: 3 visitas a la misma hora, páginas de 1 encadenadas por el cursor → las 3, sin repetir
insert into _r240 (caso, ok, detalle)
select '15 X1 empate: S4 (3 visitas a la misma hora) en 3 páginas de 1 por el cursor → 3 ids distintos = todas; la 4.ª vacía',
       (select count(distinct x) from unnest(pg_temp.ids(a) || pg_temp.ids(b) || pg_temp.ids(d)) x) = 3
       and jsonb_array_length(pg_temp.arr(a)) = 1 and jsonb_array_length(pg_temp.arr(b)) = 1 and jsonb_array_length(pg_temp.arr(d)) = 1
       and pg_temp.ids(a) || pg_temp.ids(b) || pg_temp.ids(d) = pg_temp.ids(todas) and e = '[]'::jsonb,
       concat_ws(' | ', a, b, d, e)
  from (select a, b, d, todas,
               pg_temp.vis(o, pg_temp.m('s4'), 1, (pg_temp.arr(d)->0->>'registrada_en')::timestamptz, (pg_temp.arr(d)->0->>'id')::uuid) e
          from (select a, b, o, todas,
                       pg_temp.vis(o, pg_temp.m('s4'), 1, (pg_temp.arr(b)->0->>'registrada_en')::timestamptz, (pg_temp.arr(b)->0->>'id')::uuid) d
                  from (select a, o, todas,
                               pg_temp.vis(o, pg_temp.m('s4'), 1, (pg_temp.arr(a)->0->>'registrada_en')::timestamptz, (pg_temp.arr(a)->0->>'id')::uuid) b
                          from (select c.owner_id o, pg_temp.vis(c.owner_id, pg_temp.m('s4'), 1) a, pg_temp.vis(c.owner_id, pg_temp.m('s4'), 10) todas
                                  from _c240 c) z0) z1) z2) z3;

-- 16. X2 tope: 101 visitas, p_limite 1000 → exactamente 100; la página siguiente trae la que falta
insert into _r240 (caso, ok, detalle)
select '16 X2 tope: S5 con 101 visitas, p_limite 1000 → 100; la siguiente por el cursor → 1',
       jsonb_array_length(pg_temp.arr(a)) = 100
       and jsonb_array_length(pg_temp.arr(pg_temp.vis(o, pg_temp.m('s5'), 1000, (pg_temp.arr(a)->99->>'registrada_en')::timestamptz,
                                                      (pg_temp.arr(a)->99->>'id')::uuid))) = 1,
       'filas: ' || jsonb_array_length(pg_temp.arr(a)) || coalesce(' · ' || pg_temp.err(a), '')
  from (select c.owner_id o, pg_temp.vis(c.owner_id, pg_temp.m('s5'), 1000) a from _c240 c) x;

-- 17. X3 manager inactivo (get_my_role() null, 069): 42501, aunque la ficha sea de su local
insert into _r240 (caso, ok, detalle)
select '17 X3 manager inactivo de A sobre S1: 42501', coalesce(pg_temp.err(j) like '42501:%', false), j::text
  from (select pg_temp.vis(c.manager_inactivo, pg_temp.m('s1')) j from _c240 c) x;

-- 18. X5 manager de A y B: ve las visitas de los dos locales y ninguna de C
insert into _r240 (caso, ok, detalle)
select '18 X5 manager de A y B sobre S6 (visitas en A, B y C): ve B y A, no C; el owner ve las 3',
       (select array_agg(e->>'location_id' order by o) from jsonb_array_elements(pg_temp.arr(m)) with ordinality x(e, o))
         = array['prueba240b', 'prueba240a']
       and jsonb_array_length(pg_temp.arr(w)) = 3,
       concat_ws(' | ', m, w)
  from (select pg_temp.vis(c.manager_ab, pg_temp.m('s6')) m, pg_temp.vis(c.owner_id, pg_temp.m('s6')) w from _c240 c) x;

-- 13. forma
insert into _r240 (caso, ok, detalle)
select '13 SECURITY DEFINER, STABLE, search_path fijo; EXECUTE solo authenticated; no escribe auditoría',
       p.prosecdef and p.provolatile = 's' and p.proconfig = array['search_path=public, pg_temp']
       and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')
       and not has_function_privilege('public', p.oid, 'execute')
       and position('club_auditar' in p.prosrc) = 0 and position('insert ' in lower(p.prosrc)) = 0,
       null
  from pg_proc p where p.oid = to_regprocedure('public.club_socio_visitas(uuid,int,timestamptz,uuid)');

-- 14. rollback (va al final: después de él no hay función)
-- @@240R@@   (aquí va el cuerpo de scripts/sql/240_rollback.sql sin begin/commit)
insert into _r240 (caso, ok, detalle)
select '14 rollback: sin la función', to_regprocedure('public.club_socio_visitas(uuid,int,timestamptz,uuid)') is null, null;

-- Resultado
select json_agg(json_build_object('caso', caso, 'ok', ok, 'detalle', detalle) order by n) from _r240;

-- ASSERT: cada caso que falla sale como WARNING («240 FALLA <caso> — <detalle>»), después el resumen y, si falla alguno o
-- faltan casos, la transacción ABORTA con «240-FALLAN: <casos> · pasaron X / fallaron Y». Sin «exception when others».
do $$
declare
  r record;
  v_esp constant int := 18;
  v_tot int; v_ok int; v_mal int; v_lista text;
begin
  for r in select caso, detalle from _r240 where ok is not true order by n loop   -- null = falla
    raise warning '240 FALLA % — %', r.caso, coalesce(r.detalle, '(sin detalle)');
  end loop;
  select count(*), count(*) filter (where ok is true), string_agg(split_part(caso, ' ', 1), ',' order by n) filter (where ok is not true)
    into v_tot, v_ok, v_lista from _r240;
  v_mal := v_tot - v_ok;
  if v_tot <> v_esp then
    raise warning '240 FALLA cantidad: se esperaban % casos y hay % (NO PROBADO)', v_esp, v_tot;
    v_mal := v_mal + greatest(v_esp - v_tot, 1);
    v_lista := concat_ws(',', v_lista, 'cantidad');
  end if;
  raise notice '240 RESUMEN: pasaron % / fallaron % de %', v_ok, v_mal, v_esp;
  if v_mal > 0 then raise exception '240-FALLAN: % · pasaron % / fallaron %', v_lista, v_ok, v_mal; end if;
end $$;
rollback;
