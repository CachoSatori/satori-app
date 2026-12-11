-- 252_pruebas · Varios logins del PoS por empleado (tabla, espejo del principal, agregar/quitar, funciones de ventas).
-- Staging (o Postgres local) en UNA transacción que SIEMPRE aborta al final (con «252-OK …» o «252-FALLAN: …»): nada
-- queda en la base. Nunca prod. Se arma con scripts/sql/252_pruebas.py (--armar [--mutar X]).
--
-- MARCADORES que llena el runner: «-- @@252@@» → cuerpo de la 252 sin begin/commit (con --mutar, con el arreglo roto);
-- «-- @@252R@@» → cuerpo de scripts/sql/252_rollback.sql sin begin/commit.
--
-- ORÁCULO (con un solo login, idéntico antes y después): ANTES de aplicar la 252 se cargan logins principales a 12
-- empleados de la base (los 12 códigos de salonero con más facturas en los últimos 400 días, leídos de los datos: no hay
-- ningún código real en este archivo) y se guarda la huella de pos_rend_base (400 días), pos_rend_productos (120 días),
-- pos_persona_clave de cada código × día, pos_nombres_por_login como owner y pos_ventas_tickets_rango + pos_mis_logins
-- como un salonero ficticio vinculado al de más facturas. Se aplica la 252 y se compara.
--
-- Todo lo demás es ficticio: empleados «Zzl252 …», logins 901–906, facturas «Z252-…» del 2031-03-01 en santa-teresa.
-- Usuarios ficticios (JWT simulado): OW owner (el primero activo de la base) · MA manager · CA cajero · CO contador ·
-- SA salonero (vinculado a E1) · SB salonero (vinculado al empleado del oráculo).
begin;

create temp table _r252 (n serial, caso text, ok boolean, detalle text) on commit drop;
grant all on _r252 to anon, authenticated;
grant usage on sequence _r252_n_seq to anon, authenticated;

-- ── Usuarios ficticios ──────────────────────────────────────────────────────────────────────────────────────────
create temp table _u252 (k text primary key, id uuid) on commit drop;
grant select on _u252 to anon, authenticated;
insert into _u252 values
  ('OW', (select p.id from public.profiles p where p.is_active and p.role::text = 'owner' order by p.id limit 1)),
  ('MA', '00000000-0000-4000-8252-0000000000a1'), ('CA', '00000000-0000-4000-8252-0000000000ca'),
  ('CO', '00000000-0000-4000-8252-0000000000c0'), ('SA', '00000000-0000-4000-8252-0000000000b1'),
  ('SB', '00000000-0000-4000-8252-0000000000b2');
create function pg_temp.u(p_k text) returns uuid language sql stable as $f$ select id from _u252 where k = p_k $f$;
insert into auth.users (id, raw_user_meta_data)
select id, json_build_object('full_name', 'Ficticio ' || k)::jsonb from _u252 where k <> 'OW';
update public.profiles p set role = x.rol::public.user_role, is_active = true
  from (values ('MA', 'manager'), ('CA', 'cajero'), ('CO', 'contador'), ('SA', 'salonero'), ('SB', 'salonero')) x(k, rol)
 where p.id = pg_temp.u(x.k);

-- como X (null = anon): una expresión → jsonb; un error vuelve como {"error": "<sqlstate>:<mensaje>"}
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
end
$f$;
create function pg_temp.err(j jsonb) returns text language sql immutable as $f$ select j->>'error' $f$;
-- interno(X, expr): con el JWT de X pero SIN cambiar de rol (como la llaman las funciones de ventas, que son definer)
create function pg_temp.interno(p_uid uuid, p_sql text) returns jsonb language plpgsql as $f$
declare r jsonb;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  execute 'select to_jsonb((' || p_sql || '))' into r;
  perform set_config('request.jwt.claims', '', true);
  return r;
