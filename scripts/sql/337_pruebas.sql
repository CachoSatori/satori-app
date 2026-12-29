-- 337_pruebas · Stock y consumo con la regla de qué se cuenta. UNA transacción descartada sobre una base con la 332 y la 336.
-- Siembra un local con volumen parecido al de prod y otro con un caso por producto; guarda lo que contesta la 336; aplica la 337 y exige lo
-- mismo SIN filas; carga frecuencias y corre los casos, las mutaciones y los tiempos; aplica el rollback y exige lo de antes; termina en un error
-- que descarta todo. Nunca prod. Se arma con scripts/sql/337_pruebas.py. Resultado: «337-OK …» o «337-FALLAN …». Todo ficticio.
begin;
create temp table _r337 (n serial, caso text, ok boolean, detalle text) on commit drop;
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r337 (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det) $f$;
create temp table _k337 (k text primary key, id uuid not null default gen_random_uuid()) on commit drop;
grant select on _k337 to anon, authenticated;
create function pg_temp.k(p_k text) returns uuid language sql stable as $f$ select id from _k337 where k = p_k $f$;
insert into _k337 (k) values ('OW'), ('CO'), ('MA'), ('MB'), ('SA'), ('EC');
insert into public.locations (id, name) values ('p337a', 'Local Ficticio 337 A'), ('p337b', 'Local Ficticio 337 B'), ('p337v', 'Local Ficticio 337 V');
insert into auth.users (id, raw_user_meta_data) select id, json_build_object('full_name', 'Ficticio 337 ' || k)::jsonb from _k337 where k <> 'EC';
insert into public.profiles (id, full_name, role) select id, 'Ficticio 337 ' || k, 'salonero' from _k337 where k <> 'EC' on conflict (id) do nothing;
update public.profiles p set role = x.rol::public.user_role, is_active = true
  from (values ('OW', 'owner'), ('CO', 'contador'), ('MA', 'manager'), ('MB', 'manager'), ('SA', 'salonero')) x(k, rol) where p.id = pg_temp.k(x.k);
delete from public.profile_locations where profile_id in (select id from _k337);
insert into public.profile_locations (profile_id, location_id, principal) values (pg_temp.k('MA'), 'p337a', true), (pg_temp.k('MB'), 'p337b', true), (pg_temp.k('SA'), 'p337a', true);
insert into public.employees (id, full_name, role, is_active, location_id) values (pg_temp.k('EC'), 'Ficticio 337 cuenta', 'cocina', true, 'p337a');
create function pg_temp.como(p_uid uuid, p_sql text) returns jsonb language plpgsql as $f$
declare r jsonb;
begin
  perform set_config('request.jwt.claims', case when p_uid is null then '{"role": "anon"}' else json_build_object('sub', p_uid, 'role', 'authenticated')::text end, true);
  if p_uid is null then set local role anon; else set local role authenticated; end if;
  execute 'select to_jsonb((' || p_sql || '))' into r;
  reset role; perform set_config('request.jwt.claims', '', true);
  return r;
exception when others then
  reset role; perform set_config('request.jwt.claims', '', true);
  if sqlstate like '42%' and sqlstate <> '42501' then raise; end if;   -- un error de SQL no es una respuesta
  return jsonb_build_object('error', sqlstate || ':' || sqlerrm);
end $f$;
create function pg_temp.lugar(p_k text, p_local text, p_area text) returns void language sql as $f$
  insert into _k337 (k) values (p_k);
  insert into public.inv_lugares (id, location_id, area, nombre, orden, creado_por, creado_en)
  values (pg_temp.k(p_k), p_local, p_area, 'Lugar ' || p_k, 0, pg_temp.k('OW'), timestamptz '2026-01-01 12:00-06') $f$;
create function pg_temp.prod(p_k text, p_local text, p_area text, p_lugares text[]) returns void language sql as $f$
  insert into _k337 (k) values (p_k);
  insert into public.inv_productos (id, location_id, nombre, unidad, area, categoria, cuenta_pl, activo, creado_por, creado_rol)
  values (pg_temp.k(p_k), p_local, 'Producto ' || p_k, 'botella', p_area, 'alimentos', 'alimentos', true, pg_temp.k('OW'), 'owner');
  insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, activo, por, en)
  select p_local, pg_temp.k(x), pg_temp.k(p_k), 0, true, pg_temp.k('OW'), timestamptz '2026-01-01 12:00-06' from unnest(p_lugares) x $f$;
-- un envío aprobado de un lugar: «S:3 M:4»; contado a esa hora de Costa Rica
create function pg_temp.conteo(p_lugar text, p_fecha date, p_lineas text, p_tipo text default 'completo', p_hora text default '11:00', p_aprob boolean default true) returns void language plpgsql as $f$ begin
  insert into _k337 (k) values (p_lugar || '@' || p_fecha);
  insert into public.inv_conteo_envios (id, location_id, area, lugar_id, fecha_conteo, empleado_id, perfil_id, tipo, estado, enviado_en, recibido_en, aprobado_por, aprobado_en)
  select pg_temp.k(p_lugar || '@' || p_fecha), lg.location_id, lg.area, lg.id, p_fecha, pg_temp.k('EC'), pg_temp.k('OW'), p_tipo, 'vigente',
         (p_fecha + p_hora::time) at time zone 'America/Costa_Rica', (p_fecha + time '23:00') at time zone 'America/Costa_Rica',
         case when p_aprob then pg_temp.k('CO') end, case when p_aprob then (p_fecha + time '23:30') at time zone 'America/Costa_Rica' end
    from public.inv_lugares lg where lg.id = pg_temp.k(p_lugar);
  insert into public.inv_conteo_lineas (envio_id, producto_id, cantidad, contado_en)
  select pg_temp.k(p_lugar || '@' || p_fecha), pg_temp.k(split_part(x, ':', 1)), split_part(x, ':', 2)::numeric, (p_fecha + p_hora::time) at time zone 'America/Costa_Rica'
    from unnest(string_to_array(p_lineas, ' ')) x where x <> '';
end $f$;
create function pg_temp.mov(p_prod text, p_cant numeric, p_costo numeric, p_fecha date, p_foto timestamptz default null, p_tipo text default 'compra', p_estado text default 'vigente') returns void language sql as $f$
  insert into public.inv_movimientos (location_id, tipo, producto_id, cantidad, costo_unitario, moneda, tipo_cambio, fecha, recibido_en, proveedor, origen, origen_linea, idem_key, factor_usado, cantidad_original, estado)
  select p.location_id, p_tipo, p.id, p_cant, p_costo, 'CRC', 1, p_fecha, p_foto, 'prov-337', 'foto', 'p337-' || gen_random_uuid(), 'p337-' || gen_random_uuid(), 1, p_cant, p_estado
    from public.inv_productos p where p.id = pg_temp.k(p_prod) $f$;
-- una decisión: por defecto, la carga firmada (guardada mucho después que su «desde»)
create function pg_temp.frec(p_prod text, p_frec text, p_desde date, p_en timestamptz default '2026-12-20 10:00-06', p_n int default 1) returns void language sql as $f$
  insert into public.inv_conteo_frecuencia (location_id, producto_id, frecuencia, desde, n, motivo, lote, por, en)
  select p.location_id, p.id, p_frec, p_desde, p_n, 'prueba ficticia', gen_random_uuid(), pg_temp.k('OW'), p_en from public.inv_productos p where p.id = pg_temp.k(p_prod) $f$;

-- ── volumen: 480 productos, 17 lugares, todas las fechas de conteo de 26 semanas (lunes y días 1), 12 000 movimientos, uno de cada 10 con foto ──
create function pg_temp.lunes() returns date language sql stable as $f$ select date_trunc('week', public._inv_hoy_cr()::timestamp)::date - 7 $f$;
create temp table _f337 on commit drop as select d::date as f from generate_series(pg_temp.lunes() - 7 * 26, pg_temp.lunes(), interval '1 day') d
 where extract(isodow from d) = 1 or extract(day from d) = 1;
insert into _k337 (k) select 'vl' || i from generate_series(1, 17) i union all select 'vp' || i from generate_series(1, 480) i;
insert into public.inv_lugares (id, location_id, area, nombre, orden, creado_por, creado_en)
select pg_temp.k('vl' || i), 'p337v', case when i <= 4 then 'barra' else 'cocina' end, 'Lugar V ' || i, i, pg_temp.k('OW'), timestamptz '2026-01-01 12:00-06' from generate_series(1, 17) i;
insert into public.inv_productos (id, location_id, nombre, unidad, area, categoria, cuenta_pl, activo, creado_por, creado_rol, costo_manual)
select pg_temp.k('vp' || i), 'p337v', 'Producto V ' || i, 'botella', case when i <= 40 then 'general' when i <= 217 then 'barra' else 'cocina' end, 'alimentos', 'alimentos', true,
       pg_temp.k('OW'), 'owner', case when i % 9 > 0 then 100 + i end from generate_series(1, 480) i;
insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, por, en)     -- los 40 «general», en las dos áreas; 15 sin lugar
select 'p337v', pg_temp.k('vl' || l), pg_temp.k('vp' || i), i, pg_temp.k('OW'), timestamptz '2026-01-01 12:00-06'
  from generate_series(1, 465) i, lateral (select case when i <= 217 then 1 + i % 4 else 5 + i % 13 end as l
                                           union select case when i <= 217 then 1 + (i + 1) % 4 else 5 + (i + 6) % 13 end where i % 5 < 2
                                           union select 5 + i % 13 where i <= 40) x;
