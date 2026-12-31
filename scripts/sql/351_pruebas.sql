-- 351_pruebas · Personal, PR 6 (el 10 % de servicio). UNA transacción descartada sobre una base con la 327: aplica la 351, corre los casos y las
-- mutaciones, aplica la vuelta atrás y termina en un error que descarta todo. Nunca prod. Se arma con scripts/sql/351_pruebas.py.
-- Resultado: «351-OK …» o «351-FALLAN …». Todo ficticio. Cada pedido va con el JWT de una cuenta del rol y «set role authenticated» (regla 4).
begin;
create temp table _antes351 on commit drop as
  select p.oid::regprocedure::text as f, md5(p.prosrc) as h, p.proacl::text as acl from pg_proc p where p.pronamespace = 'public'::regnamespace;
-- @@351@@
create temp table _r351 (n serial, caso text, ok boolean, detalle text) on commit drop;
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r351 (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det) $f$;
-- ids fijos por nombre: el orden del empate (por ficha) es siempre el mismo
create function pg_temp.k(p_k text) returns uuid language sql immutable as $f$ select md5('351' || p_k)::uuid $f$;
create function pg_temp.como(p_q text, p_sql text) returns jsonb language plpgsql as $f$
declare r jsonb; v_det text; begin
  if p_q is null then perform set_config('request.jwt.claims', '{"role":"anon"}', true); set local role anon;
  else perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.k(p_q), 'role', 'authenticated')::text, true); set local role authenticated; end if;
  execute 'select to_jsonb((' || p_sql || '))' into r;
  reset role; perform set_config('request.jwt.claims', '', true); return r;
exception when others then
  get stacked diagnostics v_det = pg_exception_detail;
  reset role; perform set_config('request.jwt.claims', '', true);
  return jsonb_build_object('error', sqlstate || ':' || sqlerrm, 'detalle', nullif(v_det, ''));
end $f$;
create function pg_temp.err(p jsonb) returns text language sql as $f$ select left(p->>'error', 5) $f$;

insert into public.locations (id, name) values ('p351a', 'Local Ficticio A'), ('p351b', 'Local Ficticio B');
create temp table _q351 on commit drop as select * from (values ('OW', 'owner', true), ('CO', 'contador', true), ('MA', 'manager', true), ('CA', 'cajero', true), ('SA', 'salonero', true), ('BA', 'barman', true), ('BB', 'barback', true),
  ('RU', 'runner', true), ('KO', 'cocina', true), ('IN', 'owner', false)) x(k, rol, activa);
insert into auth.users (id, raw_user_meta_data) select pg_temp.k(k), json_build_object('full_name', 'Ficticio 351 ' || k)::jsonb from _q351;
update public.profiles p set role = x.rol::public.user_role, is_active = x.activa from _q351 x where p.id = pg_temp.k(x.k);
delete from public.profile_locations where profile_id in (select pg_temp.k(k) from _q351);
insert into public.profile_locations (profile_id, location_id, principal) select pg_temp.k(k), 'p351a', true from _q351;

-- personas: A, B, C, D, E en el local A; Z en el B; S sin ficha; COCINA, la fila única (con y sin ficha)
create function pg_temp.persona(p_k text, p_loc text, p_rol text default 'salonero', p_nombre text default null, p_ficha boolean default true) returns void language plpgsql as $f$ begin
  insert into public.employees (id, full_name, role, is_active, location_id) values (pg_temp.k('e' || p_k), coalesce(p_nombre, 'PERSONA ' || p_k), p_rol::public.user_role, true, p_loc);
  if p_ficha then
    insert into public.per_fichas (id, location_id) values (pg_temp.k(p_k), p_loc);
    insert into public.per_ficha_empleados (empleado_id, ficha_id, location_id, principal) values (pg_temp.k('e' || p_k), pg_temp.k(p_k), p_loc, true);
    insert into public.per_contratos (ficha_id, location_id, ingreso) values (pg_temp.k(p_k), p_loc, '2026-01-01');
  end if; end $f$;
select pg_temp.persona(x, 'p351a') from unnest(array['A', 'B', 'C', 'D', 'E', 'G']) x;
select pg_temp.persona('Z', 'p351b'); select pg_temp.persona('S', 'p351a', 'runner', null, false); select pg_temp.persona('KK', 'p351a', 'cocina', 'COCINA');

create function pg_temp.fac(p_n text, p_ts text, p_serv numeric, p_estado text default 'C', p_loc text default 'p351a') returns void language sql as $f$
  insert into public.pos_ndf_tickets (local, numero_factura, fecha_registra, estado, canal, registrado_por, con_servicio, servicio_crc, pax_alerta) values (p_loc, p_n, (p_ts || ' -06')::timestamptz, p_estado, 'salon', 'cajero', p_serv > 0, p_serv, 'ok') $f$;
-- h('A:360:2026-12-01', …) → las horas en minutos
create function pg_temp.h(variadic p text[]) returns jsonb language sql as $f$
  select coalesce(jsonb_agg(jsonb_build_object('persona', pg_temp.k(split_part(x, ':', 1)), 'minutos', split_part(x, ':', 2)::int, 'jornada', split_part(x, ':', 3))), '[]') from unnest(p) x $f$;
create function pg_temp.calc(p_q text, p_d date, p_a date, p_h jsonb, p_loc text default 'p351a') returns jsonb language sql as $f$ select pg_temp.como(p_q, format('public.per_servicio_calcular(%L, %L, %L, %L::jsonb)', p_loc, p_d, p_a, p_h)) $f$;
create function pg_temp.de(p jsonb, p_k text) returns jsonb language sql as $f$ select x from jsonb_array_elements(p->'personas') x where x->>'ficha' = pg_temp.k(p_k)::text $f$;
create function pg_temp.tot(p jsonb, variadic p_k text[]) returns text language sql as $f$ select string_agg(coalesce(pg_temp.de(p, x)->>'total', '-'), ' ' order by i) from unnest(p_k) with ordinality u(x, i) $f$;
create function pg_temp.ver(p_loc text default 'p351a') returns bigint language sql as $f$ select public._per_servicio_version(p_loc) $f$;
create function pg_temp.lista(variadic p text[]) returns jsonb language sql as $f$ select jsonb_agg(jsonb_build_object('ficha', pg_temp.k(split_part(x, ':', 1)), 'participa', split_part(x, ':', 2) = 'si')) from unnest(p) x $f$;
create function pg_temp.part(p_q text, p_desde date, p_l jsonb, p_v bigint default null, p_loc text default 'p351a') returns jsonb language sql as $f$
  select pg_temp.como(p_q, format('public.per_servicio_participa_guardar(%L, %s, %L, %L::jsonb)', p_loc, coalesce(p_v, pg_temp.ver(p_loc)), p_desde, p_l)) $f$;
