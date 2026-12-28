-- 330_pruebas · employees por local. UNA transacción descartada sobre una base LOCAL con la 327 y scripts/sql/330_preludio_local.sql. Nunca prod.
-- Mide la matriz por rol y local ANTES (el hueco tiene que verse), aplica la 330, la vuelve a medir, corre las mutaciones y las guardas, aplica la
-- vuelta atrás y otra vez la 330. Se arma con scripts/sql/330_pruebas.py; todo junto, con scripts/sql/330_correr.sh.
-- Resultado: «330-OK …» o «330-FALLAN …». Todo ficticio. Cada pedido va con el JWT de una cuenta del rol y «set role authenticated» (regla 4).
begin;
create temp table _r330 (n serial, caso text, ok boolean, detalle text) on commit drop;
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r330 (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det) $f$;
create temp table _k330 (k text primary key, id uuid not null default gen_random_uuid()) on commit drop;
create function pg_temp.k(p_k text) returns uuid language plpgsql as $f$
declare v uuid; begin
  select id into v from _k330 where k = p_k;
  if v is null then insert into _k330 (k) values (p_k) returning id into v; end if; return v; end $f$;
create function pg_temp.soy(p_q text) returns void language plpgsql as $f$ declare v uuid := case when p_q is not null and p_q <> 'servicio' then pg_temp.k(p_q) end; begin
  if p_q = 'servicio' then perform set_config('request.jwt.claims', '{"role":"service_role"}', true); set local role service_role;
  elsif v is null then perform set_config('request.jwt.claims', '{"role":"anon"}', true); set local role anon;
  else perform set_config('request.jwt.claims', json_build_object('sub', v, 'role', 'authenticated')::text, true); set local role authenticated; end if; end $f$;
create function pg_temp.nadie() returns void language plpgsql as $f$ begin reset role; perform set_config('request.jwt.claims', '', true); end $f$;
-- lee algo como X (null = anon)
create function pg_temp.lee(p_q text, p_sql text) returns text language plpgsql as $f$ declare v text; begin
  perform pg_temp.soy(p_q); execute p_sql into v; perform pg_temp.nadie(); return v;
exception when others then perform pg_temp.nadie(); return sqlstate; end $f$;
-- escribe como X y lo deshace siempre: cuántas filas tocó, o el código del error
create function pg_temp.hace(p_q text, p_sql text) returns text language plpgsql as $f$ declare n int; v text; begin
  begin
    perform pg_temp.soy(p_q); execute p_sql; get diagnostics n = row_count; raise exception '%', n using errcode = 'ZZ330';
  exception when sqlstate 'ZZ330' then v := sqlerrm; when others then v := sqlstate; end;
  perform pg_temp.nadie(); return v; end $f$;

insert into public.locations (id, name) values ('p330a', 'Local Ficticio A'), ('p330b', 'Local Ficticio B');
select pg_temp.k(x) from unnest(array['OW', 'CO', 'MA', 'MB', 'M2', 'SN', 'IN', 'IO', 'CA', 'SA', 'BA', 'KA']) x;
insert into auth.users (id, raw_user_meta_data) select id, json_build_object('full_name', 'Ficticio 330 ' || k)::jsonb from _k330;
insert into auth.users (id, raw_user_meta_data) values (pg_temp.k('NU'), '{"full_name": "Ficticio 330 NU"}');   -- cuenta nueva sin vincular
update public.profiles p set role = x.rol::public.user_role, is_active = x.activa
  from (values ('OW', 'owner', true), ('CO', 'contador', true), ('MA', 'manager', true), ('MB', 'manager', true), ('M2', 'manager', true), ('SN', 'manager', true), ('IN', 'manager', false),
               ('IO', 'owner', false), ('CA', 'cajero', true), ('SA', 'salonero', true), ('BA', 'barman', true), ('KA', 'cocina', true), ('NU', 'salonero', true)) x(k, rol, activa) where p.id = pg_temp.k(x.k);
