-- 338_pruebas · Guardar, anclas y cierre con la regla de qué se cuenta. UNA transacción descartada, sobre una base con la 323 y la 337. Corre una secuencia
-- entera SIN filas de frecuencia con los cuerpos de antes, aplica la 338 y exige las mismas respuestas; después los casos, las mutaciones y los tiempos; aplica
-- el rollback y termina en un error que descarta todo. Nunca prod. Se arma con scripts/sql/338_pruebas.py. Resultado: «338-OK …» o «338-FALLAN …».
-- Todo ficticio. `_inv_conteo_fecha` se reemplaza (solo acá): la fecha de conteo es la que diga t338.f (el próximo lunes, o el próximo día 1), sin
-- importar qué día se corra. Cada escenario arma su propio local y se descarta; las mutaciones corren el mismo escenario con la función rota.
begin;
create temp table _r338 (n serial, caso text, ok boolean, detalle text) on commit drop;
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r338 (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det) $f$;
create function pg_temp.catalogo() returns table (cosa text, huella text) language sql as $f$
  select p.oid::regprocedure::text, md5(pg_get_functiondef(p.oid) || coalesce(p.proacl::text, '') || p.proowner) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind in ('f', 'p')
  union all select c.oid::regclass::text, md5(c.relkind::text || c.relrowsecurity || coalesce(c.relacl::text, '')) from pg_class c where c.relnamespace = 'public'::regnamespace $f$;
create function pg_temp.k(p text) returns uuid language sql immutable as $f$ select md5('p338|' || p)::uuid $f$;
create or replace function public._inv_conteo_fecha(p_dia date) returns date language sql stable set search_path = public, pg_temp as $x$
  select greatest(nullif(current_setting('t338.f', true), '')::date, p_dia) $x$;
-- los permisos por defecto de Supabase: sin ellos, olvidarse un revoke no se nota
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
create temp table _cat0 on commit drop as select * from pg_temp.catalogo();
create function pg_temp.hoy() returns date language sql stable as $f$ select public._inv_hoy_cr() $f$;
create function pg_temp.hora(p_dias int, p_h text) returns timestamptz language sql stable as $f$ select (pg_temp.hoy() - p_dias + p_h::time) at time zone 'America/Costa_Rica' $f$;
create function pg_temp.lunes() returns date language sql stable as $f$   -- el próximo lunes que no es día 1 (hoy no: así nada depende del día en que se corre)
  select min(d)::date from generate_series(pg_temp.hoy() + 1, pg_temp.hoy() + 20, interval '1 day') d where extract(isodow from d) = 1 and extract(day from d) <> 1 $f$;
create function pg_temp.dia1() returns date language sql stable as $f$ select (date_trunc('month', pg_temp.hoy()) + interval '1 month')::date $f$;
create function pg_temp.en(p_f date) returns void language sql as $f$ select set_config('t338.f', p_f::text, true) $f$;
select pg_temp.en(pg_temp.lunes());
insert into auth.users (id, raw_user_meta_data) select pg_temp.k(x), json_build_object('full_name', 'Ficticio 338 ' || x)::jsonb from unnest(array['OW', 'CO', 'MA', 'MB', 'SA', 'IN']) x;
update public.profiles p set role = x.rol::public.user_role, is_active = x.activa
  from (values ('OW', 'owner', true), ('CO', 'contador', true), ('MA', 'manager', true), ('MB', 'manager', true), ('SA', 'salonero', true), ('IN', 'owner', false)) x(k, rol, activa) where p.id = pg_temp.k(x.k);
insert into public.locations (id, name) values ('p338z', 'Local Ficticio 338 Z');
delete from public.profile_locations where profile_id in (select pg_temp.k(x) from unnest(array['MA', 'MB', 'SA']) x);
insert into public.profile_locations (profile_id, location_id, principal) values (pg_temp.k('MB'), 'p338z', true);

create function pg_temp.cred(p text) returns text language sql as $f$ select rpad('cred-' || p, 40, 'x') $f$;
create function pg_temp.arma(p text) returns void language plpgsql as $f$ begin
  insert into public.locations (id, name) values (p, 'Local Ficticio ' || p);
  insert into public.profile_locations (profile_id, location_id, principal) values (pg_temp.k('MA'), p, false), (pg_temp.k('SA'), p, false);
  insert into public.employees (id, full_name, role, is_active, location_id) values (pg_temp.k(p || 'JE'), 'Jefa Ficticia', 'cocina', true, p),
    (pg_temp.k(p || 'JB'), 'Jefe Barra', 'barman', true, p), (pg_temp.k(p || 'NO'), 'Nadie Ficticio', 'cocina', true, p);
  insert into public.inv_jefes_area (employee_id, location_id, area, marcado_por) values (pg_temp.k(p || 'JE'), p, 'cocina', pg_temp.k('OW')), (pg_temp.k(p || 'JB'), p, 'barra', pg_temp.k('OW'));
  insert into public.inv_conteo_areas (location_id, area, arranque, activo, por, cierre_desde) select p, a, pg_temp.hoy() - 90, true, pg_temp.k('OW'), pg_temp.hoy() - 90 from unnest(array['cocina', 'barra']) a;
  insert into public.inv_dispositivos (id, location_id, nombre, areas, huella, habilitado_por) values
    (pg_temp.k(p || 'D'), p, 'Tablet ficticia', array['cocina', 'barra'], encode(sha256(convert_to(pg_temp.cred(p), 'UTF8')), 'hex'), pg_temp.k('OW')),
    (pg_temp.k(p || 'D2'), p, 'Tablet de barra', array['barra'], encode(sha256(convert_to(pg_temp.cred(p || '-2'), 'UTF8')), 'hex'), pg_temp.k('OW'));
  insert into public.inv_lugares (id, location_id, area, nombre, orden, creado_por, creado_en) select pg_temp.k(p || l), p, case l when 'C' then 'barra' else 'cocina' end, 'Lugar ' || l, ascii(l), pg_temp.k('OW'), pg_temp.hora(90, '07:00')
    from unnest(array['A', 'B', 'C']) l;
end $f$;
-- un producto en sus lugares; con costo a mano para el orden
create function pg_temp.prod(p text, q text, p_unidad text, p_lug text, p_costo numeric default 10) returns void language plpgsql as $f$ begin
  insert into public.inv_productos (id, location_id, nombre, unidad, area, categoria, cuenta_pl, activo, creado_por, creado_rol, unidad_base, contenido_base, contenido_origen, costo_manual, costo_manual_por, costo_manual_en)
    values (pg_temp.k(p || q), p, 'Prod ' || q, p_unidad, case when p_lug like '%C%' and p_lug ~ '[AB]' then 'general' when p_lug = 'C' then 'barra' else 'cocina' end, 'alimentos', 'alimentos', true, pg_temp.k('OW'), 'owner',
      case when p_unidad = 'g' then 'g' end, case when p_unidad = 'g' then 1 end, case when p_unidad = 'g' then 'medida' end, p_costo, pg_temp.k('OW'), now());
  insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, activo, por, en) select p, pg_temp.k(p || l), pg_temp.k(p || q), 1, true, pg_temp.k('OW'), pg_temp.hora(90, '08:00') from regexp_split_to_table(p_lug, '') l;
end $f$;
-- un conteo de otro día, puesto directo en la base
create function pg_temp.antes(p text, p_dias int, p_lugar text, p_lin jsonb, p_origen text default 'app', p_h text default '09:00') returns void language plpgsql as $f$
declare e uuid := pg_temp.k(concat(p, p_dias, p_lugar, p_origen)); begin
  insert into public.inv_conteo_envios (id, location_id, area, lugar_id, fecha_conteo, empleado_id, dispositivo_id, tipo, estado, origen, origen_id, enviado_en, recibido_en, aprobado_por, aprobado_en)
    select e, p, lg.area, lg.id, pg_temp.hoy() - p_dias, case when p_origen = 'app' then pg_temp.k(p || 'NO') end, case when p_origen = 'app' then pg_temp.k(p || 'D') end, 'completo', case p_origen when 'app' then 'vigente' else 'reemplazado' end,
           p_origen, case when p_origen <> 'app' then e::text end, pg_temp.hora(p_dias, p_h), pg_temp.hora(p_dias, p_h), case when p_origen = 'app' then pg_temp.k('OW') end, case when p_origen = 'app' then now() end
      from public.inv_lugares lg where lg.id = pg_temp.k(p || p_lugar);
  insert into public.inv_conteo_lineas (envio_id, producto_id, cantidad) select e, pg_temp.k(p || key), value::text::numeric from jsonb_each(p_lin);
end $f$;
-- como X (null = anon); un error vuelve como {"error": "<sqlstate>:<mensaje>"}
create function pg_temp.como(p_uid uuid, p_sql text) returns jsonb language plpgsql as $f$
declare r jsonb; begin
  if p_uid is null then perform set_config('request.jwt.claims', '{"role":"anon"}', true); set local role anon;
  else perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true); set local role authenticated; end if;
  execute 'select to_jsonb((' || p_sql || '))' into r;
  reset role; perform set_config('request.jwt.claims', '', true); return r;
exception when others then
  reset role; perform set_config('request.jwt.claims', '', true); return jsonb_build_object('error', sqlstate || ':' || sqlerrm);
end $f$;
-- lo que la base ACEPTA devuelve «paso», nunca null: un null se perdía en `and` y en bool_and (las otras baterías siguen con la de antes)
create function pg_temp.err(p jsonb) returns text language sql as $f$ select coalesce(left(p->>'error', 5), 'paso') $f$;


-- ── Ayudas (las de 323_pruebas) ──
create function pg_temp.lineas(p text, p_lin jsonb) returns jsonb language sql as $f$
  select coalesce(jsonb_agg(jsonb_build_object('producto_id', pg_temp.k(p || key), 'cantidad', value)), '[]') from jsonb_each(p_lin) $f$;