insert into _k337 (k) select 'vl' || l || '@' || f from generate_series(1, 17) l, _f337;
insert into public.inv_conteo_envios (id, location_id, area, lugar_id, fecha_conteo, empleado_id, perfil_id, tipo, estado, enviado_en, recibido_en, aprobado_por, aprobado_en)
select pg_temp.k('vl' || l || '@' || f), 'p337v', case when l <= 4 then 'barra' else 'cocina' end, pg_temp.k('vl' || l), f, pg_temp.k('EC'), pg_temp.k('OW'), 'completo', 'vigente',
       (f + time '11:00') at time zone 'America/Costa_Rica', (f + time '11:00') at time zone 'America/Costa_Rica', pg_temp.k('CO'), (f + time '12:00') at time zone 'America/Costa_Rica' from generate_series(1, 17) l, _f337;
-- los i % 3 = 1 van a ser mensuales: sin número los lunes; los i % 5 = 2, «no se cuenta»: la tablet de hoy les pone 0
insert into public.inv_conteo_lineas (envio_id, producto_id, cantidad, contado_en)
select e.id, pl.producto_id, case when i % 5 = 2 then 0 else 1 + abs(hashtext(e.lugar_id::text || pl.producto_id::text || e.fecha_conteo)) % 40 end, e.enviado_en
  from public.inv_conteo_envios e join public.inv_producto_lugar pl on pl.lugar_id = e.lugar_id join (select id, substring(k from 3)::int as i from _k337 where k ~ '^vp\d+$') q on q.id = pl.producto_id
 where e.location_id = 'p337v' and not (i % 3 = 1 and i % 5 <> 2 and extract(day from e.fecha_conteo) <> 1);
insert into public.inv_movimientos (location_id, tipo, producto_id, cantidad, costo_unitario, moneda, tipo_cambio, fecha, recibido_en, proveedor, origen, origen_linea, idem_key, factor_usado, cantidad_original, estado)
select 'p337v', case when i % 97 = 0 then 'nc' else 'compra' end, pg_temp.k('vp' || (1 + (i * 7) % 480)), case when i % 97 = 0 then -1 else 1 + i % 5 end, 100 + i % 900, 'CRC', 1, public._inv_hoy_cr() - i % 181,
       case when i % 10 = 0 then ((public._inv_hoy_cr() - i % 181) + make_interval(hours => i % 40)) at time zone 'America/Costa_Rica' end, 'prov-337', 'foto', 'p337v-' || i,
       'p337v-' || i, 1, 1 + i % 5, case when i % 50 = 0 then 'a_confirmar' else 'vigente' end from generate_series(1, 12000) i;

-- ── un caso por producto, con fechas fijas: 1-nov-2026 (domingo, día 1), 2, 9, 16, 23 y 30-nov (lunes), 1-dic (martes, día 1) ──
select pg_temp.lugar('LB', 'p337a', 'barra'), pg_temp.lugar('L1', 'p337a', 'cocina'), pg_temp.lugar('L2', 'p337a', 'cocina'), pg_temp.lugar('XC', 'p337b', 'cocina');
select pg_temp.prod(k, l, a, lg) from (values
  ('S', 'p337a', 'cocina', array['L1']), ('FA', 'p337a', 'cocina', array['L1']),                                       -- semanales: bien contado y con una falta
  ('N', 'p337a', 'cocina', array['L1']), ('NL', 'p337a', 'cocina', null), ('NG', 'p337a', 'general', null), ('SL', 'p337a', 'cocina', null),   -- no se cuentan; SL, semanal sin lugar
  ('M', 'p337a', 'cocina', array['L1', 'L2']), ('MX', 'p337a', 'cocina', array['L1', 'L2']), ('MP', 'p337a', 'cocina', array['L1', 'L2']),     -- mensuales; MX y MP, contados de más un lunes
  ('DE', 'p337a', 'cocina', array['L1']), ('EM', 'p337a', 'cocina', array['L1']), ('EF', 'p337a', 'cocina', array['L1']), ('NM', 'p337a', 'cocina', array['L1']),   -- dejan, empiezan, pasan a mensual
  ('MS', 'p337a', 'cocina', array['L1']), ('IV', 'p337a', 'cocina', array['L1']),                                       -- mensual a semanal; deja y vuelve
  ('CN', 'p337a', 'general', array['LB', 'L1']), ('CM', 'p337a', 'general', array['LB', 'L1']), ('CS', 'p337a', 'general', array['LB', 'L1']),   -- compartidos
  ('VU', 'p337a', 'cocina', array['L1']), ('MF', 'p337a', 'cocina', array['L1']), ('CJ', 'p337a', 'general', array['LB']),   -- vuelve y nadie lo contó; pasa a semanal y falta; se suma a Cocina el 5
  ('BA', 'p337a', 'barra', array['LB']), ('PB', 'p337b', 'cocina', array['XC'])) x(k, l, a, lg);
insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, activo, por, en) values ('p337a', pg_temp.k('L1'), pg_temp.k('CJ'), 0, true, pg_temp.k('OW'), timestamptz '2026-11-05 12:00-06');
select pg_temp.conteo('L1', '2026-11-01', 'VU:10 MF:2 S:10 FA:10 N:0 M:4 MX:4 MP:4 DE:10 MS:10 IV:10 CN:0 CM:3 CS:5'), pg_temp.conteo('L2', '2026-11-01', 'M:2 MX:2 MP:2'), pg_temp.conteo('LB', '2026-11-01', 'CN:0 CM:3 CJ:3 CS:5 BA:7'),
       pg_temp.conteo('L1', '2026-11-02', 'VU:9 S:9 FA:9 N:0 DE:9 IV:9 CS:4'), pg_temp.conteo('L2', '2026-11-02', ''), pg_temp.conteo('LB', '2026-11-02', 'CS:4 BA:6'),
       pg_temp.conteo('L1', '2026-11-09', 'EF:0 S:8 N:0 MX:3 MP:3 DE:0 MS:8 IV:0 CN:0 CS:3'), pg_temp.conteo('L2', '2026-11-09', 'MX:1'), pg_temp.conteo('LB', '2026-11-09', 'CN:0 CS:3 BA:5'),
       pg_temp.conteo('L1', '2026-11-16', 'S:7 FA:7 N:0 EM:3 MS:7 IV:4 CS:2'), pg_temp.conteo('L2', '2026-11-16', ''), pg_temp.conteo('LB', '2026-11-16', 'CS:2 BA:4'),
       pg_temp.conteo('L1', '2026-12-01', 'VU:1 MF:1 S:5 FA:5 N:0 M:3 MX:3 MP:3 EM:2 EF:1 NM:6 MS:5 IV:3 CN:0 CM:1 CS:1'), pg_temp.conteo('L2', '2026-12-01', 'M:1 MX:1 MP:1'), pg_temp.conteo('LB', '2026-12-01', 'CN:0 CM:1 CS:1 BA:3'),
       pg_temp.conteo('XC', '2026-11-02', 'PB:5'), pg_temp.conteo('XC', '2026-11-09', 'PB:4');
-- a cada uno: 5 el 4-nov, 6 el 11-nov y 7 el 20-nov, a ₡100; una devolución; y las de borde con la hora de la foto (de noche en Costa Rica)
select pg_temp.mov(x, 5, 100, '2026-11-04'), pg_temp.mov(x, 6, 100, '2026-11-11'), pg_temp.mov(x, 7, 100, '2026-11-20')
  from unnest(array['S', 'FA', 'N', 'NL', 'NG', 'SL', 'M', 'MX', 'MP', 'DE', 'EM', 'EF', 'NM', 'MS', 'IV', 'VU', 'MF', 'CN', 'CM', 'CS', 'BA', 'PB']) x;
select pg_temp.mov('N', -2, 100, '2026-11-05', null, 'nc'), pg_temp.mov('N', 3, 100, '2026-11-06', null, 'compra', 'a_confirmar'),
       pg_temp.mov('N', 20, 10, '2026-11-08', '2026-11-08 23:30-06'), pg_temp.mov('N', 40, 10, '2026-11-08', '2026-11-09 00:10-06'),       -- 23:30 del 8 y 00:10 del 9
       pg_temp.mov('N', 80, 10, '2026-11-09', '2026-11-09 10:00-06');       -- antes de las 11:00, la hora de su 0: a esa hora nadie contó nada
analyze public.inv_conteo_envios; analyze public.inv_conteo_lineas; analyze public.inv_movimientos; analyze public.inv_producto_lugar; analyze public.inv_productos; analyze public.inv_lugares;

create function pg_temp.con(p_area text, p_a date, p_b date, p_local text default 'p337a', p_quien text default 'OW') returns jsonb language sql as $f$
  select pg_temp.como(pg_temp.k(p_quien), format('public.inv_consumo_real(%L, %L, %L::date, %L::date)', p_local, p_area, p_a, p_b)) $f$;
create function pg_temp.stk(p_area text, p_f date, p_local text default 'p337a', p_quien text default 'OW') returns jsonb language sql as $f$
  select pg_temp.como(pg_temp.k(p_quien), format('public.inv_stock(%L, %L, %L::date)', p_local, p_area, p_f)) $f$;
