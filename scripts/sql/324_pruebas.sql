-- 324_pruebas · Horarios, PR 1. UNA transacción descartada sobre una base con la 307: aplica la 324, corre los casos y las mutaciones,
-- aplica la vuelta atrás y termina en un error que descarta todo. Nunca prod. Se arma con scripts/sql/324_pruebas.py.
-- Resultado: «324-OK …» o «324-FALLAN …». Todo ficticio: locales p324a y p324b, semanas futuras desde L (lunes dentro de 2 semanas).
begin;
create temp table _antes324 on commit drop as
  select p.oid::regprocedure::text as f, md5(p.prosrc) as h, p.proacl::text as acl from pg_proc p where p.pronamespace = 'public'::regnamespace;
-- @@324@@
create temp table _r324 (n serial, caso text, ok boolean, detalle text) on commit drop;
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r324 (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det) $f$;
create temp table _k324 (k text primary key, id uuid not null default gen_random_uuid()) on commit drop;
create function pg_temp.k(p_k text) returns uuid language plpgsql as $f$
declare v uuid; begin
  select id into v from _k324 where k = p_k;
  if v is null then insert into _k324 (k) values (p_k) returning id into v; end if; return v; end $f$;
create function pg_temp.l(p int default 0) returns date language sql as $f$ select date_trunc('week', public._hor_hoy())::date + 14 + 7 * p $f$;
-- como X (null = anon); un error vuelve como {"error": "<sqlstate>:<mensaje>", "detalle": …}
create function pg_temp.como(p_uid uuid, p_sql text) returns jsonb language plpgsql as $f$
declare r jsonb; v_det text; begin
  if p_uid is null then perform set_config('request.jwt.claims', '{"role":"anon"}', true); set local role anon;
  else perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true); set local role authenticated; end if;
  execute 'select to_jsonb((' || p_sql || '))' into r;
  reset role; perform set_config('request.jwt.claims', '', true); return r;
exception when others then
  get stacked diagnostics v_det = pg_exception_detail;
  reset role; perform set_config('request.jwt.claims', '', true);
  return jsonb_build_object('error', sqlstate || ':' || sqlerrm, 'detalle', v_det);
end $f$;
create function pg_temp.err(p jsonb) returns text language sql as $f$ select left(p->>'error', 5) $f$;

insert into public.locations (id, name) values ('p324a', 'Local Ficticio A'), ('p324b', 'Local Ficticio B');
select pg_temp.k(x) from unnest(array['OW', 'CO', 'MA', 'MB', 'SA', 'CA', 'SB', 'SN', 'IN']) x;
insert into auth.users (id, raw_user_meta_data) select id, json_build_object('full_name', 'Ficticio 324 ' || k)::jsonb from _k324;
update public.profiles p set role = x.rol::public.user_role, is_active = x.activa
  from (values ('OW', 'owner', true), ('CO', 'contador', true), ('MA', 'manager', true), ('MB', 'manager', true), ('SA', 'salonero', true), ('CA', 'cajero', true),
               ('SB', 'salonero', true), ('SN', 'salonero', true), ('IN', 'manager', false)) x(k, rol, activa) where p.id = pg_temp.k(x.k);
delete from public.profile_locations where profile_id in (select id from _k324);
insert into public.profile_locations (profile_id, location_id, principal) values (pg_temp.k('MA'), 'p324a', true), (pg_temp.k('SA'), 'p324a', true), (pg_temp.k('CA'), 'p324a', true),
  (pg_temp.k('MB'), 'p324b', true), (pg_temp.k('SB'), 'p324b', true), (pg_temp.k('IN'), 'p324a', true);   -- SN: sin local
insert into public.employees (id, full_name, role, is_active, location_id) values
  (pg_temp.k('ana'), 'Ana Ficticia', 'salonero', true, 'p324a'), (pg_temp.k('beto'), 'Beto Ficticio', 'salonero', true, 'p324a'),
  (pg_temp.k('caro'), 'Caro Ficticia', 'barman', true, 'p324a'), (pg_temp.k('dani'), 'Dani Ficticio', 'salonero', true, 'p324a'),
  (pg_temp.k('eli'), 'Eli Ficticia', 'salonero', true, 'p324b');

-- atajos
create function pg_temp.armar(p_q text, p_loc text, p_l date, p_modo text, p_rev int default null) returns jsonb language sql as $f$
  select pg_temp.como(pg_temp.k(p_q), format('public.hor_semana_armar(%L, %L, %L, %L, %L)', p_loc, p_l, p_modo, 'alta', p_rev)) $f$;
create function pg_temp.ver(p_q text, p_loc text, p_l date) returns jsonb language sql as $f$ select pg_temp.como(case when p_q is not null then pg_temp.k(p_q) end, format('public.hor_semana(%L, %L)', p_loc, p_l)) $f$;
create function pg_temp.sid(p_loc text, p_l date) returns uuid language sql as $f$ select id from public.hor_semanas where location_id = p_loc and lunes = p_l $f$;
create function pg_temp.puesto(p_loc text, p_n text) returns uuid language sql as $f$ select id from public.hor_puestos where location_id = p_loc and nombre = p_n $f$;
-- un pedido «guardar» de un turno nuevo o existente
create function pg_temp.op(p_t text, p_loc text, p_dia date, p_puesto text, p_e text, p_s text, p_emp text, p_base int default null, p_tipo text default 'normal', p_op text default null, p_tras text default null)
returns jsonb language sql as $f$ select jsonb_build_object('op', pg_temp.k('op:' || coalesce(p_op, gen_random_uuid()::text)), 'tras', case when p_tras is not null then pg_temp.k('op:' || p_tras) end,
  'turno', pg_temp.k(p_t), 'base', p_base, 'accion', 'guardar', 'dia', p_dia, 'puesto_id', pg_temp.puesto(p_loc, p_puesto), 'entrada', p_e, 'salida', p_s, 'tipo', p_tipo, 'plaza', 1,
  'empleado_id', case when p_emp is not null then pg_temp.k(p_emp) end) $f$;
create function pg_temp.edita(p_q text, p_loc text, p_l date, p_ops jsonb, p_motivo text default null) returns jsonb language sql as $f$
  select pg_temp.como(pg_temp.k(p_q), format('public.hor_editar(%L, %L, %L::jsonb, %L)', p_loc, p_l, case when jsonb_typeof(p_ops) = 'array' then p_ops else jsonb_build_array(p_ops) end, p_motivo)) $f$;
create function pg_temp.res(p jsonb, p_i int default 0) returns text language sql as $f$ select concat_ws(':', p->'resultados'->p_i->>'estado', p->'resultados'->p_i->>'por') $f$;
create function pg_temp.publicar(p_q text, p_loc text, p_l date, p_motivo text default null, p_rev int default null) returns jsonb language sql as $f$
  select pg_temp.como(pg_temp.k(p_q), format('public.hor_publicar(%L, %L, %s, %L)', p_loc, p_l,
    coalesce(p_rev, (select revision from public.hor_semanas where location_id = p_loc and lunes = p_l)), p_motivo)) $f$;
create function pg_temp.vacia(p_loc text, p_l date) returns void language sql as $f$   -- deja la semana armada y sin turnos
  insert into public.hor_semanas (location_id, lunes, temporada) values (p_loc, p_l, 'alta') on conflict do nothing;
  delete from public.hor_turnos where semana_id = pg_temp.sid(p_loc, p_l) $f$;
create function pg_temp.t(p_t text) returns public.hor_turnos language sql as $f$ select t from public.hor_turnos t where id = pg_temp.k(p_t) $f$;
create function pg_temp.cuenta(p_loc text, p_l date, p_e text) returns text language sql as $f$ select turnos || '/' || dobles from public._hor_cuentas(pg_temp.sid(p_loc, p_l)) where empleado_id = pg_temp.k(p_e) $f$;

-- ── A · permisos por rol y local ──
select pg_temp.r('A01 salonero, cajero, contador, inactivo, sin local y manager de otro local no arman', bool_and(pg_temp.err(pg_temp.armar(q, 'p324a', pg_temp.l(), 'plantilla')) = '42501')) from unnest(array['SA', 'CA', 'CO', 'IN', 'SN', 'MB']) q;
create temp table _v2 on commit drop as select pg_temp.armar('MA', 'p324a', pg_temp.l(), 'plantilla') v;   -- escribir y mirar, en sentencias distintas
select pg_temp.r('A02 el manager arma desde la plantilla y nacen puestos y tres plantillas en SU local', v->'semana' @> '{"estado": "borrador", "temporada": "alta", "revision": 1}'
  and (select count(*) = 5 from public.hor_puestos where location_id = 'p324a') and (select count(*) = 3 from public.hor_plantillas where location_id = 'p324a')
  and not exists (select 1 from public.hor_puestos where location_id <> 'p324a'), left(v::text, 300)) from _v2;