-- un envío desde una tablet. p_rec null = como lo manda la app vieja. p_hace: cuánto esperó en el aparato
create function pg_temp.env(p text, p_id text, p_lugar text, p_lin jsonb, p_no text[] default null, p_rec jsonb default null, p_quien text default 'NO', p_tipo text default 'parcial', p_hace interval default '0', p_cred text default null) returns jsonb language sql as $f$
  select pg_temp.como(null, format('public.inv_aparato_enviar(%L, %L::jsonb)', pg_temp.cred(coalesce(p_cred, p)), jsonb_build_object('id', pg_temp.k(p || p_id), 'empleado_id', pg_temp.k(p || p_quien), 'lugar_id', pg_temp.k(p || p_lugar), 'tipo', p_tipo,
    'enviado_en', now() - p_hace, 'reloj_aparato', now(), 'lineas', pg_temp.lineas(p, p_lin), 'no_esta', (select coalesce(jsonb_agg(pg_temp.k(p || x)), '[]') from unnest(p_no) x))
    || case when p_rec is null then '{}'::jsonb else jsonb_build_object('reconteo', p_rec) end)) $f$;
create function pg_temp.vig(p text, l text) returns public.inv_conteo_envios language sql as $f$
  select e from public.inv_conteo_envios e where e.lugar_id = pg_temp.k(p || l) and e.fecha_conteo = public._inv_conteo_fecha(pg_temp.hoy()) and e.estado = 'vigente' and e.tipo <> 'prueba' $f$;
create function pg_temp.num(p text, l text, q text) returns numeric language sql as $f$
  select x.cantidad from public.inv_conteo_lineas x where x.envio_id = (pg_temp.vig(p, l)).id and x.producto_id = pg_temp.k(p || q) $f$;
create function pg_temp.pedir(p_quien text, p text, l text, p_prods text[], p_motivo text default 'no me cierra') returns jsonb language sql as $f$
  select pg_temp.como(pg_temp.k(p_quien), format('public.inv_conteo_pedir_reconteo(%L, %L, %L::uuid[])', (pg_temp.vig(p, l)).id, p_motivo, (select array_agg(pg_temp.k(p || x)) from unnest(p_prods) x))) $f$;
create function pg_temp.ped(p text, l text) returns jsonb language sql as $f$   -- lo que la app nueva pone en `reconteo`
  select jsonb_build_object('pedido', rp.pedido) from public._inv_reconteo_abierto(pg_temp.k(p || l), public._inv_conteo_fecha(pg_temp.hoy())) rp where rp.pedido is not null $f$;
create function pg_temp.verc(p text, p_area text default 'cocina') returns jsonb language sql as $f$
  select pg_temp.como(null, format('public.inv_aparato_cierre_ver(%L, %L)', pg_temp.cred(p), p_area)) $f$;
create function pg_temp.estl(p_ver jsonb, p text, l text) returns text language sql as $f$
  select x->>'estado' from jsonb_array_elements(p_ver->'resumen'->'lugares') x where x->>'id' = pg_temp.k(p || l)::text $f$;
create function pg_temp.a(p_ok boolean, p_que text) returns void language plpgsql as $f$ begin if p_ok is not true then raise exception 'NO: %', p_que; end if; end $f$;

create function pg_temp.res(p text, p_area text default 'cocina') returns jsonb language sql as $f$ select pg_temp.verc(p, p_area)->'resumen' $f$;
create function pg_temp.lg(p text, l text, p_area text default 'cocina') returns jsonb language sql as $f$
  select x from jsonb_array_elements(pg_temp.res(p, p_area)->'lugares') x where x->>'id' = pg_temp.k(p || l)::text $f$;
create function pg_temp.cerrar(p text, p_id text, p_medias boolean default false, p_conf jsonb default '[]') returns jsonb language sql as $f$
  select pg_temp.como(null, format('public.inv_aparato_cierre_cerrar(%L, ''cocina'', %L, %L, %L, %L, %L::jsonb)', pg_temp.cred(p), pg_temp.k(p || 'JE'), pg_temp.k(p || p_id), pg_temp.verc(p)->>'huella', p_medias, p_conf)) $f$;
create function pg_temp.ancla(p text, p_f date default null, p_area text default 'cocina') returns boolean language sql as $f$
  select coalesce(p_f, public._inv_conteo_fecha(pg_temp.hoy())) in (select a.fecha from public._inv_anclas(p, p_area, pg_temp.hoy() + 60) a) $f$;
create function pg_temp.stk(p text, q text) returns jsonb language sql as $f$
  select x from jsonb_array_elements(pg_temp.como(pg_temp.k('OW'), format('public.inv_stock(%L, ''cocina'', %L::date)', p, public._inv_conteo_fecha(pg_temp.hoy()) + 1))->'productos') x where x->>'producto_id' = pg_temp.k(p || q)::text $f$;
create function pg_temp.frec(p text, q text, p_frec text, p_desde date default '2026-01-05', p_en timestamptz default '2026-01-02 10:00-06', p_n int default 1) returns void language sql as $f$
  insert into public.inv_conteo_frecuencia (location_id, producto_id, frecuencia, desde, n, motivo, lote, por, en) values (p, pg_temp.k(p || q), p_frec, p_desde, p_n, 'prueba ficticia', pg_temp.k('lote'), pg_temp.k('OW'), p_en) $f$;
create function pg_temp.aprobar(p text, l text) returns jsonb language sql as $f$ select pg_temp.como(pg_temp.k('OW'), format('public.inv_conteo_aprobar(%L)', (pg_temp.vig(p, l)).id)) $f$;
-- Cocina: A con P y Q (semanales), M (mensual) y N (no se cuenta) · B con S (semanal) · E solo con ME (mensual) y NE (no se cuenta). Barra: C con X
create function pg_temp.base(p text, p_filas boolean default true) returns void language plpgsql as $f$ begin
  perform pg_temp.arma(p);
  insert into public.inv_lugares (id, location_id, area, nombre, orden, creado_por, creado_en) values (pg_temp.k(p || 'E'), p, 'cocina', 'Lugar E', 70, pg_temp.k('OW'), pg_temp.hora(90, '07:00'));
  perform pg_temp.prod(p, q, 'botella', l) from (values ('P', 'A'), ('Q', 'A'), ('M', 'A'), ('N', 'A'), ('S', 'B'), ('ME', 'E'), ('NE', 'E'), ('X', 'C')) x(q, l);
  if p_filas then perform pg_temp.frec(p, 'M', 'mensual'), pg_temp.frec(p, 'ME', 'mensual'), pg_temp.frec(p, 'N', 'nunca'), pg_temp.frec(p, 'NE', 'nunca'); end if;
end $f$;

-- ── Sin filas: una secuencia entera y el volumen, con los cuerpos de antes y con los nuevos ──
create function pg_temp.sec() returns jsonb language plpgsql as $f$
declare o jsonb := '[]'; l text; begin
  begin
    perform pg_temp.base('q', false); perform pg_temp.antes('q', 7, 'A', '{"P": 100, "Q": 5, "M": 5, "N": 5}');
    o := o || pg_temp.verc('q');
    o := o || pg_temp.env('q', '1', 'A', '{"P": 1, "Q": 2}') || pg_temp.verc('q');                                   -- a medias; P, muy distinto
    o := o || pg_temp.env('q', '2', 'A', '{"M": 3}', array['N'], null, 'NO', 'completo') || pg_temp.verc('q');      -- con «no está», completo
    o := o || pg_temp.env('q', '3', 'B', '{}', null, null, 'NO', 'completo') || pg_temp.env('q', '4', 'E', '{"ME": 0, "NE": 0}', null, null, 'NO', 'completo') || pg_temp.verc('q');
    o := o || pg_temp.cerrar('q', 'c1') || pg_temp.cerrar('q', 'c1', true) || to_jsonb(pg_temp.ancla('q')) || pg_temp.verc('q');
    o := o || pg_temp.cerrar('q', 'c1b', true, jsonb_build_array(jsonb_build_object('lugar_id', pg_temp.k('qA'), 'producto_id', pg_temp.k('qP')))) || pg_temp.verc('q');
    o := o || pg_temp.env('q', '5', 'B', '{"S": 4}', null, null, 'NO', 'completo') || pg_temp.pedir('MA', 'q', 'A', array['P']) || pg_temp.verc('q');
    o := o || pg_temp.env('q', '6', 'A', '{"P": 90}', null, pg_temp.ped('q', 'A')) || pg_temp.verc('q') || pg_temp.cerrar('q', 'c2') || pg_temp.cerrar('q', 'c2', true) || to_jsonb(pg_temp.ancla('q')) || pg_temp.verc('q');
    o := o || coalesce(pg_temp.stk('q', 'P'), 'null') || coalesce(pg_temp.stk('q', 'S'), 'null') || pg_temp.verc('q', 'barra');
    raise exception 'fin' using errcode = 'P0338';
  exception when sqlstate 'P0338' then null; end;
  return o;
end $f$;
-- volumen: 480 productos, 17 lugares, 27 fechas; uno de cada 9 conteos, a medias; uno de cada 13, sin mandar
insert into public.locations (id, name) values ('p338v', 'Local Ficticio 338 V');
insert into public.employees (id, full_name, role, is_active, location_id) values (pg_temp.k('vEC'), 'Ficticio 338 cuenta', 'cocina', true, 'p338v');
create temp table _f338 on commit drop as select (pg_temp.lunes() - 7 * i)::date as f, i from generate_series(0, 26) i;
insert into public.inv_lugares (id, location_id, area, nombre, orden, creado_por, creado_en)
select pg_temp.k('vl' || i), 'p338v', case when i <= 4 then 'barra' else 'cocina' end, 'Lugar V ' || i, i, pg_temp.k('OW'), pg_temp.hora(400, '12:00') from generate_series(1, 17) i;
insert into public.inv_productos (id, location_id, nombre, unidad, area, categoria, cuenta_pl, activo, creado_por, creado_rol)
select pg_temp.k('vp' || i), 'p338v', 'Producto V ' || i, 'botella', case when i <= 217 then 'barra' else 'cocina' end, 'alimentos', 'alimentos', true, pg_temp.k('OW'), 'owner' from generate_series(1, 480) i;
insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, por, en)
select 'p338v', pg_temp.k('vl' || case when i <= 217 then 1 + i % 4 else 5 + i % 13 end), pg_temp.k('vp' || i), i, pg_temp.k('OW'), pg_temp.hora(400, '12:00') from generate_series(1, 480) i;
insert into public.inv_conteo_envios (id, location_id, area, lugar_id, fecha_conteo, empleado_id, perfil_id, tipo, estado, enviado_en, recibido_en, aprobado_por, aprobado_en)
select pg_temp.k('ve' || l || '|' || i), 'p338v', case when l <= 4 then 'barra' else 'cocina' end, pg_temp.k('vl' || l), f, pg_temp.k('vEC'), pg_temp.k('OW'), case when (l + i) % 9 = 0 then 'parcial' else 'completo' end, 'vigente', now(), now(), pg_temp.k('CO'), now()
  from generate_series(1, 17) l, _f338 where (l * 3 + i) % 13 <> 0;