create function pg_temp.foto() returns table (q text, j jsonb, ms numeric) language plpgsql as $f$
declare a text; s int; t timestamptz; fs date[] := (select array_agg(f order by f desc) from _f337); l text;
begin
  foreach a in array array['barra', 'cocina'] loop
    for s in 0 .. 5 loop
      t := clock_timestamp(); j := pg_temp.stk(a, public._inv_hoy_cr() - 3 * s, 'p337v');
      q := 'stock ' || a || s; ms := extract(epoch from clock_timestamp() - t) * 1000; return next;
      t := clock_timestamp(); j := pg_temp.con(a, fs[case s when 5 then 27 else s + 2 end], fs[case s when 5 then 1 else s + 1 end], 'p337v');
      q := 'consumo ' || a || s; ms := extract(epoch from clock_timestamp() - t) * 1000; return next;
    end loop;
    ms := null;
    foreach l in array array['p337a', 'p337b'] loop
      q := format('stock %s %s', l, a); j := pg_temp.stk(a, '2026-12-05', l); return next;
      q := format('stock %s %s 9-nov', l, a); j := pg_temp.stk(a, '2026-11-09', l); return next;
      q := format('consumo %s %s 1-2', l, a); j := pg_temp.con(a, '2026-11-02', '2026-11-09', l); return next;
      q := format('consumo %s %s mes', l, a); j := pg_temp.con(a, '2026-11-01', '2026-12-01', l); return next;
      q := format('consumo %s %s solo', l, a); j := pg_temp.con(a, null, '2026-11-01', l); return next;
      q := format('consumo %s %s defecto', l, a); j := pg_temp.con(a, null, null, l); return next;
    end loop;
  end loop;
end $f$;
create function pg_temp.catalogo() returns table (cosa text, huella text) language sql as $f$
  select p.oid::regprocedure::text, md5(pg_get_functiondef(p.oid) || coalesce(p.proacl::text, '') || p.proowner) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind in ('f', 'p')
  union all select c.oid::regclass::text, md5(c.relkind::text || c.relrowsecurity || coalesce(c.relacl::text, '')) from pg_class c where c.relnamespace = 'public'::regnamespace $f$;
create temp table _cat0 on commit drop as select * from pg_temp.catalogo();
create temp table _antes on commit drop as select * from pg_temp.foto();
-- @@337@@
create temp table _desp on commit drop as select * from pg_temp.foto();

-- ── A · sin filas, nada cambia ──
select pg_temp.r('A01 las 48 lecturas de antes contestan (sin error); las de volumen, con más de 150 productos', (select count(*) = 48 and count(*) filter (where j ? 'error') = 0 from _antes)
  and (select bool_and(jsonb_array_length(j->'productos') > 150) from _antes where ms is not null), (select string_agg(q || ' ' || left(j::text, 90), '; ') from _antes where j ? 'error'));
select pg_temp.r('A02 SIN filas: stock y consumo contestan exactamente lo mismo, clave por clave', (select count(*) from _antes a join _desp d using (q) where a.j = d.j) = 48 and not exists (select 1 from public.inv_conteo_frecuencia where location_id like 'p337%'),
  (select string_agg(q, ', ') from _antes a join _desp d using (q) where a.j is distinct from d.j));
select pg_temp.r('A03 cambian solo cinco funciones y suman tres internas, sin permiso para la app', (select array_agg(cosa order by cosa) from (select cosa from _cat0 a full join pg_temp.catalogo() b using (cosa) where a.huella is distinct from b.huella) x)
  = array['_inv_frecuencia(text,uuid,date)', '_inv_frecuencia_rige(text,uuid,date,timestamp with time zone)', '_inv_frecuencia_toca(text,date)', '_inv_frecuencia_tramos(text,uuid)', '_inv_toca(text,uuid,date)', 'inv_consumo_real(text,text,date,date)', 'inv_conteo_frecuencias(text,text)', 'inv_stock(text,text,date)']
  and not exists (select 1 from unnest(array['anon', 'authenticated']) r, unnest(array['public._inv_frecuencia(text,uuid,date)', 'public._inv_frecuencia_rige(text,uuid,date,timestamptz)', 'public._inv_frecuencia_tramos(text,uuid)', 'public._inv_frecuencia_toca(text,date)', 'public._inv_toca(text,uuid,date)']) f where has_function_privilege(r, f, 'execute')));
do $g$ begin
  begin
    execute $guarda$
-- @@337G@@
$guarda$;
    perform pg_temp.r('A04 la guarda frena si el cuerpo no es el de la 336', false);
  exception when others then perform pg_temp.r('A04 la guarda frena si el cuerpo no es el de la 336', sqlerrm like '337: no son las esperadas%inv_stock%inv_consumo_real%_inv_frecuencia%', sqlerrm); end;
end $g$;

-- ── las reglas ──
select pg_temp.frec(k, f, d) from (values ('N', 'nunca', date '2026-11-01'), ('NL', 'nunca', '2026-11-01'), ('NG', 'nunca', '2026-11-01'), ('CN', 'nunca', '2026-11-01'),
  ('M', 'mensual', '2026-11-01'), ('MX', 'mensual', '2026-11-01'), ('MP', 'mensual', '2026-11-01'), ('CM', 'mensual', '2026-11-01'),
  ('DE', 'nunca', '2026-11-09'), ('EM', 'nunca', '2026-11-01'), ('EM', 'semanal', '2026-11-16'), ('EF', 'nunca', '2026-11-01'), ('EF', 'semanal', '2026-11-16'),
  ('NM', 'nunca', '2026-11-01'), ('NM', 'mensual', '2026-11-16'), ('MS', 'mensual', '2026-11-01'), ('MS', 'semanal', '2026-11-09'), ('IV', 'nunca', '2026-11-09'), ('IV', 'semanal', '2026-11-16'),
  ('VU', 'nunca', '2026-11-09'), ('VU', 'semanal', '2026-11-16'), ('MF', 'mensual', '2026-11-01'), ('MF', 'semanal', '2026-11-09'), ('CJ', 'mensual', '2026-11-01')) x(k, f, d);
create function pg_temp.fila(p jsonb, p_prod text) returns jsonb language sql as $f$ select e from jsonb_array_elements(p->'productos') e where e->>'producto_id' = pg_temp.k(p_prod)::text $f$;
create function pg_temp.gas(p jsonb, p_prod text) returns jsonb language sql as $f$ select e from jsonb_array_elements(p->'se_gasta_al_comprar'->'detalle') e where e->>'producto_id' = pg_temp.k(p_prod)::text $f$;
create function pg_temp.noto(p jsonb, p_prod text) returns jsonb language sql as $f$ select e from jsonb_array_elements(p->'no_tocaba'->'detalle') e where e->>'producto_id' = pg_temp.k(p_prod)::text $f$;
create function pg_temp.s(p_prod text, p_f date) returns jsonb language sql as $f$ select pg_temp.fila(pg_temp.stk('cocina', p_f), p_prod) $f$;
-- período corto, por nombre: P0 1→2-nov · P1 2→9 · P2 9→16 · P3 16-nov→1-dic · MES 1-nov→1-dic
create function pg_temp.p(p text, p_area text default 'cocina') returns jsonb language sql as $f$
  select pg_temp.con(p_area, (case p when 'P0' then '2026-11-01' when 'P1' then '2026-11-02' when 'P2' then '2026-11-09' when 'P3' then '2026-11-16' else '2026-11-01' end)::date,
                             (case p when 'P0' then '2026-11-02' when 'P1' then '2026-11-09' when 'P2' then '2026-11-16' else '2026-12-01' end)::date) $f$;

-- ── B · stock ──
select pg_temp.r('B01 «no se cuenta» con un 0 anclado: sin número, sin conteo, nunca 0', pg_temp.s('N', '2026-12-05') @> '{"stock": null, "conteo": null, "ancla": null, "no_se_cuenta": true, "frecuencia": "nunca", "negativo": false}', pg_temp.s('N', '2026-12-05')::text);
select pg_temp.r('B02 el mismo producto, antes de la regla (31-oct): sin marca', not coalesce(pg_temp.s('N', '2026-10-31') ? 'no_se_cuenta', false));
select pg_temp.r('B03 mensual: el lunes sigue con el conteo del día 1, con su fecha, más las compras', pg_temp.s('M', '2026-11-16') @> '{"ancla": "2026-11-01", "conteo": 6, "flujos": 11, "stock": 17, "frecuencia": "mensual"}', pg_temp.s('M', '2026-11-16')::text);
select pg_temp.r('B04 mensual contado de más un lunes en todos sus lugares: vale ese número', pg_temp.s('MX', '2026-11-16') @> '{"ancla": "2026-11-09", "conteo": 4, "stock": 10}', pg_temp.s('MX', '2026-11-16')::text);
select pg_temp.r('B05 contado de más en uno solo de sus dos lugares: no es su total, sigue el del día 1', pg_temp.s('MP', '2026-11-16') @> '{"ancla": "2026-11-01", "conteo": 6, "stock": 17}', pg_temp.s('MP', '2026-11-16')::text);
select pg_temp.r('B06 deja de contarse el 9: el 8 tiene número, el 9 no', pg_temp.s('DE', '2026-11-08') @> '{"stock": 14}' and not pg_temp.s('DE', '2026-11-08') ? 'frecuencia' and pg_temp.s('DE', '2026-11-09') @> '{"stock": null, "no_se_cuenta": true}');
select pg_temp.r('B07 deja y vuelve el 16: vale el conteo del 16, y ya no lleva marca', pg_temp.s('IV', '2026-11-16') @> '{"ancla": "2026-11-16", "conteo": 4, "stock": 4}' and not pg_temp.s('IV', '2026-11-16') ? 'frecuencia');
select pg_temp.r('B08 vuelve a contarse y todavía nadie lo contó: sin total, no el número de antes más todas las compras', pg_temp.s('VU', '2026-11-20') @> '{"stock": null, "sin_total": true}'
  and not pg_temp.s('VU', '2026-11-20') ? 'no_se_cuenta');
select pg_temp.r('B09 los semanales, idénticos a antes', (select bool_and(pg_temp.fila(a.j, k) = pg_temp.s(k, '2026-12-05')) from _antes a, unnest(array['S', 'FA', 'CS']) k where a.q = 'stock p337a cocina'));
select pg_temp.r('B10 el otro local, idéntico a antes', (select bool_and(a.j = pg_temp.stk(split_part(a.q, ' ', 3), '2026-12-05', 'p337b')) from _antes a where a.q in ('stock p337b barra', 'stock p337b cocina')));