delete from public.profile_locations where profile_id in (select id from _k330);
insert into public.profile_locations (profile_id, location_id, principal) values (pg_temp.k('MA'), 'p330a', true), (pg_temp.k('MB'), 'p330b', true), (pg_temp.k('M2'), 'p330a', true),
  (pg_temp.k('M2'), 'p330b', false), (pg_temp.k('IN'), 'p330a', true), (pg_temp.k('CA'), 'p330a', true), (pg_temp.k('SA'), 'p330a', true), (pg_temp.k('BA'), 'p330a', true), (pg_temp.k('KA'), 'p330a', true);
insert into public.employees (id, full_name, role, is_active, location_id, profile_id) values
  (pg_temp.k('a1'), 'a1', 'salonero', true, 'p330a', pg_temp.k('SA')), (pg_temp.k('a2'), 'a2', 'runner', false, 'p330a', null), (pg_temp.k('am'), 'am', 'manager', true, 'p330a', pg_temp.k('MA')),
  (pg_temp.k('b1'), 'b1', 'salonero', true, 'p330b', null), (pg_temp.k('b2'), 'b2', 'cocina', false, 'p330b', null), (pg_temp.k('bs'), 'bs', 'manager', true, 'p330b', pg_temp.k('SN')),
  (pg_temp.k('n2'), 'n2', 'runner', false, null, null);
update public.employees set pos_login = '991' where id = pg_temp.k('b1');
insert into public.tip_sessions (id, session_date, opened_by, status, location_id) values (pg_temp.k('t'), '2020-01-01', pg_temp.k('OW'), 'closed', 'p330a');
insert into public.tip_entries (session_id, employee_id, hours_worked) values (pg_temp.k('t'), pg_temp.k('a1'), 5), (pg_temp.k('t'), pg_temp.k('a2'), 5);

create function pg_temp.ve(p_q text, p_donde text default 'true') returns text language sql as $f$
  select pg_temp.lee(p_q, 'select coalesce(string_agg(full_name, '' '' order by full_name), ''nada'') from public.employees where ' || p_donde) $f$;
create function pg_temp.cambia(p_q text, p_e text, p_set text default 'is_active = not is_active') returns text language sql as $f$
  select pg_temp.hace(p_q, format('update public.employees set %s where id = %L', p_set, pg_temp.k(p_e))) $f$;
create function pg_temp.agrega(p_q text, p_loc text, p_mas text default '') returns text language sql as $f$
  select pg_temp.hace(p_q, format('insert into public.employees (full_name, role, location_id%s) values (''nuevo'', ''salonero'', %L%s) returning *', case when p_mas <> '' then ', pos_login' else '' end, p_loc, p_mas)) $f$;
create function pg_temp.cuenta(p_q text, p_sql text) returns text language sql as $f$ select pg_temp.lee(p_q, 'select count(*) from (' || p_sql || ') x') $f$;