insert into public.inv_conteo_lineas (envio_id, producto_id, cantidad) select e.id, pl.producto_id, 1 + abs(hashtext(pl.producto_id::text || e.fecha_conteo)) % 40
  from public.inv_conteo_envios e join public.inv_producto_lugar pl on pl.lugar_id = e.lugar_id where e.location_id = 'p338v' and not (e.tipo = 'parcial' and pl.orden % 7 = 0);
analyze public.inv_conteo_envios; analyze public.inv_conteo_lineas; analyze public.inv_producto_lugar; analyze public.inv_productos; analyze public.inv_lugares;
create function pg_temp.foto() returns table (q text, j jsonb, ms numeric) language plpgsql as $f$
declare a text; s int; t timestamptz; begin
  foreach a in array array['barra', 'cocina'] loop
    t := clock_timestamp(); j := (select coalesce(jsonb_agg(z.fecha order by z.fecha), '[]') from public._inv_anclas('p338v', a, pg_temp.hoy() + 60) z); q := 'anclas ' || a; ms := extract(epoch from clock_timestamp() - t) * 1000; return next;
    for s in 0 .. 9 loop t := clock_timestamp(); j := public._inv_cierre_resumen('p338v', a, (select f from _f338 where i = s)); q := 'resumen ' || a || s; ms := extract(epoch from clock_timestamp() - t) * 1000; return next; end loop;
    t := clock_timestamp(); j := pg_temp.como(pg_temp.k('OW'), format('public.inv_stock(''p338v'', %L, %L::date)', a, pg_temp.lunes())); q := 'stock ' || a; ms := extract(epoch from clock_timestamp() - t) * 1000; return next;
  end loop;
end $f$;
create temp table _antes on commit drop as select 'secuencia' as q, pg_temp.sec() as j, null::numeric as ms union all select * from pg_temp.foto();
-- @@338@@
create temp table _desp on commit drop as select 'secuencia' as q, pg_temp.sec() as j, null::numeric as ms union all select * from pg_temp.foto();
select pg_temp.r('I01 sin filas, la secuencia entera (20 y pico de respuestas de guardar, ver, cerrar, reconteo y stock) contesta letra por letra lo mismo',
  (select a.j = d.j and jsonb_array_length(a.j) > 25 and a.j::text ~ 'a_confirmar' and a.j::text ~ '"reconteo"' and a.j::text ~ 'a_medias' from _antes a join _desp d using (q) where q = 'secuencia'),
  (select left(string_agg(x.o || ': ' || left(x.v::text, 200), ' | '), 600) from _antes a join _desp d using (q), lateral (select y.o, y.v from jsonb_array_elements(d.j) with ordinality y(v, o) join jsonb_array_elements(a.j) with ordinality z(v, o) using (o) where y.v is distinct from z.v) x where a.q = 'secuencia'));
select pg_temp.r('I02 y la secuencia no es toda errores', (select count(*) from _desp d, jsonb_array_elements(d.j) v where q = 'secuencia' and v ? 'error') between 1 and 4, (select string_agg(v->>'error', ' | ') from _desp d, jsonb_array_elements(d.j) v where q = 'secuencia' and v ? 'error'));
select pg_temp.r('I03 sin filas, 24 lecturas de volumen iguales, con y sin anclas', (select count(*) = 24 and bool_and(a.j = d.j) from _antes a join _desp d using (q) where q <> 'secuencia') and (select jsonb_array_length(j) from _desp where q = 'anclas cocina') < 27);

-- ── Escenarios ──
create function pg_temp.s01() returns void language plpgsql as $f$ declare v jsonb; begin   -- el lunes, con la tablet de hoy: lo mensual y lo que no se cuenta, vacío y «guardar a medias»
  perform pg_temp.base('z'); v := pg_temp.res('z');
  perform pg_temp.a((v->>'total')::int = 3 and v->>'lugares_total' = '2' and v->'lugares_no_tocan' = '["Lugar E"]' and v->>'no_tocaban' = '2' and v->>'no_se_cuentan' = '2' and v->>'proximo_mensual' = (date_trunc('month', pg_temp.lunes()) + interval '1 month')::date::text, 'antes de contar: 3 tocan, E no se pide');
  perform pg_temp.a(v->'aparte' = '[]', 'E no figura como lugar que frena');
  perform pg_temp.env('z', '1', 'A', '{"P": 1, "Q": 2}'), pg_temp.env('z', '2', 'B', '{"S": 4}');
  perform pg_temp.a((pg_temp.vig('z', 'A')).tipo = 'parcial', 'lo que se mandó a medias queda a medias hasta cerrar');
  v := pg_temp.lg('z', 'A'); perform pg_temp.a(v->>'estado' = 'listo' and v->>'total' = '2' and v->>'contados' = '2' and v->'faltan' = '[]' and v->>'no_tocaban' = '1' and v->>'no_se_cuentan' = '1', 'A está listo');
  v := pg_temp.cerrar('z', 'c'); perform pg_temp.a(v->'cierre'->>'tipo' = 'completo' and v->'cierre'->>'contados' = '3' and v->'cierre'->>'total' = '3', 'cierra completo, 3 de 3, sin pedir «a medias»');
  perform pg_temp.a((select c.resumen->>'area_anclada' = 'true' and c.resumen->'lugares_no_tocan' = '["Lugar E"]' from public.inv_conteo_cierres c where c.id = pg_temp.k('zc')), 'y ancla: el correo lo sabe');
  perform pg_temp.a((pg_temp.vig('z', 'A')).tipo = 'completo' and pg_temp.ancla('z'), 'el área ancló');
  perform pg_temp.a((pg_temp.stk('z', 'P')->>'stock')::numeric = 1 and (pg_temp.stk('z', 'S')->>'stock')::numeric = 4 and pg_temp.stk('z', 'M')->'stock' = 'null', 'el stock arranca de ahí');
end $f$;
create function pg_temp.s02() returns void language plpgsql as $f$ declare v jsonb; begin   -- «Enviar» completo sin los que no tocan
  perform pg_temp.base('z'); v := pg_temp.env('z', '1', 'A', '{"P": 1, "Q": 2}', null, null, 'NO', 'completo');
  perform pg_temp.a(v->>'tipo' = 'completo' and v->>'faltan' = '0', 'completo sin mensual ni «no se cuenta»');
  v := pg_temp.aprobar('z', 'A'); perform pg_temp.a(v->>'tipo' = 'completo', 'gerencia también lo aprueba completo');
end $f$;
create function pg_temp.s03() returns void language plpgsql as $f$ declare v jsonb; begin   -- lo que sí tocaba sigue faltando
  perform pg_temp.base('z'); v := pg_temp.env('z', '1', 'A', '{"P": 1, "M": 3, "N": 0}', null, null, 'NO', 'completo');
  perform pg_temp.a(v->>'tipo' = 'parcial' and v->>'faltan' = '1', 'falta Q'); perform pg_temp.env('z', '2', 'B', '{"S": 4}');
  v := pg_temp.lg('z', 'A'); perform pg_temp.a(v->>'estado' = 'a_medias' and v->'faltan' = '["Prod Q"]', 'y lo dice por nombre');
  perform pg_temp.a(pg_temp.cerrar('z', 'c')->>'error' like 'P0001:falta algo por contar%', 'no cierra completo');
  perform pg_temp.a(pg_temp.cerrar('z', 'c', true)->'cierre'->>'tipo' = 'a_medias' and not pg_temp.ancla('z'), 'a medias no ancla');
end $f$;
create function pg_temp.s04() returns void language plpgsql as $f$ declare v jsonb; begin   -- un mensual contado un lunes vale
  perform pg_temp.base('z'); perform pg_temp.env('z', '1', 'A', '{"P": 1, "Q": 2, "M": 7}'), pg_temp.env('z', '2', 'B', '{"S": 4}'), pg_temp.env('z', '3', 'E', '{"ME": 9}');
  v := pg_temp.res('z'); perform pg_temp.a(v->>'total' = '5' and v->>'contados' = '5' and v->>'lugares_total' = '3' and not v ? 'lugares_no_tocan' and not v ? 'no_tocaban' and v->>'no_se_cuentan' = '2', 'entra en la cuenta');
  perform pg_temp.a(pg_temp.lg('z', 'E')->>'estado' = 'listo' and pg_temp.lg('z', 'E')->>'total' = '1', 'E, con un número, aparece');
  perform pg_temp.a(pg_temp.cerrar('z', 'c')->'cierre'->>'tipo' = 'completo', 'cierra completo');
  perform pg_temp.a((pg_temp.stk('z', 'M')->>'stock')::numeric = 7 and (pg_temp.stk('z', 'ME')->>'stock')::numeric = 9, 'y es su stock');