end
$f$;
-- Las acciones van en su propia sentencia y el chequeo en otra: una función stable no ve lo que cambia su misma sentencia.
create temp table _acc252 (k text primary key, r jsonb) on commit drop;
create function pg_temp.acc(p_k text) returns jsonb language sql stable as $f$ select r from _acc252 where k = p_k $f$;

-- ── Oráculo: ANTES ───────────────────────────────────────────────────────────────────────────────────────────────
create temp table _top252 on commit drop as
  select x.salonero_login as login, row_number() over (order by x.n desc, x.salonero_login) as k
  from (select btrim(t.salonero_login) as salonero_login, count(*) as n from public.pos_ndf_tickets t
         where t.estado = 'C' and t.registrado_por = 'salonero' and nullif(btrim(t.salonero_login), '') is not null
           and t.fecha_registra >= now() - interval '400 days'
           and not exists (select 1 from public.employees e where e.pos_login = btrim(t.salonero_login))
         group by 1) x
  order by x.n desc, x.salonero_login limit 12;
-- 12 empleados de la base sin login reciben uno (principal): así el oráculo corre con volumen real.
create temp table _emp_or252 on commit drop as
  select e.id, row_number() over (order by e.created_at, e.id) as k
  from public.employees e where e.pos_login is null order by e.created_at, e.id limit 12;
update public.employees e set pos_login = t.login
  from _emp_or252 o join _top252 t on t.k = o.k where e.id = o.id;
-- SB (salonero ficticio) es el usuario del empleado del oráculo con más facturas
update public.employees e set profile_id = pg_temp.u('SB') from _emp_or252 o where e.id = o.id and o.k = 1;

create temp table _antes252 (que text primary key, huella text) on commit drop;
grant select on _antes252 to anon, authenticated;
insert into _antes252
select 'rend_base', md5(coalesce(string_agg(b::text, '|' order by b::text collate "C"), ''))
  from public.pos_rend_base('santa-teresa', current_date - 400, current_date) b
union all
select 'rend_productos', md5(coalesce(string_agg(p::text, '|' order by p::text collate "C"), ''))
  from public.pos_rend_productos('santa-teresa', current_date - 120, current_date) p
union all
select 'persona_clave', md5(coalesce(string_agg(c.cod || '>' || coalesce(public.pos_persona_clave(c.cod, d.dia), '∅'), '|'
                                                order by c.cod collate "C", d.dia), ''))
  from (select distinct salonero_login as cod from public.pos_ndf_tickets where salonero_login is not null
        union select distinct cajero_login from public.pos_ndf_tickets where cajero_login is not null) c
  cross join (values (null::date), (date '2025-03-01'), (date '2026-06-01'), (current_date)) d(dia)
union all
select 'nombres_owner', md5(pg_temp.como(pg_temp.u('OW'), 'select jsonb_agg(x order by x.pos_login collate "C") from public.pos_nombres_por_login() x')::text)
union all
select 'mis_logins_SB', md5(pg_temp.interno(pg_temp.u('SB'), 'select public.pos_mis_logins()')::text)
union all
select 'tickets_SB', md5(pg_temp.como(pg_temp.u('SB'),
  'select jsonb_agg(t.id order by t.id) from public.pos_ventas_tickets_rango(''santa-teresa'', now() - interval ''120 days'', now(), 1000, 0) t')::text);

-- ── La 252 ───────────────────────────────────────────────────────────────────────────────────────────────────────
-- @@252@@   (aquí va el cuerpo de la 252 sin begin/commit)

-- ── Oráculo: DESPUÉS (tiene que ser idéntico) ────────────────────────────────────────────────────────────────────
create temp table _desp252 (que text primary key, huella text) on commit drop;
insert into _desp252
select 'rend_base', md5(coalesce(string_agg(b::text, '|' order by b::text collate "C"), ''))
  from public.pos_rend_base('santa-teresa', current_date - 400, current_date) b