create function pg_temp.regla(p_q text, p_desde date, p_v bigint default null, p_loc text default 'p351a') returns jsonb language sql as $f$ select pg_temp.como(p_q, format('public.per_servicio_regla_guardar(%L, %s, %L)', p_loc, coalesce(p_v, pg_temp.ver(p_loc)), p_desde)) $f$;
create function pg_temp.vista(p_q text, p_d date, p_a date, p_prueba jsonb default null, p_loc text default 'p351a') returns jsonb language sql as $f$ select pg_temp.como(p_q, format('public.per_servicio_vista(%L, %L, %L, %L::jsonb)', p_loc, p_d, p_a, p_prueba)) $f$;

-- ── P · permisos, con el JWT de cada rol ──
select pg_temp.r('P01 encargado, cajero, personal, cuenta inactiva y anon: las cinco funciones, 42501 y ninguna fila', bool_and(pg_temp.err(x) = '42501' and x ->> 'personas' is null), string_agg(q || ' ' || x::text, ' | ') filter (where pg_temp.err(x) is distinct from '42501'))
  from unnest(array['MA', 'CA', 'SA', 'BA', 'BB', 'RU', 'KO', 'IN', null]) q
  cross join lateral (values (pg_temp.como(q, $$public.per_servicio_regla('p351a')$$)), (pg_temp.calc(q, '2026-12-01', '2026-12-02', '[]')), (pg_temp.vista(q, '2026-12-01', '2026-12-02')),
    (pg_temp.regla(q, '2026-12-01')), (pg_temp.part(q, '2026-12-01', pg_temp.lista('A:si')))) v(x);
select pg_temp.r('P02 nadie lee ni escribe las tablas directo, tampoco el dueño', bool_and(pg_temp.err(pg_temp.como(q, s)) = '42501')) from unnest(array['OW', 'CO', 'MA', 'CA', 'SA', null]) q
  cross join unnest(array['(select count(*) from public.per_reglas_servicio)', '(select count(*) from public.per_servicio_participa)']) s;
select pg_temp.r('P03 las internas no se llaman desde la app', bool_and(not has_function_privilege(r, p.oid, 'execute')) and count(*) = 18, count(*)::text) from pg_proc p cross join unnest(array['anon', 'authenticated']) r where p.pronamespace = 'public'::regnamespace and p.proname like '\_per\_servicio\_%';
select pg_temp.r('P04 el contador ve y calcula, y no cambia la regla ni quién participa', pg_temp.como('CO', $$public.per_servicio_regla('p351a')$$)->'puede_cambiar' = 'false' and pg_temp.err(pg_temp.calc('CO', '2026-12-01', '2026-12-02', '[]')) is null
  and pg_temp.err(pg_temp.regla('CO', '2026-12-01')) = '42501' and pg_temp.err(pg_temp.part('CO', '2026-12-01', pg_temp.lista('A:si'))) = '42501' and pg_temp.ver() = 0);
create function pg_temp.err_de(p_sql text) returns text language plpgsql as $f$ begin execute p_sql; return 'pasó'; exception when others then return sqlstate; end $f$;

-- ── R · la regla y quién participa ──
select pg_temp.fac('100', '2026-12-01 13:00', 90000);
select pg_temp.r('R01 sin regla cargada no se reparte: se informa', v->'control'->>'repartido' = '0' and v->'sin_repartir'->0->>'motivo' = 'sin_regla' and (v->'sin_repartir'->0->>'monto')::numeric = 90000 and (v->'control'->>'cuadra')::boolean, v::text) from (select pg_temp.calc('OW', '2026-12-01', '2026-12-01', pg_temp.h('A:360:2026-12-01')) v) q;
select pg_temp.r('R02 el dueño pone la regla: queda quién, cuándo y desde', v->>'regla_desde' = '2026-12-01' and v->'cambios'->0->>'por' = 'Ficticio 351 OW' and v->'cambios'->0->>'en' is not null, v::text) from (select pg_temp.regla('OW', '2026-12-01') v) q;
select pg_temp.r('R02b y en la tabla queda la cuenta de quien la cargó', (select count(*) = 1 and bool_and(por = pg_temp.k('OW')) from public.per_reglas_servicio));
select pg_temp.r('R03 sin definir no cobra, no cuenta en el divisor, y se avisa por nombre', v->'sin_definir' = '["PERSONA A"]' and pg_temp.tot(v, 'A') = '0' and v->'sin_repartir'->0->>'motivo' = 'sin_horas', v::text) from (select pg_temp.calc('OW', '2026-12-01', '2026-12-01', pg_temp.h('A:360:2026-12-01')) v) q;
select pg_temp.r('R04 quién participa, con fecha y rastro', (select x->'participa' = 'true' and x->>'desde' = '2026-12-01' from jsonb_array_elements(v->'personas') x where x->>'ficha' = pg_temp.k('A')::text)
  and (select x->'participa' = 'null' from jsonb_array_elements(v->'personas') x where x->>'ficha' = pg_temp.k('E')::text) and jsonb_array_length(v->'cambios') = 5, v::text) from (select pg_temp.part('OW', '2026-12-01', pg_temp.lista('A:si', 'B:si', 'C:no', 'D:si')) v) q;
select pg_temp.r('R05 dos a la vez: el segundo se entera de que cambió', v->>'detalle' = 'cambio' and w->>'detalle' = 'cambio') from (select pg_temp.part('OW', '2026-12-01', pg_temp.lista('A:no'), 1) v, pg_temp.regla('OW', '2026-11-01', 1) w) q;
select pg_temp.r('R06 no se cambia ni se borra lo cargado, ni como dueño de la base', bool_and(pg_temp.err_de(s) = '42501')) from unnest(array['update public.per_reglas_servicio set desde = desde + 1', 'delete from public.per_reglas_servicio', 'update public.per_servicio_participa set participa = not participa', 'delete from public.per_servicio_participa']) s;
select pg_temp.r('R07 se rechaza: otro local, repetida, sin sí/no, vacía, la fila COCINA, fecha rara', bool_and(pg_temp.err(pg_temp.part('OW', coalesce(d, '2026-12-01'), l)) = '22023'))
  from (values (pg_temp.lista('Z:si'), null::date), (pg_temp.lista('A:si', 'A:no'), null), (jsonb_build_array(jsonb_build_object('ficha', pg_temp.k('A'))), null), ('[]', null), (pg_temp.lista('KK:si'), null), (pg_temp.lista('A:si'), '2019-01-01'), (pg_temp.lista('A:si'), '2031-01-01')) t(l, d);