select pg_temp.r('A03 la dotación del dueño, por día: mañana 2 barra y 2 salón; noche 2 barra, 3 salón, 2 runner, caja y manager',
  (select count(*) = 91 from public.hor_turnos where semana_id = pg_temp.sid('p324a', pg_temp.l())) and
  (select bool_and(x = '{"Barra m": 2, "Barra n": 2, "Caja n": 1, "Manager n": 1, "Runner n": 2, "Salón m": 2, "Salón n": 3}'::jsonb) and count(*) = 7 from
    (select dia, jsonb_object_agg(q, n) x from (select t.dia, p.nombre || case when t.entrada < '15:00' then ' m' else ' n' end q, count(*) n
       from public.hor_turnos t join public.hor_puestos p on p.id = t.puesto_id where t.semana_id = pg_temp.sid('p324a', pg_temp.l()) group by 1, 2) y group by dia) z));
select pg_temp.edita('MA', 'p324a', pg_temp.l(), pg_temp.op('a1', 'p324a', pg_temp.l(), 'Salón', '11:00', '16:00', 'ana'));
select pg_temp.r('A10 la gerencia recibe la dotación por puesto, franja y día (barra de noche: 16–22 + refuerzo = 2)', exists (select 1 from jsonb_array_elements(pg_temp.ver('CO', 'p324a', pg_temp.l())->'dotacion') x
  where x @> jsonb_build_object('puesto_id', pg_temp.puesto('p324a', 'Barra'), 'manana', false, 'dias', '[2, 2, 2, 2, 2, 2, 2]'::jsonb)));
select pg_temp.r('A04 el personal NO lee el borrador: sin semana, sin turnos, sin nombres', bool_and(pg_temp.ver(q, 'p324a', pg_temp.l()) @> '{"semana": null}' and jsonb_array_length(pg_temp.ver(q, 'p324a', pg_temp.l())->'turnos') = 0
  and pg_temp.ver(q, 'p324a', pg_temp.l())::text !~ 'Fictici')) from unnest(array['SA', 'CA']) q;
select pg_temp.r('A05 otro local, sin local, inactivo y anon: 42501', bool_and(pg_temp.err(pg_temp.ver(q, 'p324a', pg_temp.l())) = '42501')) from unnest(array['SB', 'SN', 'IN', 'MB', null]) q;
select pg_temp.r('A06 owner y contador leen el borrador; el contador no escribe', pg_temp.ver('OW', 'p324a', pg_temp.l())->'semana'->>'estado' = 'borrador' and pg_temp.ver('CO', 'p324a', pg_temp.l()) @> '{"acceso": "lee"}'
  and pg_temp.err(pg_temp.edita('CO', 'p324a', pg_temp.l(), pg_temp.op('a9', 'p324a', pg_temp.l(), 'Salón', '11:00', '16:00', 'ana'))) = '42501' and pg_temp.err(pg_temp.publicar('CO', 'p324a', pg_temp.l())) = '42501');
select pg_temp.r('A07 nadie lee ni escribe las tablas directo', bool_and(not has_table_privilege(r, 'public.' || t, p))) from unnest(array['anon', 'authenticated']) r,
  unnest(array['hor_puestos', 'empleado_puestos', 'hor_plantillas', 'hor_plantilla_turnos', 'hor_semanas', 'hor_turnos', 'hor_cambios']) t, unnest(array['select', 'insert', 'update', 'delete']) p;
select pg_temp.r('A08 anon no ejecuta ninguna; authenticated, ninguna interna; todas con RLS', (select count(*) = 10 and bool_and(not has_function_privilege('anon', oid, 'execute') and has_function_privilege('authenticated', oid, 'execute'))
     from pg_proc where pronamespace = 'public'::regnamespace and proname like 'hor\_%')
  and (select bool_and(not has_function_privilege('anon', oid, 'execute') and not has_function_privilege('authenticated', oid, 'execute')) from pg_proc where pronamespace = 'public'::regnamespace and proname like '\_hor\_%')
  and (select bool_and(relrowsecurity) and count(*) = 7 from pg_class where relkind = 'r' and relnamespace = 'public'::regnamespace and (relname like 'hor\_%' or relname = 'empleado_puestos'))
  and not exists (select 1 from pg_policies where tablename like 'hor\_%' or tablename = 'empleado_puestos'));
select pg_temp.r('A09 plantillas, ajustes y curva: el personal y el otro local, 42501', bool_and(pg_temp.err(pg_temp.como(pg_temp.k(q), x)) = '42501')) from unnest(array['SA', 'CA', 'MB', 'SN']) q,
  unnest(array[$$public.hor_ajustes('p324a')$$, $$public.hor_curva('p324a')$$, $$public.hor_preparar('p324a')$$, $$public.hor_puesto_guardar('p324a', null, 'X', 'salon')$$,
               $$public.hor_plantilla_guardar('p324a', 'alta', 1, '[]', 6, 1)$$, format('public.hor_empleado_puestos_guardar(%L, %L, null)', 'p324a', pg_temp.k('ana'))]) x;

-- ── F · lo que frena ──
select pg_temp.vacia('p324a', pg_temp.l(1));
create function pg_temp.f(p_ops jsonb) returns text language sql as $f$ select pg_temp.res(pg_temp.edita('MA', 'p324a', pg_temp.l(1), p_ops)) $f$;
select pg_temp.r('F01 un turno entra', pg_temp.f(pg_temp.op('f1', 'p324a', pg_temp.l(1), 'Salón', '16:00', '22:00', 'ana')) = 'ok');
select pg_temp.r('F02 dos turnos que se pisan: no se guarda', pg_temp.f(pg_temp.op('f2', 'p324a', pg_temp.l(1), 'Barra', '18:00', '23:00', 'ana')) = 'frena:se_pisa' and pg_temp.t('f2') is null);
select pg_temp.r('F03 dos puestos el mismo día que no se pisan (uno termina cuando empieza el otro): sí', pg_temp.f(pg_temp.op('f3', 'p324a', pg_temp.l(1), 'Barra', '11:00', '16:00', 'ana')) = 'ok');
select pg_temp.f(pg_temp.op('f4', 'p324a', pg_temp.l(1) + 1, 'Barra', '18:00', '02:00', 'beto'));
select pg_temp.r('F04 cruza la medianoche: queda en el día en que abre y se pisa con la madrugada siguiente', (pg_temp.t('f4')).dia = pg_temp.l(1) + 1
  and pg_temp.f(pg_temp.op('f5', 'p324a', pg_temp.l(1) + 2, 'Salón', '01:00', '05:00', 'beto')) = 'frena:se_pisa' and pg_temp.f(pg_temp.op('f6', 'p324a', pg_temp.l(1) + 2, 'Salón', '11:00', '16:00', 'beto')) = 'ok');
update public.employees set is_active = false where id = pg_temp.k('dani');
select pg_temp.r('F05 una persona de baja, o de otro local sin habilitar: no se guarda', pg_temp.f(pg_temp.op('f7', 'p324a', pg_temp.l(1), 'Salón', '16:00', '22:00', 'dani')) = 'frena:no_vale'
  and pg_temp.f(pg_temp.op('f7', 'p324a', pg_temp.l(1), 'Salón', '16:00', '22:00', 'eli')) = 'frena:no_vale');
update public.employees set is_active = true where id = pg_temp.k('dani');
select pg_temp.r('F06 día de otra semana, turno de más de 16 h, puesto de otro local o turno de otra semana: no', pg_temp.f(pg_temp.op('f8', 'p324a', pg_temp.l(1) + 7, 'Salón', '16:00', '22:00', 'dani')) = 'frena:datos'
  and pg_temp.f(pg_temp.op('f8', 'p324a', pg_temp.l(1), 'Salón', '11:00', '10:00', 'dani')) = 'frena:datos' and pg_temp.f(pg_temp.op('f8', 'p324b', pg_temp.l(1), 'Salón', '16:00', '22:00', 'dani')) = 'frena:puesto'
  and pg_temp.f(pg_temp.op('a1', 'p324a', pg_temp.l(1), 'Salón', '16:00', '22:00', 'dani', 1)) = 'frena:datos');