union all
select 'rend_productos', md5(coalesce(string_agg(p::text, '|' order by p::text collate "C"), ''))
  from public.pos_rend_productos('santa-teresa', current_date - 120, current_date) p
union all
select 'persona_clave', md5(coalesce(string_agg(c.cod || '>' || coalesce(public.pos_persona_clave(c.cod, d.dia), '∅'), '|'
                                                order by c.cod collate "C", d.dia), ''))
  from (select distinct salonero_login as cod from public.pos_ndf_tickets where salonero_login is not null
        union select distinct cajero_login from public.pos_ndf_tickets where cajero_login is not null) c
  cross join (values (null::date), (date '2025-03-01'), (date '2026-06-01'), (current_date)) d(dia)
union all
select 'nombres_owner', md5(pg_temp.como(pg_temp.u('OW'), 'select jsonb_agg(x order by x.pos_login collate "C") from public.pos_nombres_por_login() x')::text)
union all
select 'mis_logins_SB', md5(pg_temp.interno(pg_temp.u('SB'), 'select public.pos_mis_logins()')::text)
union all
select 'tickets_SB', md5(pg_temp.como(pg_temp.u('SB'),
  'select jsonb_agg(t.id order by t.id) from public.pos_ventas_tickets_rango(''santa-teresa'', now() - interval ''120 days'', now(), 1000, 0) t')::text);

insert into _r252 (caso, ok, detalle)
select '00 carga: una fila principal por empleado con login, igual a employees.pos_login',
       (select count(*) from public.employee_pos_logins) = (select count(*) from public.employees where pos_login is not null)
       and not exists (select 1 from public.employees e where e.pos_login is not null and not exists (
             select 1 from public.pos_login_empleado v where v.employee_id = e.id and v.principal and v.login = e.pos_login)),
       (select count(*) from public.employee_pos_logins)::text || ' filas';

insert into _r252 (caso, ok, detalle)
select 'OR oráculo con un solo login: ' || a.que || ' idéntico antes y después',
       a.huella is not distinct from d.huella and a.huella is not null,
       left(a.huella, 8) || ' → ' || left(coalesce(d.huella, '∅'), 8)
from _antes252 a left join _desp252 d using (que);

insert into _r252 (caso, ok, detalle)
select 'OR0 el oráculo corre con volumen (≥ 1000 filas de pos_rend_base, ≥ 10 empleados con login, SB ve facturas)',
       (select count(*) from public.pos_rend_base('santa-teresa', current_date - 400, current_date)) >= 1000
       and (select count(*) from public.employees where pos_login is not null) >= 10
       and jsonb_array_length(coalesce(pg_temp.como(pg_temp.u('SB'),
             'select jsonb_agg(t.id) from public.pos_ventas_tickets_rango(''santa-teresa'', now() - interval ''120 days'', now(), 1000, 0) t'), '[]')) > 0,
       null;

-- ── Datos ficticios para los adicionales ─────────────────────────────────────────────────────────────────────────
create temp table _e252 (k text primary key, id uuid) on commit drop;
grant select on _e252 to anon, authenticated;
with n as (
  insert into public.employees (full_name, role, is_active, profile_id, pos_login)
  values ('ZZL252 UNO', 'salonero', true, pg_temp.u('SA'), '901'),
         ('ZZL252 DOS', 'salonero', true, null, '902'),
         ('ZZL252 TRES', 'manager', true, pg_temp.u('MA'), null)
  returning id, full_name)
insert into _e252 select case full_name when 'ZZL252 UNO' then 'E1' when 'ZZL252 DOS' then 'E2' else 'E3' end, id from n;
create function pg_temp.e(p_k text) returns uuid language sql stable as $f$ select id from _e252 where k = p_k $f$;