-- ── C · consumo de una semana (2 → 9-nov) ──
create temp table _p337 on commit drop as select x as p, a as area, pg_temp.p(x, a) as j from unnest(array['P0', 'P1', 'P2', 'P3', 'MES']) x, unnest(array['barra', 'cocina']) a;
grant select on _p337 to authenticated;
create function pg_temp.g(p_p text, p_area text default 'cocina') returns jsonb language sql stable as $f$ select j from _p337 where p = p_p and area = p_area $f$;
select pg_temp.r('C01 cada producto está en un solo grupo', (select bool_and(n = 1) from (select p, area, e->>'producto_id', count(*) as n from _p337,
  lateral (select jsonb_array_elements(j->'productos') e union all select jsonb_array_elements(j->'se_gasta_al_comprar'->'detalle') union all select jsonb_array_elements(j->'no_tocaba'->'detalle')) z group by 1, 2, 3) y));
select pg_temp.r('C02 el que no tocaba no está en «falta» ni baja la cobertura: faltan FA y MF, que sí tocaban', pg_temp.g('P1')->'cobertura' @> '{"productos": 4, "con_consumo": 2, "parcial": true}'
  and (select array_agg(e->>'nombre' order by 1) from jsonb_array_elements(pg_temp.g('P1')->'productos') e where e->>'motivo' like 'falta%') = '{"Producto FA","Producto MF"}'
  and pg_temp.fila(pg_temp.g('P1'), 'FA') @> '{"motivo": "falta_b", "faltan_hasta": [{"lugar": "Lugar L1", "estado": "sin_linea"}]}', (pg_temp.g('P1')->'cobertura')::text);
select pg_temp.r('C02b el que el 2 no tocaba y el 9 sí faltó: se reclama solo el 9', pg_temp.fila(pg_temp.g('P1'), 'MF') @> '{"motivo": "falta_b", "faltan_desde": [], "faltan_hasta": [{"estado": "sin_linea"}]}', pg_temp.fila(pg_temp.g('P1'), 'MF')::text);
select pg_temp.r('C02c compartido que se sumó a Cocina el 5: un lunes que no tocaba no le borra lo que había', pg_temp.noto(pg_temp.con('barra', '2026-11-01', '2026-11-09'), 'CJ') @> '{"habia": 3, "quedo": null, "compartido": true}');
select pg_temp.r('C03 con todo lo que tocaba contado, el período NO es parcial', pg_temp.g('P1', 'barra')->'cobertura' @> '{"parcial": false}' and pg_temp.g('P1', 'barra')->'no_tocaba' @> '{"productos": 2}');
select pg_temp.r('C04 mensual en una semana: «no tocaba», sin gasto inventado y con lo que se compró a la vista', pg_temp.noto(pg_temp.g('P1'), 'M') @> '{"habia": null, "quedo": null, "comprado": 5, "comprado_crc": 500, "no_tocaba_desde": true, "no_tocaba_hasta": true}');
select pg_temp.r('C05 mensual contado de más solo en una punta, o en un lugar de dos: tampoco falta', pg_temp.noto(pg_temp.g('P1'), 'MX') @> '{"quedo": 4, "no_tocaba_desde": true, "no_tocaba_hasta": false}' and pg_temp.noto(pg_temp.g('P1'), 'MP') @> '{"quedo": null}');
select pg_temp.r('C06 mensual de día 1 a día 1: se mide', pg_temp.fila(pg_temp.g('MES'), 'M') @> '{"habia": 6, "entro": 18, "quedo": 4, "se_gasto": 20, "motivo": "ok"}' and pg_temp.fila(pg_temp.g('MES'), 'CM') @> '{"se_gasto": 22, "compartido": true}', pg_temp.fila(pg_temp.g('MES'), 'M')::text);
select pg_temp.r('C07 del día 1 al lunes siguiente: no tocaba el lunes', pg_temp.noto(pg_temp.g('P0'), 'M') @> '{"habia": 6, "quedo": null, "no_tocaba_desde": false, "no_tocaba_hasta": true}');

