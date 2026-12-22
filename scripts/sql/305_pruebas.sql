-- 305_pruebas · Quién lee cierres, historia y pozos, por rol y con JWT simulado; y que el personal ve su propina igual que antes.
-- La arma scripts/sql/305_pruebas.py (pega la 305, el paso 2 y los rollback). Postgres 16 local o STAGING con la 302, en UNA transacción
-- que termina en error y descarta todo. Nunca prod. Todo ficticio (usuarios …-8305-…, días de 2031). Resultado: «305-OK …» o «305-FALLAN …».
create temp table _r305 (n serial, caso text, ok boolean, det text) on commit drop;
create temp table _u305 (nom text primary key, rol text, activa boolean, id uuid, emp uuid) on commit drop;
create temp table _f305 (fase text, nom text, cierres text, hist text, pozos text, vieja text, nueva text, primary key (fase, nom)) on commit drop;
create function pg_temp.r5(p text, o boolean, d text default null) returns void language sql as $f$ insert into _r305 (caso, ok, det) values (p, coalesce(o, false), d) $f$;

insert into _u305 (nom, rol, activa, id, emp)
select x.nom, x.rol, x.activa, ('00000000-0000-4000-8305-0000000000' || lpad(x.i::text, 2, '0'))::uuid, ('00000000-0000-4000-8305-0000000001' || lpad(x.i::text, 2, '0'))::uuid
from (values (1, 'owner', 'owner', true), (2, 'manager', 'manager', true), (3, 'contador', 'contador', true), (4, 'cajero', 'cajero', true),
             (5, 'salonero', 'salonero', true), (6, 'barman', 'barman', true), (7, 'barback', 'barback', true), (8, 'runner', 'runner', true),
             (9, 'cocina', 'cocina', true), (10, 'proveedor', 'proveedor', true), (11, 'salonero_inactivo', 'salonero', false),
             (12, 'manager_inactivo', 'manager', false)) x(i, nom, rol, activa);
insert into auth.users (id, raw_user_meta_data) select id, jsonb_build_object('full_name', nom || ' Ficticio') from _u305;
update public.profiles p set role = u.rol::public.user_role, is_active = u.activa from _u305 u where u.id = p.id;
insert into public.locations (id, name) values ('p305x', 'Local Ficticio');
insert into public.employees (id, full_name, role, profile_id, is_active) select emp, nom || ' Ficticio', rol::public.user_role, id, true from _u305 where rol <> 'proveedor';
insert into public.cash_cierres_dia (session_date) values ('2031-01-01'), ('2031-01-02');
insert into public.ventas_hist (session_date, data) values ('2031-01-01', '{}'), ('2031-01-02', '{}');
insert into public.tip_sessions (id, session_date, shift_type, status, exchange_rate, opened_by, location_id, pool_efectivo_crc)
select ('00000000-0000-4000-8305-00000000020' || x.i)::uuid, x.d::date, x.t, 'closed', 500, (select id from _u305 where nom = 'owner'), x.l, 777
from (values (1, '2031-01-01', 'AM', 'santa-teresa'), (2, '2031-01-02', 'PM', 'santa-teresa'),
             (3, '2031-01-03', 'AM', 'santa-teresa'), (4, '2031-01-04', 'AM', 'p305x')) x(i, d, t, l);
update public.tip_sessions set status = 'open' where id = '00000000-0000-4000-8305-000000000203';
-- cada persona con números propios: si aparece una fila ajena, se nota
insert into public.tip_entries (session_id, employee_id, hours_worked, payout_crc, points, tip_amount_crc, tip_amount_usd)
select s.id, u.emp, 1 + (row_number() over (partition by s.id order by u.nom)) / 2.0, 1000 + 10 * (row_number() over (order by s.id, u.nom)), 1, 100 + (row_number() over (order by s.id, u.nom)), 2
from public.tip_sessions s cross join _u305 u where s.id::text like '00000000-0000-4000-8305-%' and u.rol <> 'proveedor';