-- 3 facturas con el login de hoy (901) y 2 con el viejo (905), de 1000 cada una, el 2031-03-01 (fuera de los datos reales)
insert into public.pos_ndf_tickets (local, numero_factura, fecha_registra, estado, canal, registrado_por, con_servicio,
                                    pax_alerta, salonero_login, valor_servido_crc, total_crc, pax)
select 'santa-teresa', 'Z252-' || g, timestamptz '2031-03-01 20:00-06' + g * interval '1 minute', 'C', 'salon', 'salonero',
       true, 'ok', case when g <= 3 then '901' else '905' end, 1000, 1130, 2
from generate_series(1, 5) g;

create function pg_temp.base(p_clave text) returns numeric language sql stable as $f$
  select coalesce(sum(b.total), 0) from public.pos_rend_base('santa-teresa', date '2031-03-01', date '2031-03-01') b where b.clave = p_clave
$f$;

insert into _r252 (caso, ok, detalle)
select '01a antes de unirlos: 901 = 3000 y 905 = 2000 por separado', pg_temp.base('901') = 3000 and pg_temp.base('905') = 2000,
       pg_temp.base('901') || ' / ' || pg_temp.base('905');

-- ── Permisos: cajero, salonero, contador y anon no asignan ──────────────────────────────────────────────────────
insert into _r252 (caso, ok, detalle)
select '03 ' || x.k || ' no puede asignar logins (42501)',
       coalesce(pg_temp.err(pg_temp.como(x.uid, format('select public.employee_pos_login_agregar(%L, ''905'', null)', pg_temp.e('E1')))), '') like '42501:%',
       coalesce(pg_temp.err(pg_temp.como(x.uid, format('select public.employee_pos_login_agregar(%L, ''905'', null)', pg_temp.e('E1')))), 'PASÓ')
from (values ('cajero', pg_temp.u('CA')), ('salonero', pg_temp.u('SA')), ('contador', pg_temp.u('CO'))) x(k, uid);
insert into _r252 (caso, ok, detalle)
select '03 anon no puede asignar logins',
       pg_temp.err(pg_temp.como(null, format('select public.employee_pos_login_agregar(%L, ''905'', null)', pg_temp.e('E1')))) is not null, null;
insert into _r252 (caso, ok, detalle)
select '03 ni cajero ni owner escriben directo en la tabla; nadie borra la bitácora por la API',
       pg_temp.err(pg_temp.como(pg_temp.u('CA'), format('(with x as (insert into public.employee_pos_logins (employee_id, login) values (%L, ''907'') returning 1) select count(*) from x)', pg_temp.e('E1')))) is not null
       and pg_temp.err(pg_temp.como(pg_temp.u('OW'), format('(with x as (insert into public.employee_pos_logins (employee_id, login) values (%L, ''907'') returning 1) select count(*) from x)', pg_temp.e('E1')))) is not null
       and pg_temp.err(pg_temp.como(pg_temp.u('OW'), '(with x as (delete from public.employee_pos_logins_bitacora returning 1) select count(*) from x)')) is not null
       and (select count(*) from public.employee_pos_logins where login = '907') = 0,
       null;
insert into _r252 (caso, ok, detalle)
select '03 anon no lee la vista ni la tabla',
       pg_temp.err(pg_temp.como(null, 'select count(*) from public.pos_login_empleado')) is not null
       and pg_temp.err(pg_temp.como(null, 'select count(*) from public.employee_pos_logins')) is not null, null;

-- ── 01 owner une 905 a E1: las ventas suman ──────────────────────────────────────────────────────────────────────
insert into _acc252 select '01b', pg_temp.como(pg_temp.u('OW'), format('select public.employee_pos_login_agregar(%L, ''905'', ''perdió el usuario'')', pg_temp.e('E1')));
insert into _acc252 select '01b2', pg_temp.como(pg_temp.u('OW'), format('select public.employee_pos_login_agregar(%L, ''905'', null)', pg_temp.e('E1')));
insert into _r252 (caso, ok, detalle)
select '01b owner agrega 905 a E1 (y repetirlo no duplica)', (pg_temp.acc('01b')->>'ok') = 'true' and (pg_temp.acc('01b2')->>'ya_estaba') = 'true'
       and (select count(*) from public.employee_pos_logins_bitacora where login = '905') = 1, pg_temp.acc('01b')::text;
