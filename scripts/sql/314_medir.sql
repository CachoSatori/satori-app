-- P2 · 314 con volumen como el de prod (24-dic: 6514 movimientos, 1091 documentos, 1383 facturas, ~250 productos contados en 17 lugares):
-- 400 productos, 20 lugares, 9 conteos, 7200 compras, 1500 facturas y 1200 fotos. Todo inventado. Transacción descartada, sobre una base con la
-- 314 aplicada en la misma transacción (python3 scripts/sql/314_pruebas.py medir). Meta: menos de 1 s (la tablet corta a los 3 s).
begin;
-- @@314@@
do $p2$
declare ow uuid; j uuid := gen_random_uuid(); d uuid := gen_random_uuid(); t timestamptz; v jsonb; o text := ''; f date; c text := repeat('p', 40); i int; n int; begin
  select coalesce((select id from public.profiles where role = 'owner' limit 1), j) into ow;
  insert into public.locations (id, name) values ('p314p2', 'Ficticio P2');
  insert into public.employees (id, full_name, role, is_active, location_id) values (j, 'Jefa Ficticia', 'cocina', true, 'p314p2');
  insert into public.inv_jefes_area (employee_id, location_id, area, marcado_por) values (j, 'p314p2', 'cocina', ow);
  insert into public.inv_conteo_areas (location_id, area, arranque, activo, por, cierre_desde) values ('p314p2', 'cocina', '2025-01-01', true, ow, '2025-01-01');
  insert into public.inv_dispositivos (id, location_id, nombre, areas, huella, habilitado_por) values (d, 'p314p2', 'T', array['cocina'], encode(sha256(convert_to(c, 'UTF8')), 'hex'), ow);
  insert into public.inv_lugares (id, location_id, area, nombre, orden, creado_por, creado_en) select md5('p2l' || g)::uuid, 'p314p2', 'cocina', 'L' || g, g, ow, '2025-01-01' from generate_series(1, 20) g;
  insert into public.inv_productos (id, location_id, nombre, unidad, area, categoria, cuenta_pl, activo, creado_por, creado_rol) select md5('p2p' || g)::uuid, 'p314p2', 'P2 ' || g, 'botella', 'cocina', 'alimentos', 'alimentos', true, ow, 'owner' from generate_series(1, 400) g;
  insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, activo, por, en) select 'p314p2', md5('p2l' || 1 + (g * k) % 20)::uuid, md5('p2p' || g)::uuid, g, true, ow, '2025-01-01' from generate_series(1, 400) g, (values (1), (3)) x(k) on conflict do nothing;
  f := public._inv_conteo_fecha(public._inv_hoy_cr());
  insert into public.inv_conteo_envios (id, location_id, area, lugar_id, fecha_conteo, empleado_id, dispositivo_id, tipo, enviado_en, aprobado_por, aprobado_en)
    select md5('p2e' || g || lg.id)::uuid, 'p314p2', 'cocina', lg.id, f - 7 * g, j, d, 'completo', (f - 7 * g + time '08:00') at time zone 'America/Costa_Rica', case when g > 0 then ow end, case when g > 0 then now() end from public.inv_lugares lg, generate_series(0, 8) g where lg.location_id = 'p314p2';
  insert into public.inv_conteo_lineas (envio_id, producto_id, cantidad) select en.id, pl.producto_id, 5 + (pl.orden * extract(day from en.fecha_conteo)::int) % 7 from public.inv_conteo_envios en join public.inv_producto_lugar pl on pl.lugar_id = en.lugar_id where en.location_id = 'p314p2' and (en.fecha_conteo < f or pl.orden % 9 > 0);
  insert into public.fe_comprobantes (id, location_id, clave, tipo, consecutivo, fecha_emision, moneda, total_comprobante, xml_path, xml_sha256, estado_parseo, fuente)
    select md5('p2f' || g)::uuid, 'p314p2', 'P2' || lpad(g::text, 48, '0'), 'factura', lpad((g * 7)::text, 20, '0'), now() - (g % 90) * interval '1 day' - interval '5 hours', 'CRC', 1000000 + g * 10, 'x', lpad(g::text, 64, '0'), 'ok', 'correo' from generate_series(1, 1500) g;
  insert into public.documents (image_path, sha256, tipo, raw_json, estado, created_at) select 'x', 'p2' || g, 'factura', jsonb_build_object('total', (1000000 + g * 10)::text, 'numero_documento', g * 7, 'items', repeat(md5(g::text), 90)), 'pendiente', now() - (g % 90) * interval '1 day' from generate_series(1, 1200) g;
  insert into public.inv_movimientos (location_id, tipo, producto_id, cantidad, costo_unitario, moneda, tipo_cambio, fecha, proveedor, origen, origen_linea, idem_key, fe_comprobante_id, factor_usado, cantidad_original)
    select 'p314p2', 'compra', md5('p2p' || 1 + g % 380)::uuid, 1 + g % 5, 10 + g % 90, 'CRC', 1, ((now() - ((1 + g % 1500) % 90) * interval '1 day') at time zone 'America/Costa_Rica')::date, 'FICTICIO', 'fe', 'p2:' || g, 'p2:' || g, md5('p2f' || 1 + g % 1500)::uuid, 1, 1 from generate_series(1, 7200) g;
  for i in 1..3 loop
    t := clock_timestamp(); v := public.inv_aparato_dudas(c, 'cocina', j, f); o := o || 'tablet ' || round(extract(epoch from clock_timestamp() - t) * 1000) || ' ms · ';
  end loop;
  select count(*) into n from public.inv_conteo_dudas where location_id = 'p314p2';
  t := clock_timestamp(); perform public.inv_aparato_duda_responder(c, 'cocina', j, (v->'dudas'->0->>'id')::uuid, v->'dudas'->0->>'huella', 'no_se'); o := o || 'contestar ' || round(extract(epoch from clock_timestamp() - t) * 1000) || ' ms';
  if ow <> j then      -- con un dueño en la base (staging), también lo que lee gerencia
    perform set_config('request.jwt.claims', json_build_object('sub', ow, 'role', 'authenticated')::text, true);
    t := clock_timestamp(); perform public.inv_conteo_dudas('p314p2', 'cocina', f); o := o || ' · gerencia ' || round(extract(epoch from clock_timestamp() - t) * 1000) || ' ms';
    perform set_config('request.jwt.claims', '', true);
  end if;
  t := clock_timestamp(); perform public.inv_aparato_cierre_cerrar(c, 'cocina', j, gen_random_uuid(), public.inv_aparato_cierre_ver(c, 'cocina', f)->>'huella', true, '[]', f); o := o || ' · cerrar ' || round(extract(epoch from clock_timestamp() - t) * 1000) || ' ms';
  raise exception 'P2 % (% dudas guardadas, % en la tablet)', o, n, jsonb_array_length(v->'dudas');
end $p2$;
rollback;