-- ── D · «se gasta al comprar» ──
select pg_temp.r('D01 son las compras del período menos la devolución, con la hora de la foto: 5 − 2 + 20 = 23 y ₡500; entra la de las 23:30 del 8, no la de las 00:10 del 9', pg_temp.gas(pg_temp.g('P1'), 'N') @> '{"comprado": 23, "comprado_crc": 500, "compras_a_confirmar": 1, "cambio": null, "ajuste": null}', pg_temp.gas(pg_temp.g('P1'), 'N')::text);
select pg_temp.r('D02 las de la mañana del 9 van en el período que empieza el 9: la hora de su 0 no la corre', pg_temp.gas(pg_temp.g('P2'), 'N') @> '{"comprado": 126, "comprado_crc": 1800}', pg_temp.gas(pg_temp.g('P2'), 'N')::text);
select pg_temp.r('D03 sin ningún lugar: va acá y no en «sin lugar de conteo»; el semanal sin lugar sigue allá', pg_temp.gas(pg_temp.g('P1'), 'NL') @> '{"comprado": 5}' and pg_temp.g('P1')->'comprado_sin_lugar' = '{"productos": 1, "comprado_crc": 500}', (pg_temp.g('P1')->'comprado_sin_lugar')::text);
select pg_temp.r('D04 el de las dos áreas y el general sin lugar: marcados, fuera del total del área', pg_temp.gas(pg_temp.g('P1'), 'CN')->>'compartido' = 'true' and pg_temp.gas(pg_temp.g('P1', 'barra'), 'NG')->>'compartido' = 'true'
  and pg_temp.g('P1')->'se_gasta_al_comprar' @> '{"productos": 10, "comprado_crc": 4000, "compartidos": {"productos": 2, "comprado_crc": 1000}}' and pg_temp.g('P1', 'barra')->'se_gasta_al_comprar' @> '{"productos": 2, "comprado_crc": 0}', (pg_temp.g('P1')->'se_gasta_al_comprar' #- '{detalle}')::text);
select pg_temp.r('D05 no se mezcla: «se gastó» suma solo lo medido (S, 6 × ₡100)', pg_temp.g('P1')->>'se_gasto_crc' = '600.00' and pg_temp.fila(pg_temp.g('P1'), 'N') is null, pg_temp.g('P1')->>'se_gasto_crc');
select pg_temp.r('D06 el total es la suma de los renglones', (select bool_and((j->'se_gasta_al_comprar'->>'comprado_crc')::numeric = (select coalesce(sum((e->>'comprado_crc')::numeric), 0) from jsonb_array_elements(j->'se_gasta_al_comprar'->'detalle') e where e->>'compartido' = 'false')) from _p337));
select pg_temp.r('D07 primer conteo del área: el que no se cuenta sale, sin inventar compras', pg_temp.gas(pg_temp.con('cocina', null, '2026-11-01'), 'N') @> '{"comprado": null, "comprado_crc": null, "cambio": null}');

-- ── E · cambia en el medio de un período ──
select pg_temp.r('E01 deja de contarse: sus compras, y aparte los 9 que había', pg_temp.gas(pg_temp.g('P1'), 'DE') @> '{"comprado": 5, "comprado_crc": 500, "cambio": "dejo", "ajuste": 9, "ajuste_crc": 900}', pg_temp.gas(pg_temp.g('P1'), 'DE')::text);
select pg_temp.r('E02 empieza a contarse: se restan los 3 que quedaron contados (los gasta el período siguiente)', pg_temp.gas(pg_temp.g('P2'), 'EM') @> '{"comprado": 6, "cambio": "empezo", "ajuste": -3}' and pg_temp.fila(pg_temp.g('P3'), 'EM') @> '{"habia": 3, "entro": 7, "quedo": 2, "se_gasto": 8}');
select pg_temp.r('E03 empieza a contarse y ese día nadie lo contó: eso sí falta', pg_temp.fila(pg_temp.g('P2'), 'EF') @> '{"motivo": "falta_b", "habia": null, "entro": 6, "faltan_desde": []}', pg_temp.fila(pg_temp.g('P2'), 'EF')::text);
select pg_temp.r('E04 de «no se cuenta» a mensual: hasta el cambio, se gasta al comprar; después, no tocaba; en el mes, compras menos lo que quedó', pg_temp.gas(pg_temp.g('P2'), 'NM') @> '{"comprado": 6, "cambio": "empezo", "ajuste": null}'
  and pg_temp.noto(pg_temp.g('P3'), 'NM') @> '{"quedo": 6, "no_tocaba_desde": true}' and pg_temp.gas(pg_temp.g('MES'), 'NM') @> '{"comprado": 18, "ajuste": -6}');
select pg_temp.r('E05 de mensual a semanal: la primera semana no tocaba al empezar; la segunda ya se mide', pg_temp.noto(pg_temp.g('P1'), 'MS') @> '{"quedo": 8, "no_tocaba_desde": true, "no_tocaba_hasta": false}' and pg_temp.fila(pg_temp.g('P2'), 'MS') @> '{"se_gasto": 7}');
select pg_temp.r('E06 el total de los cambios va aparte y no toca las compras', pg_temp.g('P1')->'se_gasta_al_comprar'->>'cambio_crc' = '2700.00' and pg_temp.g('P2')->'se_gasta_al_comprar'->>'cambio_crc' = '-700.00', (pg_temp.g('P2')->'se_gasta_al_comprar'->>'cambio_crc'));
-- un período largo da lo mismo que sus partes: gastado = medido + compras de «se gasta al comprar» + su cambio
create function pg_temp.gastado(p text, p_prod text) returns numeric language sql as $f$
  select coalesce((pg_temp.fila(pg_temp.g(p), p_prod)->>'se_gasto')::numeric, (pg_temp.gas(pg_temp.g(p), p_prod)->>'comprado')::numeric + coalesce((pg_temp.gas(pg_temp.g(p), p_prod)->>'ajuste')::numeric, 0)) $f$;
select pg_temp.r('E07 nada se cuenta dos veces: el mes = la suma de sus partes, también en los que cambiaron', (select bool_and(pg_temp.gastado('MES', k) = pg_temp.gastado('P0', k) + pg_temp.gastado('P1', k) + pg_temp.gastado('P2', k) + pg_temp.gastado('P3', k)) from unnest(array['S', 'N', 'NL', 'DE', 'EM', 'IV', 'CN', 'CS']) k),
  (select string_agg(k || ' ' || coalesce(pg_temp.gastado('MES', k)::text, '—') || '≠' || coalesce((pg_temp.gastado('P0', k) + pg_temp.gastado('P1', k) + pg_temp.gastado('P2', k) + pg_temp.gastado('P3', k))::text, '—'), ', ') from unnest(array['S', 'N', 'NL', 'DE', 'EM', 'IV', 'CN', 'CS']) k));
-- contra una suma hecha aparte: toda compra vigente que llegó en el período está en uno y solo uno de los cuatro renglones
create function pg_temp.entro(p jsonb) returns numeric language sql as $f$
  select coalesce((select sum((e->>'entro')::numeric) from jsonb_array_elements(p->'productos') e), 0) + coalesce((select sum((e->>'comprado')::numeric) from jsonb_array_elements(p->'se_gasta_al_comprar'->'detalle') e), 0)
       + coalesce((select sum((e->>'comprado')::numeric) from jsonb_array_elements(p->'no_tocaba'->'detalle') e), 0) $f$;
select pg_temp.r('E08 ninguna compra desaparece: de 1-nov a 1-dic, las cuatro partes suman todo lo comprado de Cocina (menos SL, que va en «sin lugar»)',
  (select sum(pg_temp.entro(pg_temp.g(p))) from unnest(array['P0', 'P1', 'P2', 'P3']) p) = (select sum(m.cantidad) from public.inv_movimientos m where m.location_id = 'p337a' and m.estado = 'vigente' and m.producto_id not in (pg_temp.k('SL'), pg_temp.k('BA')))
  and pg_temp.entro(pg_temp.g('MES')) = (select sum(m.cantidad) from public.inv_movimientos m where m.location_id = 'p337a' and m.estado = 'vigente' and m.producto_id not in (pg_temp.k('SL'), pg_temp.k('BA'))));

-- ── F · quién y dónde ──
select pg_temp.r('F01 el encargado de su local lo ve; el de otro, un salonero y anon, no', pg_temp.con('cocina', '2026-11-02', '2026-11-09', 'p337a', 'MA') = pg_temp.g('P1') and pg_temp.con('cocina', '2026-11-02', '2026-11-09', 'p337a', 'MB')->>'error' like '42501%'
  and pg_temp.stk('cocina', '2026-11-09', 'p337a', 'SA')->>'error' like '42501%' and pg_temp.como(null, $q$public.inv_stock('p337a', 'cocina', '2026-11-09')$q$)->>'error' like '42501%');
select pg_temp.r('F02 las reglas de un local no tocan al otro', (select bool_and(a.j = pg_temp.con(split_part(a.q, ' ', 3), '2026-11-02', '2026-11-09', 'p337b')) from _antes a where a.q in ('consumo p337b barra 1-2', 'consumo p337b cocina 1-2')));
select pg_temp.r('F03 _inv_frecuencia y los tramos dicen lo mismo, día por día', not exists (select 1 from _k337 k, generate_series(date '2026-10-30', date '2026-12-05', interval '1 day') d
  where k.k in ('N', 'M', 'DE', 'EM', 'NM', 'MS', 'IV', 'S') and public._inv_frecuencia('p337a', k.id, d::date) is distinct from coalesce((select t.frecuencia from public._inv_frecuencia_tramos('p337a') t where t.producto_id = k.id and d::date >= t.desde and d::date < t.hasta), 'semanal')));

-- ── G · la tablet sin señal: contó antes de que se fijara la regla y mandó después ──
-- lunes 7-dic. G1 y G2: contados a las 08:00 sin señal. Regla a las 20:00 (noche: en UTC ya es martes). Llegó a las 23:00
insert into public.inv_conteo_areas (location_id, area, arranque, por) values ('p337a', 'cocina', '2026-01-05', pg_temp.k('OW')) on conflict do nothing;
select pg_temp.lugar('LG', 'p337b', 'cocina'), pg_temp.lugar('LH', 'p337b', 'cocina');
select pg_temp.prod(k, 'p337b', 'cocina', array[l]) from (values ('G1', 'LG'), ('G2', 'LG'), ('G3', 'LG'), ('G4', 'LH'), ('G5', 'LG'), ('G6', 'LG')) x(k, l);
select pg_temp.frec('G1', 'nunca', '2026-12-07', '2026-12-07 20:00-06'), pg_temp.frec('G2', 'mensual', '2026-12-07', '2026-12-07 20:00-06'), pg_temp.frec('G4', 'nunca', '2026-12-07', '2026-12-07 20:00-06'),
       pg_temp.frec('G5', 'nunca', '2026-12-07', '2026-12-09 09:00-06'), pg_temp.frec('G6', 'nunca', '2026-11-30', '2026-11-25 09:00-06'), pg_temp.frec('G6', 'semanal', '2026-12-07', '2026-12-07 20:00-06');
create function pg_temp.fr(p_prod text, p_f date) returns text language sql as $f$ select public._inv_frecuencia('p337b', pg_temp.k(p_prod), p_f) $f$;
select pg_temp.r('G01 antes de que llegue el envío, la regla rige desde el lunes 7', pg_temp.fr('G1', '2026-12-07') = 'nunca');
select pg_temp.conteo('XC', '2026-12-07', 'PB:2', 'completo', '08:00'), pg_temp.conteo('LG', '2026-12-07', 'G1:5 G3:1 G5:0 G6:0', 'completo', '08:00'), pg_temp.conteo('LH', '2026-12-07', 'G4:0', 'completo', '21:00');
select pg_temp.r('G02 llega lo contado a las 8: ese lunes vale con la regla de antes; la nueva empieza el lunes 14', pg_temp.fr('G1', '2026-12-07') = 'semanal' and pg_temp.fr('G1', '2026-12-13') = 'semanal' and pg_temp.fr('G1', '2026-12-14') = 'nunca');
select pg_temp.r('G03 el stock de esa semana es lo que contaron, y desde el 14 no tiene número', pg_temp.fila(pg_temp.stk('cocina', '2026-12-08', 'p337b'), 'G1') @> '{"stock": 5}' and pg_temp.fila(pg_temp.stk('cocina', '2026-12-14', 'p337b'), 'G1') @> '{"stock": null, "no_se_cuenta": true}');
select pg_temp.r('G04 también para el que no vino en ese envío: le tocaba y falta', pg_temp.fr('G2', '2026-12-07') = 'semanal' and pg_temp.fr('G2', '2026-12-14') = 'mensual');
select pg_temp.r('G05 un lugar contado DESPUÉS de fijarla, ya va con la nueva', pg_temp.fr('G4', '2026-12-07') = 'nunca' and pg_temp.fila(pg_temp.stk('cocina', '2026-12-08', 'p337b'), 'G4') @> '{"stock": null, "no_se_cuenta": true}');
select pg_temp.r('G06 la carga firmada con fecha pasada sí deja sin efecto el 0', pg_temp.fr('G5', '2026-12-07') = 'nunca' and pg_temp.fila(pg_temp.stk('cocina', '2026-12-08', 'p337b'), 'G5') @> '{"stock": null, "no_se_cuenta": true}');
select pg_temp.r('G07 al revés: volvía a contarse, pero la tablet ya había contado sin él: sigue sin contarse hasta el 14', pg_temp.fr('G6', '2026-12-07') = 'nunca' and pg_temp.fr('G6', '2026-12-14') = 'semanal'
  and pg_temp.fila(pg_temp.stk('cocina', '2026-12-08', 'p337b'), 'G6') @> '{"stock": null, "no_se_cuenta": true}');
select pg_temp.r('G08 los tramos dicen lo mismo que _inv_frecuencia', not exists (select 1 from unnest(array['G1', 'G2', 'G4', 'G5', 'G6']) k, generate_series(date '2026-11-28', date '2027-01-05', interval '1 day') d
  where pg_temp.fr(k, d::date) is distinct from coalesce((select t.frecuencia from public._inv_frecuencia_tramos('p337b') t where t.producto_id = pg_temp.k(k) and d::date >= t.desde and d::date < t.hasta), 'semanal')));
-- P: mensual desde antes. A: «no se cuenta», pedida para el 7 ese mismo día y corrida al 14. B: semanal, cargada otro día con fecha 7 (no se corre): manda B
select pg_temp.prod('G7', 'p337b', 'cocina', array['LG']);
select pg_temp.frec('G7', 'mensual', '2026-11-30', '2026-11-25 09:00-06'), pg_temp.frec('G7', 'nunca', '2026-12-07', '2026-12-07 20:00-06'), pg_temp.frec('G7', 'semanal', '2026-12-07', '2026-12-09 09:00-06', 2);
select pg_temp.mov('G7', 5, 100, '2026-12-08');
select pg_temp.r('G11 una decisión corrida seguida de otra que no: un solo tramo por día, y manda la última', (select array_agg(t.frecuencia || ' ' || t.desde order by t.desde) from public._inv_frecuencia_tramos('p337b') t where t.producto_id = pg_temp.k('G7'))
  = '{"mensual 2026-11-30","semanal 2026-12-07"}' and pg_temp.fr('G7', '2026-12-08') = 'semanal', (select string_agg(t::text, ' ') from public._inv_frecuencia_tramos('p337b') t where t.producto_id = pg_temp.k('G7')));
select pg_temp.r('G12 y sale una sola vez en stock y en un solo grupo del consumo', (select count(*) from jsonb_array_elements(pg_temp.stk('cocina', '2026-12-08', 'p337b')->'productos') e where e->>'producto_id' = pg_temp.k('G7')::text) = 1
  and (select count(*) from (select jsonb_array_elements(j->'productos') e from (select pg_temp.con('cocina', '2026-12-07', '2026-12-10', 'p337b') j) x union all select jsonb_array_elements(j->'se_gasta_al_comprar'->'detalle') from (select pg_temp.con('cocina', '2026-12-07', '2026-12-10', 'p337b') j) x
        union all select jsonb_array_elements(j->'no_tocaba'->'detalle') from (select pg_temp.con('cocina', '2026-12-07', '2026-12-10', 'p337b') j) x) z where e->>'producto_id' = pg_temp.k('G7')::text) = 1);
-- lo que lee la app: la fecha en que empieza de verdad (fecha fija: «hoy» es el martes 8 solo adentro, y se deshace)
create function pg_temp.ve(p_prod text) returns jsonb language plpgsql as $f$ begin
  begin
    create or replace function public._inv_hoy_cr() returns date language sql stable set search_path = public, pg_temp as $h$ select date '2026-12-08' $h$;
    raise exception using errcode = 'ZZ337', message = coalesce((select e from jsonb_array_elements(pg_temp.como(pg_temp.k('OW'), 'public.inv_conteo_frecuencias(''p337b'')')->'productos') e where e->>'producto_id' = pg_temp.k(p_prod)::text)::text, 'null');
  exception when sqlstate 'ZZ337' then return sqlerrm::jsonb; end; end $f$;
select pg_temp.r('G13 «Productos» y «Se compra y no se cuenta» dicen lo mismo que el stock: el 8 todavía no rige, empieza el 14', pg_temp.ve('G1') @> '{"ahora": null, "proxima": {"frecuencia": "nunca", "desde": "2026-12-14"}}'
  and pg_temp.ve('G6') @> '{"ahora": {"frecuencia": "nunca", "desde": "2026-11-30"}, "proxima": {"frecuencia": "semanal", "desde": "2026-12-14"}}' and pg_temp.ve('G5') @> '{"ahora": {"frecuencia": "nunca", "desde": "2026-12-07"}, "proxima": null}', pg_temp.ve('G1')::text);
-- al azar: 60 productos con 1 a 6 decisiones en cinco fechas, guardadas antes, el mismo día (a la mañana o de noche) o después, con el lugar contado algunas fechas
select setseed(0.337);
select pg_temp.lugar('LZ', 'p337b', 'cocina');
select pg_temp.prod('Z' || i, 'p337b', 'cocina', array['LZ']) from generate_series(1, 60) i;
select pg_temp.conteo('LZ', f, 'Z1:1', 'completo', '12:00') from unnest(array[date '2026-10-05', '2026-11-01', '2026-11-09', '2026-12-07']) f;
insert into public.inv_conteo_frecuencia (location_id, producto_id, frecuencia, desde, n, motivo, lote, por, en)
select 'p337b', pg_temp.k('Z' || i), (array['semanal', 'mensual', 'nunca'])[1 + floor(random() * 3)::int], d, row_number() over (partition by i, d), 'al azar', gen_random_uuid(), pg_temp.k('OW'), (d + e) at time zone 'America/Costa_Rica'
  from (select i, (array[date '2026-10-05', '2026-10-12', '2026-11-01', '2026-11-02', '2026-11-09'])[1 + floor(random() * 5)::int] as d, (array[interval '-3 days', '8 hours', '20 hours', '23 hours 30 minutes', '2 days'])[1 + floor(random() * 5)::int] as e
          from generate_series(1, 60) i, generate_series(1, 6) q where random() < 0.75) x;
-- la regla escrita aparte: la última (fecha pedida, n) que ya empezó
create function pg_temp.azar() returns boolean language sql as $f$
  with tz as materialized (select * from public._inv_frecuencia_tramos('p337b'))
  select not exists (select 1 from generate_series(1, 60) i, generate_series(date '2026-09-28', date '2026-11-20', interval '1 day') d,
    lateral (select coalesce((select f.frecuencia from public.inv_conteo_frecuencia f where f.producto_id = pg_temp.k('Z' || i) and public._inv_frecuencia_rige('p337b', f.producto_id, f.desde, f.en) <= d::date order by f.desde desc, f.n desc limit 1), 'semanal') as vale) v,
    lateral (select count(*) as n, coalesce(max(t.frecuencia), 'semanal') as fr from tz t where t.producto_id = pg_temp.k('Z' || i) and d::date >= t.desde and d::date < t.hasta) t
   where t.n > 1 or t.fr <> v.vale or pg_temp.fr('Z' || i, d::date) <> v.vale) $f$;
select pg_temp.r('G14 al azar, 60 productos por 54 días: nunca dos tramos el mismo día, sin huecos, y tramos = _inv_frecuencia = la regla escrita aparte', pg_temp.azar());
select pg_temp.r('G15 el azar probó lo que tenía que probar: hay decisiones corridas con otra detrás que no se corrió', (select count(*) from public.inv_conteo_frecuencia a join public.inv_conteo_frecuencia b using (producto_id) where a.location_id = 'p337b' and a.motivo = 'al azar' and (b.desde, b.n) > (a.desde, a.n)
  and public._inv_frecuencia_rige('p337b', a.producto_id, a.desde, a.en) > public._inv_frecuencia_rige('p337b', b.producto_id, b.desde, b.en)) >= 5);
select pg_temp.r('G09 un lunes 28-dic, la fecha siguiente es el viernes 1 y no el lunes 4', public._inv_frecuencia_rige('p337v', null, '2026-12-28', '2026-12-28 09:00-06') = '2026-12-28'
  and (select least(public._inv_conteo_fecha(date '2026-12-28' + 7), (date_trunc('month', date '2026-12-28') + interval '1 month')::date)) = '2027-01-01');
-- y de punta a punta: la base recibe el envío de una tablet que esperó sin señal (lunes «hoy», de noche)
create function pg_temp.punta() returns jsonb language plpgsql as $f$
declare v jsonb; v_e uuid := gen_random_uuid(); v_h date := (now() at time zone 'America/Costa_Rica')::date; v_esp interval := interval '30 seconds';
begin
  begin
    insert into public.inv_conteo_areas (location_id, area, arranque, por) values ('p337b', 'cocina', '2026-01-05', pg_temp.k('OW')) on conflict do nothing;
    insert into public.employees (id, full_name, role, is_active, location_id) values (gen_random_uuid(), 'Ficticio 337 sin señal', 'cocina', true, 'p337b');
    -- la decisión se guardó hace 10 segundos; la tablet contó hace 30
    insert into public.inv_conteo_frecuencia (location_id, producto_id, frecuencia, desde, n, motivo, lote, por, en) values ('p337b', pg_temp.k('PB'), 'nunca', public._inv_conteo_fecha(v_h), 1, 'prueba ficticia', gen_random_uuid(), pg_temp.k('OW'), now() - interval '10 seconds');
    v := public._inv_conteo_guardar('p337b', array['cocina'], null, pg_temp.k('OW'), jsonb_build_object('id', v_e, 'lugar_id', pg_temp.k('XC'), 'tipo', 'completo',
           'empleado_id', (select id from public.employees where full_name = 'Ficticio 337 sin señal'), 'enviado_en', now() - v_esp, 'reloj_aparato', now(), 'lineas', jsonb_build_array(jsonb_build_object('producto_id', pg_temp.k('PB'), 'cantidad', 7))));
    v := v || jsonb_build_object('antes_de_fijar', (select bool_and(l.contado_en < now() - interval '10 seconds') from public.inv_conteo_lineas l where l.envio_id = v_e));
    raise exception using errcode = 'ZZ337', message = v::text;
  exception when sqlstate 'ZZ337' then return sqlerrm::jsonb; when others then return jsonb_build_object('error', sqlstate || ':' || sqlerrm); end;
end $f$;
select pg_temp.r('G10 _inv_conteo_guardar guarda la hora en que se contó, no la de llegada (se prueba de lunes a martes y los días 1 y 2; otro día la base contesta que la fecha ya cerró)', (v->>'antes_de_fijar')::boolean or v->>'error' like '%ya cerró%', v::text) from (select pg_temp.punta() as v) x;

-- ── V · volumen con reglas en 480 productos: mensual los i % 3 = 1, «no se cuenta» los i % 5 = 2. Guardadas el mismo día en que empiezan, a las
-- 20:00 y con los lugares ya contados a las 11:00: el camino más lento, porque cada una mira si ese lugar se había contado antes ──
insert into public.inv_conteo_frecuencia (location_id, producto_id, frecuencia, desde, motivo, lote, por, en)
select 'p337v', id, case when i % 5 = 2 then 'nunca' else 'mensual' end, (select min(f) from _f337), 'volumen', gen_random_uuid(), pg_temp.k('OW'), ((select min(f) from _f337) + time '20:00') at time zone 'America/Costa_Rica' from (select id, substring(k from 3)::int as i from _k337 where k ~ '^vp\d+$') q where i % 5 = 2 or i % 3 = 1;
insert into public.inv_conteo_frecuencia (location_id, producto_id, frecuencia, desde, motivo, lote, por, en)      -- y cambios de ida y vuelta: 6 por producto en uno de cada 4
select 'p337v', id, case when m % 2 = 0 then 'semanal' else 'nunca' end, (select f from _f337 order by f offset 3 * m limit 1), 'volumen', gen_random_uuid(), pg_temp.k('OW'), now()
  from (select id, substring(k from 3)::int as i from _k337 where k ~ '^vp\d+$') q, generate_series(1, 6) m where i % 4 = 0;
analyze public.inv_conteo_frecuencia;
create temp table _con on commit drop as select * from pg_temp.foto();
select pg_temp.r('V01 la regla mueve algo (si no, lo que sigue no prueba nada)', (select count(*) from _antes a join _con c using (q) where a.ms is not null and a.j is distinct from c.j) = 24);
select pg_temp.r('V02 lo medido da el mismo número que antes, fila por fila', not exists (select 1 from _con c join _antes a using (q), lateral jsonb_array_elements(c.j->'productos') e join lateral jsonb_array_elements(a.j->'productos') x on x->>'producto_id' = e->>'producto_id'
  where c.q like 'consumo %' and c.ms is not null and e->>'motivo' in ('ok', 'negativo') and e is distinct from x));
select pg_temp.r('V03 todos los productos de antes siguen, en un solo renglón', not exists (select 1 from _antes a join _con c using (q), lateral jsonb_array_elements(a.j->'productos') x where a.q like 'consumo %' and a.ms is not null
  and (select count(*) from (select jsonb_array_elements(c.j->'productos') e union all select jsonb_array_elements(c.j->'se_gasta_al_comprar'->'detalle') union all select jsonb_array_elements(c.j->'no_tocaba'->'detalle')) z where z.e->>'producto_id' = x->>'producto_id') <> 1));
select pg_temp.r('V04 ningún «no se cuenta» ni «no tocaba» quedó entre lo medido o lo que falta', not exists (select 1 from _con c, lateral jsonb_array_elements(c.j->'productos') e, lateral (select (c.j->>'desde')::date as a, (c.j->>'hasta')::date as b) f
  where c.q like 'consumo %' and c.ms is not null and e->>'motivo' like 'falta%' and not public._inv_toca('p337v', (e->>'producto_id')::uuid, case e->>'motivo' when 'falta_a' then f.a else f.b end)));
-- plata, contra una suma aparte: con foto por la hora, contra la hora del conteo (11:00) o, si esa fecha no se leyó su número, contra las 00:00
select pg_temp.r('V05 «se gasta al comprar» = las compras del período por su fecha de llegada, sumadas aparte', not exists (select 1 from _con c, lateral jsonb_array_elements(c.j->'se_gasta_al_comprar'->'detalle') e,
  lateral (select (c.j->>'desde')::date as a, (c.j->>'hasta')::date as b, (e->>'producto_id')::uuid as id) f where c.q like 'consumo %' and c.ms is not null
  and (e->>'comprado_crc')::numeric is distinct from (select round(coalesce(sum(m.cantidad * m.costo_crc), 0), 2) from public.inv_movimientos m where m.producto_id = f.id and m.estado = 'vigente'
     and case when m.recibido_en is null then m.fecha >= f.a and m.fecha < f.b
              else m.recibido_en >= (f.a + case when public._inv_frecuencia('p337v', f.id, f.a) = 'nunca' then time '00:00' else time '11:00' end) at time zone 'America/Costa_Rica'
               and m.recibido_en < (f.b + case when public._inv_frecuencia('p337v', f.id, f.b) = 'nunca' then time '00:00' else time '11:00' end) at time zone 'America/Costa_Rica' end)));
select pg_temp.r('V06 en el stock, ningún «no se cuenta» tiene número y los demás dan lo de antes o quedan sin total', not exists (select 1 from _con c join _antes a using (q), lateral jsonb_array_elements(c.j->'productos') e join lateral jsonb_array_elements(a.j->'productos') x on x->>'producto_id' = e->>'producto_id'
  where c.q like 'stock %' and c.ms is not null and case when e ? 'no_se_cuenta' then e->>'stock' is not null or e->>'conteo' is not null else (e - 'frecuencia') is distinct from x and e->>'ancla' is not null end));

create function pg_temp.distintas() returns text language sql as $f$ select string_agg(a.q, ', ') from _antes a full join pg_temp.foto() d using (q) where a.j is distinct from d.j $f$;

-- ── M · mutaciones: cada una se deshace sola ──
create function pg_temp.mutar(p_nombre text, p_fn text, p_de text, p_a text, p_chequeo text) returns void language plpgsql as $f$
declare v_def text; v_ok boolean; v_res text;
begin
  execute 'select (' || p_chequeo || ')' into v_ok;
  if v_ok is not true then perform pg_temp.r('MUT ' || p_nombre, false, 'sin mutar no se cumple'); return; end if;
  begin
    v_def := pg_get_functiondef(p_fn::regprocedure);
    if (length(v_def) - length(replace(v_def, p_de, ''))) / length(p_de) <> 1 then raise exception 'ancla no encontrada o repetida'; end if;
    execute replace(v_def, p_de, p_a);
    execute 'select (' || p_chequeo || ')' into v_ok;
    raise exception '%', case when v_ok is true then 'MUT:se_cumple' else 'MUT:cae' end;
  exception when others then v_res := sqlerrm; end;
  perform pg_temp.r('MUT ' || p_nombre, v_res = 'MUT:cae', left(v_res, 160));
end $f$;
create function pg_temp.ms(p_n text, p_de text, p_a text, p_ch text) returns void language sql as $f$ select pg_temp.mutar(p_n, 'public.inv_stock(text,text,date)', p_de, p_a, p_ch) $f$;
create function pg_temp.mc(p_n text, p_de text, p_a text, p_ch text) returns void language sql as $f$ select pg_temp.mutar(p_n, 'public.inv_consumo_real(text,text,date,date)', p_de, p_a, p_ch) $f$;
select pg_temp.ms('M01 el stock lee el 0 de un «no se cuenta»', 'x.fecha_conteo < nun.hasta', 'false', $$pg_temp.s('N', '2026-12-05') @> '{"stock": null}'$$);
select pg_temp.ms('M02 al volver a contarse, parte del número viejo', 'and tr.desde <= v_fecha group by', 'and tr.desde <= v_fecha and tr.hasta > v_fecha group by', $$pg_temp.s('VU', '2026-11-20') @> '{"stock": null}'$$);
select pg_temp.ms('M03 un conteo de más en un solo lugar vale como total', 'inc.fecha_conteo = x.fecha_conteo', 'false', $$pg_temp.s('MP', '2026-11-16') @> '{"stock": 17}'$$);
select pg_temp.ms('M04 un conteo de más entero no vale', 'where not exists (select 1 from public.inv_conteo_envios e where', 'where true or not exists (select 1 from public.inv_conteo_envios e where', $$pg_temp.s('MX', '2026-11-16') @> '{"stock": 10}'$$);
select pg_temp.ms('M05 la marca sale con la regla de otro día', 'and v_fecha >= fr.desde', '', $$not pg_temp.s('DE', '2026-11-08') ? 'frecuencia' and jsonb_array_length(pg_temp.stk('cocina', '2026-11-08')->'productos') = jsonb_array_length((select j->'productos' from _antes where q = 'stock p337a cocina 9-nov'))$$);
select pg_temp.mc('M06 el consumo lee el 0 de un «no se cuenta»', $$when fq.frecuencia = 'nunca' then 'no_se_cuenta'$$, $$when false then 'no_se_cuenta'$$, $$pg_temp.fila(pg_temp.p('P2'), 'EF') @> '{"habia": null}'$$);
select pg_temp.mc('M07 el lunes que no tocaba se reclama', $$then 'no_tocaba'   -- 337: si se contó igual, vale$$, $$then 'sin_contar'$$, $$pg_temp.fila(pg_temp.p('P1'), 'MF') @> '{"faltan_desde": []}'  and jsonb_array_length(pg_temp.fila(pg_temp.p('P1'), 'MF')->'faltan_desde') = 0$$);
select pg_temp.mc('M08 el que no tocaba marca parcial', $$not in ('no_se_cuenta', 'no_tocaba')),$$, $$not in ('no_se_cuenta')),$$, $$pg_temp.p('P1', 'barra')->'cobertura'->>'parcial' = 'false'$$);
select pg_temp.mc('M09 lo que no se cuenta baja la cobertura', $$not in ('no_se_cuenta', 'no_tocaba')),$$, $$not in ('no_tocaba')),$$, $$pg_temp.p('P1', 'barra')->'cobertura'->>'parcial' = 'false'$$);
select pg_temp.mc('M10 una falta de verdad se esconde como «no tocaba»', 'when quedo is null and toca_b then', 'when false then', $$pg_temp.fila(pg_temp.p('P1'), 'FA')->>'motivo' = 'falta_b'$$);
select pg_temp.mc('M11 si se contó igual, no vale', 'when not fq.toca and not coalesce(e.aprobado and li.producto_id is not null, false)', 'when not fq.toca', $$pg_temp.noto(pg_temp.p('P1'), 'MX') @> '{"quedo": 4}'$$);
select pg_temp.mc('M12 la hora del 0 ignorado corre una compra de período', $$and fq.k = lin.k and fq.frecuencia = 'nunca'$$, 'and false', $$pg_temp.gas(pg_temp.p('P2'), 'N') @> '{"comprado": 126}'$$);
select pg_temp.mc('M13 la compra va por la fecha de la factura', 'else m.recibido_en < coalesce(mom.b, v_b::timestamp at time zone ''America/Costa_Rica'') end as antes_b', 'else m.fecha < v_b end as antes_b', $$pg_temp.gas(pg_temp.p('P1'), 'N') @> '{"comprado": 23}'$$);
select pg_temp.mc('M14 las notas de crédito no restan', $$as comprado_crc,
           count(*)$$, $$+ 200 as comprado_crc,
           count(*)$$, $$pg_temp.gas(pg_temp.p('P1'), 'N') @> '{"comprado_crc": 500}'$$);
