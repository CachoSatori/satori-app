-- P2 · volumen sintético (400 productos, 20 lugares, 60 fechas), transacción descartada
begin;
do $p2$
declare ow uuid; j uuid := gen_random_uuid(); d uuid := gen_random_uuid(); t timestamptz; v jsonb; r jsonb; o text := ''; f date; l uuid; e uuid; i int; c text := repeat('p', 40);
begin
  select id into ow from public.profiles where role = 'owner' limit 1;
  insert into public.locations (id, name) values ('p307p2', 'Ficticio P2');
  insert into public.employees (id, full_name, role, is_active, location_id) values (j, 'Jefa Ficticia', 'cocina', true, 'p307p2');
  insert into public.inv_jefes_area (employee_id, location_id, area, marcado_por) values (j, 'p307p2', 'cocina', ow);
  insert into public.inv_conteo_areas (location_id, area, arranque, activo, por, cierre_desde) values ('p307p2', 'cocina', '2025-01-01', true, ow, '2025-01-01');
  insert into public.inv_dispositivos (id, location_id, nombre, areas, huella, habilitado_por) values (d, 'p307p2', 'T', array['cocina'], encode(sha256(convert_to(c, 'UTF8')), 'hex'), ow);
  insert into public.inv_lugares (location_id, area, nombre, orden, creado_por, creado_en) select 'p307p2', 'cocina', 'L' || g, g, ow, '2025-01-01' from generate_series(1, 20) g;
  insert into public.inv_productos (location_id, nombre, unidad, area, categoria, cuenta_pl, activo, creado_por, creado_rol) select 'p307p2', 'P2 ' || g, 'botella', 'cocina', 'alimentos', 'alimentos', true, ow, 'owner' from generate_series(1, 400) g;
  insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, activo, por, en)
    select 'p307p2', lg.id, p.id, p.n, true, ow, '2025-01-01' from (select id, row_number() over (order by id) n from public.inv_productos where location_id = 'p307p2') p join (select id, orden from public.inv_lugares where location_id = 'p307p2') lg on lg.orden = 1 + (p.n % 20);
  f := public._inv_conteo_fecha(public._inv_hoy_cr());
  insert into public.inv_conteo_envios (id, location_id, area, lugar_id, fecha_conteo, empleado_id, dispositivo_id, tipo, enviado_en, aprobado_por, aprobado_en)
    select gen_random_uuid(), 'p307p2', 'cocina', lg.id, f - 7 * g, j, d, 'completo', now(), case when g > 0 then ow end, case when g > 0 then now() end from public.inv_lugares lg, generate_series(0, 60) g where lg.location_id = 'p307p2';
  insert into public.inv_conteo_lineas (envio_id, producto_id, cantidad, fuera_banda) select en.id, pl.producto_id, 5, en.fecha_conteo = f and pl.orden % 4 = 0 from public.inv_conteo_envios en join public.inv_producto_lugar pl on pl.lugar_id = en.lugar_id where en.location_id = 'p307p2';
  t := clock_timestamp(); v := public.inv_aparato_cierre_ver(c, 'cocina'); o := o || 'ver ' || round(extract(epoch from clock_timestamp() - t) * 1000) || ' ms · ';
  t := clock_timestamp(); r := public.inv_aparato_cierre_cerrar(c, 'cocina', j, gen_random_uuid(), v->>'huella', false,
    (select jsonb_agg(jsonb_build_object('lugar_id', x->>'id', 'producto_id', y->>'producto_id')) from jsonb_array_elements(v->'resumen'->'lugares') x, jsonb_array_elements(x->'distintos') y));
  o := o || 'cerrar ' || round(extract(epoch from clock_timestamp() - t) * 1000) || ' ms (' || (r->'cierre'->>'tipo') || ', ' || (r->'cierre'->>'contados') || ' de ' || (r->'cierre'->>'total') || ') · ';
  t := clock_timestamp(); perform public.inv_cierre_correo_tomar((r->'cierre'->>'id')::uuid, true); o := o || 'correo ' || round(extract(epoch from clock_timestamp() - t) * 1000) || ' ms';
  raise exception 'P2 %', o;
end $p2$;
rollback;