select pg_temp.r('R08 la fila COCINA no sale en la lista de quién participa', not v->'personas' @> '[{"nombre": "COCINA"}]' and jsonb_array_length(v->'personas') = 6, v::text) from (select pg_temp.como('CO', $$public.per_servicio_regla('p351a')$$) v) q;
select pg_temp.r('R09 volver a poner la misma fecha de la regla se rechaza: ya rige', pg_temp.err(pg_temp.regla('OW', '2026-12-05')) = '22023');

-- ── C · la cuenta ──
create function pg_temp.c01() returns jsonb language sql as $f$ select pg_temp.calc('OW', '2026-12-01', '2026-12-01', pg_temp.h('A:360:2026-12-01', 'B:240:2026-12-01', 'C:420:2026-12-01')) $f$;
select pg_temp.r('C01 ₡90.000, A 6 h y B 4 h participan, C 7 h no: 54.000, 36.000 y 0', pg_temp.tot(v, 'A', 'B', 'C') = '54000 36000 0' and (v->'control'->>'repartido')::numeric = 90000 and (v->'control'->>'cuadra')::boolean and v->'sin_repartir' = '[]', v::text) from (select pg_temp.c01() v) q;
create function pg_temp.c02() returns jsonb language sql as $f$ select pg_temp.calc('CO', '2026-12-01', '2026-12-01', pg_temp.h('C:420:2026-12-01')) $f$;
select pg_temp.r('C02 solo C: ₡0 y 90.000 sin repartir', pg_temp.tot(v, 'C') = '0' and v->'sin_repartir' = '[{"dia": "2026-12-01", "monto": 90000, "motivo": "sin_horas"}]' and v->'control'->>'repartido' = '0' and (v->'control'->>'cuadra')::boolean, v::text) from (select pg_temp.c02() v) q;
select pg_temp.fac('200', '2026-12-02 20:00', 100000);
create function pg_temp.c03() returns jsonb language sql as $f$ select pg_temp.calc('OW', '2026-12-02', '2026-12-02', pg_temp.h('A:300:2026-12-02', 'B:300:2026-12-02', 'D:300:2026-12-02')) $f$;
create function pg_temp.tres(p jsonb) returns text language sql as $f$ select string_agg(x->>'total', ' ' order by (x->>'total')::numeric) from jsonb_array_elements(p->'personas') x $f$;
select pg_temp.r('C03 tres iguales sobre 100.000: 33.333, 33.333 y 33.334, y el que sobra va siempre al mismo', pg_temp.tres(v) = '33333 33333 33334' and (v->'control'->>'repartido')::numeric = 100000 and v = pg_temp.calc('OW', '2026-12-02', '2026-12-02', pg_temp.h('D:300:2026-12-02', 'B:300:2026-12-02', 'A:300:2026-12-02')), v::text) from (select pg_temp.c03() v) q;
select pg_temp.fac('300', '2026-12-03 19:00', 10000); select pg_temp.fac('301', '2026-12-04 00:40', 5000); select pg_temp.fac('302', '2026-12-04 04:59:59', 300); select pg_temp.fac('400', '2026-12-04 05:00', 7000);
create function pg_temp.c04() returns jsonb language sql as $f$ select pg_temp.calc('OW', '2026-12-03', '2026-12-03', pg_temp.h('A:60:2026-12-03')) $f$;
select pg_temp.r('C04 la de las 00:40 va a la jornada anterior; la de las 05:00 ya es de la nueva', pg_temp.tot(v, 'A') = '15300' and pg_temp.tot(w, 'A') = '7000' and (v->'control'->>'cuadra')::boolean and (w->'control'->>'cuadra')::boolean, v::text)
  from (select pg_temp.c04() v, pg_temp.calc('OW', '2026-12-04', '2026-12-04', pg_temp.h('A:60:2026-12-04')) w) q;
-- cambio a mitad: B participa hasta el 6 y deja de participar el 7; C, al revés
select pg_temp.fac('500', '2026-12-05 12:00', 30000); select pg_temp.fac('600', '2026-12-06 12:00', 30000); select pg_temp.fac('700', '2026-12-07 12:00', 30000);
select pg_temp.part('OW', '2026-12-07', pg_temp.lista('B:no', 'C:si'));
create function pg_temp.c05() returns jsonb language sql as $f$ select pg_temp.calc('OW', '2026-12-05', '2026-12-07', (select pg_temp.h(variadic array_agg(p || ':300:2026-12-0' || d)) from unnest(array['A', 'B', 'C']) p, generate_series(5, 7) d)) $f$;
select pg_temp.r('C05 cambio a mitad de quincena: cada día con lo vigente', pg_temp.tot(v, 'A', 'B', 'C') = '45000 30000 15000' and pg_temp.de(v, 'B')->>'participa' = 'cambia' and pg_temp.de(v, 'B')->'dias'->2->>'cuota' = '0.0000' and pg_temp.de(v, 'C')->'dias'->2->>'cuota' = '15000.0000', v::text) from (select pg_temp.c05() v) q;
select pg_temp.fac('800', '2026-12-08 12:00', 20000); select pg_temp.fac('801', '2026-12-08 13:00', 55000, 'X'); select pg_temp.fac('802', '2026-12-08 13:30', 44000, 'R');
create function pg_temp.c06() returns jsonb language sql as $f$ select pg_temp.calc('OW', '2026-12-08', '2026-12-08', pg_temp.h('A:60:2026-12-08')) $f$;
select pg_temp.r('C06 la anulada (y la rara) no suma, y se cuenta cuántas', pg_temp.tot(v, 'A') = '20000' and v->'control'->>'pos' = '20000' and v->'control'->>'facturas_anuladas' = '1', v::text) from (select pg_temp.c06() v) q;
-- dos locales
select pg_temp.fac('100', '2026-12-01 13:00', 11000, 'C', 'p351b'); select pg_temp.regla('OW', '2026-12-01', null, 'p351b'); select pg_temp.part('OW', '2026-12-01', pg_temp.lista('Z:si'), null, 'p351b');
create function pg_temp.c07() returns boolean language sql as $f$ select pg_temp.tot(pg_temp.calc('OW', '2026-12-01', '2026-12-01', pg_temp.h('Z:60:2026-12-01'), 'p351b'), 'Z') = '11000' and pg_temp.tot(pg_temp.c01(), 'A', 'B') = '54000 36000'
  and pg_temp.err(pg_temp.calc('OW', '2026-12-01', '2026-12-01', pg_temp.h('Z:60:2026-12-01'))) = '22023' $f$;