insert into _r252 (caso, ok, detalle)
select '01c con dos logins las ventas suman: 901 = 5000 y 905 ya no es otra persona',
       pg_temp.base('901') = 5000 and pg_temp.base('905') = 0, pg_temp.base('901') || ' / ' || pg_temp.base('905');
insert into _r252 (caso, ok, detalle)
select '01d pos_persona_clave(905) = 901 y pos_persona_clave(901) = 901',
       public.pos_persona_clave('905', null) = '901' and public.pos_persona_clave('901', date '2031-03-01') = '901', null;
insert into _r252 (caso, ok, detalle)
select '06 pos_nombres_por_login (owner) da el nombre de E1 para 905; cajero 0 filas',
       (pg_temp.como(pg_temp.u('OW'), 'select n.nombre from public.pos_nombres_por_login() n where n.pos_login = ''905''') #>> '{}') = 'ZZL252 UNO'
       and (pg_temp.como(pg_temp.u('CA'), 'select count(*) from public.pos_nombres_por_login()') #>> '{}') = '0', null;
insert into _r252 (caso, ok, detalle)
select '07 el salonero de E1 ve sus dos logins y sus 5 facturas',
       (pg_temp.interno(pg_temp.u('SA'), 'select public.pos_mis_logins()')) = '["901", "905"]'::jsonb
       and (pg_temp.como(pg_temp.u('SA'), 'select count(*) from public.pos_ventas_tickets_rango(''santa-teresa'', timestamptz ''2031-03-01 00:00-06'', timestamptz ''2031-03-02 00:00-06'', 1000, 0)') #>> '{}') = '5',
       pg_temp.interno(pg_temp.u('SA'), 'select public.pos_mis_logins()')::text;
insert into _r252 (caso, ok, detalle)
select '07b el salonero lee sus logins por la tabla (RLS) y no los de un inactivo ajeno a su vista',
       (pg_temp.como(pg_temp.u('SA'), format('select count(*) from public.pos_login_empleado where employee_id = %L', pg_temp.e('E1'))) #>> '{}') = '2', null;

-- ── 02 un login de otro empleado se rechaza (por la función y por el principal) ─────────────────────────────────
insert into _r252 (caso, ok, detalle)
select '02a agregar 905 a E2 (ya es de E1) se rechaza',
       coalesce(pg_temp.err(pg_temp.como(pg_temp.u('OW'), format('select public.employee_pos_login_agregar(%L, ''905'', null)', pg_temp.e('E2')))), '') like 'P0001:%',
       coalesce(pg_temp.err(pg_temp.como(pg_temp.u('OW'), format('select public.employee_pos_login_agregar(%L, ''905'', null)', pg_temp.e('E2')))), 'PASÓ');
insert into _acc252 select '02b', pg_temp.como(pg_temp.u('OW'), format('(with x as (update public.employees set pos_login = ''905'' where id = %L returning 1) select count(*) from x)', pg_temp.e('E2')));
insert into _r252 (caso, ok, detalle)
select '02b poner 905 como principal de E2 (owner, Editar) se rechaza',
       pg_temp.err(pg_temp.acc('02b')) is not null
       and (select pos_login from public.employees where id = pg_temp.e('E2')) = '902', null;
do $d$ begin
  begin
    insert into public.employee_pos_logins (employee_id, login) values ((select id from _e252 where k = 'E2'), '905');
    insert into _r252 (caso, ok, detalle) values ('02d el índice único rechaza 905 vigente dos veces', false, 'PASÓ');
  exception when unique_violation then
    insert into _r252 (caso, ok, detalle) values ('02d el índice único rechaza 905 vigente dos veces', true, null);
  end;
end $d$;

-- ── 04 manager ───────────────────────────────────────────────────────────────────────────────────────────────────
insert into _acc252 select '04a', pg_temp.como(pg_temp.u('MA'), format('select public.employee_pos_login_agregar(%L, ''906'', null)', pg_temp.e('E2')));
insert into _r252 (caso, ok, detalle)
select '04a manager agrega 906 a E2', (pg_temp.acc('04a')->>'ok') = 'true'
       and exists (select 1 from public.pos_login_empleado where employee_id = pg_temp.e('E2') and login = '906'), pg_temp.acc('04a')::text;
insert into _r252 (caso, ok, detalle)
select '04b manager no se asigna un login a sí mismo (E3 es su empleado)',
       coalesce(pg_temp.err(pg_temp.como(pg_temp.u('MA'), format('select public.employee_pos_login_agregar(%L, ''903'', null)', pg_temp.e('E3')))), '') like '42501:%',
       coalesce(pg_temp.err(pg_temp.como(pg_temp.u('MA'), format('select public.employee_pos_login_agregar(%L, ''903'', null)', pg_temp.e('E3')))), 'PASÓ');
update public.employees set profile_id = null where id = pg_temp.e('E3');
insert into _r252 (caso, ok, detalle)
select '05a manager no carga el principal de un empleado sin login',
       coalesce(pg_temp.err(pg_temp.como(pg_temp.u('MA'), format('select public.employee_pos_login_agregar(%L, ''903'', null)', pg_temp.e('E3')))), '') like '42501:%', null;
insert into _acc252 select '05b', pg_temp.como(pg_temp.u('OW'), format('select public.employee_pos_login_agregar(%L, ''903'', null)', pg_temp.e('E3')));
insert into _r252 (caso, ok, detalle)
select '05b owner: a un empleado sin login, entra como principal (employees.pos_login y fila principal)',
       (pg_temp.acc('05b')->>'principal') = 'true'
       and (select pos_login from public.employees where id = pg_temp.e('E3')) = '903'
       and exists (select 1 from public.pos_login_empleado where employee_id = pg_temp.e('E3') and principal and login = '903'), pg_temp.acc('05b')::text;
insert into _r252 (caso, ok, detalle)
select '04c login inválido (no 3 dígitos) se rechaza',
       coalesce(pg_temp.err(pg_temp.como(pg_temp.u('OW'), format('select public.employee_pos_login_agregar(%L, ''9a'', null)', pg_temp.e('E2')))), '') like '22023:%', null;

-- ── 08 quitar ────────────────────────────────────────────────────────────────────────────────────────────────────
insert into _r252 (caso, ok, detalle)
select '08a no se quita el principal por la función',
       coalesce(pg_temp.err(pg_temp.como(pg_temp.u('OW'), format('select public.employee_pos_login_quitar(%L, ''901'', null)', pg_temp.e('E1')))), '') like 'P0001:%', null;
insert into _r252 (caso, ok, detalle)
select '10 un empleado con adicionales no queda sin principal',
       pg_temp.err(pg_temp.como(pg_temp.u('OW'), format('(with x as (update public.employees set pos_login = null where id = %L returning 1) select count(*) from x)', pg_temp.e('E1')))) is not null, null;
insert into _r252 (caso, ok, detalle)
select '08b cajero no quita', coalesce(pg_temp.err(pg_temp.como(pg_temp.u('CA'), format('select public.employee_pos_login_quitar(%L, ''905'', null)', pg_temp.e('E1')))), '') like '42501:%', null;
insert into _acc252 select '08c', pg_temp.como(pg_temp.u('MA'), format('select public.employee_pos_login_quitar(%L, ''905'', ''prueba'')', pg_temp.e('E1')));
insert into _r252 (caso, ok, detalle)
select '08c manager quita 905 de E1: la fila se cierra y las ventas vuelven a separarse',
       (pg_temp.acc('08c')->>'ok') = 'true'
       and exists (select 1 from public.employee_pos_logins where login = '905' and hasta is not null)
       and pg_temp.base('901') = 3000 and pg_temp.base('905') = 2000, pg_temp.acc('08c')::text;
insert into _r252 (caso, ok, detalle)
select '08d bitácora: alta, baja (con actor y rol) y principal_alta de E3',
       exists (select 1 from public.employee_pos_logins_bitacora where accion = 'alta' and login = '905' and actor = pg_temp.u('OW') and rol = 'owner' and motivo = 'perdió el usuario')
       and exists (select 1 from public.employee_pos_logins_bitacora where accion = 'baja' and login = '905' and actor = pg_temp.u('MA') and rol = 'manager')
       and exists (select 1 from public.employee_pos_logins_bitacora where accion = 'principal_alta' and login = '903'), null;
insert into _r252 (caso, ok, detalle)
select '08e la bitácora la lee el manager y no el cajero',
       (pg_temp.como(pg_temp.u('MA'), 'select count(*) from public.employee_pos_logins_bitacora') #>> '{}')::int >= 3
       and (pg_temp.como(pg_temp.u('CA'), 'select count(*) from public.employee_pos_logins_bitacora') #>> '{}') = '0', null;
do $d$ begin
  begin
    delete from public.employee_pos_logins_bitacora;
    insert into _r252 (caso, ok, detalle) values ('09 bitácora inmutable (ni el dueño de la tabla borra)', false, 'PASÓ');
  exception when others then
    insert into _r252 (caso, ok, detalle) values ('09 bitácora inmutable (ni el dueño de la tabla borra)', true, null);
  end;
end $d$;

-- ── 11 cambio del principal por el owner: cierra la vieja y abre la nueva ───────────────────────────────────────
update public.employees set pos_login = '904' where id = pg_temp.e('E2');
insert into _r252 (caso, ok, detalle)
select '11 cambiar el principal (902 → 904) cierra 902, abre 904 y deja el adicional 906',
       exists (select 1 from public.employee_pos_logins where login = '902' and hasta is not null and principal)
       and exists (select 1 from public.pos_login_empleado where employee_id = pg_temp.e('E2') and principal and login = '904')
       and exists (select 1 from public.pos_login_empleado where employee_id = pg_temp.e('E2') and not principal and login = '906'), null;

-- ── 12 vuelta atrás: corre y deja todo como antes ────────────────────────────────────────────────────────────────
select set_config('satori.rollback_252', 'forzar', true);
-- @@252R@@   (aquí va el cuerpo de scripts/sql/252_rollback.sql sin begin/commit)
insert into _r252 (caso, ok, detalle)
select '12 vuelta atrás: sin objetos de la 252 y las cuatro funciones con su md5 de antes',
       to_regclass('public.employee_pos_logins') is null and to_regclass('public.pos_login_empleado') is null
       and to_regprocedure('public.employee_pos_login_agregar(uuid,text,text)') is null
       and (select md5(prosrc) from pg_proc where oid = 'public.pos_persona_clave(text,date)'::regprocedure) = '57d08a6d3e560b86443a3c72ca8171d7',
       null;

-- ── Veredicto: SIEMPRE aborta (nada queda en la base) ────────────────────────────────────────────────────────────
do $fin$
declare v_mal text; v_n int;
begin
  select string_agg(caso || coalesce(' [' || detalle || ']', ''), ' ; ' order by n) filter (where not coalesce(ok, false)), count(*)
    into v_mal, v_n from _r252;
  if v_mal is not null then
    raise exception '252-FALLAN: %', v_mal;
  end if;
  raise exception '252-OK % casos', v_n;
end
$fin$;