end $f$;
create function pg_temp.s05() returns void language plpgsql as $f$ declare v jsonb; begin   -- lo que no se cuenta: se guarda y nadie lo lee, aunque sea muy distinto
  perform pg_temp.base('z'); perform pg_temp.antes('z', 7, 'A', '{"P": 1, "Q": 2, "M": 5, "N": 100}'), pg_temp.antes('z', 7, 'E', '{"ME": 100, "NE": 100}');
  v := pg_temp.env('z', '1', 'A', '{"P": 1, "Q": 2, "N": 0}', null, null, 'NO', 'completo'); perform pg_temp.env('z', '2', 'B', '{"S": 4}'), pg_temp.env('z', '3', 'E', '{"NE": 0}');
  perform pg_temp.a(v->>'tipo' = 'completo' and pg_temp.num('z', 'A', 'N') = 0, 'el 0 de la tablet vieja se guarda');
  perform pg_temp.a((select l.fuera_banda and not l.fuera_confirmado from public.inv_conteo_lineas l where l.envio_id = pg_temp.k('z1') and l.producto_id = pg_temp.k('zN')), 'y es «muy distinto» sin confirmar');
  v := pg_temp.res('z'); perform pg_temp.a(v->>'total' = '3' and v->>'contados' = '3' and v->>'lugares_contados' = '3' and pg_temp.lg('z', 'A')->>'estado' = 'listo' and pg_temp.lg('z', 'A')->'distintos' = '[]', 'no cuenta ni frena');
  perform pg_temp.a(pg_temp.lg('z', 'E')->>'estado' = 'listo' and pg_temp.lg('z', 'E')->>'contados' = '0', 'E, solo con un 0 que no se lee, no frena');
  perform pg_temp.a(pg_temp.cerrar('z', 'c')->'cierre'->>'tipo' = 'completo' and pg_temp.ancla('z'), 'cierra y ancla');
  perform pg_temp.a(pg_temp.stk('z', 'N')->'stock' = 'null' and pg_temp.stk('z', 'N')->>'no_se_cuenta' = 'true', 'sin stock, nunca 0');
end $f$;
create function pg_temp.s06() returns void language plpgsql as $f$ declare v jsonb; begin   -- un mensual de más muy distinto se confirma, como cualquiera
  perform pg_temp.base('z'); perform pg_temp.antes('z', 7, 'A', '{"P": 1, "Q": 2, "M": 100, "N": 1}');
  perform pg_temp.env('z', '1', 'A', '{"P": 1, "Q": 2, "M": 3}'), pg_temp.env('z', '2', 'B', '{"S": 4}');
  perform pg_temp.a(pg_temp.lg('z', 'A')->>'estado' = 'a_confirmar' and pg_temp.lg('z', 'A')->'distintos'->0->>'producto_id' = pg_temp.k('zM')::text, 'se pregunta');
  v := pg_temp.cerrar('z', 'c', false, jsonb_build_array(jsonb_build_object('lugar_id', pg_temp.k('zA'), 'producto_id', pg_temp.k('zM')))); perform pg_temp.a(v->'cierre'->>'tipo' = 'completo', 'confirmado, cierra');
end $f$;
create function pg_temp.s07() returns void language plpgsql as $f$ declare v jsonb; begin   -- el día 1 tocan los mensuales
  perform pg_temp.base('z'); perform pg_temp.en(pg_temp.dia1());
  v := pg_temp.res('z'); perform pg_temp.a(v->>'total' = '5' and v->>'lugares_total' = '3' and not v ? 'no_tocaban' and not v ? 'proximo_mensual' and not v ? 'lugares_no_tocan' and v->>'no_se_cuentan' = '2', 'piden 5 en 3 lugares');
  perform pg_temp.env('z', '1', 'A', '{"P": 1, "Q": 2}', null, null, 'NO', 'completo'), pg_temp.env('z', '2', 'B', '{"S": 4}', null, null, 'NO', 'completo');
  perform pg_temp.a((pg_temp.vig('z', 'A')).tipo = 'parcial' and pg_temp.lg('z', 'A')->'faltan' = '["Prod M"]' and pg_temp.lg('z', 'E')->>'estado' = 'sin_contar', 'falta el mensual');
  perform pg_temp.a(pg_temp.cerrar('z', 'c', true)->'cierre'->>'tipo' = 'a_medias' and not pg_temp.ancla('z'), 'sin él no ancla');
  perform pg_temp.env('z', '3', 'A', '{"M": 6}', null, null, 'NO', 'completo'), pg_temp.env('z', '4', 'E', '{"ME": 6}', null, null, 'NO', 'completo');
  perform pg_temp.a(pg_temp.cerrar('z', 'c2')->'cierre'->>'tipo' = 'completo' and pg_temp.ancla('z'), 'con él, completo y ancla');
end $f$;
create function pg_temp.s08() returns void language plpgsql as $f$ begin   -- qué lugar frena el ancla y cuál no
  perform pg_temp.base('z'); perform pg_temp.env('z', '2', 'B', '{"S": 4}', null, null, 'NO', 'completo'); perform pg_temp.aprobar('z', 'B');
  perform pg_temp.a(not pg_temp.ancla('z'), 'A tiene de las tres clases y nadie lo contó: frena');
  perform pg_temp.env('z', '1', 'A', '{"P": 1, "Q": 2}', null, null, 'NO', 'completo'); perform pg_temp.aprobar('z', 'A'); perform pg_temp.a(pg_temp.ancla('z'), 'E no tenía nada que tocara: no frena');
  insert into public.inv_lugares (id, location_id, area, nombre, orden, creado_por, creado_en) values (pg_temp.k('zV'), 'z', 'cocina', 'Lugar V', 80, pg_temp.k('OW'), pg_temp.hora(90, '07:00'));
  perform pg_temp.a(not pg_temp.ancla('z') and pg_temp.res('z')->'aparte' = '[{"motivo": "sin_productos", "nombre": "Lugar V"}]', 'un lugar SIN productos sigue frenando y se sigue diciendo');
end $f$;
create function pg_temp.s09() returns void language plpgsql as $f$ begin   -- una fecha vieja no cambia porque hoy se mueva algo
  perform pg_temp.base('z'); perform pg_temp.antes('z', 14, 'A', '{"P": 1, "Q": 2}'), pg_temp.antes('z', 14, 'B', '{"S": 2}');
  perform pg_temp.a(pg_temp.ancla('z', pg_temp.hoy() - 14), 'E no frenaba hace dos semanas');
  perform pg_temp.prod('z', 'T', 'botella', 'E'); perform pg_temp.a(not pg_temp.ancla('z', pg_temp.hoy() - 14), 'con un semanal que ya estaba ahí, sí');
  update public.inv_producto_lugar set activo = false, baja_en = now(), baja_por = pg_temp.k('OW') where producto_id = pg_temp.k('zT');
  perform pg_temp.a(not pg_temp.ancla('z', pg_temp.hoy() - 14), 'sacarlo hoy no borra que ese día tocaba');
  update public.inv_producto_lugar set baja_en = pg_temp.hora(13, '12:00') where producto_id = pg_temp.k('zT'); perform pg_temp.a(pg_temp.ancla('z', pg_temp.hoy() - 14), 'sacado dentro de la ventana, ya no se pide');
  update public.inv_producto_lugar set activo = true, baja_en = null, baja_por = null, en = pg_temp.hora(3, '12:00') where producto_id = pg_temp.k('zT'); perform pg_temp.a(pg_temp.ancla('z', pg_temp.hoy() - 14), 'puesto después, tampoco cuenta para atrás');
  update public.inv_producto_lugar set activo = false, baja_en = now(), baja_por = pg_temp.k('OW') where lugar_id = pg_temp.k('zE');
  perform pg_temp.a(public._inv_cierre_resumen('z', 'cocina', pg_temp.hoy() - 14)->'aparte' = '[]', 'vaciar hoy el lugar no lo hace figurar como que frenaba aquel día');
end $f$;
create function pg_temp.s10() returns void language plpgsql as $f$ begin   -- la regla de un local no toca al otro
  perform pg_temp.base('z'); perform pg_temp.base('y', false);
  perform pg_temp.env('z', '1', 'A', '{"P": 1, "Q": 2}'), pg_temp.env('z', '2', 'B', '{"S": 4}'), pg_temp.env('y', '1', 'A', '{"P": 1, "Q": 2}'), pg_temp.env('y', '2', 'B', '{"S": 4}');
  perform pg_temp.a(pg_temp.lg('y', 'A')->>'estado' = 'a_medias' and pg_temp.res('y')->>'total' = '7' and not pg_temp.res('y') ?| array['no_tocaban', 'no_se_cuentan', 'lugares_no_tocan', 'proximo_mensual'], 'el otro pide todo');
  perform pg_temp.a(pg_temp.cerrar('y', 'c')->>'error' like 'P0001:falta algo%' and pg_temp.cerrar('z', 'c')->'cierre'->>'tipo' = 'completo', 'cada uno con lo suyo');
  perform pg_temp.a(pg_temp.ancla('z') and not pg_temp.ancla('y'), 'y su ancla');
end $f$;
create function pg_temp.s11() returns void language plpgsql as $f$ declare v jsonb; begin   -- por partes: lo ya guardado cuenta
  perform pg_temp.base('z'); perform pg_temp.env('z', '1', 'A', '{"P": 1}'); v := pg_temp.env('z', '2', 'A', '{"Q": 2}', null, null, 'NO', 'completo');
  perform pg_temp.a(v->>'tipo' = 'completo' and v->>'faltan' = '0' and pg_temp.num('z', 'A', 'P') = 1, 'completo con lo de antes');
  perform pg_temp.base('y'); perform pg_temp.env('y', '1', 'A', '{"P": 1, "Q": 2}'); perform pg_temp.aprobar('y', 'A'); perform pg_temp.a((pg_temp.vig('y', 'A')).tipo = 'parcial', 'aprobado a medias');
  v := pg_temp.env('y', '2', 'A', '{}', null, null, 'NO', 'completo'); perform pg_temp.a(v->>'tipo' = 'completo' and not v ? 'sin_cambios', '«Terminé» sin nada nuevo lo completa');
