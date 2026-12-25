-- 252_pruebas · Logins del PoS por empleado, únicos POR LOCAL (ronda 2: decisiones del dueño del 11-dic).
-- Se corre en STAGING (por el conector) con la 252 YA aplicada, en UNA transacción que SIEMPRE aborta al final con
-- «252-OK …» o «252-FALLAN: …»: nada queda en la base. Nunca prod.
--
-- ORÁCULO «números idénticos» (con un login por empleado): a 12 empleados ficticios se les cargan como principal los 12
-- logins de salonero con más facturas de santa-teresa en 90 días (leídos de los datos: ningún código real en este archivo)
-- y se compara lo NUEVO (por local) con la lógica de ANTES de la 252, que sigue escrita acá: `employees.pos_login` igual
-- al login de la factura y `pos_persona_clave(código, día)` de 2 argumentos (194, intacta).
-- Lo demás es ficticio: empleados «Zzl252 …» y usuarios con JWT simulado. MUTACIONES (R41) al final: cada una rompe UNA
-- regla con un reemplazo de texto sobre la función viva, en una subtransacción, y su caso tiene que caer.
-- Montos: el resultado trae solo conteos y diferencias (repo público).
begin;

create temp table _r252 (n serial, caso text, ok boolean, detalle text) on commit drop;
grant all on _r252 to anon, authenticated;
grant usage on sequence _r252_n_seq to anon, authenticated;
create function pg_temp.ok(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r252 (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det)
$f$;

-- ── Usuarios ficticios ──────────────────────────────────────────────────────────────────────────────────────────
-- OW owner (el primero activo de la base) · MS manager de santa-teresa · MN manager SOLO de nosara · CA cajero ·
-- SA salonero (vinculado a E01, santa-teresa) · SN salonero de nosara (vinculado a EN).
create temp table _u252 (k text primary key, id uuid) on commit drop;
grant select on _u252 to anon, authenticated;
insert into _u252 values
  ('OW', (select p.id from public.profiles p where p.is_active and p.role::text = 'owner' order by p.id limit 1)),
  ('MS', '00000000-0000-4000-8252-0000000000a1'), ('MN', '00000000-0000-4000-8252-0000000000a2'),
  ('CA', '00000000-0000-4000-8252-0000000000ca'), ('SA', '00000000-0000-4000-8252-0000000000b1'),
  ('SN', '00000000-0000-4000-8252-0000000000b2');
create function pg_temp.u(p_k text) returns uuid language sql stable as $f$ select id from _u252 where k = p_k $f$;
insert into auth.users (id, raw_user_meta_data)
select id, json_build_object('full_name', 'Ficticio ' || k)::jsonb from _u252 where k <> 'OW';
update public.profiles p set role = x.rol::public.user_role, is_active = true
  from (values ('MS', 'manager'), ('MN', 'manager'), ('CA', 'cajero'), ('SA', 'salonero'), ('SN', 'salonero')) x(k, rol)
 where p.id = pg_temp.u(x.k);
insert into public.profile_locations (profile_id, location_id) values
  (pg_temp.u('MS'), 'santa-teresa'), (pg_temp.u('MN'), 'nosara'), (pg_temp.u('SA'), 'santa-teresa'), (pg_temp.u('SN'), 'nosara');

-- como X: una expresión → jsonb, con su JWT y rol authenticated; un error vuelve como {"error": "<sqlstate>:<mensaje>"}
create function pg_temp.como(p_uid uuid, p_sql text) returns jsonb language plpgsql as $f$
declare r jsonb;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  set local role authenticated;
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
-- interno(X, expr): con el JWT de X pero sin cambiar de rol (las internas solo las llaman funciones definer)
create function pg_temp.interno(p_uid uuid, p_sql text) returns jsonb language plpgsql as $f$
declare r jsonb;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  execute 'select to_jsonb((' || p_sql || '))' into r;
  perform set_config('request.jwt.claims', '', true);
  return r;
exception when others then
  perform set_config('request.jwt.claims', '', true);
  return jsonb_build_object('error', sqlstate || ':' || sqlerrm);
end
$f$;
-- hacer(X, sentencia): la corre con el JWT de X (sin cambiar de rol); devuelve 'ok' o el sqlstate
create function pg_temp.hacer(p_uid uuid, p_sql text) returns text language plpgsql as $f$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  execute p_sql;
  perform set_config('request.jwt.claims', '', true);
  return 'ok';
exception when others then
  perform set_config('request.jwt.claims', '', true);
  return sqlstate;
end
$f$;
create function pg_temp.err(j jsonb) returns text language sql immutable as $f$ select coalesce(left(j->>'error', 5), 'ACEPTÓ') $f$;

-- ── Datos del oráculo ───────────────────────────────────────────────────────────────────────────────────────────
create temp table _rango252 on commit drop as
  select (now() at time zone 'America/Costa_Rica')::date - 89 as desde, (now() at time zone 'America/Costa_Rica')::date as hasta;
create temp table _top252 on commit drop as
  select x.login, row_number() over (order by x.n desc, x.login) as k
  from (select btrim(t.salonero_login) as login, count(*) as n from public.pos_ndf_tickets t, _rango252 r
         where t.local = 'santa-teresa' and t.estado = 'C' and t.registrado_por = 'salonero'
           and btrim(t.salonero_login) ~ '^[0-9]{3}$'
           and t.fecha_registra >= (r.desde::timestamp at time zone 'America/Costa_Rica')
           and not exists (select 1 from public.employees e where e.pos_login = btrim(t.salonero_login))
         group by 1) x;
delete from _top252 where k > 13;   -- 1..12 principales; 13 = el «segundo login» del caso C
create function pg_temp.lg(p_k int) returns text language sql stable as $f$ select login from _top252 where k = p_k $f$;
create function pg_temp.em(p_k int) returns uuid language sql immutable as $f$
  select ('00000000-0000-4000-8252-' || lpad(p_k::text, 12, '0'))::uuid $f$;

-- 12 empleados ficticios de santa-teresa, cada uno con UN login (el owner lo carga: guardia de la 150)
do $d$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.u('OW'), 'role', 'authenticated')::text, true);
  insert into public.employees (id, full_name, role, location_id, pos_login, profile_id)
  select pg_temp.em(k::int), 'Zzl252 E' || lpad(k::text, 2, '0'), 'salonero', 'santa-teresa', login,
         case when k = 1 then pg_temp.u('SA') end
    from _top252 where k <= 12;
  -- ficticios sin login: uno del manager MS (para «no a sí mismo») y uno sin local
  insert into public.employees (id, full_name, role, location_id, profile_id) values
    (pg_temp.em(90), 'Zzl252 Manager', 'manager', 'santa-teresa', pg_temp.u('MS')),
    (pg_temp.em(91), 'Zzl252 SinLocal', 'salonero', null, null);
  perform set_config('request.jwt.claims', '', true);