create function pg_temp.como(p_uid uuid, p_rol text, p_sql text) returns text language plpgsql as $f$
declare v text; begin
  perform set_config('request.jwt.claims', case when p_uid is null then json_build_object('role', p_rol) else json_build_object('sub', p_uid, 'role', p_rol) end::text, true);
  perform set_config('request.jwt.claim.role', p_rol, true);
  perform set_config('role', p_rol, true);
  begin execute p_sql into v; exception when others then v := 'ERR ' || sqlstate; end;
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true); perform set_config('request.jwt.claim.role', '', true);
  return v;
end $f$;
-- «vieja» = la lectura de la app instalada hoy (turno cerrado + sus entradas); «nueva» = mis_propinas
create function pg_temp.foto(p_fase text) returns void language plpgsql as $f$
declare u record; v_nueva text; begin
  for u in select nom, id, 'authenticated' as r from _u305 union all select 'anon', null, 'anon' loop
    v_nueva := null;
    if to_regprocedure('public.mis_propinas(date)') is not null then
      v_nueva := pg_temp.como(u.id, u.r, $q$select coalesce(string_agg(concat_ws('|', session_date, shift_type, employee_id, hours_worked, payout_crc, tip_amount_crc, tip_amount_usd, exchange_rate), ' ' order by session_date, shift_type, employee_id), '-') from public.mis_propinas('2030-12-31')$q$);
    end if;
    insert into _f305 values (p_fase, u.nom,
      pg_temp.como(u.id, u.r, 'select count(*) from public.cash_cierres_dia'),
      pg_temp.como(u.id, u.r, 'select count(*) from public.ventas_hist'),
      pg_temp.como(u.id, u.r, 'select count(*) from public.tip_sessions'),
      pg_temp.como(u.id, u.r, $q$select coalesce(string_agg(concat_ws('|', s.session_date, s.shift_type, e.employee_id, e.hours_worked, e.payout_crc, e.tip_amount_crc, e.tip_amount_usd, s.exchange_rate), ' ' order by s.session_date, s.shift_type, e.employee_id), '-') from public.tip_sessions s join public.tip_entries e on e.session_id = s.id where s.status = 'closed' and s.session_date >= '2030-12-31'$q$),
      v_nueva);
  end loop;
end $f$;
create function pg_temp.politicas(p_menos text[]) returns text language sql as $f$
  select md5(string_agg(tablename || policyname || coalesce(qual, '') || coalesce(with_check, '') || cmd || permissive || roles::text, '~' order by tablename, policyname))
  from pg_policies where schemaname = 'public' and tablename in ('cash_cierres_dia', 'ventas_hist', 'tip_sessions', 'tip_entries') and policyname <> all (p_menos) $f$;
create temp table _p305 on commit drop as select pg_temp.politicas(array['cierre_read', 'ventas_hist_read', 'Todos ven sesiones de propinas', 'tip_sessions_lee_gestion']) h;

select pg_temp.foto('antes');
do $a$ declare v_piso text[] := array['salonero', 'barman', 'barback', 'runner', 'cocina']; begin
  perform pg_temp.r5('A1 antes: el piso leía las tres (la prueba distingue)', (select bool_and(cierres::int >= 2 and hist::int >= 2 and pozos::int >= 3) from _f305 where fase = 'antes' and nom = any (v_piso)));
  perform pg_temp.r5('A2 antes: cada uno de piso ve sus 2 turnos cerrados y solo los suyos', (select bool_and(array_length(string_to_array(f.vieja, ' '), 1) = 2 and (length(f.vieja) - length(replace(f.vieja, u.emp::text, ''))) = 72) from _f305 f join _u305 u using (nom) where fase = 'antes' and nom = any (v_piso)));
end $a$;

-- @@305@@