end $f$;
create function pg_temp.s12() returns void language plpgsql as $f$ declare v jsonb; begin   -- «no está acá» de algo que no tocaba
  perform pg_temp.base('z'); perform pg_temp.env('z', '0', 'A', '{"P": 1, "Q": 2, "M": 5}'); perform pg_temp.env('z', '1', 'A', '{}', array['M', 'N']), pg_temp.env('z', '2', 'B', '{"S": 4}');
  v := pg_temp.lg('z', 'A'); perform pg_temp.a(v->>'estado' = 'listo' and v->'quedan'->0->>'nombre' = 'Prod M' and v->'salen' = jsonb_build_array(jsonb_build_object('id', pg_temp.k('zN'), 'nombre', 'Prod N', 'no_tocaba', true)), 'M tenía número: se queda, sin frenar; N sale');
  perform pg_temp.a(v->>'total' = '2' and not v ? 'no_se_cuentan', 'la cuenta es de los que tocaban');
  perform pg_temp.a(pg_temp.cerrar('z', 'c')->'cierre'->>'tipo' = 'completo', 'cierra completo');
  perform pg_temp.a((select string_agg(p.nombre || ':' || x.estado, ' ' order by p.nombre) from public.inv_conteo_no_esta x join public.inv_productos p on p.id = x.producto_id where x.envio_id = pg_temp.k('z1')) = 'Prod M:se_queda Prod N:sacado', 'M sigue en el lugar');
  perform pg_temp.base('y'); perform pg_temp.env('y', '0', 'A', '{"P": 1, "Q": 2}'); perform pg_temp.env('y', '1', 'A', '{}', array['Q'], null, 'NO', 'completo'); perform pg_temp.a(pg_temp.lg('y', 'A')->>'estado' = 'a_medias', 'el que sí tocaba y se queda sin número, frena como siempre');
end $f$;
create function pg_temp.s13() returns void language plpgsql as $f$ declare v jsonb; n jsonb; begin   -- reconteo pedido (323)
  perform pg_temp.base('z'); perform pg_temp.env('z', '1', 'A', '{"P": 1, "Q": 2, "N": 8}'), pg_temp.env('z', '2', 'B', '{"S": 4}');
  perform pg_temp.pedir('MA', 'z', 'A', array['P']); v := pg_temp.lg('z', 'A');
  perform pg_temp.a(v->>'estado' = 'reconteo' and v->'recontar' = '["Prod P"]' and v->>'contados' = '1' and v->>'total' = '2', 'pendiente: lo contado no vale y P no se cuenta');
  perform pg_temp.a(pg_temp.cerrar('z', 'c')->>'error' like 'P0001:falta algo%', 'no cierra completo');
  v := pg_temp.env('z', 'r', 'A', '{"P": 3}', null, pg_temp.ped('z', 'A')); perform pg_temp.a(v->>'cumplido' = 'true', 'se cumple');
  perform pg_temp.a(pg_temp.lg('z', 'A')->>'estado' = 'listo' and pg_temp.cerrar('z', 'c')->'cierre'->>'tipo' = 'completo' and pg_temp.ancla('z'), 'y después cierra completo sin los que no tocan');
  perform pg_temp.base('y'); perform pg_temp.env('y', '1', 'A', '{"P": 1, "Q": 2, "N": 8}'); perform pg_temp.pedir('MA', 'y', 'A', array['N']); n := pg_temp.res('y');
  perform pg_temp.a(n->>'contados' = '2' and pg_temp.lg('y', 'A')->>'contados' = '2', 'pedir uno que no se cuenta no resta un número que no sumaba');
end $f$;
create function pg_temp.s14() returns void language plpgsql as $f$ declare v jsonb; w jsonb; begin   -- los cierres ya guardados son una foto
  perform pg_temp.base('z', false); perform pg_temp.env('z', '1', 'A', '{"P": 1, "Q": 2, "N": 0}'), pg_temp.env('z', '2', 'B', '{"S": 4}'); perform pg_temp.cerrar('z', 'c', true);
  select to_jsonb(c) into v from public.inv_conteo_cierres c where c.id = pg_temp.k('zc');
  perform pg_temp.frec('z', 'M', 'mensual'), pg_temp.frec('z', 'ME', 'mensual'), pg_temp.frec('z', 'N', 'nunca'), pg_temp.frec('z', 'NE', 'nunca');
  perform pg_temp.verc('z'); select to_jsonb(c) into w from public.inv_conteo_cierres c where c.id = pg_temp.k('zc');
  perform pg_temp.a(v = w and v->'resumen'->>'total' = '7' and v->>'tipo' = 'a_medias', 'cargar la regla no lo toca');
  perform pg_temp.a((pg_temp.vig('z', 'A')).tipo = 'parcial' and not pg_temp.ancla('z'), 'ni ancla sola un conteo que se cerró a medias');
end $f$;
-- la decisión del mismo día: rige hoy, pero no sobre lo contado antes de tomarla
create function pg_temp.s15() returns void language plpgsql as $f$ declare v jsonb; h date := (now() at time zone 'America/Costa_Rica')::date; begin
  alter table public.inv_conteo_frecuencia drop constraint inv_conteo_frecuencia_desde_check;   -- hoy puede no ser lunes
  perform pg_temp.en(h); perform pg_temp.base('z', false); perform pg_temp.frec('z', 'Q', 'nunca', h, now() - interval '10 seconds');
  v := pg_temp.env('z', '1', 'A', '{"P": 1, "M": 2, "N": 3}', null, null, 'NO', 'completo', '20 seconds');
  perform pg_temp.a(v->>'tipo' = 'parcial' and v->>'faltan' = '1' and (pg_temp.vig('z', 'A')).tipo = 'parcial', 'contado antes de decidir: Q faltó');
  perform pg_temp.base('y', false); perform pg_temp.frec('y', 'Q', 'nunca', h, now() - interval '10 seconds');
  v := pg_temp.env('y', '1', 'A', '{"P": 1, "M": 2, "N": 3}', null, null, 'NO', 'completo'); perform pg_temp.a(v->>'tipo' = 'completo', 'contado después: no falta');
  perform pg_temp.base('x', false); perform pg_temp.frec('x', 'Q', 'nunca'), pg_temp.frec('x', 'Q', 'semanal', h, now() - interval '10 seconds');
  v := pg_temp.env('x', '1', 'A', '{"P": 1, "M": 2, "N": 3}', null, null, 'NO', 'completo', '20 seconds');
  perform pg_temp.a(v->>'tipo' = 'completo' and v->>'faltan' = '0' and (pg_temp.vig('x', 'A')).tipo = 'completo', 'al revés: volvió a contarse después de este conteo, y no faltó');
end $f$;
create function pg_temp.s16() returns void language plpgsql as $f$ declare v jsonb; begin   -- todo el conteo de un área en días en que no toca nada
  perform pg_temp.base('z'); perform pg_temp.frec('z', 'X', 'mensual'); v := pg_temp.res('z', 'barra');
  perform pg_temp.a(v->'lugares' = '[]' and v->>'total' = '0' and v->>'lugares_total' = '0' and v->'lugares_no_tocan' = '["Lugar C"]' and v->'aparte' = '[]', 'nada que contar, dicho así');
  update public.inv_productos set activo = false where id = pg_temp.k('zS'); perform pg_temp.frec('z', 'P', 'nunca');
  perform pg_temp.prod('z', 'MB', 'botella', 'B'); perform pg_temp.frec('z', 'MB', 'mensual'); perform pg_temp.a(pg_temp.res('z')->'lugares_no_tocan' = '["Lugar B", "Lugar E"]' and pg_temp.res('z')->'aparte' = '[]', 'un semanal dado de baja no hace que el lugar toque');
  perform pg_temp.env('z', '1', 'A', '{"Q": 2}', null, null, 'NO', 'completo'); perform pg_temp.aprobar('z', 'A'); perform pg_temp.a(pg_temp.ancla('z'), 'ni que frene');
end $f$;
-- lo que encontró el verificador: V en A y en B; se decide «no se cuenta»; B se guarda sin V; después llega A de la cola, contado antes, y la decisión pasa a la fecha siguiente
create function pg_temp.tarde(p text, p_cerrar boolean) returns void language plpgsql as $f$ declare h date := (now() at time zone 'America/Costa_Rica')::date; begin
  if exists (select 1 from pg_constraint where conname = 'inv_conteo_frecuencia_desde_check') then alter table public.inv_conteo_frecuencia drop constraint inv_conteo_frecuencia_desde_check; end if;
  perform pg_temp.en(h); perform pg_temp.base(p); perform pg_temp.prod(p, 'V', 'botella', 'AB'); perform pg_temp.frec(p, 'V', 'nunca', h, now() - interval '10 seconds');
  if extract(day from h) = 1 then update public.inv_productos set activo = false where id in (pg_temp.k(p || 'M'), pg_temp.k(p || 'ME')); end if;
  perform pg_temp.env(p, '1', 'B', '{"S": 4}', null, null, 'NO', 'completo'); perform pg_temp.a((pg_temp.vig(p, 'B')).tipo = 'completo' and pg_temp.lg(p, 'B')->>'estado' = 'listo', 'B, sin V, está completo mientras V no se cuenta');
  if p_cerrar then perform pg_temp.aprobar(p, 'B'); perform pg_temp.a(pg_temp.lg(p, 'B')->>'estado' = 'vale', 'y aprobado, vale'); end if;
  perform pg_temp.env(p, '2', 'A', '{"P": 1, "Q": 2, "V": 3}', null, null, 'NO', 'completo', '20 seconds');
end $f$;
create function pg_temp.s17() returns void language plpgsql as $f$ declare v jsonb; begin
  perform pg_temp.tarde('z', false); v := pg_temp.lg('z', 'B');
  perform pg_temp.a(v->>'estado' = 'a_medias' and v->'faltan' = '["Prod V"]', 'V vuelve a tocar: a B le falta, aunque se guardó completo');
  perform pg_temp.a(pg_temp.cerrar('z', 'c')->>'error' like 'P0001:falta algo%', 'no cierra completo');
  perform pg_temp.a(pg_temp.cerrar('z', 'c2', true)->'cierre'->>'tipo' = 'a_medias' and not pg_temp.ancla('z') and (pg_temp.vig('z', 'B')).tipo = 'parcial' and pg_temp.stk('z', 'V')->'stock' = 'null', 'a medias: no ancla y V no tiene un stock falso');
  perform pg_temp.env('z', '3', 'B', '{"V": 5}', null, null, 'NO', 'completo'); perform pg_temp.a(pg_temp.cerrar('z', 'c3')->'cierre'->>'tipo' = 'completo' and pg_temp.ancla('z') and (pg_temp.stk('z', 'V')->>'stock')::numeric = 8, 'contado V en B, cierra completo y suma los dos');
