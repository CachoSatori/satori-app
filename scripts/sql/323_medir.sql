-- 323 · P2: cuánto tardan las funciones que cambian, con más volumen que el de prod. En transacción descartada; se arma con 323_pruebas.py medir.
-- 800 productos en 20 lugares, 30 conteos por lugar (24 000 líneas) y 1000 reconteos viejos.
begin;
create or replace function public._inv_conteo_fecha(p_dia date) returns date language sql immutable set search_path = public, pg_temp as $x$ select p_dia $x$;   -- para poder medir cualquier día de la semana
-- @@323@@
create temp table _t323 (que text, ms numeric, filas int) on commit drop;
do $m$
declare ow uuid; em uuid := gen_random_uuid(); de uuid := gen_random_uuid(); c text := repeat('m', 40); t timestamptz; v jsonb; i int; hoy date; ps uuid[]; pe uuid; l uuid := md5('m323l1')::uuid;
begin
  hoy := public._inv_conteo_fecha(public._inv_hoy_cr());
  ow := gen_random_uuid(); insert into auth.users (id, raw_user_meta_data) values (ow, '{"full_name": "Ficticio M"}'); update public.profiles set role = 'owner', is_active = true where id = ow;
  insert into public.locations (id, name) values ('m323', 'Local Ficticio M');
  insert into public.employees (id, full_name, role, is_active, location_id) values (em, 'Nadie Ficticio', 'cocina', true, 'm323');
  insert into public.inv_conteo_areas (location_id, area, arranque, activo, por, cierre_desde) values ('m323', 'cocina', hoy - 400, true, ow, hoy - 400);
  insert into public.inv_dispositivos (id, location_id, nombre, areas, huella, habilitado_por) values (de, 'm323', 'T', array['cocina'], encode(sha256(convert_to(c, 'UTF8')), 'hex'), ow);
  insert into public.inv_lugares (id, location_id, area, nombre, orden, creado_por, creado_en) select md5('m323l' || g)::uuid, 'm323', 'cocina', 'L' || g, g, ow, now() - interval '1 year' from generate_series(1, 20) g;
  insert into public.inv_productos (id, location_id, nombre, unidad, area, categoria, cuenta_pl, activo, creado_por, creado_rol) select md5('m323p' || g)::uuid, 'm323', 'Prod ' || g, 'botella', 'cocina', 'alimentos', 'alimentos', true, ow, 'owner' from generate_series(1, 800) g;
  insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, activo, por, en) select 'm323', md5('m323l' || (g % 20 + 1))::uuid, md5('m323p' || g)::uuid, g, true, ow, now() - interval '1 year' from generate_series(1, 800) g;
  insert into public.inv_conteo_envios (id, location_id, area, lugar_id, fecha_conteo, empleado_id, dispositivo_id, tipo, estado, enviado_en, recibido_en, aprobado_por, aprobado_en)
    select md5(concat('m323e', g, '-', f))::uuid, 'm323', 'cocina', md5('m323l' || g)::uuid, hoy - f * 7, em, de, 'completo', 'vigente', now() - f * interval '7 days', now() - f * interval '7 days', case when f > 0 then ow end, case when f > 0 then now() end from generate_series(1, 20) g, generate_series(0, 29) f;
  insert into public.inv_conteo_lineas (envio_id, producto_id, cantidad) select md5(concat('m323e', g % 20 + 1, '-', f))::uuid, md5('m323p' || g)::uuid, 5 + g % 9 from generate_series(1, 800) g, generate_series(0, 29) f;
  insert into public.inv_conteo_reconteos (pedido, producto_id, location_id, area, lugar_id, fecha_conteo, origen, motivo, pedido_por, estado, resuelto_en) select gen_random_uuid(), md5('m323p' || (g % 800 + 1))::uuid, 'm323', 'cocina', md5('m323l' || ((g % 800 + 1) % 20 + 1))::uuid, hoy - 7 * (g % 29 + 1), 'gerencia', 'viejo', ow, 'anulado', now() from generate_series(1, 1000) g;
  perform set_config('request.jwt.claims', json_build_object('sub', ow, 'role', 'authenticated')::text, true);
  select array_agg(pl.producto_id) into ps from public.inv_producto_lugar pl where pl.lugar_id = l;
  for i in 1..3 loop
    t := clock_timestamp(); v := public.inv_conteo_pedir_reconteo((select id from public.inv_conteo_envios where lugar_id = l and estado = 'vigente' and fecha_conteo = hoy), 'medir'); insert into _t323 values ('pedir el lugar entero', extract(epoch from clock_timestamp() - t) * 1000, (v->>'agregados')::int);
    t := clock_timestamp(); v := public.inv_aparato_catalogo(c, 'cocina'); insert into _t323 values ('lista para contar', extract(epoch from clock_timestamp() - t) * 1000, 800);
    t := clock_timestamp(); v := public.inv_aparato_cierre_ver(c, 'cocina'); insert into _t323 values ('resumen del cierre', extract(epoch from clock_timestamp() - t) * 1000, 800);
    select pedido into pe from public._inv_reconteo_abierto(l, hoy);
    t := clock_timestamp(); v := public.inv_aparato_enviar(c, jsonb_build_object('id', gen_random_uuid(), 'empleado_id', em, 'lugar_id', l, 'tipo', 'parcial', 'enviado_en', now(), 'reloj_aparato', now(), 'reconteo', jsonb_build_object('pedido', pe),
      'lineas', (select jsonb_agg(jsonb_build_object('producto_id', x, 'cantidad', 6)) from unnest(ps) x)));
    if v->>'cumplido' <> 'true' then raise exception 'no se cumplió: %', v; end if;
    insert into _t323 values ('contestar el lugar entero', extract(epoch from clock_timestamp() - t) * 1000, cardinality(ps));
    t := clock_timestamp(); v := public.inv_conteo_reconteos('m323', 'cocina', hoy); insert into _t323 values ('gerencia, antes y después', extract(epoch from clock_timestamp() - t) * 1000, jsonb_array_length(v));
  end loop;
end $m$;
do $f$ begin raise exception '323-MEDIDO %', (select string_agg(format('%s: %s–%s ms (%s filas)', que, round(a), round(b), n), ' · ' order by que) from (select que, min(ms) a, max(ms) b, max(filas) n from _t323 group by que) x); end $f$;
rollback;