select pg_temp.foto('p1');
do $b$ declare v_piso text[] := array['salonero', 'barman', 'barback', 'runner', 'cocina']; v_ges text[] := array['owner', 'manager', 'contador', 'cajero']; begin
  perform pg_temp.r5('B1 piso: 0 cierres', (select bool_and(cierres = '0') from _f305 where fase = 'p1' and nom = any (v_piso || 'proveedor'::text)), (select string_agg(nom || '=' || cierres, ',') from _f305 where fase = 'p1'));
  perform pg_temp.r5('B2 piso: 0 historia', (select bool_and(hist = '0') from _f305 where fase = 'p1' and nom = any (v_piso || 'proveedor'::text)), (select string_agg(nom || '=' || hist, ',') from _f305 where fase = 'p1'));
  perform pg_temp.r5('B3 owner, manager, contador y cajero: los mismos cierres y pozos', (select bool_and(a.cierres = d.cierres and a.pozos = d.pozos and a.vieja = d.vieja and a.cierres::int >= 2) from _f305 a join _f305 d using (nom) where a.fase = 'antes' and d.fase = 'p1' and nom = any (v_ges)));
  perform pg_temp.r5('B4 owner, manager y contador: la misma historia; cajero, 0', (select bool_and(case when nom = 'cajero' then d.hist = '0' else a.hist = d.hist and a.hist::int >= 2 end) from _f305 a join _f305 d using (nom) where a.fase = 'antes' and d.fase = 'p1' and nom = any (v_ges)));
  perform pg_temp.r5('B5 mis_propinas = lo que cada uno de piso veía antes', (select bool_and(d.nueva = a.vieja) from _f305 a join _f305 d using (nom) where a.fase = 'antes' and d.fase = 'p1' and nom = any (v_piso)), (select nueva from _f305 where fase = 'p1' and nom = 'salonero'));
  perform pg_temp.r5('B6 mis_propinas a gestión: solo lo propio', (select bool_and((select bool_and(split_part(x, '|', 3) = u.emp::text) from unnest(string_to_array(f.nueva, ' ')) x)) from _f305 f join _u305 u using (nom) where f.fase = 'p1' and nom = any (v_ges)));
  perform pg_temp.r5('B7 la app vieja no cambia: su lectura le da lo mismo al piso', (select bool_and(d.vieja = a.vieja) from _f305 a join _f305 d using (nom) where a.fase = 'antes' and d.fase = 'p1' and nom = any (v_piso)));
  perform pg_temp.r5('B8 cuentas inactivas: 0 en todo', (select bool_and(cierres = '0' and hist = '0' and pozos = '0' and vieja = '-' and nueva = '-') from _f305 where fase = 'p1' and nom like '%\_inactivo'), (select string_agg(concat_ws('/', nom, cierres, hist, pozos, vieja, nueva), ' ') from _f305 where fase = 'p1' and nom like '%\_inactivo'));
  perform pg_temp.r5('B9 anon: nada, y sin permiso para la función', (select coalesce(nullif(cierres, 'ERR 42501'), '0') = '0' and coalesce(nullif(hist, 'ERR 42501'), '0') = '0' and coalesce(nullif(pozos, 'ERR 42501'), '0') = '0' and nueva = 'ERR 42501' from _f305 where fase = 'p1' and nom = 'anon'), (select concat_ws('/', cierres, hist, pozos, nueva) from _f305 where fase = 'p1' and nom = 'anon'));
  perform pg_temp.r5('B10 la función no devuelve columnas del pozo ni puntos', (select pg_get_function_result('public.mis_propinas(date)'::regprocedure) !~* 'pool|points|notes'));
  perform pg_temp.r5('B11 la función da el rol una vez, no por fila (InitPlan)', (select bool_and(qual ~ '\( SELECT get_my_role\(\)') and count(*) = 2 from pg_policies where schemaname = 'public' and policyname in ('cierre_read', 'ventas_hist_read')));
end $b$;

-- @@PASO2@@