end $f$;
create function pg_temp.s18() returns void language plpgsql as $f$ begin   -- lo mismo, con B ya aprobado cuando llega A
  perform pg_temp.tarde('z', true); perform pg_temp.aprobar('z', 'A');
  perform pg_temp.a(not pg_temp.ancla('z') and pg_temp.stk('z', 'V')->'stock' = 'null', 'aprobados los dos, no ancla');
  perform pg_temp.a(pg_temp.lg('z', 'B')->>'estado' = 'vale_a_medias' and pg_temp.lg('z', 'B')->'faltan' = '["Prod V"]', 'y el cierre dice qué falta');
  perform pg_temp.pedir('MA', 'z', 'B', array['V']); perform pg_temp.env('z', 'r', 'B', '{"V": 5}', null, pg_temp.ped('z', 'B')); perform pg_temp.aprobar('z', 'B');
  perform pg_temp.a(pg_temp.ancla('z') and (pg_temp.stk('z', 'V')->>'stock')::numeric = 8, 'recontado V, ancla');
end $f$;
create function pg_temp.s19() returns void language plpgsql as $f$ declare d date := pg_temp.hoy() - 14; begin   -- mirar al leer no mueve los conteos viejos
  alter table public.inv_conteo_frecuencia drop constraint inv_conteo_frecuencia_desde_check;
  perform pg_temp.base('z', false); perform pg_temp.antes('z', 14, 'A', '{"P": 1, "Q": 2, "M": 1, "N": 1}'), pg_temp.antes('z', 14, 'B', '{"S": 2}'), pg_temp.antes('z', 14, 'E', '{"ME": 1, "NE": 1}');
  perform pg_temp.prod('z', 'T', 'botella', 'B'); perform pg_temp.a(pg_temp.ancla('z', d), 'T no tenía número y el conteo quedó completo: ancla, como siempre');
  perform pg_temp.frec('z', 'T', 'nunca', pg_temp.hoy() - 7), pg_temp.frec('z', 'T', 'semanal', pg_temp.hoy() - 3); perform pg_temp.a(pg_temp.ancla('z', d), 'una regla de después no lo cambia');
  perform pg_temp.frec('z', 'T', 'nunca', d - 21), pg_temp.frec('z', 'T', 'semanal', d - 14); perform pg_temp.a(pg_temp.ancla('z', d), 'ya era semanal al contar: quedó completo por otra cosa, como siempre');
  perform pg_temp.frec('z', 'T', 'nunca', d - 7), pg_temp.frec('z', 'T', 'semanal', d, now()); perform pg_temp.a(not pg_temp.ancla('z', d), 'librado al contar y corregido después a semanal: falta');
  update public.inv_producto_lugar set en = pg_temp.hora(13, '09:00') where producto_id = pg_temp.k('zT'); perform pg_temp.a(pg_temp.ancla('z', d), 'puesto en el lugar después de contar, no');
  update public.inv_producto_lugar set en = pg_temp.hora(60, '09:00'), activo = false, baja_en = pg_temp.hora(14, '09:01'), baja_por = pg_temp.k('OW') where producto_id = pg_temp.k('zT');
  update public.inv_conteo_envios set aprobado_en = pg_temp.hora(14, '10:00') where location_id = 'z'; perform pg_temp.a(pg_temp.ancla('z', d), 'sacado antes de aprobar, tampoco');
  update public.inv_producto_lugar set baja_en = now() where producto_id = pg_temp.k('zT'); perform pg_temp.a(not pg_temp.ancla('z', d), 'sacarlo hoy no lo arregla');
end $f$;
-- reconteo a ciegas: la tablet ve lo mismo si antes hubo número, «no está» o nada
create function pg_temp.ciego(p text, q text, p_como text, p_apr boolean) returns jsonb language plpgsql as $f$ declare v jsonb; begin
  perform pg_temp.base(p); perform pg_temp.env(p, '1', 'A', '{"P": 1, "Q": 2}'::jsonb || case p_como when 'num' then jsonb_build_object(q, 7) else '{}' end, case p_como when 'no' then array[q] end, null, 'NO', 'completo');
  perform pg_temp.env(p, '2', 'B', '{"S": 4}'); if p_apr then perform pg_temp.aprobar(p, 'A'); end if;
  v := pg_temp.pedir('MA', p, 'A', array[q]); perform pg_temp.a(not v ? 'error', v::text);
  return replace(regexp_replace((pg_temp.res(p) || jsonb_build_object('lugares', (select jsonb_agg(x - 'id' - 'envio_id') from jsonb_array_elements(pg_temp.res(p)->'lugares') x)))::text, '[0-9a-f]{8}-[0-9a-f-]{27}', 'id', 'g'), 'zz', '')::jsonb; end $f$;
create function pg_temp.s20() returns void language plpgsql as $f$ declare q text; a jsonb; b jsonb; c jsonb; i int := 0; begin
  foreach q in array array['M', 'N'] loop i := i + 1;
    a := pg_temp.ciego('a' || i, q, 'num', false); b := pg_temp.ciego('b' || i, q, 'no', false); c := pg_temp.ciego('c' || i, q, 'nada', false);
    perform pg_temp.a(a = b and b = c, format('%s: %s | %s | %s', q, a, b, c)); perform pg_temp.a(a->'lugares'->0->'recontar' = jsonb_build_array('Prod ' || q) and a->'lugares'->0->>'estado' = 'reconteo', 'y está pedido');
  end loop;
  a := pg_temp.ciego('d1', 'M', 'num', true); c := pg_temp.ciego('d2', 'M', 'nada', true); perform pg_temp.a(a = c, format('aprobado: %s | %s', a, c));
end $f$;
create function pg_temp.s21() returns void language plpgsql as $f$ declare v jsonb; h date := (now() at time zone 'America/Costa_Rica')::date; begin   -- bordes
  perform pg_temp.base('z'); perform pg_temp.antes('z', 14, 'A', '{"P": 1, "Q": 2}'), pg_temp.antes('z', 14, 'B', '{"S": 2}'); perform pg_temp.prod('z', 'T', 'botella', 'E');
  update public.inv_producto_lugar set en = now(), origen_id = 'ficticio' where producto_id = pg_temp.k('zT'); perform pg_temp.a(not pg_temp.ancla('z', pg_temp.hoy() - 14), 'lo importado estaba en el lugar aunque se cargó después: frena');
  perform pg_temp.base('y'); perform pg_temp.env('y', '1', 'A', '{"P": 1, "Q": 2}', array['N']); perform pg_temp.pedir('MA', 'y', 'A', array['P']); v := pg_temp.lg('y', 'A');
  perform pg_temp.a(v->>'estado' = 'reconteo' and v->>'total' = '2' and jsonb_array_length(v->'salen') = 1, 'un «no está» que no tocaba no suma aunque el lugar no valga todavía');
  perform pg_temp.base('x', false); perform pg_temp.frec('x', 'N', 'nunca', pg_temp.lunes()); perform pg_temp.env('x', '1', 'A', '{"P": 1, "Q": 2, "M": 4, "N": 8}'); perform pg_temp.pedir('MA', 'x', 'A', array['N']);
  perform pg_temp.a(pg_temp.lg('x', 'A')->>'contados' = '3', 'la cuenta de lo pedido usa la regla de esa fecha, no la de hoy');
  alter table public.inv_conteo_frecuencia drop constraint inv_conteo_frecuencia_desde_check;
  perform pg_temp.base('w', false); perform pg_temp.antes('w', d, 'A', '{"P": 1, "Q": 2, "M": 1, "N": 1}'), pg_temp.antes('w', d, 'B', '{"S": 2}') from unnest(array[14, 7]) d;
  perform pg_temp.frec('w', 'ME', 'nunca', pg_temp.hoy() - 7), pg_temp.frec('w', 'NE', 'nunca', pg_temp.hoy() - 7);
  perform pg_temp.a(pg_temp.ancla('w', pg_temp.hoy() - 7) and not pg_temp.ancla('w', pg_temp.hoy() - 14), 'E quedó libre hace una semana; hace dos, todavía frenaba');
  perform pg_temp.en(h); perform pg_temp.base('v', false); perform pg_temp.frec('v', 'Q', 'nunca', h, now() - interval '10 seconds');
  v := pg_temp.env('v', '1', 'A', '{"P": 1, "Q": 2, "M": 2}', array['N'], null, 'NO', 'completo', '20 seconds'); perform pg_temp.a(v->>'tipo' = 'completo' and v->>'faltan' = '0', 'al volver a mirar, el «no está» sigue siendo una respuesta');
end $f$;
-- tres condiciones de _inv_envios_incompletos que ninguna prueba miraba. T está en B sin número; «nunca» lo libraba y una corrección lo vuelve semanal.
-- Cada caso lleva su gemelo, que sí tiene un faltante: si no, un «no falta» por otra razón daría verde
create function pg_temp.librado(p text, p_en timestamptz, p_origen text default 'app') returns void language plpgsql as $f$ declare d date := pg_temp.hoy() - 14; begin
  if exists (select 1 from pg_constraint where conname = 'inv_conteo_frecuencia_desde_check') then alter table public.inv_conteo_frecuencia drop constraint inv_conteo_frecuencia_desde_check; end if;
  perform pg_temp.base(p, false); perform pg_temp.antes(p, 14, 'A', '{"P": 1, "Q": 2, "M": 1, "N": 1}'), pg_temp.antes(p, 14, 'E', '{"ME": 1, "NE": 1}'), pg_temp.antes(p, 14, 'B', '{"S": 2}', p_origen);
  update public.inv_conteo_envios set estado = 'vigente' where location_id = p and estado <> 'vigente';
  perform pg_temp.prod(p, 'T', 'botella', 'B'); perform pg_temp.frec(p, 'T', 'nunca', d - 7, p_en), pg_temp.frec(p, 'T', 'semanal', d, now());
end $f$;
create function pg_temp.vieja(p text, l text) returns text language sql as $f$   -- cómo está ese lugar en la fecha de hace dos semanas
  select x->>'estado' from jsonb_array_elements(public._inv_cierre_resumen(p, 'cocina', pg_temp.hoy() - 14)->'lugares') x where x->>'id' = pg_temp.k(p || l)::text $f$;