-- LA MATRIZ: qué se espera con la 330. Se mide antes, después, con cada mutación y después de la vuelta atrás.
create function pg_temp.matriz() returns table (caso text, da text, va text) language plpgsql as $f$ begin
  return query
  -- leer
  select 'L leer ' || coalesce(q, 'anon'), pg_temp.ve(q), v from (values ('OW', 'a1 a2 am b1 b2 bs n2'), ('MA', 'a1 a2 am'), ('MB', 'b1 b2 bs'), ('M2', 'a1 a2 am b1 b2 bs'), ('SN', 'bs'), ('IN', 'nada'), ('IO', 'nada'),
    ('CO', 'a1 am b1 bs'), ('CA', 'a1 am b1 bs'), ('SA', 'a1 am b1 bs'), ('BA', 'a1 am b1 bs'), ('KA', 'a1 am b1 bs'), (null, '42501')) x(q, v)
  -- cambiar: por rol y por fila
  union all select 'C cambiar ' || coalesce(q, 'anon') || ' ' || e, pg_temp.cambia(q, e), case when q is null then '42501' when q = 'OW' or (q in ('MA', 'M2') and e in ('a1', 'a2', 'am')) or (q in ('MB', 'M2') and e in ('b1', 'b2', 'bs')) then '1' else '0' end
    from unnest(array['OW', 'MA', 'MB', 'M2', 'SN', 'IN', 'IO', 'CO', 'CA', 'SA', 'BA', 'KA', null]) q, unnest(array['a1', 'a2', 'am', 'b1', 'b2', 'bs', 'n2']) e
  -- todo de una, sin decir cuál
  union all select 'C cambiar todo ' || q, pg_temp.hace(q, 'update public.employees set pos_name = ''x'''), v from (values ('OW', '7'), ('MA', '3'), ('MB', '3'), ('M2', '6'), ('SN', '0'), ('IN', '0'), ('CO', '0'), ('CA', '0'), ('SA', '0')) x(q, v)
  -- agregar
  union all select 'A agregar ' || coalesce(q, 'anon') || ' en ' || coalesce(l, 'ninguno'), pg_temp.agrega(q, l), case when q = 'OW' or (q in ('MA', 'M2') and l = 'p330a') or (q in ('MB', 'M2') and l = 'p330b') then '1' else '42501' end
    from unnest(array['OW', 'MA', 'MB', 'M2', 'SN', 'IN', 'IO', 'CO', 'CA', 'SA', 'BA', 'KA', null]) q, unnest(array['p330a', 'p330b', null]) l
  -- lo mismo sin pedir la fila de vuelta: ahí la lectura no ayuda y frena solo el WITH CHECK
  union all select 'A agregar a ciegas ' || q || ' en ' || coalesce(l, 'ninguno'), pg_temp.hace(q, format('insert into public.employees (full_name, role, location_id) values (''nuevo'', ''salonero'', %L)', l)), v from (values
    ('MA', 'p330a', '1'), ('MA', 'p330b', '42501'), ('MA', null, '42501'), ('MB', 'p330a', '42501'), ('SN', 'p330a', '42501'), ('SN', 'santa-teresa', '42501'), ('CO', 'p330a', '42501'), ('OW', null, '1')) x(q, l, v)
  -- mover de local
  union all select 'M mover ' || q || ' ' || e || ' a ' || coalesce(l, 'ninguno'), pg_temp.cambia(q, e, format('location_id = %L', l)), v from (values
    ('OW', 'a1', 'p330b', '1'), ('OW', 'n2', 'p330a', '1'), ('MA', 'a1', 'p330b', '42501'), ('MA', 'a1', null, '42501'), ('MA', 'a2', 'p330b', '42501'), ('MA', 'am', 'p330b', '42501'), ('MA', 'b1', 'p330a', '0'), ('MA', 'b2', 'p330a', '0'),
    ('MA', 'n2', 'p330a', '0'), ('MB', 'a1', 'p330b', '0'), ('MB', 'b2', 'p330a', '42501'), ('M2', 'a1', 'p330b', '1'), ('M2', 'b2', 'p330a', '1'), ('M2', 'a1', null, '42501'), ('SN', 'bs', 'p330a', '0'), ('SN', 'bs', 'santa-teresa', '0'),
    ('CO', 'a1', 'p330b', '0'), ('CA', 'a1', 'p330b', '0'), ('SA', 'a1', 'p330b', '0')) x(q, e, l, v)
  -- pisar una fila ajena con un alta que ya existe
  union all select 'U pisar ' || q || ' ' || e, pg_temp.hace(q, format('insert into public.employees (id, full_name, role, location_id) values (%L, ''x'', ''runner'', %L) on conflict (id) do update set full_name = excluded.full_name, location_id = excluded.location_id', pg_temp.k(e), l)), v
    from (values ('MA', 'b2', 'p330a', '42501'), ('MA', 'a2', 'p330a', '1'), ('MB', 'a2', 'p330b', '42501'), ('SA', 'a1', 'p330a', '42501')) x(q, e, l, v)
  -- borrar por la API: nadie; por el canal de administración, sí
  union all select 'B borrar ' || coalesce(q, 'anon') || ' ' || e, pg_temp.hace(q, format('delete from public.employees where id = %L', pg_temp.k(e))), '42501'
    from unnest(array['OW', 'MA', 'MB', 'M2', 'SN', 'IN', 'IO', 'CO', 'CA', 'SA', 'BA', 'KA', null]) q, unnest(array['b2', 'n2']) e
  union all select 'B borrar el canal de administración', pg_temp.hace('servicio', format('delete from public.employees where id = %L', pg_temp.k('b2'))), '1'
  union all select 'B anon, permiso de ' || x, has_table_privilege('anon', 'public.employees', x)::text, 'false' from unnest(array['select', 'insert', 'update', 'delete']) x
  -- los logins del PoS los ve quien ve a la persona (política de la 252)
  union all select 'P logins del PoS ' || q, pg_temp.cuenta(q, 'select 1 from public.pos_login_empleado where login = ''991'''), v from (values ('OW', '1'), ('MA', '0'), ('MB', '1'), ('CO', '1'), ('CA', '1'), ('SA', '1'), ('IN', '0')) x(q, v);