end
$d$;

-- Lógica de ANTES (191/194): el login de la factura = employees.pos_login, en cualquier local.
create temp table _tk252 on commit drop as
  select t.id, btrim(t.salonero_login) as login, (t.fecha_registra at time zone 'America/Costa_Rica')::date as dia,
         coalesce(t.valor_servido_crc, 0) as v
  from public.pos_ndf_tickets t, _rango252 r
  where t.local = 'santa-teresa' and t.estado = 'C'
    and t.fecha_registra >= (r.desde::timestamp at time zone 'America/Costa_Rica')
    and t.fecha_registra <  ((r.hasta + 1)::timestamp at time zone 'America/Costa_Rica');
create temp table _antes252 on commit drop as   -- ventas por persona, lógica de antes
  select e.id as emp, count(*) as n, sum(tk.v) as v
  from _tk252 tk join public.employees e on e.pos_login = tk.login group by 1;
create temp table _base_antes252 on commit drop as  -- pos_rend_base por clave, con el ST de 12 logins
  select b.clave, sum(b.total) as total, sum(b.pax) as pax, count(*) as filas
  from public.pos_rend_base('santa-teresa', (select desde from _rango252), (select hasta from _rango252)) b group by 1;

-- ── 01 · Con un login por empleado, los números son idénticos ──────────────────────────────────────────────────
select pg_temp.ok('01a clave de persona: 3 argumentos = 2 argumentos en cada factura (90 días)',
  (select count(*) = 0 from _tk252 where public.pos_persona_clave(login, dia) is distinct from public.pos_persona_clave(login, dia, 'santa-teresa')),
  (select count(*)::text || ' facturas' from _tk252));