select pg_temp.r('F07 un pedido que frena no arrastra a los otros', pg_temp.res(v, 0) = 'frena:se_pisa' and pg_temp.res(v, 1) = 'ok', v->>'resultados') from
  (select pg_temp.edita('MA', 'p324a', pg_temp.l(1), jsonb_build_array(pg_temp.op('f9', 'p324a', pg_temp.l(1), 'Salón', '17:00', '23:00', 'ana'), pg_temp.op('f10', 'p324a', pg_temp.l(1), 'Salón', '17:00', '23:00', 'dani'))) v) q;

-- ── D · dos aparatos y reenvíos ──
select pg_temp.vacia('p324a', pg_temp.l(2));
create function pg_temp.d(p_q text, p_ops jsonb) returns text language sql as $f$ select pg_temp.res(pg_temp.edita(p_q, 'p324a', pg_temp.l(2), p_ops)) $f$;
create function pg_temp.sal(p_emp text, p_base int, p_op text default null, p_tras text default null) returns jsonb language sql as $f$ select pg_temp.op('d1', 'p324a', pg_temp.l(2), 'Salón', '16:00', '22:00', p_emp, p_base, 'normal', p_op, p_tras) $f$;
select pg_temp.d('MA', pg_temp.sal(null, null));
select pg_temp.r('D01 el primero entra; el segundo, que vio la versión vieja, choca y NO pisa', pg_temp.d('OW', pg_temp.sal('ana', 1, 'o1')) = 'ok' and pg_temp.d('MA', pg_temp.sal('beto', 1)) = 'choque' and (pg_temp.t('d1')).empleado_id = pg_temp.k('ana'));
select pg_temp.r('D02 el mismo pedido reenviado: «ya», sin tocar la versión', pg_temp.d('OW', pg_temp.sal('ana', 1, 'o1')) = 'ya' and (pg_temp.t('d1')).version = 2);
select pg_temp.r('D03 se perdió la respuesta y el mismo aparato siguió (tras): entra', pg_temp.d('OW', pg_temp.sal('dani', 1, 'o2', 'o1')) = 'ok' and (pg_temp.t('d1')).empleado_id = pg_temp.k('dani'));
select pg_temp.r('D04 «tras» no sirve si en el medio lo tocó otro', pg_temp.d('MA', pg_temp.sal('beto', 3, 'm1')) = 'ok' and pg_temp.d('OW', pg_temp.sal('ana', 1, 'o3', 'o2')) = 'choque' and (pg_temp.t('d1')).empleado_id = pg_temp.k('beto'));
select pg_temp.r('D05 los dos pusieron a la misma persona: no es choque', pg_temp.d('OW', pg_temp.sal('beto', 1)) = 'ya');
select pg_temp.r('D06 quitar lo que otro cambió: choca; quitar dos veces: ya; guardar lo que otro quitó: choca', pg_temp.d('MA', jsonb_build_object('op', gen_random_uuid(), 'turno', pg_temp.k('d1'), 'base', 1, 'accion', 'quitar')) = 'choque'
  and pg_temp.d('MA', jsonb_build_object('op', gen_random_uuid(), 'turno', pg_temp.k('d1'), 'base', 4, 'accion', 'quitar')) = 'ok'
  and pg_temp.d('MA', jsonb_build_object('op', gen_random_uuid(), 'turno', pg_temp.k('d1'), 'base', 4, 'accion', 'quitar')) = 'ya' and pg_temp.d('OW', pg_temp.sal('ana', 4)) = 'choque');

-- cambia solo la plaza: null = el pedido no la trae (vale 1)
create function pg_temp.plaza(p_plaza int, p_base int, p_op text default null) returns text language sql as $f$
  select pg_temp.d('MA', pg_temp.op('d7', 'p324a', pg_temp.l(2) + 1, 'Salón', '16:00', '22:00', 'ana', p_base, 'normal', p_op) || jsonb_build_object('plaza', p_plaza)) $f$;
create function pg_temp.solo_plaza() returns text language plpgsql as $f$ declare v text; begin
  delete from public.hor_turnos where id = pg_temp.k('d7'); update public.hor_semanas set quitados = '{}' where id = pg_temp.sid('p324a', pg_temp.l(2));
  v := concat_ws(' ', pg_temp.plaza(null, null), pg_temp.plaza(null, 1), pg_temp.plaza(2, 1, 'pz')); v := concat_ws(' ', v, 'p' || (pg_temp.t('d7')).plaza);
  v := concat_ws(' ', v, pg_temp.plaza(2, 1, 'pz'), pg_temp.plaza(2, 2), pg_temp.plaza(3, 1)); return concat_ws(' ', v, 'p' || (pg_temp.t('d7')).plaza, 'v' || (pg_temp.t('d7')).version); end $f$;
create temp table _d7 on commit drop as select pg_temp.solo_plaza() v;
select pg_temp.r('D07 cambiar solo la plaza se guarda; reenviado o ya así: «ya»; con la versión vieja: choca', v = 'ok ya ok p2 ya ya choque p2 v2', v) from _d7;

-- ── C · copiar la semana (la prueba de la fila PR 1) ──
select pg_temp.vacia('p324a', pg_temp.l(3));
select pg_temp.edita('MA', 'p324a', pg_temp.l(3), jsonb_build_array(pg_temp.op('c1', 'p324a', pg_temp.l(3), 'Salón', '11:00', '16:00', 'dani'), pg_temp.op('c2', 'p324a', pg_temp.l(3), 'Salón', '16:00', '22:00', 'ana'),
  pg_temp.op('c4', 'p324a', pg_temp.l(3) + 6, 'Barra', '18:00', '23:00', 'caro', null, 'refuerzo')));
-- un choque viejo, puesto a mano en la tabla (por la app no entra)
insert into public.hor_turnos (id, semana_id, dia, puesto_id, entrada, salida, empleado_id) values (pg_temp.k('c3'), pg_temp.sid('p324a', pg_temp.l(3)), pg_temp.l(3), pg_temp.puesto('p324a', 'Runner'), '18:00', '23:00', pg_temp.k('ana'));
update public.employees set is_active = false where id = pg_temp.k('dani');
create function pg_temp.copia() returns boolean language plpgsql as $f$ declare v jsonb; v_t uuid; begin
  v := pg_temp.armar('MA', 'p324a', pg_temp.l(4), 'copiar');
  select t.id into v_t from public.hor_turnos t where t.semana_id = pg_temp.sid('p324a', pg_temp.l(4)) and t.puesto_id = pg_temp.puesto('p324a', 'Runner');
  return (select count(*) = 4 and count(empleado_id) = 2 from public.hor_turnos where semana_id = pg_temp.sid('p324a', pg_temp.l(4)))
     and v->'vaciados' @> '[{"nombre": "Dani Ficticio", "por": "baja"}, {"nombre": "Ana Ficticia", "por": "se_pisa", "puesto": "Runner"}]' and jsonb_array_length(v->'vaciados') = 2
     and (select count(*) = 1 from public.hor_turnos where semana_id = pg_temp.sid('p324a', pg_temp.l(4)) and dia = pg_temp.l(4) + 6 and tipo = 'refuerzo' and empleado_id = pg_temp.k('caro'))
     and pg_temp.res(pg_temp.edita('MA', 'p324a', pg_temp.l(4), pg_temp.op('c3', 'p324a', pg_temp.l(4), 'Runner', '18:00', '23:00', 'ana', 1) || jsonb_build_object('turno', v_t))) = 'frena:se_pisa'; end $f$;
create temp table _c on commit drop as select pg_temp.copia() ok;
select pg_temp.r('C01 PR 1: la celda de la persona de baja queda vacía y el turno que se pisa no se puede guardar', ok) from _c;
select pg_temp.r('C02 una semana con turnos no se pisa sin decirlo; con la revisión vieja, tampoco', pg_temp.armar('MA', 'p324a', pg_temp.l(4), 'copiar')->>'detalle' = 'ya_hay'
  and pg_temp.armar('MA', 'p324a', pg_temp.l(4), 'plantilla', 99)->>'detalle' = 'cambio');
select pg_temp.r('C03 con la revisión que se vio, se rehace', pg_temp.armar('MA', 'p324a', pg_temp.l(4), 'copiar', (select revision from public.hor_semanas where id = pg_temp.sid('p324a', pg_temp.l(4)))) ? 'vaciados');
select pg_temp.r('C04 si no hay anterior, lo dice', pg_temp.armar('MB', 'p324b', pg_temp.l(4), 'copiar')->>'detalle' = 'sin_anterior' and pg_temp.sid('p324b', pg_temp.l(4)) is null);
select pg_temp.r('C05 lunes que no es lunes o muy lejos: no', pg_temp.err(pg_temp.armar('MA', 'p324a', pg_temp.l() + 1, 'plantilla')) = '22023' and pg_temp.err(pg_temp.armar('MA', 'p324a', pg_temp.l(80), 'plantilla')) = '22023');
select pg_temp.r('C06 de baja con turnos futuros: la gerencia ve la celda vacía y quién era', exists (select 1 from jsonb_array_elements(pg_temp.ver('MA', 'p324a', pg_temp.l(3))->'turnos') x where x->>'era' = 'Dani Ficticio' and x->>'empleado_id' is null));
update public.employees set is_active = true where id = pg_temp.k('dani');