select pg_temp.r('C07 dos locales no se mezclan: ni la venta, ni la regla, ni las personas', pg_temp.c07());
insert into public.per_contratos (ficha_id, location_id, ingreso) values (pg_temp.k('A'), 'p351b', '2026-01-01');
create function pg_temp.c08() returns boolean language sql as $f$ select pg_temp.de(pg_temp.calc('OW', '2026-12-01', '2026-12-01', pg_temp.h('A:60:2026-12-01'), 'p351b'), 'A')->>'participa' = 'sin_definir' $f$;
select pg_temp.r('C08 quien trabaja en los dos: participar en uno no vale en el otro', pg_temp.c08());
create function pg_temp.c09() returns jsonb language sql as $f$ select pg_temp.calc('OW', '2026-12-01', '2026-12-01', pg_temp.h('A:200:2026-12-01', 'B:240:2026-12-01', 'A:160:2026-12-01')) $f$;
select pg_temp.r('C09 horas repetidas del mismo día se suman', pg_temp.tot(v, 'A', 'B') = '54000 36000' and jsonb_array_length(v->'personas') = 2 and pg_temp.de(v, 'A')->>'minutos' = '360', v::text) from (select pg_temp.c09() v) q;
create function pg_temp.c10() returns jsonb language sql as $f$ select pg_temp.calc('OW', '2026-12-08', '2026-12-10', pg_temp.h('A:60:2026-12-08', 'A:60:2026-12-09')) $f$;
select pg_temp.r('C10 falta la venta de un día: se informa, y la cuota de ese día no es cero sino vacía', v->'falta_venta' = '["2026-12-09", "2026-12-10"]' and v->'dias'->1->'servicio' = 'null' and pg_temp.de(v, 'A')->'dias'->1->'cuota' = 'null' and pg_temp.tot(v, 'A') = '20000', v::text) from (select pg_temp.c10() v) q;
select pg_temp.fac('1100', '2026-12-11 12:00', 0);
select pg_temp.r('C11 un día con facturas sin 10 % es un cero de verdad: no figura como falta', v->'falta_venta' = '[]' and v->'dias'->0->>'servicio' = '0' and v->'sin_repartir' = '[]' and (v->'control'->>'cuadra')::boolean, v::text) from (select pg_temp.calc('OW', '2026-12-11', '2026-12-11', '[]') v) q;
select pg_temp.r('C12 un día sin repartir no se arrastra al siguiente', pg_temp.tot(v, 'A') = '100000' and (v->'control'->>'sin_repartir')::numeric = 90000 and (v->'control'->>'pos')::numeric = 190000 and (v->'control'->>'cuadra')::boolean, v::text) from (select pg_temp.calc('OW', '2026-12-01', '2026-12-02', pg_temp.h('A:60:2026-12-02')) v) q;
select pg_temp.r('C13 lo que se rechaza: minutos con decimales, negativos o texto; más de 24 h; otro período; alguien desconocido; más de 62 días', bool_and(pg_temp.err(x) = '22023'), string_agg(x::text, ' | ') filter (where pg_temp.err(x) is distinct from '22023')) from (
  select pg_temp.calc('OW', '2026-12-01', '2026-12-01', jsonb_build_array(jsonb_build_object('persona', pg_temp.k('A'), 'jornada', '2026-12-01', 'minutos', m))) x from unnest(array['60.5', '-60', '"60"', 'null', '1441']::jsonb[]) m
  union all select pg_temp.calc('OW', '2026-12-01', '2026-12-01', pg_temp.h('A:800:2026-12-01', 'A:700:2026-12-01')) union all select pg_temp.calc('OW', '2026-12-01', '2026-12-01', pg_temp.h('A:60:2026-12-02'))
  union all select pg_temp.calc('OW', '2026-12-01', '2026-12-01', pg_temp.h('NADIE:60:2026-12-01')) union all select pg_temp.calc('OW', '2026-10-01', '2026-12-31', '[]') union all select pg_temp.calc('OW', '2026-12-02', '2026-12-01', '[]') union all select pg_temp.calc('OW', '2026-12-01', '2026-12-01', null)) q;
-- redondeo del período, una sola vez: 3 días de 100,20 entre tres iguales = 300,60 → 301
select pg_temp.fac('12' || d, '2026-12-' || d || ' 12:00', 100.20) from generate_series(12, 14) d;
create function pg_temp.c14() returns jsonb language sql as $f$ select pg_temp.calc('OW', '2026-12-12', '2026-12-14', (select pg_temp.h(variadic array_agg(p || ':300:2026-12-' || d)) from unnest(array['A', 'C', 'D']) p, generate_series(12, 14) d)) $f$;
select pg_temp.r('C14 se redondea el período, no el día: 3 × ₡100,20 entre tres = 301 (por día daría 300 o 297)', pg_temp.tres(v) = '100 100 101' and v->'control'->>'repartido' = '301' and (v->'control'->>'cuadra')::boolean and pg_temp.de(v, 'A')->'dias'->0->>'cuota' = '33.4000', v::text) from (select pg_temp.c14() v) q;
-- mayor resto: pesos 1, 2 y 4 sobre 100.000 → 14285,71 28571,43 57142,86: los dos que sobran van a 1 y a 4
create function pg_temp.c15() returns jsonb language sql as $f$ select pg_temp.calc('OW', '2026-12-02', '2026-12-02', pg_temp.h('A:60:2026-12-02', 'B:120:2026-12-02', 'D:240:2026-12-02')) $f$;
select pg_temp.r('C15 los colones que sobran van por mayor resto', pg_temp.tot(v, 'A', 'B', 'D') = '14286 28571 57143', v::text) from (select pg_temp.c15() v) q;
select pg_temp.r('C16 participa y no tiene horas: se avisa', v->'sin_horas' = '["PERSONA D"]', v->>'sin_horas') from (select pg_temp.c01() v) q;

