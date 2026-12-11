-- 252_mutaciones_staging · Las mutaciones de la 252 en UNA corrida (para el conector de staging). Aplica la 252 (marcador
-- «@@252@@», lo llena scripts/sql/252_pruebas.py --mutaciones), arma datos ficticios y, por cada mutación, corre la prueba SIN
-- la mutación y CON ella, dentro de una subtransacción que se deshace. Muerde = sin mutación da lo esperado y con ella no.
-- Todo termina en error con el resumen («252-MUTACIONES OK …» o «252-MUTACIONES NO MUERDEN: …»): nada queda en la base.
-- La mutación se hace sobre el cuerpo vivo (pg_get_functiondef + replace), y se para si el texto a reemplazar no está.
-- Ficticio: empleados «ZZL252 …», logins 901–908, facturas «Z252-…» del 2031-03-01.
begin;
-- @@252@@

create temp table _u (k text primary key, id uuid);
insert into _u values
  ('OW', (select p.id from public.profiles p where p.is_active and p.role::text = 'owner' order by p.id limit 1)),
  ('MA', '00000000-0000-4000-8252-0000000000a1'), ('CA', '00000000-0000-4000-8252-0000000000ca'),
  ('SA', '00000000-0000-4000-8252-0000000000b1'), ('SB', '00000000-0000-4000-8252-0000000000b2');
create function pg_temp.u(p_k text) returns uuid language sql stable as $f$ select id from _u where k = p_k $f$;
insert into auth.users (id, raw_user_meta_data)
select id, json_build_object('full_name', 'Ficticio ' || k)::jsonb from _u where k <> 'OW';
update public.profiles p set role = x.rol::public.user_role, is_active = true
  from (values ('MA', 'manager'), ('CA', 'cajero'), ('SA', 'salonero'), ('SB', 'salonero')) x(k, rol)
 where p.id = pg_temp.u(x.k);
create temp table _e (k text primary key, id uuid);
with n as (
  insert into public.employees (full_name, role, is_active, profile_id, pos_login)
  values ('ZZL252 UNO', 'salonero', true, pg_temp.u('SA'), '901'), ('ZZL252 DOS', 'salonero', true, null, '902'),
         ('ZZL252 TRES', 'manager', true, pg_temp.u('MA'), '903'), ('ZZL252 CUATRO', 'salonero', true, pg_temp.u('SB'), '904')
  returning id, full_name)
insert into _e select case full_name when 'ZZL252 UNO' then 'E1' when 'ZZL252 DOS' then 'E2' when 'ZZL252 TRES' then 'E3' else 'E4' end, id from n;
create function pg_temp.e(p_k text) returns uuid language sql stable as $f$ select id from _e where k = p_k $f$;
insert into public.pos_ndf_tickets (local, numero_factura, fecha_registra, estado, canal, registrado_por, con_servicio,
                                    pax_alerta, salonero_login, valor_servido_crc, total_crc, pax)
select 'santa-teresa', 'Z252-' || g, timestamptz '2031-03-01 20:00-06' + g * interval '1 minute', 'C', 'salon', 'salonero',
       true, 'ok', case when g <= 3 then '901' else '905' end, 1000, 1130, 2
from generate_series(1, 5) g;
-- E1 tiene 901 (principal) y 905 (adicional, cargado por el owner)
insert into public.employee_pos_logins (employee_id, login, principal) values (pg_temp.e('E1'), '905', false);

-- como(X, sql): el texto de un bloque que corre sql con el JWT de X y el rol authenticated
create function pg_temp.como(p_uid uuid, p_sql text) returns text language sql stable as $f$
  select format('do $x$ begin perform set_config(''request.jwt.claims'', %L, true); set local role authenticated; %s; reset role; end $x$',
                json_build_object('sub', p_uid, 'role', 'authenticated')::text, p_sql) $f$;
-- interno(X, sql): con el JWT de X pero sin cambiar de rol (las funciones internas, como las llaman las de ventas)
create function pg_temp.interno(p_uid uuid, p_sql text) returns text language sql stable as $f$
  select format('do $x$ begin perform set_config(''request.jwt.claims'', %L, true); %s; end $x$',
                json_build_object('sub', p_uid, 'role', 'authenticated')::text, p_sql) $f$;