-- ── R · reglas del dueño: avisan y piden motivo ──
select pg_temp.vacia('p324a', pg_temp.l(5));
select pg_temp.edita('MA', 'p324a', pg_temp.l(5), (select jsonb_agg(pg_temp.op('r' || i, 'p324a', pg_temp.l(5) + i, 'Barra', '11:00', '16:00', 'caro')) from generate_series(0, 5) i));
select pg_temp.edita('MA', 'p324a', pg_temp.l(5), (select jsonb_agg(pg_temp.op('rr' || i, 'p324a', pg_temp.l(5) + i, 'Barra', '18:00', '23:00', 'caro', null, 'refuerzo')) from generate_series(0, 5) i));
select pg_temp.r('R01 mañana + refuerzo de barra, seis días: 6 turnos y ningún doble', pg_temp.cuenta('p324a', pg_temp.l(5), 'caro') = '6/0');
select pg_temp.edita('MA', 'p324a', pg_temp.l(5), jsonb_build_array(pg_temp.op('ro', 'p324a', pg_temp.l(5) + 6, 'Salón', '11:00', '16:00', 'caro', null, 'on_call'), pg_temp.op('rp', 'p324a', pg_temp.l(5) + 6, 'Salón', '17:00', '23:00', 'caro', null, 'prueba')));
select pg_temp.r('R02 on call y prueba no cuentan', pg_temp.cuenta('p324a', pg_temp.l(5), 'caro') = '6/0' and public._hor_avisos(pg_temp.sid('p324a', pg_temp.l(5))) = '[]');
select pg_temp.edita('MA', 'p324a', pg_temp.l(5), jsonb_build_array(pg_temp.op('s1', 'p324a', pg_temp.l(5), 'Salón', '11:00', '16:00', 'ana'), pg_temp.op('s2', 'p324a', pg_temp.l(5), 'Salón', '17:00', '23:00', 'ana'),
  pg_temp.op('s3', 'p324a', pg_temp.l(5) + 1, 'Salón', '11:00', '16:00', 'ana'), pg_temp.op('s4', 'p324a', pg_temp.l(5) + 1, 'Barra', '18:00', '23:00', 'ana', null, 'refuerzo')));
select pg_temp.r('R03 refuerzo de barra con mañana de SALÓN sí es doble', pg_temp.cuenta('p324a', pg_temp.l(5), 'ana') = '4/2');
select pg_temp.r('R04 se guarda igual (avisa, no frena), pero publicar pide motivo', v->>'detalle' = 'falta_motivo' and (select estado = 'borrador' from public.hor_semanas where id = pg_temp.sid('p324a', pg_temp.l(5))), v::text) from (select pg_temp.publicar('MA', 'p324a', pg_temp.l(5)) v) q;
create temp table _v5 on commit drop as select pg_temp.publicar('MA', 'p324a', pg_temp.l(5), 'semana pico') v;
select pg_temp.r('R05 con motivo publica, y queda escrito qué se pasó por alto y quién', v->'semana'->>'estado' = 'publicada' and exists (select 1 from public.hor_cambios where semana_id = pg_temp.sid('p324a', pg_temp.l(5)) and accion = 'publicar'
  and motivo = 'semana pico' and por = pg_temp.k('MA') and avisos @> '[{"regla": "dobles", "valor": 2, "max": 1, "nombre": "Ana Ficticia"}]'), left(v::text, 300)) from _v5;

-- ── P · publicar y cambiar después ──
select pg_temp.vacia('p324a', pg_temp.l(6));
select pg_temp.r('P01 sin nadie puesto no se publica', pg_temp.publicar('MA', 'p324a', pg_temp.l(6))->>'detalle' = 'vacia');
select pg_temp.edita('MA', 'p324a', pg_temp.l(6), jsonb_build_array(pg_temp.op('p1', 'p324a', pg_temp.l(6), 'Salón', '11:00', '16:00', 'ana'), pg_temp.op('p2', 'p324a', pg_temp.l(6), 'Salón', '18:00', '00:30', null), pg_temp.op('p3', 'p324a', pg_temp.l(6) + 1, 'Salón', '16:00', '22:00', 'dani')));
select pg_temp.r('P02 lo cambió otro mientras miraba: no publica a ciegas', pg_temp.publicar('MA', 'p324a', pg_temp.l(6), null, 1)->>'detalle' = 'cambio');
update public.employees set is_active = false where id = pg_temp.k('dani');
select pg_temp.r('P03 publica sin avisos, sin motivo; quien está de baja queda sin cubrir', pg_temp.publicar('MA', 'p324a', pg_temp.l(6))->'semana'->>'estado' = 'publicada' and (pg_temp.t('p3')).empleado_id is null and (pg_temp.t('p1')).empleado_id is not null);
update public.employees set is_active = true where id = pg_temp.k('dani');
select pg_temp.r('P04 publicar dos veces no hace dos', pg_temp.publicar('MA', 'p324a', pg_temp.l(6)) @> '{"ya_estaba": true}' and (select count(*) = 1 from public.hor_cambios where semana_id = pg_temp.sid('p324a', pg_temp.l(6))));
create function pg_temp.claves(j jsonb) returns text[] language sql as $f$ select array_agg(distinct k order by k) from (select jsonb_object_keys(j) k union select jsonb_object_keys(j->'semana') union select jsonb_object_keys(x) from jsonb_array_elements((j->'turnos') || (j->'personas') || (j->'puestos')) x) q $f$;
select pg_temp.r('P05 el salonero ve lo publicado de su local, solo lo cubierto, y NADA de topes, avisos, motivos, roles ni quién la armó', jsonb_array_length(v->'turnos') = 1 and v->'personas' @> '[{"nombre": "Ana Ficticia"}]'
  and pg_temp.claves(v) = array['acceso', 'area', 'cambiada_en', 'dia', 'empleado_id', 'entrada', 'estado', 'hoy', 'id', 'local', 'lunes', 'nombre', 'orden', 'personas', 'plaza', 'publicada_en', 'puesto_id', 'puestos', 'salida', 'semana', 'tipo', 'turnos']
  , pg_temp.claves(v)::text) from (select pg_temp.ver('SA', 'p324a', pg_temp.l(6)) v) q;
select pg_temp.r('P06 publicada: otro local sigue sin verla', pg_temp.err(pg_temp.ver('SB', 'p324a', pg_temp.l(6))) = '42501' and pg_temp.err(pg_temp.ver('MB', 'p324a', pg_temp.l(6))) = '42501' and pg_temp.err(pg_temp.ver(null, 'p324a', pg_temp.l(6))) = '42501');
select pg_temp.r('P07 cambiar una publicada sin motivo: no entra nada', pg_temp.edita('MA', 'p324a', pg_temp.l(6), pg_temp.op('p1', 'p324a', pg_temp.l(6), 'Salón', '11:00', '16:00', 'beto', 1), ' a ')->>'detalle' = 'falta_motivo' and (pg_temp.t('p1')).empleado_id = pg_temp.k('ana'));
create temp table _v8 on commit drop as select pg_temp.edita('MA', 'p324a', pg_temp.l(6), pg_temp.op('p1', 'p324a', pg_temp.l(6), 'Salón', '11:00', '16:00', 'beto', 1), 'Ana pidió el día') v;
select pg_temp.r('P08 con motivo: entra, el personal lo ve y queda antes, después, quién y por qué', (select pg_temp.res(v) from _v8) = 'ok'
  and pg_temp.ver('SA', 'p324a', pg_temp.l(6))->'personas' @> '[{"nombre": "Beto Ficticio"}]' and pg_temp.ver('SA', 'p324a', pg_temp.l(6))::text !~ 'pidió'
  and exists (select 1 from public.hor_cambios where turno_id = pg_temp.k('p1') and accion = 'cambiar' and antes->>'empleado' = 'Ana Ficticia' and despues->>'empleado' = 'Beto Ficticio' and motivo = 'Ana pidió el día' and por = pg_temp.k('MA')));