select pg_temp.mc('M15 lo que había al dejar de contarse desaparece', 'when nunca_b and not nunca_a and v_a is not null then habia', 'when false then habia', $$pg_temp.gas(pg_temp.p('P1'), 'DE') @> '{"ajuste": 9}'$$);
select pg_temp.mc('M16 lo que quedó al empezar se cuenta dos veces', 'when nunca_a and not nunca_b then -quedo', 'when nunca_a and not nunca_b then 0', $$pg_temp.gas(pg_temp.p('P2'), 'EM') @> '{"ajuste": -3}'$$);
select pg_temp.mc('M17 empezar a contarse sin número pasa callado', 'nunca_a and (quedo is not null or not toca_b)', 'nunca_a', $$pg_temp.fila(pg_temp.p('P2'), 'EF')->>'motivo' = 'falta_b'$$);
select pg_temp.mc('M18 sin lugar, sale también en «sin lugar de conteo»', $$and fil2.motivo in ('no_se_cuenta', 'no_tocaba')))$$, 'and false))', $$pg_temp.p('P1')->'comprado_sin_lugar' @> '{"productos": 1}'$$);
select pg_temp.mc('M19 sin lugar, no sale en ningún lado', 'select producto_id from sinl)', 'select producto_id from sinl where false)', $$pg_temp.gas(pg_temp.p('P1'), 'NL') is not null$$);
select pg_temp.mc('M20 el general sin lugar suma en las dos áreas', 'sinl.de_las_dos, false)', 'false)', $$pg_temp.p('P1', 'barra')->'se_gasta_al_comprar'->>'comprado_crc' = '0.00'$$);
select pg_temp.mc('M21 lo compartido suma en el total del área', $$'comprado_crc', round(coalesce(sum(comprado_crc) filter (where not compartido), 0), 2),
                       'cambio_crc'$$, $$'comprado_crc', round(coalesce(sum(comprado_crc), 0), 2),
                       'cambio_crc'$$, $$pg_temp.p('P1')->'se_gasta_al_comprar'->>'comprado_crc' = '4000.00'$$);