end $f$;
create function pg_temp.mal() returns text language sql as $f$ select string_agg(caso || ' da ' || coalesce(da, 'null') || ' y va ' || va, E'\n') from pg_temp.matriz() where da is distinct from va $f$;

-- Lo que la app usa hoy: tiene que dar lo mismo antes y después (con cada uno en su local)
create function pg_temp.app() returns table (caso text, da text, va text) language plpgsql as $f$ begin
  return query
  select 'H propinas, activos de la lista (' || q || ')', pg_temp.ve(q, 'is_active and full_name like ''a%'''), 'a1 am' from unnest(array['OW', 'MA', 'CA', 'CO']) q
  union all select 'H historial y quincena, todos los de su local (' || q || ')', pg_temp.ve(q, 'full_name like ''a%'''), v from (values ('OW', 'a1 a2 am'), ('MA', 'a1 a2 am'), ('CA', 'a1 am'), ('CO', 'a1 am')) x(q, v)
  union all select 'H pozo de un turno: propina con el rol de la persona (' || q || ')', pg_temp.cuenta(q, format('select 1 from public.tip_entries t join public.employees e on e.id = t.employee_id where t.session_id = %L', pg_temp.k('t'))), v
    from (values ('OW', '2'), ('MA', '2'), ('CA', '1'), ('CO', '1'), ('SA', '1')) x(q, v)
  union all select 'H mi ficha: Mi Rendimiento, conteo y recetario (' || q || ')', pg_temp.ve(q, format('profile_id = %L', pg_temp.k(q))), v from (values ('SA', 'a1'), ('MA', 'am'), ('SN', 'bs'), ('IN', 'nada')) x(q, v)
  union all select 'H Mi Rendimiento: propinas propias (SA)', pg_temp.cuenta('SA', 'select 1 from public.tip_entries'), '1'
  union all select 'H Admin, el dueño: ' || e || ' ' || s, pg_temp.cambia('OW', e, s), v from (values ('a1', 'full_name = ''z'', role = ''runner'', location_id = ''p330a''', '1'), ('a2', 'is_active = true', '1'), ('a2', 'pos_login = ''992''', '1'), ('a1', 'profile_id = null', '1'),
    ('b1', 'location_id = ''p330a''', 'P0001')) x(e, s, v)
  union all select 'H Admin, el dueño agrega con login del PoS', pg_temp.agrega('OW', 'p330a', ', ''993'''), '1'
  union all select 'H Admin, el dueño agrega sin local', pg_temp.agrega('OW', null), '1'
  union all select 'H alta-empleado: vínculo con el JWT del dueño', pg_temp.hace('OW', format('update public.employees set profile_id = %L where id = %L and profile_id is null', pg_temp.k('NU'), pg_temp.k('a2'))), '1'
  union all select 'H el login principal lo pone solo el dueño (150)', pg_temp.cambia('MA', 'a2', 'pos_login = ''994'''), '42501'
  union all select 'H 327: ' || q || ' da de alta en ' || l, pg_temp.hace(q, format('select public.per_alta(%L, %L, ''nueva'', ''cocina'', current_date)', l, gen_random_uuid())), v
    from (values ('OW', 'p330a', '1'), ('CO', 'p330a', '1'), ('MA', 'p330a', '1'), ('MA', 'p330b', '42501'), ('CA', 'p330a', '42501'), ('SN', 'p330a', '42501')) x(q, l, v)
  union all select 'H 327: el contador, por la función, aunque no escriba directo', pg_temp.cambia('CO', 'a1'), '0'
  union all select 'H 252: ' || q || ' agrega un login adicional en B', pg_temp.hace(q, format('select public.employee_pos_login_agregar(%L, ''995'')', pg_temp.k('b1'))), v from (values ('OW', '1'), ('MB', '1'), ('MA', '42501')) x(q, v);