select pg_temp.foto('p2');
do $c$ declare v_piso text[] := array['salonero', 'barman', 'barback', 'runner', 'cocina']; v_ges text[] := array['owner', 'manager', 'contador', 'cajero']; v text; begin
  perform pg_temp.r5('C1 paso 2, piso: 0 pozos', (select bool_and(pozos = '0' and cierres = '0' and hist = '0') from _f305 where fase = 'p2' and nom = any (v_piso || 'proveedor'::text)), (select string_agg(nom || '=' || pozos, ',') from _f305 where fase = 'p2'));
  perform pg_temp.r5('C2 paso 2, gestión: los mismos pozos y entradas', (select bool_and(a.pozos = d.pozos and a.vieja = d.vieja and a.pozos::int >= 3) from _f305 a join _f305 d using (nom) where a.fase = 'antes' and d.fase = 'p2' and nom = any (v_ges)));
  perform pg_temp.r5('C3 paso 2, piso: su propina igual que antes', (select bool_and(d.nueva = a.vieja and a.vieja <> '-') from _f305 a join _f305 d using (nom) where a.fase = 'antes' and d.fase = 'p2' and nom = any (v_piso)));
  perform pg_temp.r5('C4 paso 2: la app vieja se quedaría sin su propina (por eso van dos pasos)', (select bool_and(vieja = '-') from _f305 where fase = 'p2' and nom = any (v_piso)));
  perform pg_temp.r5('C5 inactivas y anon: 0 pozos', (select bool_and(coalesce(nullif(pozos, 'ERR 42501'), '0') = '0') from _f305 where fase = 'p2' and (nom like '%\_inactivo' or nom = 'anon')));
  perform pg_temp.r5('C6 escrituras, *_por_local y tip_entries: las mismas políticas', (select h = pg_temp.politicas(array['cierre_read', 'ventas_hist_read', 'Todos ven sesiones de propinas', 'tip_sessions_lee_gestion']) from _p305));
  v := pg_temp.como((select id from _u305 where nom = 'cajero'), 'authenticated', $q$with x as (update public.tip_sessions set notes = 'x' where session_date >= '2031-01-01' returning 1) select count(*) from x$q$);
  perform pg_temp.r5('C7 el cajero sigue escribiendo los turnos de su local', v = '3', v);
  v := pg_temp.como((select id from _u305 where nom = 'salonero'), 'authenticated', $q$with x as (update public.tip_sessions set notes = 'x' where session_date >= '2031-01-01' returning 1) select count(*) from x$q$);
  perform pg_temp.r5('C8 el salonero sigue sin escribir', v = '0', v);
end $c$;

do $d$ begin
  begin
    -- @@305R@@
    perform pg_temp.r5('R1 el rollback de la 305 frena si el paso 2 está puesto', false);
  exception when raise_exception then perform pg_temp.r5('R1 el rollback de la 305 frena si el paso 2 está puesto', sqlerrm like '305 rollback%', sqlerrm); end;
end $d$;
drop policy tip_sessions_lee_gestion on public.tip_sessions;
create policy "Todos ven sesiones de propinas" on public.tip_sessions for select to authenticated using (public.get_my_role() is not null);
-- @@305R@@
select pg_temp.foto('rb');
select pg_temp.r5('R2 rollback: todos leen exactamente lo de antes, sin la función', (select bool_and(a.cierres = d.cierres and a.hist = d.hist and a.pozos = d.pozos and a.vieja = d.vieja and d.nueva is null) from _f305 a join _f305 d using (nom) where a.fase = 'antes' and d.fase = 'rb')
  and to_regprocedure('public.mis_propinas(date)') is null
  and (select count(*) = 3 from pg_policies where (policyname, md5(coalesce(qual, '') || '|' || coalesce(with_check, '') || '|' || cmd || '|' || permissive || '|' || roles::text)) in
    (('cierre_read', '90bdf1c2efbf8938183c5f8d74b46b13'), ('ventas_hist_read', '3f2b3658e839fb83fadaac471e5d5af3'), ('Todos ven sesiones de propinas', 'a4d0a0e9aacc129de8d082c512aeeb3c'))));
do $fin$ declare t int; m text; q text; begin
  select string_agg(x.l, ' · ' order by x.l) into q from (select nom || ' ' || string_agg(concat_ws('/', cierres, hist, pozos), ' → ' order by array_position(array['antes', 'p1', 'p2'], fase)) l from _f305 where fase <> 'rb' group by nom) x;
  select count(*), string_agg(caso || ' [' || left(coalesce(det, ''), 400) || ']', ' | ') filter (where not ok) into t, m from _r305;
  if m is null then raise exception '305-OK · pasaron % de % · cierres/historia/pozos antes → 305 → paso 2: %', t, t, q; else raise exception '305-FALLAN: %', m; end if;
end $fin$;