select pg_temp.mc('M22 sin filas aparece algo nuevo en la respuesta', 'case when exists (select 1 from gas) then', 'case when true then', $$not pg_temp.con('barra', '2026-11-02', '2026-11-09', 'p337b') ? 'se_gasta_al_comprar'$$);
select pg_temp.mc('M23 un compartido que no tocaba pierde lo que había', $$b.estado not in ('no_esta', 'no_tocaba', 'no_se_cuenta')$$, $$b.estado not in ('no_esta')$$, $$pg_temp.noto(pg_temp.con('barra', '2026-11-01', '2026-11-09'), 'CJ') @> '{"habia": 3}'$$);
create function pg_temp.mf(p_n text, p_fn text, p_de text, p_a text, p_ch text) returns void language sql as $f$ select pg_temp.mutar(p_n, p_fn, p_de, p_a, p_ch) $f$;
select pg_temp.mf('M24 la regla nueva rige sobre lo contado sin señal', 'public._inv_frecuencia_rige(text,uuid,date,timestamptz)', 'coalesce(l.contado_en, e.enviado_en) < p_en', 'false', $$pg_temp.fr('G1', '2026-12-07') = 'semanal'$$);
select pg_temp.mf('M25 corre la regla aunque el lugar se haya contado después', 'public._inv_frecuencia_rige(text,uuid,date,timestamptz)', 'coalesce(l.contado_en, e.enviado_en) < p_en', 'true', $$pg_temp.fr('G4', '2026-12-07') = 'nunca'$$);
select pg_temp.mf('M26 el día en que se fijó, en UTC', 'public._inv_frecuencia_rige(text,uuid,date,timestamptz)', $$(p_en at time zone 'America/Costa_Rica')::date$$, $$(p_en at time zone 'UTC')::date$$, $$pg_temp.fr('G1', '2026-12-07') = 'semanal'$$);
select pg_temp.mf('M27 el día en que se fijó, en UTC (tramos)', 'public._inv_frecuencia_tramos(text,uuid)', $$(f.en at time zone 'America/Costa_Rica')::date$$, $$(f.en at time zone 'UTC')::date$$, $$pg_temp.fila(pg_temp.stk('cocina', '2026-12-08', 'p337b'), 'G1') @> '{"stock": 5}'$$);
select pg_temp.mf('M28 frena por cualquier lugar del local', 'public._inv_frecuencia_rige(text,uuid,date,timestamptz)', 'pl.lugar_id = e.lugar_id and ', '', $$pg_temp.fr('G4', '2026-12-07') = 'nunca'$$);
select pg_temp.mf('M29 la regla de un local vale en el otro', 'public._inv_frecuencia_tramos(text,uuid)', 'and a.location_id = p_local', '', $$not exists (select 1 from public._inv_frecuencia_tramos('p337b') t join public.inv_productos p on p.id = t.producto_id where p.location_id <> 'p337b')$$);
select pg_temp.mf('M30 la carga firmada con fecha pasada no deja sin efecto el 0', 'public._inv_frecuencia_rige(text,uuid,date,timestamptz)', $$p_desde = (p_en at time zone 'America/Costa_Rica')::date and exists$$, 'exists', $$public._inv_frecuencia_rige('p337b', pg_temp.k('G5'), '2026-12-07', '2026-12-09 09:00-06') = '2026-12-07'$$);

