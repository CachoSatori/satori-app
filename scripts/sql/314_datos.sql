-- 314 · carga de scripts/sql/314_datos.json: los conteos del 14 y del 21-dic (y los tres anteriores, importados), ANONIMIZADOS.
-- Reales: cantidades, unidades, lugares sin nombre, y día y hora de compras y fotos. Inventados: nombres, costos y totales.
-- Todo corrido en días para que el «21-dic» sea p_hoy. Lo usan 314_pruebas.sql y 314_medir.sql, siempre en transacción descartada.
create temp table _j314 on commit drop as select $datos314$@@JSON@@$datos314$::jsonb as j;
create function pg_temp.i314(p text) returns uuid language sql immutable as $f$ select md5('real314|' || p)::uuid $f$;
create function pg_temp.carga314(p_local text, p_ow uuid, p_emp uuid, p_disp uuid, p_hoy date) returns void language plpgsql as $f$
declare s int := p_hoy - date '2026-12-21'; begin
  insert into public.inv_lugares (id, location_id, area, nombre, orden, creado_por, creado_en)
    select pg_temp.i314('l' || n), p_local, case x #>> '{}' when 'b' then 'barra' else 'cocina' end, 'Lugar ' || n, n, p_ow, timestamptz '2026-01-01 12:00-06'
      from _j314, jsonb_array_elements(j->'lugares') with ordinality t(x, n);
  insert into public.inv_productos (id, location_id, nombre, unidad, area, categoria, cuenta_pl, activo, creado_por, creado_rol, unidad_base, contenido_base, contenido_origen)
    select pg_temp.i314('p' || n), p_local, 'Producto ' || lpad(n::text, 3, '0'), x->>0, x->>1, 'alimentos', 'alimentos', not coalesce(j->'inactivos' @> to_jsonb(n), false), p_ow, 'owner',
           case x->>0 when 'g' then 'g' when 'litro' then 'ml' when 'galon' then 'ml' end, case x->>0 when 'g' then 1 when 'litro' then 1000 when 'galon' then 3785 end, case when x->>0 in ('g', 'litro', 'galon') then 'medida' end
      from _j314, jsonb_array_elements(j->'productos') with ordinality t(x, n);
  insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, activo, por, en, baja_por, baja_en)
    select p_local, pg_temp.i314('l' || (x->>1)), pg_temp.i314('p' || (x->>0)), n, x->>3 is null, p_ow, (to_date('2026' || (x->>2), 'YYYYMMDD') + s + time '07:00') at time zone 'America/Costa_Rica',
           case when x->>3 is not null then p_ow end, (to_date('2026' || (x->>3), 'YYYYMMDD') + s + time '14:00') at time zone 'America/Costa_Rica'
      from _j314, jsonb_array_elements(j->'asig') with ordinality t(x, n);
  insert into public.inv_conteo_envios (id, location_id, area, lugar_id, fecha_conteo, empleado_id, dispositivo_id, perfil_id, tipo, estado, origen, origen_id, enviado_en, recibido_en, aprobado_por, aprobado_en)
    select pg_temp.i314('e' || (x->>0)), p_local, lg.area, lg.id, f.f, case when x->>3 = 'a' then p_emp end, case when x->>3 = 'a' then p_disp end, null, case x->>5 when 'c' then 'completo' else 'parcial' end,
           case x->>4 when 'v' then 'vigente' else 'reemplazado' end, case x->>3 when 'a' then 'app' else 'importado' end, case when x->>3 <> 'a' then 'r314' || (x->>0) end,
           coalesce(h.h, f.f + time '12:00') at time zone 'America/Costa_Rica', (f.f + time '15:00') at time zone 'America/Costa_Rica' + (x->>0)::int * interval '1 second',
           case when x->>4 = 'v' and f.f < p_hoy then p_ow end, case when x->>4 = 'v' and f.f < p_hoy then now() end
      from _j314, jsonb_array_elements(j->'envios') x join public.inv_lugares lg on lg.id = pg_temp.i314('l' || (x->>2))
      cross join lateral (select to_date('2026' || (x->>1), 'YYYYMMDD') + s as f) f cross join lateral (select to_timestamp('2026' || (x->>6), 'YYYYMMDD HH24:MI')::timestamp + s * interval '1 day' as h) h;
  insert into public.inv_conteo_lineas (envio_id, producto_id, cantidad)
    select pg_temp.i314('e' || k), pg_temp.i314('p' || (x->>0)), (x->>1)::numeric from _j314, jsonb_each(j->'lineas') t(k, v), jsonb_array_elements(v) x;
  -- cada compra con su factura (total inventado y único) y, si hubo, su foto en la Bandeja con el mismo total
  insert into public.fe_comprobantes (id, location_id, clave, tipo, version_xml, consecutivo, fecha_emision, emisor_cedula, emisor_nombre, receptor_cedula, moneda, tipo_cambio, total_comprobante, xml_path, xml_sha256, estado_parseo, fuente)
    select pg_temp.i314('c' || n), p_local, 'F314' || lpad(n::text, 46, '0'), 'factura', '4.4', lpad((n * 1000)::text, 20, '0'),
           (to_timestamp('2026' || (x->>3), 'YYYYMMDD HH24:MI')::timestamp + s * interval '1 day') at time zone 'America/Costa_Rica', 'FICTICIO', 'Proveedor Ficticio', 'FICTICIO', 'CRC', 1, 100000 + n * 10, 'x', lpad(n::text, 64, '0'), 'ok', 'correo'
      from _j314, jsonb_array_elements(j->'compras') with ordinality t(x, n);
  insert into public.documents (image_path, sha256, tipo, raw_json, estado, created_at)
    select 'x', 'r314' || n, 'factura', jsonb_build_object('total', (100000 + n * 10)::text), 'pendiente', (to_timestamp('2026' || (x->>4), 'YYYYMMDD HH24:MI')::timestamp + s * interval '1 day') at time zone 'America/Costa_Rica'
      from _j314, jsonb_array_elements(j->'compras') with ordinality t(x, n) where x->>4 is not null;
  insert into public.inv_movimientos (location_id, tipo, producto_id, cantidad, costo_unitario, moneda, tipo_cambio, fecha, proveedor, proveedor_nombre, origen, origen_linea, idem_key, fe_comprobante_id, factor_usado, cantidad_original)
    select p_local, 'compra', pg_temp.i314('p' || (x->>0)), (x->>1)::numeric, 100 + ((x->>0)::int * 37) % 900, 'CRC', 1, to_date('2026' || (x->>2), 'YYYYMMDD') + s, 'FICTICIO', 'Proveedor Ficticio', 'fe', 'r314:' || n, 'r314:' || n, pg_temp.i314('c' || n), 1, (x->>1)::numeric
      from _j314, jsonb_array_elements(j->'compras') with ordinality t(x, n);
end $f$;