-- quincenas al azar, contra otra cuenta hecha aparte: suma exacta, nadie se mueve ₡1, y cada cuota es la de la regla
select setseed(0.351);
insert into public.locations (id, name) values ('p351r', 'Azar'); select pg_temp.persona('R' || i, 'p351r') from generate_series(1, 9) i;
select pg_temp.regla('OW', '2026-01-01', null, 'p351r'); select pg_temp.part('OW', '2026-01-01', (select pg_temp.lista(variadic array_agg('R' || i || case when i <= 7 then ':si' else ':no' end)) from generate_series(1, 9) i), null, 'p351r');
select pg_temp.fac('R' || d || '-' || i, (date '2026-06-01' + d)::text || ' ' || lpad((8 + (random() * 15)::int)::text, 2, '0') || ':10', round((random() * 40000)::numeric, 2), 'C', 'p351r') from generate_series(0, 60) d, generate_series(1, 6) i;
create temp table _hr on commit drop as select 'R' || i as p, (date '2026-06-01' + d) as dia, (random() * 599 + 1)::int as m from generate_series(1, 9) i, generate_series(0, 60) d where random() < 0.6;
create function pg_temp.azar(p_i int) returns boolean language sql as $f$
  with r as (select date '2026-06-01' + (p_i * 7) % 47 as a), x as (select a, a + 14 as b from r),
  v as (select pg_temp.calc('OW', x.a, x.b, (select jsonb_agg(jsonb_build_object('persona', pg_temp.k(p), 'jornada', dia, 'minutos', m)) from _hr where dia between x.a and x.b), 'p351r') as v from x),
  s as (select (fecha_registra at time zone 'America/Costa_Rica' - interval '5 hours')::date dia, sum(servicio_crc) s from public.pos_ndf_tickets where local = 'p351r' group by 1),
  g as (select dia, sum(m) m from _hr where p not in ('R8', 'R9') group by 1),
  e as (select h.p, sum(case when h.p in ('R8', 'R9') then 0 else s.s * h.m / g.m end) as ex from _hr h join s using (dia) join g using (dia), x where h.dia between x.a and x.b group by 1),
  t as (select sum(s.s) t from s join g using (dia), x where s.dia between x.a and x.b)
  select (select bool_and(abs((pg_temp.de(v.v, e.p)->>'total')::numeric - e.ex) < 1 and abs((pg_temp.de(v.v, e.p)->>'exacto')::numeric - e.ex) < 0.001) from e, v)
     and (select sum((y->>'total')::numeric) from v, jsonb_array_elements(v.v->'personas') y) = (select round(t) from t) and (select (v.v->'control'->>'cuadra')::boolean from v) $f$;
select pg_temp.r('C17 47 quincenas al azar contra otra cuenta: suma exacta y nadie se mueve ₡1', bool_and(pg_temp.azar(i)), string_agg(i::text, ' ') filter (where not pg_temp.azar(i))) from generate_series(0, 46) i;

-- ── E · en curso y por venir ──
create function pg_temp.hoyj() returns date language sql as $f$ select public._pos_jornada(now()) $f$;
insert into public.pos_ndf_tickets (local, numero_factura, fecha_registra, estado, canal, registrado_por, con_servicio, servicio_crc, pax_alerta) values ('p351a', '9000', now(), 'C', 'salon', 'cajero', true, 1000, 'ok');
select pg_temp.r('E01 hoy está en curso; mañana, por venir: no «falta»', v->'dias'->0->'en_curso' = 'true' and v->'dias'->1->>'estado' = 'por_venir' and v->'falta_venta' = '[]', v::text) from (select pg_temp.calc('OW', pg_temp.hoyj(), pg_temp.hoyj() + 1, '[]') v) q;
insert into public.pos_ndf_cursor (local, last_poll_at) values ('p351a', '2026-12-07 15:00-06') on conflict (local) do update set last_poll_at = excluded.last_poll_at;
select pg_temp.r('E02 si el PoS dejó de mandar a media jornada, ese día queda «en curso» aunque ya pasó', v->'dias'->0->'en_curso' = 'false' and v->'dias'->1->'en_curso' = 'true', v->>'dias') from (select pg_temp.calc('OW', '2026-12-06', '2026-12-07', '[]') v) q;
delete from public.pos_ndf_cursor where local = 'p351a';

-- ── V · la vista previa, con las horas de Propinas ──
create function pg_temp.turno(p_k text, p_dia date, p_t text, p_estado text default 'closed', p_loc text default 'p351a') returns void language sql as $f$
  insert into public.tip_sessions (id, session_date, shift_type, opened_by, status, location_id) values (pg_temp.k('t' || p_k), p_dia, p_t, pg_temp.k('OW'), p_estado::public.session_status, p_loc) $f$;
create function pg_temp.hs(p_t text, p_e text, p_h numeric) returns void language sql as $f$ insert into public.tip_entries (session_id, employee_id, hours_worked) values (pg_temp.k('t' || p_t), pg_temp.k('e' || p_e), p_h) $f$;
select pg_temp.turno('1', '2026-12-01', 'AM'); select pg_temp.turno('2', '2026-12-01', 'PM'); select pg_temp.turno('3', '2026-12-02', 'AM', 'open');
select pg_temp.hs('1', 'A', 2.5); select pg_temp.hs('2', 'A', 3.5); select pg_temp.hs('2', 'B', 4); select pg_temp.hs('2', 'C', 7); select pg_temp.hs('2', 'KK', 8); select pg_temp.hs('2', 'S', 1.25); select pg_temp.hs('3', 'A', 9);
create function pg_temp.v01() returns jsonb language sql as $f$ select pg_temp.vista('CO', '2026-12-01', '2026-12-02') $f$;
select pg_temp.r('V01 los dos turnos del día se suman; el abierto no entra y se avisa', pg_temp.tot(v->'ahora', 'A', 'B', 'C') = '54000 36000 0' and v->'nuevo' = v->'ahora' and v->'aparte'->>'turnos_abiertos' = '1' and v->>'fuente' = 'propinas', v::text) from (select pg_temp.v01() v) q;
select pg_temp.r('V02 la fila única de Cocina y quien no tiene ficha van aparte: no entran en la cuenta', v->'aparte'->'cocina' = '{"minutos": 480, "dias": 1}' and v->'aparte'->'sin_ficha' = '[{"nombre": "PERSONA S", "minutos": 75}]' and jsonb_array_length(v->'ahora'->'personas') = 3, v->>'aparte') from (select pg_temp.v01() v) q;
create function pg_temp.v03() returns jsonb language sql as $f$ select pg_temp.vista('OW', '2026-12-01', '2026-12-01', jsonb_build_object('desde', '2026-12-01', 'participan', pg_temp.lista('B:no', 'C:si'))) $f$;
select pg_temp.r('V03 la prueba cambia «nuevo» y no «ahora», y no guarda nada', pg_temp.tot(v->'ahora', 'A', 'B', 'C') = '54000 36000 0' and pg_temp.tot(v->'nuevo', 'A', 'B', 'C') = '41538 0 48462' and pg_temp.ver() = a, v::text) from (select pg_temp.ver() a) z, lateral (select pg_temp.v03() v) q;
select pg_temp.r('V04 la prueba desde un día posterior no toca los días de antes', v->'nuevo' = v->'ahora') from (select pg_temp.vista('OW', '2026-12-01', '2026-12-01', jsonb_build_object('desde', '2026-12-02', 'participan', pg_temp.lista('A:no'))) v) q;
create function pg_temp.v05() returns boolean language plpgsql as $f$ declare n jsonb; g jsonb; begin
  n := pg_temp.vista('OW', '2026-12-01', '2026-12-01', jsonb_build_object('desde', '2026-12-01', 'participan', pg_temp.lista('B:no', 'C:si')))->'nuevo';
  begin perform pg_temp.part('OW', '2026-12-01', pg_temp.lista('B:no', 'C:si')); g := pg_temp.vista('OW', '2026-12-01', '2026-12-01')->'ahora'; raise exception 'deshacer'; exception when others then if sqlerrm <> 'deshacer' then raise; end if; end;
  return n = g and n is not null; end $f$;