-- mutar(función, texto, reemplazo): recrea la función viva con el reemplazo; se para si el texto no está
create function pg_temp.mutar(p_fn text, p_a text, p_b text) returns void language plpgsql as $f$
declare d text := pg_get_functiondef(p_fn::regprocedure);
begin
  if position(p_a in d) = 0 then raise exception 'mutación: «%» no está en %', left(p_a, 60), p_fn; end if;
  execute replace(d, p_a, p_b);
end $f$;
-- probar(mutación, prueba): 'pasa' o 'error <sqlstate>', todo dentro de una subtransacción que se deshace
create function pg_temp.probar(p_mut text, p_prueba text) returns text language plpgsql as $f$
declare v text;
begin
  begin
    if p_mut is not null then execute p_mut; end if;
    begin execute p_prueba; v := 'pasa'; exception when others then v := 'error ' || sqlstate; end;
    raise exception 'deshacer' using errcode = 'P0252';
  exception when sqlstate 'P0252' then null;
  end;
  return v;
end $f$;
create function pg_temp.check(p_cond text, p_msg text) returns text language sql immutable as $f$
  select format('do $x$ begin if not (%s) then raise exception %L; end if; end $x$', p_cond, p_msg) $f$;

create temp table _m (mutacion text, caso text, esperado text, sin_mutacion text, con_mutacion text);

-- 1. login repetido: sin el índice único y sin el chequeo de la función, el mismo login queda en dos empleados
insert into _m select 'login_repetido', '02a agregar 905 a E2 (ya es de E1) se rechaza', 'error',
  pg_temp.probar(null, pg_temp.como(pg_temp.u('OW'), format('perform public.employee_pos_login_agregar(%L, ''905'', null)', pg_temp.e('E2')))),
  pg_temp.probar($m$drop index public.employee_pos_logins_login_vigente;
    select pg_temp.mutar('public.employee_pos_login_agregar(uuid,text,text)', 'elsif v_otro is not null then', 'elsif false then');
    select pg_temp.mutar('public.employee_pos_login_agregar(uuid,text,text)', 'where l.login = v_login and l.hasta is null;',
                         'where l.login = v_login and l.hasta is null and l.employee_id = p_employee_id;')$m$,
    pg_temp.como(pg_temp.u('OW'), format('perform public.employee_pos_login_agregar(%L, ''905'', null)', pg_temp.e('E2'))));
insert into _m select 'login_repetido', '02d el índice rechaza 905 vigente dos veces (insert directo)', 'error',
  pg_temp.probar(null, format('insert into public.employee_pos_logins (employee_id, login) values (%L, ''905'')', pg_temp.e('E2'))),
  pg_temp.probar('drop index public.employee_pos_logins_login_vigente',
    format('insert into public.employee_pos_logins (employee_id, login) values (%L, ''905'')', pg_temp.e('E2')));

-- 2. no suma: pos_persona_clave sin el adicional
insert into _m select 'no_suma', '01c con dos logins las ventas suman (901 = 5000)', 'pasa',
  pg_temp.probar(null, pg_temp.check($c$(select sum(b.total) from public.pos_rend_base('santa-teresa', date '2031-03-01', date '2031-03-01') b where b.clave = '901') = 5000$c$, 'no suman')),
  pg_temp.probar($m$select pg_temp.mutar('public.pos_persona_clave(text,date)', 'where a.login = c0.cod0 and not a.principal', 'where false')$m$,
    pg_temp.check($c$(select sum(b.total) from public.pos_rend_base('santa-teresa', date '2031-03-01', date '2031-03-01') b where b.clave = '901') = 5000$c$, 'no suman'));