select pg_temp.ok('01b ventas por persona: por local (nuevo) = employees.pos_login (antes), fila por fila',
  (with nuevo as (select v.employee_id as emp, count(*) as n, sum(tk.v) as v
                    from _tk252 tk join public.pos_login_empleado v on v.location_id = 'santa-teresa' and v.login = tk.login
                   group by 1)
   select count(*) = 0 from ((select * from nuevo except select * from _antes252)
                             union all (select * from _antes252 except select * from nuevo)) d),
  (select count(*)::text || ' personas' from _antes252));
select pg_temp.ok('01c nombres: pos_nombres_por_login(santa-teresa) como owner = employees.pos_login → nombre',
  (with n as (select x->>'pos_login' as l, x->>'nombre' as nom
                from jsonb_array_elements(pg_temp.como(pg_temp.u('OW'),
                     'select jsonb_agg(f) from public.pos_nombres_por_login(''santa-teresa'') f')) x),
        a as (select btrim(e.pos_login) as l, btrim(e.full_name) as nom from public.employees e   -- 191: todos (hoy, un solo local)
               where e.pos_login is not null and nullif(btrim(e.full_name), '') is not null)
   select count(*) = 0 from ((select * from n except select * from a) union all (select * from a except select * from n)) d));
select pg_temp.ok('01d salonero SA: sus facturas (tickets_rango) = las de su login de antes',
  (pg_temp.como(pg_temp.u('SA'), format('(select count(*) from public.pos_ventas_tickets_rango(''santa-teresa'', %L::timestamptz, %L::timestamptz, 1000, 0))',
     (select desde from _rango252)::timestamp at time zone 'America/Costa_Rica', ((select hasta from _rango252) + 1)::timestamp at time zone 'America/Costa_Rica')))::int
   = least(1000, (select count(*) from _tk252 where login = pg_temp.lg(1)))::int);
select pg_temp.ok('01e Mi Rendimiento SA: pos_rend_yo = clave de antes de su login',
  pg_temp.interno(pg_temp.u('SA'), 'public.pos_rend_yo(''santa-teresa'')') = to_jsonb(array[public.pos_persona_clave(pg_temp.lg(1), null)]));

-- ── 02 · Segundo login de una persona (caso C): sus ventas se suman ────────────────────────────────────────────
select pg_temp.ok('02a owner agrega el login 13 a E01 como adicional',
  (pg_temp.como(pg_temp.u('OW'), format('public.employee_pos_login_agregar(%L, %L, ''prueba'')', pg_temp.em(1), pg_temp.lg(13)))->>'principal') = 'false');
-- (pos_rend_base redondea por clave y día: al juntar dos logins el redondeo puede mover hasta 1 colón por día)
select pg_temp.ok('02b pos_rend_base: la clave de E01 = E01 + login 13 (±1 por día de redondeo); el resto, igual',
  (with b as (select b.clave, sum(b.total) as total, sum(b.pax) as pax
                from public.pos_rend_base('santa-teresa', (select desde from _rango252), (select hasta from _rango252)) b group by 1),
        c1 as (select public.pos_persona_clave(pg_temp.lg(1), null) as k, public.pos_persona_clave(pg_temp.lg(13), null) as k13)
   select abs((select total from b where clave = c1.k)
              - (select total from _base_antes252 where clave = c1.k) - coalesce((select total from _base_antes252 where clave = c1.k13), 0)) <= 90
          and (select pax from b where clave = c1.k)
              = (select pax from _base_antes252 where clave = c1.k) + coalesce((select pax from _base_antes252 where clave = c1.k13), 0)
          and not exists (select 1 from b where clave = c1.k13)
          and abs((select sum(total) from b) - (select sum(total) from _base_antes252)) <= 90
          and not exists (select b.clave, b.total, b.pax from b where b.clave not in (c1.k)
                          except select a.clave, a.total, a.pax from _base_antes252 a)
          and (select count(*) from b where clave not in (c1.k)) = (select count(*) from _base_antes252 where clave not in (c1.k, c1.k13))
     from c1),
  (with b as (select b.clave, sum(b.total) as total
                from public.pos_rend_base('santa-teresa', (select desde from _rango252), (select hasta from _rango252)) b group by 1),
        c1 as (select public.pos_persona_clave(pg_temp.lg(1), null) as k, public.pos_persona_clave(pg_temp.lg(13), null) as k13)
   select 'redondeo E01: ' || ((select total from b where clave = c1.k) - (select total from _base_antes252 where clave = c1.k)
            - coalesce((select total from _base_antes252 where clave = c1.k13), 0))::text
          || ' · total local: ' || ((select sum(total) from b) - (select sum(total) from _base_antes252))::text from c1));