select pg_temp.r('V05 lo que muestra la prueba es lo mismo que da guardarla', pg_temp.v05());
select pg_temp.r('V06 sin regla, «ahora» viene vacío y con la fecha de prueba se ve el nuevo', v->'ahora' = 'null' and v->'nuevo'->'dias'->0->>'estado' = 'se_reparte', v::text) from (
  select pg_temp.fac('N1', '2026-11-20 12:00', 5000), pg_temp.turno('9', '2026-11-20', 'PM'), pg_temp.hs('9', 'G', 5)) z, lateral (select pg_temp.vista('OW', '2026-11-20', '2026-11-20', jsonb_build_object('regla_desde', '2026-11-20', 'desde', '2026-11-20', 'participan', pg_temp.lista('G:si'))) v) q;
select pg_temp.r('V07 una prueba mal escrita se rechaza', bool_and(pg_temp.err(pg_temp.vista('OW', '2026-12-01', '2026-12-01', x)) = '22023')) from unnest(array['[]', '{"participan": []}', '{"desde": "ayer"}', jsonb_build_object('desde', '2026-12-01', 'participan', pg_temp.lista('Z:si'))::text, jsonb_build_object('participan', pg_temp.lista('A:si'))::text]::jsonb[]) x;

-- ── U · dos fichas de la misma persona que se juntaron ──
select pg_temp.part('OW', '2026-12-01', pg_temp.lista('G:si'));
create function pg_temp.u01() returns boolean language plpgsql as $f$ declare v jsonb; begin
  perform pg_temp.como('OW', format('public.per_unir(%L, %L, %L)', pg_temp.k('E'), 'p351a', pg_temp.k('eG')));
  if (select unida_a from public.per_fichas where id = pg_temp.k('G')) is distinct from pg_temp.k('E') then return null; end if;
  v := pg_temp.calc('OW', '2026-12-01', '2026-12-01', pg_temp.h('G:100:2026-12-01', 'E:200:2026-12-01'));
  return pg_temp.tot(v, 'E') = '90000' and jsonb_array_length(v->'personas') = 1 and (select x->'participa' = 'true' from jsonb_array_elements(pg_temp.como('OW', $$public.per_servicio_regla('p351a')$$)->'personas') x where x->>'ficha' = pg_temp.k('E')::text); end $f$;
create function pg_temp.u02() returns boolean language plpgsql as $f$ begin perform pg_temp.part('OW', '2026-12-01', pg_temp.lista('E:no')); if not pg_temp.u01_junta() then return null; end if;
  return pg_temp.de(pg_temp.calc('OW', '2026-12-01', '2026-12-01', pg_temp.h('E:200:2026-12-01')), 'E')->>'participa' = 'no'; end $f$;
create function pg_temp.u01_junta() returns boolean language plpgsql as $f$ begin perform pg_temp.como('OW', format('public.per_unir(%L, %L, %L)', pg_temp.k('E'), 'p351a', pg_temp.k('eG'))); return (select unida_a = pg_temp.k('E') from public.per_fichas where id = pg_temp.k('G')); end $f$;
create function pg_temp.suelto(p_f text) returns boolean language plpgsql as $f$ declare v boolean; begin begin execute 'select ' || p_f into v; raise exception 'deshacer'; exception when others then if sqlerrm <> 'deshacer' then raise; end if; end; return v; end $f$;
select pg_temp.r('U01 al juntar dos fichas no se pierde que participaba, y las horas de las dos se suman', pg_temp.suelto('pg_temp.u01()'));
select pg_temp.r('U02 si las dos tenían algo cargado, manda la ficha que quedó', pg_temp.suelto('pg_temp.u02()'));

-- la lista muestra todos los tramos: cargar uno anterior a otro no se pierde de vista, y con la misma fecha vale el último
create function pg_temp.tramos(p_f text) returns jsonb language sql as $f$ select x->'tramos' from jsonb_array_elements(pg_temp.como('OW', $$public.per_servicio_regla('p351a')$$)->'personas') x where x->>'ficha' = pg_temp.k(p_f)::text $f$;
create function pg_temp.t01() returns boolean language plpgsql as $f$ begin
  perform pg_temp.part('OW', '2026-12-16', pg_temp.lista('E:si')); perform pg_temp.part('OW', '2026-12-01', pg_temp.lista('E:no'));
  perform pg_temp.part('OW', public._per_hoy() + 30, pg_temp.lista('E:no')); perform pg_temp.part('OW', public._per_hoy() + 30, pg_temp.lista('E:si'));
  return pg_temp.tramos('E') = jsonb_build_array(jsonb_build_object('desde', '2026-12-01', 'participa', false), jsonb_build_object('desde', '2026-12-16', 'participa', true), jsonb_build_object('desde', public._per_hoy() + 30, 'participa', true)); end $f$;
create function pg_temp.t02() returns boolean language plpgsql as $f$ begin perform pg_temp.part('OW', '2026-12-20', pg_temp.lista('G:no')); perform pg_temp.part('OW', '2026-12-10', pg_temp.lista('E:no')); if not pg_temp.u01_junta() then return null; end if;
  return pg_temp.tramos('E') = '[{"desde": "2026-12-01", "participa": true}, {"desde": "2026-12-10", "participa": false}]'; end $f$;