-- 3. el cajero asigna
insert into _m select 'cajero_asigna', '03 el cajero no puede asignar logins', 'error',
  pg_temp.probar(null, pg_temp.como(pg_temp.u('CA'), format('perform public.employee_pos_login_agregar(%L, ''907'', null)', pg_temp.e('E2')))),
  pg_temp.probar($m$select pg_temp.mutar('public.employee_pos_login_agregar(uuid,text,text)', $q$not in ('owner', 'manager') then
    raise exception 'Solo el owner o un manager asignan$q$, $q$not in ('owner', 'manager', 'cajero') then
    raise exception 'Solo el owner o un manager asignan$q$)$m$,
    pg_temp.como(pg_temp.u('CA'), format('perform public.employee_pos_login_agregar(%L, ''907'', null)', pg_temp.e('E2'))));

-- 4. el manager se asigna logins a sí mismo
insert into _m select 'manager_a_si_mismo', '04b el manager no se asigna un login a sí mismo', 'error',
  pg_temp.probar(null, pg_temp.como(pg_temp.u('MA'), format('perform public.employee_pos_login_agregar(%L, ''908'', null)', pg_temp.e('E3')))),
  pg_temp.probar($m$select pg_temp.mutar('public.employee_pos_login_agregar(uuid,text,text)',
    'if v_rol = ''manager'' and v_emp.profile_id is not distinct from auth.uid() then', 'if false then')$m$,
    pg_temp.como(pg_temp.u('MA'), format('perform public.employee_pos_login_agregar(%L, ''908'', null)', pg_temp.e('E3'))));

-- 5. oráculo de pos_mis_logins: con un solo login, el salonero ve solo el suyo
insert into _m select 'oraculo_mis_logins', 'OR un salonero con un solo login (904) ve solo ese login', 'pasa',
  pg_temp.probar(null, pg_temp.interno(pg_temp.u('SB'), $s$if public.pos_mis_logins() <> array['904'] then raise exception 'otros logins'; end if$s$)),
  pg_temp.probar($m$select pg_temp.mutar('public.pos_mis_logins()', '    join public.employees e on e.id = v.employee_id
    where auth.uid() is not null
      and e.profile_id = auth.uid()', '    join public.employees e on e.id = v.employee_id
    where auth.uid() is not null')$m$,
    pg_temp.interno(pg_temp.u('SB'), $s$if public.pos_mis_logins() <> array['904'] then raise exception 'otros logins'; end if$s$));

-- 6. oráculo de pos_nombres_por_login: un login principal sigue dando el nombre de su empleado
insert into _m select 'oraculo_nombres', 'OR el principal 902 sigue dando el nombre de su empleado', 'pasa',
  pg_temp.probar(null, pg_temp.como(pg_temp.u('OW'), $s$if (select n.nombre from public.pos_nombres_por_login() n where n.pos_login = '902') is distinct from 'ZZL252 DOS' then raise exception 'otro nombre'; end if$s$)),
  pg_temp.probar($m$select pg_temp.mutar('public.pos_nombres_por_login()', 'select v.login, btrim(e.full_name), 1,', 'select v.login, ''X'' || btrim(e.full_name), -1,');
    select pg_temp.mutar('public.pos_nombres_por_login()', '      and not v.principal
', '')$m$,
    pg_temp.como(pg_temp.u('OW'), $s$if (select n.nombre from public.pos_nombres_por_login() n where n.pos_login = '902') is distinct from 'ZZL252 DOS' then raise exception 'otro nombre'; end if$s$));

-- 7. se quita el principal por la función
insert into _m select 'quitar_principal', '08a el principal no se quita por la función', 'error',
  pg_temp.probar(null, pg_temp.como(pg_temp.u('OW'), format('perform public.employee_pos_login_quitar(%L, ''901'', null)', pg_temp.e('E1')))),
  pg_temp.probar($m$select pg_temp.mutar('public.employee_pos_login_quitar(uuid,text,text)', 'if v_fila.principal then', 'if false then')$m$,
    pg_temp.como(pg_temp.u('OW'), format('perform public.employee_pos_login_quitar(%L, ''901'', null)', pg_temp.e('E1'))));

-- 8. un empleado con adicionales queda sin principal
insert into _m select 'sin_principal', '10 un empleado con adicionales no queda sin principal', 'error',
  pg_temp.probar(null, format('update public.employees set pos_login = null where id = %L', pg_temp.e('E1'))),
  pg_temp.probar($m$select pg_temp.mutar('public.employee_pos_logins_sincroniza()', 'if v_nuevo is null and exists', 'if false and exists')$m$,
    format('update public.employees set pos_login = null where id = %L', pg_temp.e('E1')));

do $fin$
declare v_mal text; v_n int; v_res text;
begin
  select string_agg(mutacion || ' / ' || caso || ' [sin: ' || sin_mutacion || ' · con: ' || con_mutacion || ']', ' ; ')
           filter (where not (split_part(sin_mutacion, ' ', 1) = esperado and split_part(con_mutacion, ' ', 1) <> esperado)),
         count(*),
         string_agg(mutacion || ': ' || split_part(sin_mutacion, ' ', 1) || '→' || split_part(con_mutacion, ' ', 1), ' · ')
    into v_mal, v_n, v_res from _m;
  if v_mal is not null then
    raise exception '252-MUTACIONES NO MUERDEN: %', v_mal;
  end if;
  raise exception '252-MUTACIONES OK % de % muerden (%)', v_n, v_n, v_res;
end
$fin$;