select pg_temp.ok('02c el nombre del login 13 en santa-teresa es el de E01',
  (pg_temp.como(pg_temp.u('OW'), format('(select nombre from public.pos_nombres_por_login(''santa-teresa'') where pos_login = %L)', pg_temp.lg(13)))#>>'{}') = 'Zzl252 E01');
select pg_temp.ok('02d SA ve sus facturas de los dos logins',
  (pg_temp.como(pg_temp.u('SA'), format('(select count(*) from public.pos_ventas_tickets_rango(''santa-teresa'', %L::timestamptz, %L::timestamptz, 1000, 0))',
     (select desde from _rango252)::timestamp at time zone 'America/Costa_Rica', ((select hasta from _rango252) + 1)::timestamp at time zone 'America/Costa_Rica')))::int
   = least(1000, (select count(*) from _tk252 where login in (pg_temp.lg(1), pg_temp.lg(13))))::int);
create temp table _base_c252 on commit drop as
  select b.clave, sum(b.total) as total, sum(b.pax) as pax
  from public.pos_rend_base('santa-teresa', (select desde from _rango252), (select hasta from _rango252)) b group by 1;

-- ── 03 · Mismo login en dos locales para dos personas: funciona y no mezcla ────────────────────────────────────
-- EN (nosara, vinculado a SN) con el MISMO login principal que E01, y como adicional el login de E02 (de santa-teresa).
do $d$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.u('OW'), 'role', 'authenticated')::text, true);
  insert into public.employees (id, full_name, role, location_id, pos_login, profile_id)
  values (pg_temp.em(50), 'Zzl252 Nosara', 'salonero', 'nosara', pg_temp.lg(1), pg_temp.u('SN'));
  perform set_config('request.jwt.claims', '', true);
end
$d$;
select pg_temp.ok('03a EN en nosara con el mismo login que E01 (santa-teresa): entró',
  exists (select 1 from public.pos_login_empleado where location_id = 'nosara' and login = pg_temp.lg(1) and employee_id = pg_temp.em(50)));
select pg_temp.ok('03b owner agrega a EN (nosara) el login de E02 (santa-teresa) como adicional',
  (pg_temp.como(pg_temp.u('OW'), format('public.employee_pos_login_agregar(%L, %L)', pg_temp.em(50), pg_temp.lg(2)))->>'ok') = 'true');
select pg_temp.ok('03c pos_rend_base(santa-teresa) no cambia nada con lo de nosara',
  (with b as (select b.clave, sum(b.total) as total, sum(b.pax) as pax
                from public.pos_rend_base('santa-teresa', (select desde from _rango252), (select hasta from _rango252)) b group by 1)
   select count(*) = 0 from ((select * from b except select * from _base_c252) union all (select * from _base_c252 except select * from b)) d));