select pg_temp.r('T01 todos los tramos, en orden; con la misma fecha, el último', pg_temp.suelto('pg_temp.t01()'));
select pg_temp.r('T02 dos fichas juntas: los tramos son los que usa la cuenta', pg_temp.suelto('pg_temp.t02()'));

-- ── X · mutaciones: cada una rompe una regla y su chequeo tiene que caer ──
create temp table _m351 (mut text, cae boolean) on commit drop;
create function pg_temp.mutar(p_nombre text, p_fn text, p_de text, p_a text, p_chequeo text) returns void language plpgsql as $f$
declare v_def text; v_ok boolean; v_antes boolean; v_e text; begin
  begin execute 'select (' || p_chequeo || ')' into v_antes; raise exception 'X'; exception when others then if sqlerrm <> 'X' then v_antes := false; end if; end;
  begin
    select pg_get_functiondef(p_fn::regprocedure) into v_def;
    if position(p_de in v_def) = 0 then raise exception 'ancla no encontrada'; end if;
    execute replace(v_def, p_de, p_a);
    execute 'select (' || p_chequeo || ')' into v_ok;
    raise exception '%', case when v_ok then 'MUT:se_cumple' else 'MUT:cae' end;
  exception when others then v_e := sqlerrm; end;
  insert into _m351 values (p_nombre || case when v_antes is not true then ' (el chequeo no se cumple sin mutar)' when v_e like 'MUT:%' then '' else ' (' || left(v_e, 90) || ')' end, coalesce(v_antes and v_e = 'MUT:cae', false));
end $f$;
create function pg_temp.mc(p_n text, p_de text, p_a text, p_ch text) returns void language sql as $f$ select pg_temp.mutar(p_n, 'public._per_servicio_cuenta(text,date,date,jsonb,jsonb)', p_de, p_a, p_ch) $f$;
select pg_temp.mc('X01 quien no participa cuenta en el divisor', 'from h where participa group by dia', 'from h group by dia', $$pg_temp.tot(pg_temp.c01(), 'A', 'B') = '54000 36000'$$);
select pg_temp.mc('X02 quien no participa cobra', 'when h.participa is true then', 'when true then', $$pg_temp.tot(pg_temp.c01(), 'C') = '0'$$);
select pg_temp.mc('X03 suma las anuladas', $$t.estado = 'C'$$, $$t.estado in ('C', 'X')$$, $$pg_temp.tot(pg_temp.c06(), 'A') = '20000'$$);
select pg_temp.mc('X04 el día corta a medianoche', 'public._pos_jornada(t.fecha_registra)', $$(t.fecha_registra at time zone 'America/Costa_Rica')::date$$, $$pg_temp.tot(pg_temp.c04(), 'A') = '15300'$$);
select pg_temp.mc('X05 la ventana corta a medianoche', $$(p_hasta + 1 + time '05:00')$$, $$(p_hasta + 1 + time '00:00')$$, $$pg_temp.tot(pg_temp.c04(), 'A') = '15300'$$);
select pg_temp.mc('X06 mezcla locales en la venta', 't.local = p_local and', '', 'pg_temp.c07()');
select pg_temp.mc('X07 acepta horas de alguien de otro local', 'and c.location_id = p_local)) then', ')) then', 'pg_temp.c07()');
select pg_temp.mc('X08 participar en un local vale en todos', 'on u.ficha = s.ficha_id where s.location_id = p_local', 'on u.ficha = s.ficha_id', 'pg_temp.c08()');
select pg_temp.mc('X09 vale lo último cargado, no lo vigente ese día', 's.ficha = q.ficha and s.desde <= q.dia order by', 's.ficha = q.ficha order by', $$pg_temp.tot(pg_temp.c05(), 'A', 'B', 'C') = '45000 30000 15000'$$);
select pg_temp.mc('X11 no reparte lo que sobra', 'then 1 else 0 end as total', 'then 0 else 0 end as total', $$pg_temp.tres(pg_temp.c03()) = '33333 33333 33334'$$);
select pg_temp.mc('X12 el que sobra va por menor resto', 'order by exacto - floor(exacto) desc, ficha', 'order by exacto - floor(exacto), ficha', $$pg_temp.tot(pg_temp.c15(), 'A', 'B', 'D') = '14286 28571 57143'$$);
select pg_temp.mc('X13 redondea cada día', 'd.servicio::numeric(38, 20) * h.minutos / d.minutos', 'round(d.servicio::numeric(38, 20) * h.minutos / d.minutos)', $$pg_temp.c14()->'control'->'cuadra' = 'true' and pg_temp.de(pg_temp.c14(), 'A')->'dias'->0->>'cuota' = '33.4000'$$);
select pg_temp.mc('X14 la falta de venta pasa por cero', $$when v.dia is null then 'falta_venta'$$, '', $$pg_temp.c10()->'falta_venta' = '["2026-12-09", "2026-12-10"]'$$);
select pg_temp.mc('X15 lo no repartido no se informa', $$where d.estado in ('sin_horas', 'sin_regla') and$$, 'where false and', $$jsonb_array_length(pg_temp.c02()->'sin_repartir') = 1$$);
select pg_temp.mc('X16 lo no repartido se reparte igual', $$filter (where estado = 'se_reparte'), 0) as repartible$$, ', 0) as repartible', $$pg_temp.c02()->'control'->>'a_repartir' = '0'$$);
select pg_temp.mc('X17 horas repetidas: se queda con una', $$(x->>'jornada')::date as dia, sum((x->>'minutos')::int) as$$, $$(x->>'jornada')::date as dia, max((x->>'minutos')::int) as$$, $$pg_temp.tot(pg_temp.c09(), 'A', 'B') = '54000 36000'$$);
select pg_temp.mc('X18 la regla de otro local alcanza', 'where r.location_id = p_local and r.desde', 'where r.desde', $$pg_temp.err(pg_temp.vista('OW', '2026-01-01', '2026-01-02')) is null and pg_temp.calc('OW', '2026-11-20', '2026-11-20', '[]')->'dias'->0->>'estado' = 'sin_regla'$$);
select pg_temp.mc('X19 el control mira la misma cuenta y no el PoS', $$filter (where k.estado = 'C')$$, '', $$pg_temp.c06()->'control'->'cuadra' = 'true'$$);
select pg_temp.mc('X20 sin definir cuenta como que participa', 'h.participa is true then', 'h.participa is not false then', $$pg_temp.calc('OW', '2026-12-02', '2026-12-02', pg_temp.h('A:60:2026-12-02', 'E:60:2026-12-02'))->'control'->'cuadra' = 'true'$$);
select pg_temp.mutar('X21 el contador cambia la regla', 'public._per_servicio_cambiar(text,bigint,date)', $$is distinct from 'owner'$$, $$not in ('owner', 'contador')$$, $$pg_temp.err(pg_temp.part('CO', '2026-12-01', pg_temp.lista('A:si'))) = '42501'$$);
select pg_temp.mutar('X22 el encargado lo ve', 'public._per_servicio_leer(text)', $$is distinct from 'todo'$$, 'is null', $$pg_temp.err(pg_temp.calc('MA', '2026-12-01', '2026-12-01', '[]')) = '42501'$$);
select pg_temp.mutar('X23 el que calcula no mira permisos', 'public.per_servicio_calcular(text,date,date,jsonb)', 'perform public._per_servicio_leer(p_local);', '', $$pg_temp.err(pg_temp.calc('CA', '2026-12-01', '2026-12-01', '[]')) = '42501'$$);
select pg_temp.mutar('X24 la vista previa no mira permisos', 'public.per_servicio_vista(text,date,date,jsonb)', 'perform public._per_servicio_leer(p_local);', '', $$pg_temp.err(pg_temp.vista('SA', '2026-12-01', '2026-12-01')) = '42501'$$);
select pg_temp.mutar('X25 la regla se lee sin permiso', 'public.per_servicio_regla(text)', 'perform public._per_servicio_leer(p_local);', '', $$pg_temp.err(pg_temp.como('KO', 'public.per_servicio_regla(''p351a'')')) = '42501'$$);
select pg_temp.mutar('X26 pisa lo que cambió otro', 'public._per_servicio_cambiar(text,bigint,date)', 'p_version is distinct from public._per_servicio_version(p_local)', 'false', $$pg_temp.part('OW', '2026-12-01', pg_temp.lista('A:si'), 1)->>'detalle' = 'cambio'$$);
select pg_temp.mutar('X27 la fila de Cocina entra como una persona', 'public._per_servicio_es_grupo(uuid)', '= ''COCINA''', '= ''OTRA''', $$jsonb_array_length(pg_temp.v01()->'ahora'->'personas') = 3$$);
select pg_temp.mutar('X28 entran los turnos abiertos', 'public._per_servicio_horas(text,date,date)', $$and s.status = 'closed'$$, '', $$pg_temp.v01()->'ahora'->'control'->>'repartido' = '90000'$$);
select pg_temp.mutar('X29 las horas se redondean a la hora', 'public._per_servicio_horas(text,date,date)', 'round(t.hours_worked * 60)', '(round(t.hours_worked) * 60)', $$pg_temp.tot(pg_temp.v01()->'ahora', 'A', 'B') = '54000 36000' and pg_temp.v01()->'aparte'->'sin_ficha'->0->>'minutos' = '75'$$);
select pg_temp.mutar('X30 al juntar fichas se pierde quién participaba', 'public._per_servicio_ficha(uuid)', 'select id from r where sigue is null', 'select p_ficha', $$pg_temp.suelto('pg_temp.u01()')$$);
select pg_temp.mc('X31 más de 24 horas en un día pasan', 'q.m > 1440', 'false', $$pg_temp.err(pg_temp.calc('OW', '2026-12-01', '2026-12-01', pg_temp.h('A:800:2026-12-01', 'A:700:2026-12-01'))) = '22023'$$);
select pg_temp.mc('X32 al juntar, manda la otra ficha', '(s.cargada_en = q.ficha) desc, s.desde desc, s.n desc limit 1) pa', '(s.cargada_en = q.ficha), s.desde desc, s.n desc limit 1) pa', $$pg_temp.suelto('pg_temp.u02()')$$);
select pg_temp.mutar('X33 con la misma fecha muestra el primero', 'public.per_servicio_regla(text)', 'order by s.desde, s.n desc) s)', 'order by s.desde, s.n) s)', $$pg_temp.suelto('pg_temp.t01()')$$);
select pg_temp.mutar('X34 muestra tramos de la ficha vieja que la cuenta no usa', 'public.per_servicio_regla(text)', $$and (s.ficha_id = f.ficha_id or s.desde < coalesce((select min(o.desde) from sp o where o.ficha_id = f.ficha_id), 'infinity'))$$, '', $$pg_temp.suelto('pg_temp.t02()')$$);
insert into _r351 (caso, ok) select 'MUT ' || mut || ' → cae', cae from _m351;