select pg_temp.r('P09 una publicada no se rearma', pg_temp.armar('MA', 'p324a', pg_temp.l(6), 'plantilla', (select revision from public.hor_semanas where id = pg_temp.sid('p324a', pg_temp.l(6))))->>'detalle' = 'publicada');
create function pg_temp.toca_rastro(p text) returns text language plpgsql as $f$ begin execute p; return 'entró'; exception when others then return sqlstate; end $f$;
select pg_temp.r('P10 el rastro no se cambia ni se borra', pg_temp.toca_rastro('update public.hor_cambios set motivo = ''x''') = '42501' and pg_temp.toca_rastro('delete from public.hor_cambios') = '42501');
select pg_temp.r('P11 la semana que se abre sola: el personal, la publicada; quien arma, una sin publicar', (pg_temp.como(pg_temp.k('SA'), $$public.hor_semana('p324a')$$)->>'lunes')::date = date_trunc('week', public._hor_hoy())::date
  and (pg_temp.como(pg_temp.k('MA'), $$public.hor_semana('p324a')$$)->>'lunes')::date in (pg_temp.l(-2), pg_temp.l(-1)));

-- ── Q · ronda 2: el verificador ──
select pg_temp.vacia('p324a', pg_temp.l(10));
select pg_temp.edita('MA', 'p324a', pg_temp.l(10), jsonb_build_array(pg_temp.op('q1', 'p324a', pg_temp.l(10), 'Salón', '11:00', '16:00', 'ana'), pg_temp.op('q2', 'p324a', pg_temp.l(10), 'Salón', '16:00', '22:00', 'dani')));
update public.employees set location_id = 'p324b' where id = pg_temp.k('dani');
select pg_temp.r('Q01 pasó a otro local: la gerencia ya lo ve vacío, con quién era', exists (select 1 from jsonb_array_elements(pg_temp.ver('MA', 'p324a', pg_temp.l(10))->'turnos') x where x->>'era' = 'Dani Ficticio' and x->>'empleado_id' is null));
create function pg_temp.pub_otro() returns boolean language plpgsql as $f$ declare v jsonb; begin
  v := pg_temp.publicar('MA', 'p324a', pg_temp.l(10));
  return v->'vaciados' @> '[{"nombre": "Dani Ficticio", "por": "otro_local", "puesto": "Salón", "entrada": "16:00"}]' and (pg_temp.t('q2')).empleado_id is null and (pg_temp.t('q1')).empleado_id is not null; end $f$;
create temp table _q2 on commit drop as select pg_temp.pub_otro() ok;
select pg_temp.r('Q02 publicar no saca a quien pasó a otro local, y dice cuál quedó vacío', ok) from _q2;
update public.employees set location_id = 'p324a' where id = pg_temp.k('dani');
select pg_temp.edita('MA', 'p324a', pg_temp.l(10), pg_temp.op('q2', 'p324a', pg_temp.l(10), 'Salón', '16:00', '22:00', 'dani', 2), 'vuelve');
update public.employees set is_active = false where id = pg_temp.k('dani');
create function pg_temp.sin_nombre() returns boolean language sql as $f$ select pg_temp.ver('SA', 'p324a', pg_temp.l(10))::text !~ 'Dani' and pg_temp.ver('SA', 'p324a', pg_temp.l(10))::text ~ 'Ana' $f$;
select pg_temp.r('Q03 baja después de publicar: al personal no le llega ni el turno ni el nombre', pg_temp.sin_nombre(), pg_temp.ver('SA', 'p324a', pg_temp.l(10))::text);
update public.employees set is_active = true where id = pg_temp.k('dani');
-- 5: pasar una regla en una publicada queda escrito, con todos los cambios de la tanda adentro
create function pg_temp.septimo() returns boolean language plpgsql as $f$ begin
  perform pg_temp.edita('MA', 'p324a', pg_temp.l(10), (select jsonb_agg(pg_temp.op('q7' || i, 'p324a', pg_temp.l(10) + i, 'Salón', '11:00', '16:00', 'ana') order by i) from generate_series(1, 6) i) || pg_temp.op('q8', 'p324a', pg_temp.l(10), 'Runner', '11:00', '16:00', 'beto'), 'semana pico');
  return (select count(*) = 6 from public.hor_cambios where semana_id = pg_temp.sid('p324a', pg_temp.l(10)) and motivo = 'semana pico' and avisos @> '[{"regla": "turnos", "valor": 7, "max": 6, "nombre": "Ana Ficticia"}]' and jsonb_array_length(avisos) = 1)
     and exists (select 1 from public.hor_cambios where turno_id = pg_temp.k('q8') and avisos is null and antes is null and despues->>'empleado' = 'Beto Ficticio'); end $f$;
create temp table _q4 on commit drop as select pg_temp.septimo() ok;
select pg_temp.r('Q04 el 7.º turno en una publicada guarda qué regla pasó y de quién; a quien no pasa nada, no', ok) from _q4;
-- 6: puesto en desuso
select pg_temp.como(pg_temp.k('MA'), $$public.hor_puesto_guardar('p324a', null, 'Viejo', 'salon')$$), pg_temp.vacia('p324a', pg_temp.l(20));
select pg_temp.edita('MA', 'p324a', pg_temp.l(20), jsonb_build_array(pg_temp.op('q9', 'p324a', pg_temp.l(20), 'Viejo', '11:00', '16:00', 'ana'), pg_temp.op('q10', 'p324a', pg_temp.l(20), 'Salón', '16:00', '22:00', 'beto')));
update public.hor_puestos set activo = false where nombre = 'Viejo';
create function pg_temp.desuso() returns boolean language plpgsql as $f$ declare v jsonb; begin v := pg_temp.armar('MA', 'p324a', pg_temp.l(21), 'copiar');
  return jsonb_array_length(v->'turnos') = 1 and v->'vaciados' = jsonb_build_array(jsonb_build_object('nombre', 'Ana Ficticia', 'por', 'puesto', 'dia', pg_temp.l(21), 'puesto', 'Viejo', 'entrada', '11:00', 'salida', '16:00')); end $f$;
create function pg_temp.desuso_otra() returns boolean language plpgsql as $f$ begin delete from public.hor_turnos where semana_id = pg_temp.sid('p324a', pg_temp.l(21)); delete from public.hor_semanas where id = pg_temp.sid('p324a', pg_temp.l(21)); return pg_temp.desuso(); end $f$;
create temp table _q5 on commit drop as select pg_temp.desuso() ok;
select pg_temp.r('Q05 copiar un turno de un puesto en desuso: no entra y lo dice, con quién estaba', ok) from _q5;
-- 7: el alta reenviada
select pg_temp.vacia('p324a', pg_temp.l(11));
create function pg_temp.reviva() returns boolean language plpgsql as $f$ declare a jsonb := pg_temp.op('qa', 'p324a', pg_temp.l(11), 'Salón', '11:00', '16:00', 'ana', null, 'normal', 'qa1'); begin
  perform pg_temp.edita('MA', 'p324a', pg_temp.l(11), a);
  perform pg_temp.edita('OW', 'p324a', pg_temp.l(11), jsonb_build_object('op', gen_random_uuid(), 'turno', pg_temp.k('qa'), 'base', 1, 'accion', 'quitar'));
  return pg_temp.res(pg_temp.edita('MA', 'p324a', pg_temp.l(11), a)) = 'choque' and pg_temp.t('qa') is null; end $f$;
create temp table _q6 on commit drop as select pg_temp.reviva() ok;
select pg_temp.r('Q06 un alta reenviada no revive el turno que otro quitó: choca', ok) from _q6;
create function pg_temp.reviva_rearmada() returns boolean language plpgsql as $f$ declare a jsonb := pg_temp.op('qb', 'p324a', pg_temp.l(11), 'Salón', '11:00', '16:00', 'ana', null, 'normal', 'qb1'); begin
  perform pg_temp.edita('MA', 'p324a', pg_temp.l(11), a);
  perform pg_temp.armar('OW', 'p324a', pg_temp.l(11), 'plantilla', (select revision from public.hor_semanas where id = pg_temp.sid('p324a', pg_temp.l(11))));
  return pg_temp.res(pg_temp.edita('MA', 'p324a', pg_temp.l(11), a)) = 'choque'; end $f$;
create temp table _q7 on commit drop as select pg_temp.reviva_rearmada() ok;
select pg_temp.r('Q07 ni el que se fue al volver a armar la semana', ok) from _q7;

-- ── M · dos locales ──
select pg_temp.como(pg_temp.k('OW'), $$public.hor_preparar('p324b')$$);
select pg_temp.r('M01 habilitar a alguien de otro local: el owner sí; el manager que no ve ese local, no', pg_temp.err(pg_temp.como(pg_temp.k('MB'), format('public.hor_empleado_puestos_guardar(%L, %L, %L::uuid[])', 'p324b', pg_temp.k('beto'), array[pg_temp.puesto('p324b', 'Salón')]))) = '42501'
  and pg_temp.como(pg_temp.k('OW'), format('public.hor_empleado_puestos_guardar(%L, %L, %L::uuid[])', 'p324b', pg_temp.k('beto'), array[pg_temp.puesto('p324b', 'Salón')])) ? 'personas');