end $f$;
create function pg_temp.mal_app() returns text language sql as $f$ select string_agg(caso || ' da ' || coalesce(da, 'null') || ' y va ' || va, E'\n') from pg_temp.app() where da is distinct from va $f$;
create function pg_temp.foto() returns text language sql as $f$
  select (select string_agg(p::text, E'\n' order by policyname) from pg_policies p where tablename = 'employees') || (select string_agg(a::text, ' ' order by a::text) from pg_class, unnest(relacl) a where oid = 'public.employees'::regclass)
      || (select string_agg(pg_get_triggerdef(oid), E'\n' order by tgname) from pg_trigger where tgrelid = 'public.employees'::regclass) $f$;
create function pg_temp.datos() returns text language sql as $f$ select md5(string_agg(e::text, E'\n' order by id)) from public.employees e $f$;
create temp table _antes on commit drop as select pg_temp.foto() as foto, pg_temp.datos() as datos;

-- ── antes: el hueco se ve y la app anda ──
select pg_temp.r('G01 antes de la 330 la matriz NO da: el hueco existe', count(*) filter (where da is distinct from va) > 30, count(*) filter (where da is distinct from va)::text) from pg_temp.matriz();
select pg_temp.r('G02 antes: ' || caso, da is not distinct from va, da || ' va ' || va) from pg_temp.app();

-- ── guardas: con otra base, la 330 se para y no toca nada ──
create temp table _g on commit drop as select $g330$-- @@330@@
$g330$::text as sql;
create function pg_temp.frena(p_caso text, p_antes text, p_dice text) returns void language plpgsql as $f$ declare v text; f text; v_ok boolean; begin
  begin
    execute p_antes; f := pg_temp.foto();
    begin execute (select sql from _g); v := 'siguió'; exception when others then v := sqlerrm; end;
    v_ok := v ~ p_dice and f = pg_temp.foto(); raise exception 'deshacer' using errcode = 'ZZ331';
  exception when sqlstate 'ZZ331' then null; end;
  perform pg_temp.r('G ' || p_caso, v_ok, v); end $f$;