-- ── vuelta atrás ──
create function pg_temp.freno() returns text language plpgsql as $f$ begin
  execute $g$ -- @@351F@@
$g$; return 'siguió'; exception when others then return sqlerrm; end $f$;
select pg_temp.r('W01 con datos la vuelta atrás se para sin tocar nada, y dice qué hay', pg_temp.freno() ~ 'hay datos cargados \(per_reglas_servicio=3 per_servicio_participa=\d+\)' and to_regclass('public.per_reglas_servicio') is not null, pg_temp.freno());
set local satori.r351_borrar = 'si';
-- @@351R@@
select pg_temp.r('W02 no queda ninguna tabla ni función, ni distinta (cuerpo y permisos); la 327 sigue', not exists (
  (select f, h, acl from _antes351 except select p.oid::regprocedure::text, md5(p.prosrc), p.proacl::text from pg_proc p where p.pronamespace = 'public'::regnamespace)
  union all (select p.oid::regprocedure::text, md5(p.prosrc), p.proacl::text from pg_proc p where p.pronamespace = 'public'::regnamespace except select f, h, acl from _antes351))
  and to_regclass('public.per_reglas_servicio') is null and to_regclass('public.per_servicio_participa') is null and to_regclass('public.per_fichas') is not null);

do $fin$
declare v_mal text; v_n int; v_m int;
begin
  select count(*), count(*) filter (where caso like 'MUT %'), string_agg(caso || coalesce(' [' || left(detalle, 700) || ']', ''), E'\n') filter (where not ok) into v_n, v_m, v_mal from _r351;
  if v_mal is null then raise exception '351-OK % casos (% mutaciones caen)', v_n, v_m;
  else raise exception E'351-FALLAN de %:\n%', v_n, v_mal; end if;
end $fin$;
rollback;