create function pg_temp.s22() returns void language plpgsql as $f$ declare d date := pg_temp.hoy() - 14; begin
  perform pg_temp.librado('z', now()); perform pg_temp.a(pg_temp.ancla('z', d) and pg_temp.vieja('z', 'B') = 'vale', 'el «no se cuenta» se cargó después de recibir el conteo, con fecha pasada: no lo libraba y sigue completo');
  perform pg_temp.librado('y', '2026-01-02 10:00-06'); perform pg_temp.a(not pg_temp.ancla('y', d) and pg_temp.vieja('y', 'B') = 'vale_a_medias', 'gemelo: cargado antes, sí lo libraba y ahora falta');
end $f$;
create function pg_temp.s23() returns void language plpgsql as $f$ begin
  perform pg_temp.librado('z', '2026-01-02 10:00-06', 'importado'); perform pg_temp.a(pg_temp.ancla('z', pg_temp.hoy() - 14) and pg_temp.vieja('z', 'B') = 'vale', 'lo importado no pasó por guardar: vale como estaba');
  perform pg_temp.librado('y', '2026-01-02 10:00-06'); perform pg_temp.a(pg_temp.vieja('y', 'B') = 'vale_a_medias', 'gemelo: lo mismo, contado en la app, está a medias');
end $f$;
create function pg_temp.s24() returns void language plpgsql as $f$ declare d date := pg_temp.hoy() - 14; begin
  perform pg_temp.librado('z', '2026-01-02 10:00-06');
  insert into public.inv_conteo_no_esta (envio_id, producto_id, contado_en, empleado_id, dispositivo_id, estado, resuelto_por, resuelto_en)
    select e.id, pg_temp.k('zT'), e.recibido_en, e.empleado_id, e.dispositivo_id, 'se_queda', pg_temp.k('OW'), e.aprobado_en from public.inv_conteo_envios e where e.lugar_id = pg_temp.k('zB');
  perform pg_temp.a(pg_temp.ancla('z', d) and pg_temp.vieja('z', 'B') <> 'vale_a_medias', 'contestaron «no está»: es una respuesta, no falta');
  delete from public.inv_conteo_no_esta where producto_id = pg_temp.k('zT'); perform pg_temp.a(not pg_temp.ancla('z', d), 'gemelo: sin esa respuesta, falta');
end $f$;
create function pg_temp.correr(p_s text) returns text language plpgsql as $f$ declare v text; begin
  begin execute 'select pg_temp.' || p_s || '()'; raise exception 'bien' using errcode = 'P0338';
  exception when sqlstate 'P0338' then v := 'bien'; when others then v := sqlstate || ' ' || sqlerrm; end;
  perform pg_temp.en(pg_temp.lunes()); return v; end $f$;
do $c$ declare s text; v text; begin for s in select p.proname from pg_proc p where p.pronamespace = pg_my_temp_schema() and p.proname ~ '^s\d\d$' order by 1 loop
  v := pg_temp.correr(s); perform pg_temp.r(s, v = 'bien', v); end loop; end $c$;

-- ── Permisos, y que nada escriba de más ──
select pg_temp.r('F01 solo cambiaron las cuatro funciones y las tres nuevas', (select string_agg(cosa, ' ' order by cosa) from _cat0 a full join pg_temp.catalogo() b using (cosa) where a.huella is distinct from b.huella)
  = '_inv_anclas(text,text,date) _inv_cierre_resumen(text,text,date) _inv_conteo_guardar(text,text[],uuid,uuid,jsonb) _inv_envios_incompletos(text,uuid[]) _inv_lugar_no_toca(text,uuid[],date[]) _inv_lugar_no_tocan(text,uuid,date) _inv_reconteo_tapar(jsonb,date)',
  (select string_agg(cosa, ' ' order by cosa) from _cat0 a full join pg_temp.catalogo() b using (cosa) where a.huella is distinct from b.huella));
select pg_temp.r('F02 las nuevas: definer, search_path fijo, STABLE, sin anon ni sesión', (select count(*) = 3 and bool_and(p.prosecdef and p.provolatile = 's' and coalesce(p.proconfig::text, '') like '%search_path=public, pg_temp%'
  and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('authenticated', p.oid, 'execute')) from pg_proc p where p.proname in ('_inv_envios_incompletos', '_inv_lugar_no_toca', '_inv_lugar_no_tocan')));
create function pg_temp.guarda() returns text language plpgsql as $f$ begin
-- @@338G@@
  return 'paso'; exception when others then return sqlerrm; end $f$;
select pg_temp.r('F03 la guarda no deja aplicarla dos veces', pg_temp.guarda() like '338: no son las esperadas%', pg_temp.guarda());

-- ── M. Mutaciones: cada una rompe una función y corre el escenario que la tiene que ver ──
create function pg_temp.mutar(p_n text, p_fn text, p_de text, p_a text, p_s text) returns void language plpgsql as $f$ declare d text; v text; c int; begin
  begin
    d := pg_get_functiondef(p_fn::regprocedure); c := (length(d) - length(replace(d, p_de, ''))) / length(p_de);
    if c <> 1 then raise exception 'ANCLA % veces', c; end if;
    execute replace(d, p_de, p_a); v := pg_temp.correr(p_s); raise exception '%', case when v = 'bien' then 'NO MUERDE' when v like 'P0001 NO: %' then 'cae: ' || v else 'OTRO ERROR ' || v end;
  exception when others then v := sqlerrm; end;
  perform pg_temp.en(pg_temp.lunes()); perform pg_temp.r('MUT ' || p_n, v like 'cae: %', left(v, 220)); end $f$;
create function pg_temp.mg(n text, d text, a text, s text) returns void language sql as $f$ select pg_temp.mutar(n, 'public._inv_conteo_guardar(text,text[],uuid,uuid,jsonb)', d, a, s) $f$;
create function pg_temp.mr(n text, d text, a text, s text) returns void language sql as $f$ select pg_temp.mutar(n, 'public._inv_cierre_resumen(text,text,date)', d, a, s) $f$;
select pg_temp.mg('G1 un completo reclama lo que no tocaba', $$     and not (pl.producto_id = any (v_libres))   -- 338
$$, '', 's02');
select pg_temp.mg('G2 por partes, reclama lo que no tocaba', 'and not (pl.producto_id = any (v_libres))   -- 302 · 338', '', 's11');
select pg_temp.mg('G3 «terminé» sobre un aprobado a medias, también', $$         and not (pl.producto_id = any (v_no)) and not (pl.producto_id = any (v_libres))   -- 338
         and$$, $$         and not (pl.producto_id = any (v_no))
         and$$, 's11');
select pg_temp.mutar('G4 lo mensual no se pide ni el día 1', 'public._inv_lugar_no_tocan(text,uuid,date)', 'not public._inv_frecuencia_toca(t.frecuencia, p_fecha)', 'true', 's07');
select pg_temp.mg('G5 no se vuelve a mirar la decisión del mismo día', 'v_libres is distinct from public._inv_lugar_no_tocan(p_local, v_lugar.id, v_fecha)', 'false', 's15');
select pg_temp.mg('G6 se mira, y queda completo igual', $$when v_faltan > 0 then 'parcial'$$, $$when false then 'parcial'$$, 's15');
select pg_temp.mg('G7 al revés, queda a medias', $$when v_pedido = 'completo' then 'completo' else v_tipo end$$, $$else v_tipo end$$, 's15');
select pg_temp.mg('G8 se contesta una cosa y se guarda otra', 'update public.inv_conteo_envios set tipo = v_tipo where id = v_id and tipo <> v_tipo;', '', 's15');
select pg_temp.mutar('A1 un lugar que no tocaba frena el ancla', 'public._inv_anclas(text,text,date)', 'and not exists (select 1 from libres n where n.lugar_id = s.id and n.fecha = s.fecha)', '', 's01');
select pg_temp.mutar('A2 ningún lugar frena', 'public._inv_anclas(text,text,date)', 'and not exists (select 1 from libres n where n.lugar_id = s.id and n.fecha = s.fecha)', 'and false', 's08');
select pg_temp.mutar('A3 un lugar sin productos deja de frenar', 'public._inv_anclas(text,text,date)', 'and not exists (select 1 from libres n where n.lugar_id = s.id and n.fecha = s.fecha)', 'and exists (select 1 from public.inv_producto_lugar q where q.lugar_id = s.id) and not exists (select 1 from libres n where n.lugar_id = s.id and n.fecha = s.fecha)', 's08');
select pg_temp.mutar('A4 basta con que uno no toque', 'public._inv_lugar_no_toca(text,uuid[],date[])', 'bool_and(not public', 'bool_or(not public', 's08');
select pg_temp.mutar('A5 mira lo que hay hoy en el lugar', 'public._inv_lugar_no_toca(text,uuid[],date[])', 'or pl.baja_en >= c.corte', '', 's09');
select pg_temp.mutar('A6 lo sacado dentro de la ventana frena', 'public._inv_lugar_no_toca(text,uuid[],date[])', 'pl.baja_en >= c.corte', 'pl.baja_en >= c.corte - interval ''2 days''', 's09');
select pg_temp.mutar('A7 lo puesto después cuenta para atrás', 'public._inv_lugar_no_toca(text,uuid[],date[])', '(pl.en < c.corte or pl.origen_id is not null)', 'true', 's09');
select pg_temp.mutar('A8 un producto dado de baja hace tocar el lugar', 'public._inv_lugar_no_toca(text,uuid[],date[])', 'and p.activo', '', 's16');
select pg_temp.mutar('A9 sin decisión, no toca', 'public._inv_lugar_no_toca(text,uuid[],date[])', $$'semanal'$$, $$'nunca'$$, 's08');
select pg_temp.mutar('A10 libre en una fecha, libre en todas', 'public._inv_anclas(text,text,date)', 'where n.lugar_id = s.id and n.fecha = s.fecha)', 'where n.lugar_id = s.id)', 's21');
select pg_temp.mutar('A11 lo importado no estaba en el lugar', 'public._inv_lugar_no_toca(text,uuid[],date[])', '(pl.en < c.corte or pl.origen_id is not null)', 'pl.en < c.corte', 's21');
select pg_temp.mutar('A12 un completo con un faltante ancla', 'public._inv_anclas(text,text,date)', 'and not exists (select 1 from rotos r where r.envio_id = e.id)', '', 's18');
select pg_temp.mutar('I1 una regla de después mueve un conteo viejo', 'public._inv_envios_incompletos(text,uuid[])', 'and f.desde <= e.fecha_conteo', '', 's19');
select pg_temp.mutar('I5 lo que ya era semanal al contar cuenta como librado', 'public._inv_envios_incompletos(text,uuid[])', 'and (s.desde < e.fecha_conteo or s.desde <> (s.en at time zone ''America/Costa_Rica'')::date)', 'and false', 's19');
select pg_temp.mutar('I6 una corrección posterior no se mira', 'public._inv_envios_incompletos(text,uuid[])', 'and s.en <= e.recibido_en', '', 's19');
select pg_temp.mutar('I2 lo puesto después de contar falta', 'public._inv_envios_incompletos(text,uuid[])', 'pl.en <= e.recibido_en and', '', 's19');
select pg_temp.mutar('I3 lo sacado antes de aprobar falta', 'public._inv_envios_incompletos(text,uuid[])', 'q.baja_en > coalesce(e.aprobado_en, now())', 'true', 's19');
select pg_temp.mutar('I4 sin mirar la regla de ahora, falta igual', 'public._inv_envios_incompletos(text,uuid[])', $$where public._inv_frecuencia_toca(coalesce(tr.frecuencia, 'semanal'), f.fecha_conteo)$$, 'where true', 's08');
select pg_temp.mutar('I7 una decisión cargada después de contar cuenta como que libraba', 'public._inv_envios_incompletos(text,uuid[])', 'and f.en <= e.recibido_en', '', 's22');
select pg_temp.mutar('I8 a lo importado le falta', 'public._inv_envios_incompletos(text,uuid[])', $$and e.origen <> 'importado'$$, '', 's23');
select pg_temp.mutar('I9 un «no está» falta', 'public._inv_envios_incompletos(text,uuid[])', 'and not exists (select 1 from public.inv_conteo_no_esta x where x.envio_id = e.id and x.producto_id = pl.producto_id)', '', 's24');
select pg_temp.mg('G9 al volver a mirar, el «no está» falta', $$       and not exists (select 1 from public.inv_conteo_no_esta x where x.envio_id = v_id and x.producto_id = pl.producto_id and x.estado = 'propuesto');
    v_tipo$$, $$;
    v_tipo$$, 's21');