select pg_temp.mf('M31 lo mensual toca todos los lunes', 'public._inv_frecuencia_toca(text,date)', 'extract(day from p_fecha) = 1', 'true', $$pg_temp.noto(pg_temp.p('P1'), 'M') is not null$$);

select pg_temp.mf('M32 cada decisión corta solo a la anterior (P y B a la vez)', 'public._inv_frecuencia_tramos(text,uuid)', 'rows between 1 following and unbounded following', 'rows between 1 following and 1 following', $$pg_temp.fila(pg_temp.stk('cocina', '2026-12-08', 'p337b'), 'G7') is not null and (select count(*) from public._inv_frecuencia_tramos('p337b') t where t.producto_id = pg_temp.k('G7') and '2026-12-08' >= t.desde and '2026-12-08' < t.hasta) = 1$$);
select pg_temp.mf('M33 el mismo error, visto por el azar', 'public._inv_frecuencia_tramos(text,uuid)', 'rows between 1 following and unbounded following', 'rows between 1 following and 1 following', 'pg_temp.azar()');
select pg_temp.mf('M34 el orden de las decisiones no mira n', 'public._inv_frecuencia_tramos(text,uuid)', 'order by r.pedida, r.n rows', 'order by r.pedida, r.n desc rows', 'pg_temp.azar()');
select pg_temp.mf('M35 _inv_frecuencia con otro corte que los tramos', 'public._inv_frecuencia(text,uuid,date)', 'p_fecha >= t.desde', 'p_fecha > t.desde', 'pg_temp.azar()');
select pg_temp.mf('M36 la app ve la fecha pedida y no la que rige', 'public.inv_conteo_frecuencias(text,text)', 't.producto_id = p.id and t.desde > v_hoy', 't.producto_id = p.id and f.desde > v_hoy', $$pg_temp.ve('G1') @> '{"proxima": {"desde": "2026-12-14"}}'$$);

-- ── T · tiempos con volumen ──
create temp table _t337 on commit drop as select 'antes' as v, split_part(q, ' ', 1) as q, ms from _antes where ms is not null union all select 'sin filas', split_part(q, ' ', 1), ms from _desp where ms is not null
  union all select 'con filas', split_part(q, ' ', 1), ms from _con where ms is not null;
select pg_temp.r('T01 con volumen de prod y reglas en 480 productos, cada lectura en menos de 3 s', (select max(ms) from _t337) < 3000);

-- ── R · vuelta atrás ──
-- @@337R@@
select pg_temp.r('R01 después del rollback, funciones, permisos y tablas son los de antes', not exists (select 1 from _cat0 a full join pg_temp.catalogo() b using (cosa) where a.huella is distinct from b.huella),
  (select string_agg(cosa, ', ') from _cat0 a full join pg_temp.catalogo() b using (cosa) where a.huella is distinct from b.huella));
select pg_temp.r('R02 y las 24 de volumen y las del local A, con las filas puestas, contestan lo de antes', (select count(*) from _antes a join pg_temp.foto() d using (q) where a.j = d.j and a.q !~ 'p337b') = 36);

do $fin$
declare v_mal text; v_n int; v_m int; v_t text;
begin
  select count(*), count(*) filter (where caso like 'MUT %'), string_agg(caso || coalesce(' [' || left(detalle, 600) || ']', ''), E'\n') filter (where not ok) into v_n, v_m, v_mal from _r337;
  select string_agg(x, ' · ') into v_t from (select format('%s %s: %s a %s ms', q, v, round(min(ms)), round(max(ms))) as x from _t337 group by q, v order by q, v) y;
  if v_mal is null then raise exception E'337-OK % casos (% mutaciones caen)\n%', v_n, v_m, v_t;
  else raise exception E'337-FALLAN de %:\n%\n%', v_n, v_mal, v_t; end if;
end $fin$;
rollback;