select pg_temp.frena('sin la 327', 'drop function public.per_alta(text,uuid,text,text,date,uuid,text,text,numeric,numeric,boolean)', 'falta la 327');
select pg_temp.frena('get_my_role cambiada', 'create or replace function public.get_my_role() returns public.user_role language sql stable security definer set search_path = public as $x$ select role from profiles where id = auth.uid() $x$', 'no son las esperadas');
select pg_temp.frena('mis_locales_estricto cambiada', 'create or replace function public.mis_locales_estricto() returns text[] language sql stable security definer set search_path = public as $x$ select array[''p330a''] $x$', 'no son las esperadas');
select pg_temp.frena('sin RLS', 'alter table public.employees disable row level security', 'permisos de employees');
select pg_temp.frena('anon lee', 'grant select on public.employees to anon', 'permisos de employees');
select pg_temp.frena('authenticated sin update', 'revoke update on public.employees from authenticated', 'permisos de employees');
select pg_temp.frena('una política de más', 'create policy otra on public.employees for select using (true)', 'políticas de employees');
select pg_temp.frena('una política distinta', 'alter policy "Todos ven empleados activos" on public.employees using (true)', 'políticas de employees');
select pg_temp.frena('una restrictiva', 'drop policy "Todos ven empleados activos" on public.employees; create policy "Todos ven empleados activos" on public.employees as restrictive for select to authenticated using (is_active = true and public.get_my_role() is not null)', 'políticas de employees');
select pg_temp.frena('un encargado activo sin local', 'select 1', '1 encargado');
delete from public.profile_locations where profile_id = pg_temp.k('SN'); insert into public.profile_locations (profile_id, location_id) values (pg_temp.k('SN'), 'p330b');
select pg_temp.frena('una persona activa sin local', format('insert into public.employees (full_name, role) values (%L, %L)', 'x', 'runner'), '1 empleado');
select pg_temp.r('G las guardas no dejaron nada tocado', (select foto = pg_temp.foto() and datos = pg_temp.datos() from _antes));

-- ── la 330 ──
do $ap$ begin execute (select sql from _g); end $ap$;
delete from public.profile_locations where profile_id = pg_temp.k('SN');   -- después alguien lo deja sin local: no ve a nadie
select pg_temp.r(caso, da is not distinct from va, da || ' va ' || va) from pg_temp.matriz();
select pg_temp.r(caso, da is not distinct from va, da || ' va ' || va) from pg_temp.app();
select pg_temp.r('S01 cuatro políticas y ninguna de borrar', (select array_agg(cmd order by cmd) = array['INSERT', 'SELECT', 'SELECT', 'UPDATE'] from pg_policies where tablename = 'employees'));
select pg_temp.r('S02 anon no lee ni escribe; authenticated no borra', not exists (select 1 from unnest(array['select', 'insert', 'update', 'delete']) x where has_table_privilege('anon', 'public.employees', x)) and not has_table_privilege('authenticated', 'public.employees', 'delete'));
select pg_temp.r('S03 no cambió ningún dato', (select datos = pg_temp.datos() from _antes));
select pg_temp.frena('correrla dos veces', 'select 1', 'permisos de employees');
-- el borrado del canal de administración sigue dejando rastro (092)
create function pg_temp.rastro() returns text language plpgsql as $f$ declare v text; v_b2 uuid := pg_temp.k('b2'); begin
  begin
    perform pg_temp.soy('servicio'); delete from public.employees where id = v_b2; perform pg_temp.nadie();
    select count(*)::text || ' con autor ' || count(borrado_por) into v from public.employee_bajas where employee_id = pg_temp.k('b2'); raise exception 'deshacer' using errcode = 'ZZ331';
  exception when sqlstate 'ZZ331' then null; when others then v := sqlstate; end; perform pg_temp.nadie(); return v; end $f$;
select pg_temp.r('S04 el borrado de administración deja rastro (092)', pg_temp.rastro() = '1 con autor 0', pg_temp.rastro());
create function pg_temp.sin_cuenta() returns text language plpgsql as $f$ declare v text; begin
  begin delete from auth.users where id = pg_temp.k('SA'); select coalesce(profile_id::text, 'suelta') into v from public.employees where id = pg_temp.k('a1'); raise exception 'deshacer' using errcode = 'ZZ331';
  exception when sqlstate 'ZZ331' then null; when others then v := sqlstate || sqlerrm; end; return v; end $f$;