select pg_temp.mr('R16 «listo» con un faltante que toca', $$tipo = 'completo' and not roto or$$, $$tipo = 'completo' or$$, 's17');
select pg_temp.mr('R17 «vale» con un faltante que toca', $$tipo = 'completo' and not roto then 'vale'$$, $$tipo = 'completo' then 'vale'$$, 's18');
select pg_temp.mr('R18 el total delata si había número', 'or ped.producto_id is not null)) as pide', ')) as pide', 's20');
select pg_temp.mr('R19 lo que no se cuenta delata el «no está»', '(pedido or not sale)', '(not sale)', 's20');
select pg_temp.mr('R20 un «no está» que no tocaba suma en el total', 'then 0 else salen_piden end as total_v', 'then 0 else jsonb_array_length(salen) end as total_v', 's21');
select pg_temp.mutar('T2 la cuenta de lo pedido usa la regla de hoy', 'public._inv_reconteo_tapar(jsonb,date)', 'public._inv_frecuencia(p.location_id, p.id, p_fecha)', 'public._inv_frecuencia(p.location_id, p.id, pg_temp.hoy())', 's21');
select pg_temp.mr('R1 lo que no tocaba falta', 'filter (where cantidad is null and not sale and pide)', 'filter (where cantidad is null and not sale)', 's01');
select pg_temp.mr('R2 y suma en el total', 'count(*) filter (where not sale and pide) as total', 'count(*) filter (where not sale) as total', 's01');
select pg_temp.mr('R3 un mensual contado de más no vale', '(l.producto_id is not null or ped.producto_id is not null)', '(ped.producto_id is not null)', 's04');
select pg_temp.mr('R4 el 0 de «no se cuenta» se lee', 'case when fq.nunca is not true then l.cantidad end', 'l.cantidad', 's05');
select pg_temp.mr('R5 un «no se cuenta» muy distinto frena', 'l.fuera_banda and fq.nunca is not true', 'l.fuera_banda', 's05');
select pg_temp.mr('R6 «no se cuenta» con número pide', '(not fq.nunca and (l.producto_id', '((l.producto_id', 's05');
select pg_temp.mr('R7 un lugar que no tocaba sale «sin contar»', 'from h where not libre)', 'from h)', 's01');
select pg_temp.mr('R8 un lugar que no tocaba y se contó desaparece', 'envio_id is null and piden = 0 as libre', 'piden = 0 or tipo is distinct from ''completo'' as libre', 's04');
select pg_temp.mr('R9 un lugar que no tocaba figura como que frena', 'where not (ap0.id = any (li.ids))', '', 's09');
select pg_temp.mr('R10 el que se queda y no tocaba frena', 'and quedan_piden = 0', 'and jsonb_array_length(quedan) = 0', 's12');
select pg_temp.mr('R11 el que se queda y tocaba no frena', 'and quedan_piden = 0', '', 's12');
select pg_temp.mr('R12 no se marca lo que no tocaba en «no están acá»', $$'{"no_tocaba": true}'$$, $$'{}'$$, 's12');
select pg_temp.mr('R13 la próxima fecha es la de este mes', $$+ interval '1 month')::date$$, $$)::date$$, 's01');
select pg_temp.mr('R14 los que no tocaban incluyen a los que no se cuentan', 'filter (where not pide and not nunca and not sale) as no_tocaban', 'filter (where not pide and not sale) as no_tocaban', 's01');
select pg_temp.mr('R15 no se dice qué lugares no tocaban', 'case when bool_or(h.libre) then', 'case when false then', 's01');
select pg_temp.mutar('T1 pedir uno que no se cuenta resta de más', 'public._inv_reconteo_tapar(jsonb,date)', $$<> 'nunca'$$, $$<> 'x'$$, 's13');

-- ── Con filas, a volumen: 160 mensuales y 96 que no se cuentan ──
insert into public.inv_conteo_frecuencia (location_id, producto_id, frecuencia, desde, motivo, lote, por, en)
select 'p338v', pg_temp.k('vp' || i), case when i % 5 = 2 then 'nunca' else 'mensual' end, date '2026-01-05', 'prueba ficticia', pg_temp.k('lote'), pg_temp.k('OW'), timestamptz '2026-01-02 10:00-06' from generate_series(1, 480) i where i % 5 = 2 or i % 3 = 1 or i % 13 = 4;
analyze public.inv_conteo_frecuencia;
create temp table _con on commit drop as select * from pg_temp.foto();
select pg_temp.r('T01 con volumen de prod, cada lectura en menos de 2 s', (select max(ms) from _con) < 2000);
select pg_temp.r('T02 guardar un lugar, en menos de 1 s', (select extract(epoch from clock_timestamp() - t) < 1 from (select clock_timestamp() as t, public._inv_lugar_no_tocan('p338v', pg_temp.k('vl9'), pg_temp.lunes()) as x offset 0) z));
select pg_temp.r('T03 con las reglas puestas hay al menos las anclas de antes', (select c.j @> d.j from _con c join _desp d using (q) where q = 'anclas cocina'), (select format('%s → %s', jsonb_array_length(d.j), jsonb_array_length(c.j)) from _con c join _desp d using (q) where q = 'anclas cocina'));
-- y con muchas decisiones por producto y lugares pendientes en todas las fechas (así «Stock» tardaba de 3 a 18 s cuando los tramos se armaban por lugar y fecha)
insert into public.inv_conteo_frecuencia (location_id, producto_id, frecuencia, desde, motivo, lote, por, en)
select 'p338v', pg_temp.k('vp' || i), (array['semanal', 'mensual', 'nunca'])[1 + (i + m) % 3], date '2026-01-12' + 7 * m, 'prueba ficticia', pg_temp.k('lote'), pg_temp.k('OW'), timestamptz '2026-01-02 11:00-06' + m * interval '1 minute' from generate_series(1, 480) i, generate_series(0, 35) m;
update public.inv_conteo_envios set tipo = 'parcial' where location_id = 'p338v' and lugar_id in (pg_temp.k('vl2'), pg_temp.k('vl7'), pg_temp.k('vl8'), pg_temp.k('vl9'));
analyze public.inv_conteo_frecuencia; analyze public.inv_conteo_envios;
create temp table _muc on commit drop as select * from pg_temp.foto();
select pg_temp.r('T04 con 36 decisiones más por producto y cuatro lugares siempre pendientes, cada lectura en menos de 2 s', (select max(ms) from _muc) < 2000);

-- ── R · vuelta atrás ──
-- @@338R@@
select pg_temp.r('V01 después del rollback, funciones y permisos son los de antes', not exists (select 1 from _cat0 a full join pg_temp.catalogo() b using (cosa) where a.huella is distinct from b.huella),
  (select string_agg(cosa, ', ') from _cat0 a full join pg_temp.catalogo() b using (cosa) where a.huella is distinct from b.huella));
select pg_temp.r('V02 y la secuencia contesta lo de antes', (select a.j = pg_temp.sec() from _antes a where q = 'secuencia'));

do $fin$
declare v_mal text; v_n int; v_m int; v_t text;
begin
  select count(*) filter (where caso not like 'MUT %'), count(*) filter (where caso like 'MUT %'), string_agg(caso || coalesce(' [' || left(detalle, 700) || ']', ''), E'\n') filter (where ok is not true) into v_n, v_m, v_mal from _r338;
  select string_agg(x, ' · ') into v_t from (select format('%s %s: hasta %s ms', split_part(q, ' ', 1), v, round(max(ms))) as x from (select 'antes' as v, * from _antes union all select 'sin filas', * from _desp union all select 'con filas', * from _con union all select 'con muchas', * from _muc) y where ms is not null group by split_part(q, ' ', 1), v order by 1) z;
  if v_mal is null then raise exception E'338-OK % casos · caen las % mutaciones\n%', v_n, v_m, v_t;
  else raise exception E'338-FALLAN de %:\n%\n%', v_n + v_m, v_mal, v_t; end if;
end $fin$;
rollback;