select pg_temp.ok('03d nombres: en santa-teresa el login es de E01; en nosara, de EN',
  (pg_temp.como(pg_temp.u('OW'), format('(select nombre from public.pos_nombres_por_login(''santa-teresa'') where pos_login = %L)', pg_temp.lg(1)))#>>'{}') = 'Zzl252 E01'
  and (pg_temp.como(pg_temp.u('OW'), format('(select nombre from public.pos_nombres_por_login(''nosara'') where pos_login = %L)', pg_temp.lg(1)))#>>'{}') = 'Zzl252 Nosara'
  and (pg_temp.como(pg_temp.u('OW'), format('(select nombre from public.pos_nombres_por_login(''santa-teresa'') where pos_login = %L)', pg_temp.lg(2)))#>>'{}') = 'Zzl252 E02');
select pg_temp.ok('03e SN (nosara) no ve las facturas de santa-teresa de su mismo login',
  (pg_temp.como(pg_temp.u('SN'), format('(select count(*) from public.pos_ventas_tickets_rango(''santa-teresa'', %L::timestamptz, %L::timestamptz, 1000, 0))',
     (select desde from _rango252)::timestamp at time zone 'America/Costa_Rica', ((select hasta from _rango252) + 1)::timestamp at time zone 'America/Costa_Rica')))::int = 0);
select pg_temp.ok('03f SN tampoco ve sus líneas (pos_ventas_lineas con ids de santa-teresa)',
  (pg_temp.como(pg_temp.u('SN'), format('(select count(*) from public.pos_ventas_lineas(%L::uuid[], 1000, 0))',
     (select array_agg(id) from (select id from _tk252 where login in (pg_temp.lg(1), pg_temp.lg(2)) limit 50) x)::text)))::int = 0
  and (pg_temp.como(pg_temp.u('SA'), format('(select count(*) from public.pos_ventas_lineas(%L::uuid[], 1000, 0))',
     (select array_agg(id) from (select id from _tk252 where login = pg_temp.lg(1) limit 50) x)::text)))::int > 0);
select pg_temp.ok('03g Mi Rendimiento de SN: sin clave en santa-teresa',
  pg_temp.err(pg_temp.interno(pg_temp.u('SN'), 'public.pos_rend_yo(''santa-teresa'')')) = '42501');
select pg_temp.ok('03h otro empleado de santa-teresa con un login vigente de ese local: rechazado',
  pg_temp.err(pg_temp.como(pg_temp.u('OW'), format('public.employee_pos_login_agregar(%L, %L)', pg_temp.em(3), pg_temp.lg(1)))) = 'P0001');

-- ── 04 · Quién asigna (D1) ──────────────────────────────────────────────────────────────────────────────────────
select pg_temp.ok('04a manager de OTRO local (MN, nosara) no agrega a un empleado de santa-teresa',
  pg_temp.err(pg_temp.como(pg_temp.u('MN'), format('public.employee_pos_login_agregar(%L, ''9z1'')', pg_temp.em(4)))) = '22023'
  and pg_temp.err(pg_temp.como(pg_temp.u('MN'), format('public.employee_pos_login_agregar(%L, %L)', pg_temp.em(4), '999'))) = '42501');
select pg_temp.ok('04b manager de OTRO local (MN) no quita el adicional de E01',
  pg_temp.err(pg_temp.como(pg_temp.u('MN'), format('public.employee_pos_login_quitar(%L, %L)', pg_temp.em(1), pg_temp.lg(13)))) = '42501');
select pg_temp.ok('04c manager de nosara (MN) SÍ agrega a EN (su local)',
  (pg_temp.como(pg_temp.u('MN'), format('public.employee_pos_login_agregar(%L, ''998'')', pg_temp.em(50)))->>'ok') = 'true');
select pg_temp.ok('04c2 el login 998 (solo de nosara) no sale con nombre en santa-teresa',
  (pg_temp.como(pg_temp.u('OW'), '(select count(*) from public.pos_nombres_por_login(''santa-teresa'') where pos_login = ''998'')'))::int = 0
  and (pg_temp.como(pg_temp.u('OW'), '(select count(*) from public.pos_nombres_por_login(''nosara'') where pos_login = ''998'')'))::int = 1);
select pg_temp.ok('04d manager de santa-teresa (MS) agrega a E04 y quita',
  (pg_temp.como(pg_temp.u('MS'), format('public.employee_pos_login_agregar(%L, ''997'')', pg_temp.em(4)))->>'ok') = 'true'
  and (pg_temp.como(pg_temp.u('MS'), format('public.employee_pos_login_quitar(%L, ''997'')', pg_temp.em(4)))->>'ok') = 'true');
select pg_temp.ok('04e MS no se asigna logins a sí mismo; el cajero no puede',
  pg_temp.err(pg_temp.como(pg_temp.u('MS'), format('public.employee_pos_login_agregar(%L, ''996'')', pg_temp.em(90)))) = '42501'
  and pg_temp.err(pg_temp.como(pg_temp.u('CA'), format('public.employee_pos_login_agregar(%L, ''996'')', pg_temp.em(4)))) = '42501');
select pg_temp.ok('04f empleado sin local: el manager no puede (42501) y el owner tampoco hasta elegir local (P0001)',
  pg_temp.err(pg_temp.como(pg_temp.u('MS'), format('public.employee_pos_login_agregar(%L, ''995'')', pg_temp.em(91)))) = '42501'
  and pg_temp.err(pg_temp.como(pg_temp.u('OW'), format('public.employee_pos_login_agregar(%L, ''995'')', pg_temp.em(91)))) = 'P0001');
select pg_temp.ok('04g bitácora: cada alta y baja con su local',
  (select count(*) from public.employee_pos_logins_bitacora where employee_id in (pg_temp.em(1), pg_temp.em(4), pg_temp.em(50)) and location_id is not null
     and accion in ('alta', 'baja')) = 5);

-- ── 05 · Disparador del principal y del local ──────────────────────────────────────────────────────────────────
select pg_temp.ok('05a no se cambia de local a E01 (tiene logins de santa-teresa)',
  pg_temp.hacer(pg_temp.u('OW'), format('update public.employees set location_id = ''nosara'' where id = %L', pg_temp.em(1))) = 'P0001');
select pg_temp.ok('05b el owner no le carga principal a quien no tiene local (P0001)',
  pg_temp.hacer(pg_temp.u('OW'), format('update public.employees set pos_login = ''994'' where id = %L', pg_temp.em(91))) = 'P0001');
select pg_temp.ok('05c1 el owner cambia el principal de E05',
  pg_temp.hacer(pg_temp.u('OW'), format('update public.employees set pos_login = ''993'' where id = %L', pg_temp.em(5))) = 'ok');
-- (el chequeo va en otra sentencia: la misma sentencia no ve lo que cambió su función)
select pg_temp.ok('05c2 la fila principal vieja se cierra y la nueva abre en su local',
  exists (select 1 from public.pos_login_empleado where employee_id = pg_temp.em(5) and principal and login = '993' and location_id = 'santa-teresa')
  and not exists (select 1 from public.pos_login_empleado where employee_id = pg_temp.em(5) and login = pg_temp.lg(5)));
select pg_temp.ok('05d el índice global de la 062 ya no existe y el de la tabla es por local',
  to_regclass('public.employees_pos_login_key') is null
  and (select indexdef from pg_indexes where indexname = 'employee_pos_logins_local_login_vigente') like '%(location_id, login) WHERE (hasta IS NULL)');

-- ── 06 · Permisos ───────────────────────────────────────────────────────────────────────────────────────────────
select pg_temp.ok('06a internas sin EXECUTE para authenticated; las globales de la 191 ya no existen',
  not has_function_privilege('authenticated', 'public.pos_persona_clave(text,date,text)', 'execute')
  and not has_function_privilege('authenticated', 'public.pos_mis_logins_locales()', 'execute')
  and not has_function_privilege('authenticated', 'public._empleado_local(uuid)', 'execute')
  and has_function_privilege('authenticated', 'public.pos_nombres_por_login(text)', 'execute')
  and not has_function_privilege('anon', 'public.pos_nombres_por_login(text)', 'execute')
  and to_regprocedure('public.pos_mis_logins()') is null and to_regprocedure('public.pos_nombres_por_login()') is null);
select pg_temp.ok('06b el cajero no recibe nombres; anon no ve la vista',
  (pg_temp.como(pg_temp.u('CA'), '(select count(*) from public.pos_nombres_por_login(''santa-teresa''))'))::int = 0
  and not has_table_privilege('anon', 'public.pos_login_empleado', 'SELECT'));

-- ── P2 · medición (90 días, santa-teresa) ───────────────────────────────────────────────────────────────────────
do $p$
declare t0 timestamptz; n int;
begin
  t0 := clock_timestamp();
  select count(*) into n from public.pos_rend_base('santa-teresa', (select desde from _rango252), (select hasta from _rango252));
  perform pg_temp.ok('P2 pos_rend_base 90 días < 3 s', clock_timestamp() - t0 < interval '3 seconds',
    n || ' filas en ' || round(extract(epoch from clock_timestamp() - t0) * 1000) || ' ms');
  t0 := clock_timestamp();
  select count(*) into n from public.pos_rend_productos('santa-teresa', (select desde from _rango252), (select hasta from _rango252));
  perform pg_temp.ok('P2 pos_rend_productos 90 días < 3 s', clock_timestamp() - t0 < interval '3 seconds',
    n || ' filas en ' || round(extract(epoch from clock_timestamp() - t0) * 1000) || ' ms');
end
$p$;

-- ── MUTACIONES (R41): cada una rompe UNA regla en la función viva; su caso tiene que caer ───────────────────────
create temp table _m252 (mut text, cae boolean, detalle text) on commit drop;
create function pg_temp.mutar(p_fn text, p_de text, p_a text) returns void language plpgsql as $f$
declare d text := pg_get_functiondef(p_fn::regprocedure);
begin
  if position(p_de in d) = 0 then raise exception 'mutación sin texto en %: %', p_fn, p_de; end if;
  execute replace(d, p_de, p_a);
end
$f$;
do $m$
declare v boolean; vv text;
begin
  -- M1 · sin el control de local del manager: MN agrega a un empleado de santa-teresa
  begin
    perform pg_temp.mutar('public.employee_pos_login_agregar(uuid,text,text)',
      'if v_local is null or not public.puede_ver_local_estricto(v_local) then', 'if v_local is null then');
    v := pg_temp.err(pg_temp.como(pg_temp.u('MN'), format('public.employee_pos_login_agregar(%L, ''992'')', pg_temp.em(6)))) is distinct from '42501';
    raise exception 'MUT:%', v;
  exception when others then
    insert into _m252 values ('M1 manager de otro local (agregar)', sqlerrm in ('MUT:t', 'MUT:true'), sqlerrm);
  end;
  -- M1b · ídem en quitar
  begin
    perform pg_temp.mutar('public.employee_pos_login_quitar(uuid,text,text)',
      'if v_local is null or not public.puede_ver_local_estricto(v_local) then', 'if v_local is null then');
    perform pg_temp.mutar('public.employee_pos_login_quitar(uuid,text,text)',
      'if v_rol = ''manager'' and not public.puede_ver_local_estricto(v_fila.location_id) then', 'if false then');
    v := pg_temp.err(pg_temp.como(pg_temp.u('MN'), format('public.employee_pos_login_quitar(%L, %L)', pg_temp.em(1), pg_temp.lg(13)))) is distinct from '42501';
    raise exception 'MUT:%', v;
  exception when others then
    insert into _m252 values ('M1b manager de otro local (quitar)', sqlerrm in ('MUT:t', 'MUT:true'), sqlerrm);
  end;
  -- M2 · unicidad GLOBAL otra vez: el mismo login en nosara para otra persona no entra
  begin
    drop index public.employee_pos_logins_local_login_vigente;
    delete from public.employee_pos_logins where employee_id = pg_temp.em(50);
    create unique index _m2 on public.employee_pos_logins (login) where hasta is null;
    begin
      perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.u('OW'), 'role', 'authenticated')::text, true);
      insert into public.employees (id, full_name, role, location_id, pos_login)
      values (pg_temp.em(51), 'Zzl252 Nosara 2', 'salonero', 'nosara', pg_temp.lg(3));
      vv := 'entró';
    exception when others then vv := sqlstate;
    end;
    raise exception 'MUT:%', vv <> 'entró';
  exception when others then
    insert into _m252 values ('M2 unicidad global (062)', sqlerrm in ('MUT:t', 'MUT:true'), sqlerrm);
  end;
  -- M3 · nombres sin filtro de local: en santa-teresa sale el de nosara
  begin
    perform pg_temp.mutar('public.pos_nombres_por_login(text)', 'and v.location_id = p_local', '');
    v := (pg_temp.como(pg_temp.u('OW'), format('(select nombre from public.pos_nombres_por_login(''santa-teresa'') where pos_login = %L)', pg_temp.lg(1)))#>>'{}')
         is distinct from 'Zzl252 E01'
         or (pg_temp.como(pg_temp.u('OW'), format('(select nombre from public.pos_nombres_por_login(''santa-teresa'') where pos_login = %L)', pg_temp.lg(2)))#>>'{}')
         is distinct from 'Zzl252 E02'
         or (pg_temp.como(pg_temp.u('OW'), '(select count(*) from public.pos_nombres_por_login(''santa-teresa'') where pos_login = ''998'')'))::int > 0;
    raise exception 'MUT:%', v;
  exception when others then
    insert into _m252 values ('M3 nombres sin local', sqlerrm in ('MUT:t', 'MUT:true'), sqlerrm);
  end;
  -- M4 · tickets del salonero sin filtro de local: SN ve las de santa-teresa
  begin
    perform pg_temp.mutar('public.pos_ventas_tickets_rango(text,timestamptz,timestamptz,integer,integer)',
      'where m.location_id = p_local) as logins', ') as logins');
    v := (pg_temp.como(pg_temp.u('SN'), format('(select count(*) from public.pos_ventas_tickets_rango(''santa-teresa'', %L::timestamptz, %L::timestamptz, 1000, 0))',
           (select desde from _rango252)::timestamp at time zone 'America/Costa_Rica', ((select hasta from _rango252) + 1)::timestamp at time zone 'America/Costa_Rica')))::int > 0;
    raise exception 'MUT:%', v;
  exception when others then
    insert into _m252 values ('M4 tickets_rango sin local', sqlerrm in ('MUT:t', 'MUT:true'), sqlerrm);
  end;
  -- M5 · clave de persona sin local: el adicional de nosara se come facturas de santa-teresa
  begin
    perform pg_temp.mutar('public.pos_persona_clave(text,date,text)', 'where a.location_id = p_local and ', 'where ');
    v := (with b as (select b.clave, sum(b.total) as total, sum(b.pax) as pax
                       from public.pos_rend_base('santa-teresa', (select desde from _rango252), (select hasta from _rango252)) b group by 1)
          select count(*) > 0 from ((select * from b except select * from _base_c252) union all (select * from _base_c252 except select * from b)) d);
    raise exception 'MUT:%', v;
  exception when others then
    insert into _m252 values ('M5 pos_persona_clave sin local', sqlerrm in ('MUT:t', 'MUT:true'), sqlerrm);
  end;
  -- M6 · líneas sin local: SN ve las líneas de santa-teresa
  begin
    perform pg_temp.mutar('public.pos_ventas_lineas(uuid[],integer,integer)',
      '(t.local || ''|'' || btrim(t.salonero_login)) = any (yo.logins)',
      'exists (select 1 from unnest(yo.logins) x where split_part(x, ''|'', 2) = btrim(t.salonero_login))');
    v := (pg_temp.como(pg_temp.u('SN'), format('(select count(*) from public.pos_ventas_lineas(%L::uuid[], 1000, 0))',
           (select array_agg(id) from (select id from _tk252 where login = pg_temp.lg(1) limit 50) x)::text)))::int > 0;
    raise exception 'MUT:%', v;
  exception when others then
    insert into _m252 values ('M6 pos_ventas_lineas sin local', sqlerrm in ('MUT:t', 'MUT:true'), sqlerrm);
  end;
  -- M7 · el disparador deja cambiar de local con logins de otro local
  begin
    perform pg_temp.mutar('public.employee_pos_logins_sincroniza()',
      'where l.employee_id = new.id and l.hasta is null and l.location_id is distinct from v_local) then',
      'where false) then');
    v := pg_temp.hacer(pg_temp.u('OW'), format('update public.employees set location_id = ''nosara'' where id = %L', pg_temp.em(7))) is distinct from 'P0001';
    raise exception 'MUT:%', v;
  exception when others then
    insert into _m252 values ('M7 cambio de local con logins', sqlerrm in ('MUT:t', 'MUT:true'), sqlerrm);
  end;
  -- M8 · con 2 logins no se suman (pos_persona_clave sin el adicional)
  begin
    perform pg_temp.mutar('public.pos_persona_clave(text,date,text)', 'and not a.principal', 'and false');
    v := (select count(*) > 0 from _tk252 where login = pg_temp.lg(13)
            and public.pos_persona_clave(login, dia, 'santa-teresa') is distinct from public.pos_persona_clave(pg_temp.lg(1), dia));
    raise exception 'MUT:%', v;
  exception when others then
    insert into _m252 values ('M8 dos logins no suman', sqlerrm in ('MUT:t', 'MUT:true'), sqlerrm);
  end;
end
$m$;

-- ── Resultado (siempre aborta) ─────────────────────────────────────────────────────────────────────────────────
do $fin$
declare v_mal text; v_mut text; v_det text;
begin
  select string_agg(caso || coalesce(' [' || detalle || ']', ''), ' | ' order by n) into v_mal from _r252 where not ok;
  select string_agg(mut || ' [' || detalle || ']', ' | ') into v_mut from _m252 where not cae;
  select string_agg(caso || ': ' || detalle, ' | ' order by n) into v_det from _r252 where ok and detalle is not null;
  if v_mal is not null or v_mut is not null or (select count(*) from _m252) <> 9 then
    raise exception '252-FALLAN: % || mutaciones que no caen: % (%/9 corridas)', v_mal, v_mut, (select count(*) from _m252);
  end if;
  raise exception '252-OK % casos, % mutaciones caen · %', (select count(*) from _r252), (select count(*) from _m252), v_det;
end
$fin$;
rollback;