select pg_temp.r('S05 borrar una cuenta deja la fila de la persona, sin vínculo', pg_temp.sin_cuenta() = 'suelta', pg_temp.sin_cuenta());

-- ── mutaciones: romper cada pieza tiene que hacer caer la matriz o la app ──
create function pg_temp.mutar(p_caso text, p_sql text) returns void language plpgsql as $f$ declare v text; begin
  begin execute p_sql; v := coalesce(pg_temp.mal(), '') || coalesce(pg_temp.mal_app(), ''); raise exception 'deshacer' using errcode = 'ZZ331';
  exception when sqlstate 'ZZ331' then null; end;
  perform pg_temp.r('MUT ' || p_caso || ' → cae', v <> '', 'no cayó nada'); end $f$;
create function pg_temp.pol(p_cual text, p_busca text, p_pone text, p_check boolean default false) returns text language plpgsql as $f$ declare q text; begin
  select case when p_check then with_check else qual end into q from pg_policies where tablename = 'employees' and policyname = p_cual;
  if position(p_busca in q) = 0 then raise exception 'mutación sin blanco: % en %', p_busca, q; end if;
  return format('alter policy %I on public.employees %s (%s)', p_cual, case when p_check then 'with check' else 'using' end, replace(q, p_busca, p_pone)); end $f$;
select pg_temp.mutar('X01 la general vuelve a incluir al encargado', $$alter policy "Todos ven empleados activos" on public.employees using (is_active and public.get_my_role() is not null)$$);
select pg_temp.mutar('X02 la general sin mirar la cuenta', $$alter policy "Todos ven empleados activos" on public.employees using (is_active and public.get_my_role() is distinct from 'manager')$$);
select pg_temp.mutar('X03 la general muestra a los inactivos', $$alter policy "Todos ven empleados activos" on public.employees using (public.get_my_role() <> 'manager')$$);
select pg_temp.mutar('X04 la general se apaga', $$drop policy "Todos ven empleados activos" on public.employees$$);
select pg_temp.mutar('X05 lectura con mis_locales (la del local por defecto)', $$insert into public.employees (full_name, role, location_id) values ('st', 'runner', 'santa-teresa')$$ || ';' || pg_temp.pol('Gerencia lee empleados', 'mis_locales_estricto', 'mis_locales'));
select pg_temp.mutar('X06 lectura sin mirar el local', pg_temp.pol('Gerencia lee empleados', '(location_id = ANY', '(true or location_id = ANY'));
select pg_temp.mutar('X07 sin leer la propia fila', pg_temp.pol('Gerencia lee empleados', 'profile_id =', 'false and profile_id ='));
select pg_temp.mutar('X08 agregar sin mirar el local', pg_temp.pol('Gerencia agrega empleados', '(location_id = ANY', '(true or location_id = ANY', true));
select pg_temp.mutar('X09 agregar con la función del local por defecto', pg_temp.pol('Gerencia agrega empleados', 'mis_locales_estricto', 'mis_locales', true));
select pg_temp.mutar('X10 cambiar: traer de un local ajeno (USING)', pg_temp.pol('Gerencia lee empleados', '(location_id = ANY', '(true or location_id = ANY') || ';' || pg_temp.pol('Gerencia cambia empleados', '(location_id = ANY', '(true or location_id = ANY'));
select pg_temp.mutar('X11 cambiar: mandar a un local ajeno (WITH CHECK)', pg_temp.pol('Gerencia cambia empleados', '(location_id = ANY', '(true or location_id = ANY', true) || ';' || pg_temp.pol('Gerencia lee empleados', '(location_id = ANY', '(true or location_id = ANY'));
select pg_temp.mutar('X12 cambiar también la propia fila en otro local', $$alter policy "Gerencia cambia empleados" on public.employees using (public.get_my_role() = 'owner' or (public.get_my_role() = 'manager' and (location_id = any (public.mis_locales_estricto()) or profile_id = auth.uid())))$$);
select pg_temp.mutar('X13 el contador escribe', pg_temp.pol('Gerencia cambia empleados', $$'manager'::user_role$$, $$'contador'::user_role$$));
select pg_temp.mutar('X14 el dueño pierde los que no tienen local', pg_temp.pol('Gerencia lee empleados', $$'owner'::user_role)$$, $$'owner'::user_role and location_id is not null)$$));
select pg_temp.mutar('X15 el dueño no agrega', pg_temp.pol('Gerencia agrega empleados', $$'owner'::user_role$$, $$'cocina'::user_role$$, true));
select pg_temp.mutar('X16 vuelve el permiso de borrar', 'grant delete on public.employees to authenticated');
select pg_temp.mutar('X17 vuelve a borrar el dueño', $$grant delete on public.employees to authenticated; create policy borra on public.employees for delete using (public.get_my_role() = 'owner')$$);
select pg_temp.mutar('X18 anon recupera la escritura', 'grant insert, update, delete on public.employees to anon');
select pg_temp.mutar('X19 vuelve la política vieja', $$create policy vieja on public.employees for all using (public.get_my_role() in ('owner', 'manager'))$$);
select pg_temp.mutar('X20 sin RLS', 'alter table public.employees disable row level security');
select pg_temp.mutar('X21 el encargado de dos locales queda con uno', $$create or replace function public.mis_locales_estricto() returns text[] language sql stable security definer set search_path = public, pg_temp as $x$ select case when public.get_my_role() is null then array[]::text[] else coalesce((select array_agg(location_id) from (select location_id from public.profile_locations where profile_id = auth.uid() order by 1 limit 1) z), array[]::text[]) end $x$ $$);
select pg_temp.r('S06 las mutaciones no dejaron nada', pg_temp.mal() is null and pg_temp.mal_app() is null, pg_temp.mal());