select pg_temp.vacia('p324b', pg_temp.l(7)), pg_temp.vacia('p324a', pg_temp.l(7));
select pg_temp.edita('MA', 'p324a', pg_temp.l(7), pg_temp.op('m1', 'p324a', pg_temp.l(7), 'Salón', '16:00', '22:00', 'beto'));
select pg_temp.r('M02 el choque y el conteo miran los dos locales', pg_temp.res(pg_temp.edita('MB', 'p324b', pg_temp.l(7), pg_temp.op('m2', 'p324b', pg_temp.l(7), 'Salón', '18:00', '23:00', 'beto'))) = 'frena:se_pisa'
  and pg_temp.res(pg_temp.edita('MB', 'p324b', pg_temp.l(7), pg_temp.op('m3', 'p324b', pg_temp.l(7), 'Salón', '11:00', '16:00', 'beto'))) = 'ok' and pg_temp.cuenta('p324b', pg_temp.l(7), 'beto') = '2/1');
select pg_temp.r('M03 el otro local ve cuándo está ocupado, no dónde ni con quién', pg_temp.ver('MB', 'p324b', pg_temp.l(7))->'fuera' @> '[{"otro_local": true, "entrada": "16:00"}]' and pg_temp.ver('MB', 'p324b', pg_temp.l(7))::text !~ 'p324a|Ana Fict');

-- ── T · plantillas y puestos ──
create function pg_temp.plan(p_q text, p_ver int, p_cant jsonb, p_loc text default 'p324a') returns jsonb language sql as $f$ select pg_temp.como(pg_temp.k(p_q), format('public.hor_plantilla_guardar(%L, %L, %L, %L::jsonb, 5, 0)', 'p324a', 'baja', p_ver,
  jsonb_build_array(jsonb_build_object('puesto_id', pg_temp.puesto(p_loc, 'Salón'), 'entrada', '17:00', 'salida', '01:00', 'cantidades', p_cant)))) $f$;
select pg_temp.r('T01 cantidades por día y topes propios de la temporada', pg_temp.plan('MA', 1, '[0, 1, 0, 0, 0, 3, 0]')->'plantillas'->'baja' @> '{"version": 2, "max_turnos": 5, "max_dobles": 0}');
select pg_temp.r('T02 con la versión vieja no pisa; puesto de otro local, o seis días, no', pg_temp.plan('OW', 1, '[1, 1, 1, 1, 1, 1, 1]')->>'detalle' = 'cambio' and pg_temp.err(pg_temp.plan('MA', 2, '[1, 1, 1, 1, 1, 1, 1]', 'p324b')) = '22023' and pg_temp.err(pg_temp.plan('MA', 2, '[1, 1, 1, 1, 1, 1]')) = '23514');
select pg_temp.como(pg_temp.k('MA'), format('public.hor_semana_armar(%L, %L, %L, %L)', 'p324a', pg_temp.l(8), 'plantilla', 'baja'));
select pg_temp.r('T03 arma lo que dice la plantilla, día por día', (select jsonb_object_agg(dia - pg_temp.l(8), n) = '{"1": 1, "5": 3}' from (select dia, count(*) n from public.hor_turnos where semana_id = pg_temp.sid('p324a', pg_temp.l(8)) group by 1) q));
select pg_temp.r('T04 puesto nuevo, renombrar y sacar; el repetido no entra', pg_temp.como(pg_temp.k('MA'), $$public.hor_puesto_guardar('p324a', null, 'Barback', 'barra')$$) ? 'puestos' and pg_temp.err(pg_temp.como(pg_temp.k('MA'), $$public.hor_puesto_guardar('p324a', null, ' barback ', 'barra')$$)) = '23505'
  and pg_temp.err(pg_temp.como(pg_temp.k('MB'), format('public.hor_puesto_guardar(%L, %L, %L, %L)', 'p324b', pg_temp.puesto('p324a', 'Barback'), 'Robado', 'barra'))) = '22023');
select pg_temp.r('T05 sin marcar, vale el rol; marcado, lo marcado', (select x->'puestos' from jsonb_array_elements(pg_temp.como(pg_temp.k('MA'), $$public.hor_ajustes('p324a')$$)->'personas') x where x->>'nombre' = 'Caro Ficticia') @> to_jsonb(pg_temp.puesto('p324a', 'Barra')::text)
  and (select x->'puestos' from jsonb_array_elements(pg_temp.como(pg_temp.k('MA'), format('public.hor_empleado_puestos_guardar(%L, %L, %L::uuid[])', 'p324a', pg_temp.k('caro'), array[pg_temp.puesto('p324a', 'Caja')]))->'personas') x where x->>'nombre' = 'Caro Ficticia') = jsonb_build_array(pg_temp.puesto('p324a', 'Caja')));

-- ── V · curva de venta ──
do $vta$ declare r record; begin   -- 3 facturas ficticias del mismo día (hace 7): 12 h ₡1.000, 19 h ₡6.000 y 00:30 del día siguiente ₡3.000
  for r in select * from (values (12, 1000), (19, 6000), (24, 3000)) x(h, m) loop
    insert into public.pos_ndf_tickets (local, numero_factura, registrado_por, con_servicio, pax_alerta, estado, canal, pax, valor_servido_crc, fecha_registra)
    values ('p324a', 'F324-' || r.h, 'cajero', true, 'ok', 'C', 'salon', 2, r.m, ((public._hor_hoy() - 7)::timestamp + make_interval(hours => r.h, mins => 30)) at time zone 'America/Costa_Rica');
  end loop; end $vta$;
select pg_temp.r('V01 porcentajes del día; lo de después de medianoche, del día en que abrió; sin un solo monto', v->'dias' = jsonb_build_object(extract(isodow from public._hor_hoy())::text, '{"12": 10, "19": 60, "23": 30}'::jsonb) and v::text !~ '000', v::text)
  from (select pg_temp.como(pg_temp.k('MA'), $$public.hor_curva('p324a')$$) v) q;
select pg_temp.r('V02 un local sin PoS: vacía, sin error', pg_temp.como(pg_temp.k('MB'), $$public.hor_curva('p324b')$$) @> '{"dias": {}}');

-- ── Mutaciones: cada chequeo se cumple con la 324 y deja de cumplirse sin esa línea ──
create temp table _m324 (mut text, cae boolean) on commit drop;
create function pg_temp.mutar(p_nombre text, p_fn text, p_de text, p_a text, p_chequeo text) returns void language plpgsql as $f$
declare v_def text; v_antes boolean; v_ok boolean; v_e text; begin
  begin execute 'select (' || p_chequeo || ')' into v_antes; raise exception 'X'; exception when others then if sqlerrm <> 'X' then v_antes := null; end if; end;
  begin
    select pg_get_functiondef(p_fn::regprocedure) into v_def;
    if position(p_de in v_def) = 0 then raise exception 'ancla no encontrada'; end if;
    execute replace(v_def, p_de, p_a);
    execute 'select (' || p_chequeo || ')' into v_ok;
    raise exception '%', case when v_ok then 'MUT:se_cumple' else 'MUT:cae' end;
  exception when others then v_e := sqlerrm; end;
  insert into _m324 values (p_nombre || case when v_antes is not true then ' (el chequeo no se cumple sin mutar)' when v_e like 'MUT:%' then '' else ' (' || left(v_e, 90) || ')' end, coalesce(v_antes and v_e = 'MUT:cae', false));
end $f$;
create function pg_temp.ed() returns text language sql as $f$ select 'public.hor_editar(text,date,jsonb,text)' $f$;
create function pg_temp.ar() returns text language sql as $f$ select 'public.hor_semana_armar(text,date,text,text,integer)' $f$;
create function pg_temp.le() returns text language sql as $f$ select 'public.hor_semana(text,date)' $f$;
create function pg_temp.pu() returns text language sql as $f$ select 'public.hor_publicar(text,date,integer,text)' $f$;
-- la copia otra vez, en limpio, para las mutaciones de copiar
create function pg_temp.copia_otra() returns boolean language plpgsql as $f$ declare v boolean; begin
  update public.employees set is_active = false where id = pg_temp.k('dani');
  delete from public.hor_turnos where semana_id = pg_temp.sid('p324a', pg_temp.l(4)); delete from public.hor_semanas where id = pg_temp.sid('p324a', pg_temp.l(4));
  v := pg_temp.copia(); return v; end $f$;
create function pg_temp.con_rastro() returns boolean language plpgsql as $f$ begin
  if pg_temp.res(pg_temp.edita('MA', 'p324a', pg_temp.l(6), pg_temp.op('p1', 'p324a', pg_temp.l(6), 'Salón', '11:00', '16:00', 'ana', 2), 'otro motivo')) <> 'ok' then return null; end if;
  return exists (select 1 from public.hor_cambios where motivo = 'otro motivo'); end $f$;
select pg_temp.vacia('p324a', pg_temp.l(9));
select pg_temp.edita('MA', 'p324a', pg_temp.l(9), jsonb_build_array(pg_temp.op('x1', 'p324a', pg_temp.l(9), 'Salón', '16:00', '22:00', 'ana'), pg_temp.op('x2', 'p324a', pg_temp.l(9), 'Salón', '11:00', '16:00', 'ana'),
  pg_temp.op('x3', 'p324a', pg_temp.l(9) + 1, 'Salón', '16:00', '22:00', 'ana'), pg_temp.op('x4', 'p324a', pg_temp.l(9) + 1, 'Salón', '11:00', '16:00', 'ana')));
create function pg_temp.x(p_ops jsonb) returns text language sql as $f$ select pg_temp.res(pg_temp.edita('MA', 'p324a', pg_temp.l(9), p_ops)) $f$;
create function pg_temp.pisa() returns boolean language sql as $f$ select pg_temp.x(pg_temp.op('xx', 'p324a', pg_temp.l(9), 'Barra', '18:00', '23:00', 'ana')) = 'frena:se_pisa' $f$;

select pg_temp.mutar('X01 copiar arrastra a quien está de baja', pg_temp.ar(), 'if v_emp is not null and not public._hor_empleado_vale(p_local, v_emp)', 'if false', 'pg_temp.copia_otra()');
select pg_temp.mutar('X02 copiar arrastra los que se pisan', pg_temp.ar(), 'v_emp is not null and public._hor_se_pisa(v_emp, null, r.dia, r.entrada, r.salida)', 'false', 'pg_temp.copia_otra()');
select pg_temp.mutar('X03 se guardan dos turnos pisados', pg_temp.ed(), 'public._hor_se_pisa(n.empleado_id, n.id, n.dia, n.entrada, n.salida)', 'false', 'pg_temp.pisa()');
select pg_temp.mutar('X04 el choque no mira la madrugada siguiente', '_hor_rango(date,time,time)', '''1 day''', '''0''', $$pg_temp.x(pg_temp.op('xa', 'p324a', pg_temp.l(9) + 3, 'Barra', '18:00', '02:00', 'beto')) = 'ok' and pg_temp.x(pg_temp.op('xb', 'p324a', pg_temp.l(9) + 4, 'Salón', '01:00', '05:00', 'beto')) = 'frena:se_pisa'$$);
select pg_temp.mutar('X05 entra una persona inactiva', '_hor_empleado_vale(text,uuid)', 'and e.is_active', '', 'pg_temp.copia_otra()');
select pg_temp.mutar('X06 entra una de otro local', '_hor_empleado_vale(text,uuid)', 'e.location_id = p_local or', 'true or', $$pg_temp.x(pg_temp.op('xe', 'p324a', pg_temp.l(9), 'Salón', '16:00', '22:00', 'eli')) = 'frena:no_vale'$$);
select pg_temp.mutar('X07 el segundo aparato pisa al primero', pg_temp.ed(), $$elsif v_hay and t.version is distinct from (o->>'base')::int$$, $$elsif false and t.version is distinct from (o->>'base')::int$$, $$pg_temp.x(pg_temp.op('x1', 'p324a', pg_temp.l(9), 'Salón', '16:00', '22:00', 'beto', 7)) = 'choque'$$);
select pg_temp.mutar('X08 se quita lo que otro cambió', pg_temp.ed(), $$elsif t.version is distinct from (o->>'base')::int$$, $$elsif false and t.version is distinct from (o->>'base')::int$$, $$pg_temp.x(jsonb_build_object('op', gen_random_uuid(), 'turno', pg_temp.k('x1'), 'base', 7, 'accion', 'quitar')) = 'choque'$$);
select pg_temp.mutar('X09 «tras» vale siempre', pg_temp.ed(), $$t.ultimo_op is distinct from (o->>'tras')::uuid) then v_est := 'choque';
      elsif n.dia$$, $$false) then v_est := 'choque';
      elsif n.dia$$, $$pg_temp.x(pg_temp.op('x1', 'p324a', pg_temp.l(9), 'Salón', '16:00', '22:00', 'beto', 7, 'normal', 'q9', 'q8')) = 'choque'$$);