-- ── vuelta atrás y otra vez ida ──
create temp table _con on commit drop as select pg_temp.foto() as foto;
-- @@330R@@
select pg_temp.r('W01 políticas, permisos y disparadores quedan idénticos a los de antes; los datos también', (select foto = pg_temp.foto() and datos = pg_temp.datos() from _antes));
select pg_temp.r('W02 la app anda igual con la vuelta atrás', pg_temp.mal_app() is null, pg_temp.mal_app());
create function pg_temp.vuelta_doble() returns text language plpgsql as $f$ begin
  execute $r330x$-- @@330R2@@
$r330x$; return 'siguió'; exception when others then return sqlerrm; end $f$;
select pg_temp.r('W03 la vuelta atrás sin la 330 puesta se para', pg_temp.vuelta_doble() ~ 'no son las de la 330' and (select foto = pg_temp.foto() from _antes), pg_temp.vuelta_doble());
insert into public.profile_locations (profile_id, location_id) values (pg_temp.k('SN'), 'p330b');
do $ap$ begin execute (select sql from _g); end $ap$;
select pg_temp.r('W04 ida, vuelta e ida: queda igual que la primera', (select foto = pg_temp.foto() from _con));

do $fin$
declare v_mal text; v_n int; v_m int;
begin
  select count(*), count(*) filter (where caso like 'MUT %'), string_agg(caso || coalesce(' [' || left(detalle, 500) || ']', ''), E'\n') filter (where not ok) into v_n, v_m, v_mal from _r330;
  if v_mal is null then raise exception '330-OK % casos (% mutaciones caen)', v_n, v_m;
  else raise exception E'330-FALLAN de %:\n%', v_n, v_mal; end if;
end $fin$;
rollback;