select pg_temp.mutar('X10 el salonero lee el borrador', pg_temp.le(), $$and (v_todo or estado = 'publicada')$$, '', $$pg_temp.ver('SA', 'p324a', pg_temp.l(9)) @> '{"semana": null}'$$);
select pg_temp.mutar('X11 el personal ve lo de gerencia', pg_temp.le(), 'if not v_todo then', 'if false then', $$not pg_temp.ver('SA', 'p324a', pg_temp.l(6)) ? 'cambios'$$);
select pg_temp.mutar('X12 cualquier local', '_hor_acceso(text)', 'when not public.puede_ver_local_estricto(p_local) then null', 'when false then null', $$pg_temp.err(pg_temp.ver('SB', 'p324a', pg_temp.l(6))) = '42501'$$);
select pg_temp.mutar('X13 el contador escribe', '_hor_acceso(text)', $$r in ('owner', 'manager')$$, $$r in ('owner', 'manager', 'contador')$$, $$pg_temp.err(pg_temp.edita('CO', 'p324a', pg_temp.l(9), pg_temp.op('xc', 'p324a', pg_temp.l(9), 'Salón', '16:00', '22:00', 'beto'))) = '42501'$$);
select pg_temp.mutar('X14 el salonero escribe', '_hor_porton(text,date)', $$is distinct from 'edita'$$, 'is null', $$pg_temp.err(pg_temp.edita('SA', 'p324a', pg_temp.l(9), pg_temp.op('xc', 'p324a', pg_temp.l(9), 'Salón', '16:00', '22:00', 'beto'))) = '42501'$$);
select pg_temp.mutar('X15 el refuerzo con la mañana cuenta dos', '_hor_cuentas(uuid)', $$t.tipo = 'refuerzo' and$$, 'false and', $$pg_temp.cuenta('p324a', pg_temp.l(5), 'caro') = '6/0'$$);
select pg_temp.mutar('X16 el refuerzo no suma con otra área', '_hor_cuentas(uuid)', 'and m.area = t.area', '', $$pg_temp.cuenta('p324a', pg_temp.l(5), 'ana') = '4/2'$$);
select pg_temp.mutar('X17 on call y prueba cuentan', '_hor_cuentas(uuid)', $$and x.tipo in ('normal', 'refuerzo')$$, '', $$pg_temp.cuenta('p324a', pg_temp.l(5), 'caro') = '6/0'$$);
select pg_temp.mutar('X18 publica con avisos sin motivo', pg_temp.pu(), $$if v_av <> '[]'::jsonb and$$, 'if false and', $$pg_temp.publicar('MA', 'p324a', pg_temp.l(9))->>'detalle' = 'falta_motivo'$$);
select pg_temp.mutar('X19 publica lo que no vio', pg_temp.pu(), 's.revision is distinct from p_revision', 'false', $$pg_temp.publicar('MA', 'p324a', pg_temp.l(9), 'motivo', 99)->>'detalle' = 'cambio'$$);
select pg_temp.mutar('X20 cambia una publicada sin motivo', pg_temp.ed(), $$if s.estado = 'publicada' and (v_motivo is null$$, $$if false and (v_motivo is null$$, $$pg_temp.edita('MA', 'p324a', pg_temp.l(6), pg_temp.op('p1', 'p324a', pg_temp.l(6), 'Salón', '11:00', '16:00', 'ana', 2))->>'detalle' = 'falta_motivo'$$);
select pg_temp.mutar('X21 cambia una publicada sin rastro', pg_temp.ed(), $$v_toco := true;
      if s.estado = 'publicada'$$, $$v_toco := true;
      if false$$, 'pg_temp.con_rastro()');
select pg_temp.mutar('X22 rearma una publicada', pg_temp.ar(), $$if s.estado = 'publicada'$$, 'if false', $$pg_temp.armar('MA', 'p324a', pg_temp.l(6), 'plantilla', (select revision from public.hor_semanas where id = pg_temp.sid('p324a', pg_temp.l(6))))->>'detalle' = 'publicada'$$);
select pg_temp.mutar('X23 la curva sale en colones', 'public.hor_curva(text)', 'round(100 * v / nullif(sum(v) over (partition by dow), 0))', 'v', $$pg_temp.como(pg_temp.k('MA'), $q$public.hor_curva('p324a')$q$)::text !~ '000'$$);
select pg_temp.mutar('X24 la curva la ve cualquiera', 'public.hor_curva(text)', $$coalesce(public._hor_acceso(p_local), '') not in ('edita', 'lee')$$, 'false', $$pg_temp.como(pg_temp.k('SA'), $q$public.hor_curva('p324a')$q$)->>'error' ~ 'curva de este local'$$);
select pg_temp.mutar('X25 el conteo no mira el otro local', '_hor_cuentas(uuid)', 'where x.dia between', $$where p.location_id = (select location_id from public.hor_semanas where id = p_semana) and x.dia between$$, $$pg_temp.cuenta('p324b', pg_temp.l(7), 'beto') = '2/1'$$);
select pg_temp.mutar('X26 la plantilla vieja pisa a la nueva', 'public.hor_plantilla_guardar(text,text,integer,jsonb,integer,integer)', 'v is distinct from p_version', 'false', $$pg_temp.plan('OW', 1, '[1, 1, 1, 1, 1, 1, 1]')->>'detalle' = 'cambio'$$);
select pg_temp.mutar('X27 un manager trae gente de un local que no ve', 'public.hor_empleado_puestos_guardar(text,uuid,uuid[])', 'public.puede_ver_local_estricto(e.location_id)', 'true', $$pg_temp.err(pg_temp.como(pg_temp.k('MB'), format('public.hor_empleado_puestos_guardar(%L, %L, %L::uuid[])', 'p324b', pg_temp.k('dani'), array[pg_temp.puesto('p324b', 'Salón')]))) = '42501'$$);
select pg_temp.mutar('X28 se borra el borrador ajeno al rearmar', pg_temp.ar(), 'p_reemplazar_revision <> s.revision', 'false', $$pg_temp.armar('MA', 'p324a', pg_temp.l(9), 'plantilla', 99)->>'detalle' = 'cambio'$$);
create function pg_temp.pub_otra() returns boolean language plpgsql as $f$ begin
  update public.employees set location_id = 'p324b' where id = pg_temp.k('dani');
  update public.hor_semanas set estado = 'borrador', publicada_en = null where id = pg_temp.sid('p324a', pg_temp.l(10));
  delete from public.hor_turnos where semana_id = pg_temp.sid('p324a', pg_temp.l(10)) and id not in (pg_temp.k('q1'), pg_temp.k('q2')); return pg_temp.pub_otro(); end $f$;
create function pg_temp.baja_dani() returns boolean language plpgsql as $f$ begin update public.employees set is_active = false where id = pg_temp.k('dani'); return pg_temp.sin_nombre(); end $f$;
create function pg_temp.septimo_otra() returns boolean language plpgsql as $f$ begin delete from public.hor_turnos where semana_id = pg_temp.sid('p324a', pg_temp.l(10)) and id not in (pg_temp.k('q1'), pg_temp.k('q2'));
  update public.hor_semanas set quitados = '{}'; alter table public.hor_cambios disable trigger hor_cambios_solo_inserta; delete from public.hor_cambios; return pg_temp.septimo(); end $f$;
create function pg_temp.reviva_otra() returns boolean language plpgsql as $f$ begin update public.hor_semanas set quitados = '{}'; delete from public.hor_turnos where id = pg_temp.k('qa'); return pg_temp.reviva(); end $f$;
select pg_temp.mutar('X29 publica a quien pasó a otro local', pg_temp.pu(), 'not public._hor_empleado_vale(p_local, e.id)', 'not e.is_active', 'pg_temp.pub_otra()');
select pg_temp.mutar('X30 el nombre de quien está de baja llega al personal', pg_temp.le(), $$
                                                             and (t.dia < v_hoy or public._hor_empleado_vale(p_local, t.empleado_id))$$, '', 'pg_temp.baja_dani()');
select pg_temp.mutar('X31 el cambio no guarda la regla que pasó', pg_temp.ed(), 'v_av := public._hor_avisos(s.id)', $$v_av := '[]'$$, 'pg_temp.septimo_otra()');
select pg_temp.mutar('X32 le anota la regla a cualquiera', pg_temp.ed(), $$where a->>'empleado_id' = x->'despues'->>'empleado_id'$$, '', 'pg_temp.septimo_otra()');
select pg_temp.mutar('X33 el puesto en desuso se cae callado', pg_temp.ar(), $$if not r.puesto_en_uso then v_por := 'puesto'$$, $$if not r.puesto_en_uso then continue$$, 'pg_temp.desuso_otra()');
select pg_temp.mutar('X34 el alta reenviada revive el turno', pg_temp.ed(), 'and n.id = any (quitados)', 'and false', 'pg_temp.reviva_otra()');
select pg_temp.mutar('X35 un cambio de solo la plaza contesta «ya» y no se guarda', pg_temp.ed(), 't.tipo, t.plaza, t.empleado_id) is not distinct from (n.dia, n.puesto_id, n.entrada, n.salida, n.tipo, n.plaza, n.empleado_id)',
  't.tipo, t.empleado_id) is not distinct from (n.dia, n.puesto_id, n.entrada, n.salida, n.tipo, n.empleado_id)', $$pg_temp.solo_plaza() = 'ok ya ok p2 ya ya choque p2 v2'$$);
insert into _r324 (caso, ok) select 'MUT ' || mut || ' → cae', cae from _m324;

-- ── vuelta atrás ──
create function pg_temp.freno() returns text language plpgsql as $f$ begin
  execute $g$ -- @@324F@@
$g$; return 'siguió'; exception when others then return sqlerrm; end $f$;
create function pg_temp.freno_con(p_deja text) returns text language plpgsql as $f$ declare v text; begin
  begin
    alter table public.hor_cambios disable trigger hor_cambios_solo_inserta;
    delete from public.hor_cambios;
    update public.hor_semanas set estado = 'borrador', publicada_en = null;
    if p_deja <> 'borradores' then delete from public.hor_turnos; delete from public.hor_semanas; end if;
    if p_deja = 'nada' then delete from public.empleado_puestos; delete from public.hor_plantilla_turnos; delete from public.hor_plantillas; delete from public.hor_puestos; end if;
    v := pg_temp.freno(); raise exception 'X';
  exception when others then if sqlerrm <> 'X' then return 'error: ' || sqlerrm; end if; end;
  return v; end $f$;
select pg_temp.r('W01 con cualquier dato la vuelta atrás se para sin tocar nada, y dice qué hay: publicadas, solo borradores, solo plantillas', pg_temp.freno() ~ 'hay datos cargados .*hor_cambios=' and to_regclass('public.hor_semanas') is not null
  and pg_temp.freno_con('borradores') ~ 'hor_semanas=\d+ hor_turnos=\d+' and pg_temp.freno_con('plantillas') ~ 'cargados \(hor_plantillas=\d+ hor_puestos=' and pg_temp.freno_con('nada') = 'siguió',
  concat_ws(' | ', pg_temp.freno(), pg_temp.freno_con('borradores'), pg_temp.freno_con('plantillas'), pg_temp.freno_con('nada')));
set local satori.r324_borrar = 'si';
-- @@324R@@
select pg_temp.r('W02 no queda ninguna tabla ni función, ni distinta (cuerpo y permisos)', not exists (
  (select f, h, acl from _antes324 except select p.oid::regprocedure::text, md5(p.prosrc), p.proacl::text from pg_proc p where p.pronamespace = 'public'::regnamespace)
  union all (select p.oid::regprocedure::text, md5(p.prosrc), p.proacl::text from pg_proc p where p.pronamespace = 'public'::regnamespace except select f, h, acl from _antes324))
  and not exists (select 1 from pg_class where relnamespace = 'public'::regnamespace and (relname like 'hor\_%' or relname like 'empleado\_puestos%')));

do $fin$
declare v_mal text; v_n int; v_m int;
begin
  select count(*), count(*) filter (where caso like 'MUT %'), string_agg(caso || coalesce(' [' || left(detalle, 700) || ']', ''), E'\n') filter (where not ok) into v_n, v_m, v_mal from _r324;
  if v_mal is null then raise exception '324-OK % casos (% mutaciones caen)', v_n, v_m;
  else raise exception E'324-FALLAN de %:\n%', v_n, v_mal; end if;
end $fin$;
rollback;
