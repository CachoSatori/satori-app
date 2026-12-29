-- Inicio, una sola fila (28-dic) · P2: cuánto tarda en la base cada lectura de la fila, ANTES y AHORA, con volumen parecido al de prod.
-- STAGING, UNA transacción que termina en error y descarta todo. Nunca prod. Local, proveedores, cédulas y montos ficticios.
-- Volumen: 440 productos · 290 facturas en 120 días (5 líneas cada una, 60 líneas sin ordenar) · 60 proveedores · 200 pagos de Caja,
-- 150 con foto · 1.390 compras de inventario. Mide como contador (JWT simulado), 4 vueltas: [primera, mediana de las otras], y los KB.
begin;
set local statement_timeout = '110s';
do $m$
declare
  ow uuid; co uuid; loc constant text := 'prueba-m-inicio'; hoy date := (now() at time zone 'America/Costa_Rica')::date;
  t timestamptz; r jsonb; o jsonb := '{}'; q record; ms numeric[]; k int; kb numeric; cta text;
begin
  select id into ow from public.profiles where role::text = 'owner' and is_active order by id limit 1;
  select id into co from public.profiles where role::text = 'contador' and is_active order by id limit 1;
  select id into cta from public.pl_cuentas where tipo = 'costo_ventas' and activo order by orden limit 1;
  insert into public.locations (id, name, is_active) values (loc, 'Local ficticio M', true);
  update public.fe_ajustes set corte_historico = (hoy - 60)::timestamptz, sueltas_desde = hoy - 120;
  perform set_config('satori.proveedor_231', 'si', true);
  insert into public.suppliers (id, name, cedula) select ('00000000-0000-4000-8777-' || lpad(g::text, 12, '0'))::uuid, 'Proveedor ficticio M' || g, '3101777' || lpad(g::text, 3, '0') from generate_series(1, 60) g;
  perform set_config('satori.proveedor_231', '', true);
  insert into public.fe_emisor_proveedor (cedula, supplier_id, activo, actualizado_en)
    select '3101777' || lpad(g::text, 3, '0'), ('00000000-0000-4000-8777-' || lpad(g::text, 12, '0'))::uuid, true, now() from generate_series(1, 60) g on conflict (cedula) do nothing;
  insert into public.inv_productos (location_id, nombre, unidad, area, categoria, cuenta_pl, creado_por, creado_rol)
    select loc, 'Producto ficticio M' || g, 'ud', case when g % 2 = 0 then 'barra' else 'cocina' end, 'alimentos', cta, ow, 'owner' from generate_series(1, 440) g;
  insert into public.fe_comprobantes (location_id, clave, tipo, version_xml, consecutivo, fecha_emision, emisor_cedula, emisor_nombre, moneda, tipo_cambio,
      total_venta_neta, total_impuesto, total_comprobante, xml_path, xml_sha256, estado_parseo, fuente, recibido_en)
    select loc, '506011226310100077700' || lpad(g::text, 20, '0') || lpad(g::text, 9, '7'), 'factura', '4.4', lpad(g::text, 20, '0'), (hoy - g % 120)::timestamptz + interval '15 hours',
      '3101777' || lpad((1 + g % 60)::text, 3, '0'), 'Proveedor ficticio M' || (1 + g % 60), 'CRC', 1, 5000 + g * 10, 0, 5000 + g * 10, 'prueba-m/' || g || '.xml', md5('m' || g) || md5('n' || g),
      'ok', 'prueba-m', (hoy - g % 120)::timestamptz + interval '16 hours' from generate_series(1, 290) g;
  insert into public.fe_lineas (comprobante_id, numero_linea, cabys, codigo_comercial, detalle, cantidad, unidad, precio_unitario, monto_total, subtotal, impuesto_neto, total_linea)
    select c.id, l, '2300000000000', 'M' || (c.n % 60) || '-' || l, 'Artículo ficticio ' || (c.n % 60) || '-' || l, 1, 'Unid', 1000 + c.n * 2, 1000 + c.n * 2, 1000 + c.n * 2, 0, 1000 + c.n * 2
      from (select id, consecutivo::int n from public.fe_comprobantes where location_id = loc) c, generate_series(1, 5) l;
  -- 200 pagos de Caja del mismo proveedor, 150 con la foto de una factura; los demás quedan sin foto
  insert into public.cash_movements (id, created_by, movement_type, amount_crc, description, status, location_id, created_at, supplier_id)
    select ('00000000-0000-4000-8778-' || lpad(g::text, 12, '0'))::uuid, ow, 'egreso_mercaderia', 5000 + g * 10, 'Pago ficticio M' || g, 'aprobado', loc, (hoy - g % 120)::timestamptz + interval '18 hours',
      ('00000000-0000-4000-8777-' || lpad((1 + g % 60)::text, 12, '0'))::uuid from generate_series(1, 200) g;
  insert into public.documents (image_path, sha256, tipo, raw_json, estado, linked_movement_id, created_at)
    select 'prueba-m/' || g || '.jpg', md5('foto-m' || g), 'factura', jsonb_build_object('tipo', 'factura', 'moneda', 'CRC', 'total', 5000 + g * 10, 'items', '[]'::jsonb), 'procesado',
      ('00000000-0000-4000-8778-' || lpad(g::text, 12, '0'))::uuid, (hoy - g % 120)::timestamptz + interval '18 hours' from generate_series(1, 150) g;
  -- lo ya ordenado: 48 de cada 60 artículos por proveedor (quedan 60 líneas nuevas), con sus compras
  insert into public.inv_linea_producto (location_id, proveedor, llave, unidad, producto_id, factor, creado_por, creado_rol)
    select distinct on (c.emisor_cedula, x.ll) loc, c.emisor_cedula, x.ll, 'unid', p.id, 1, ow, 'owner'
      from public.fe_comprobantes c join public.fe_lineas l on l.comprobante_id = c.id
      cross join lateral (select public._inv_llave(l.codigo_comercial, l.cabys, l.detalle, public._inv_unidad(l.unidad, l.unidad_comercial)) ll) x
      join (select id, row_number() over (order by id) n from public.inv_productos where location_id = loc) p on p.n = 1 + (c.consecutivo::int * 5 + l.numero_linea) % 440
     where c.location_id = loc and c.consecutivo::int % 60 >= 12;
  insert into public.inv_movimientos (location_id, tipo, producto_id, cantidad, costo_unitario, moneda, tipo_cambio, fecha, proveedor, origen, origen_linea, idem_key, factor_usado, cantidad_original, estado)
    select loc, 'compra', p.id, 1, 1000 + g % 300, 'CRC', 1, hoy - g % 90, '3101777' || lpad((1 + g % 60)::text, 3, '0'), 'foto', 'foto:m:' || g, 'foto:m:' || g, 1, 1, case when g % 460 = 0 then 'a_confirmar' else 'vigente' end
      from generate_series(1, 1390) g join (select id, row_number() over (order by id) n from public.inv_productos where location_id = loc) p on p.n = 1 + g % 440;
  analyze public.fe_comprobantes; analyze public.fe_lineas; analyze public.inv_movimientos; analyze public.inv_productos; analyze public.inv_linea_producto; analyze public.cash_movements; analyze public.documents;

  perform set_config('request.jwt.claims', json_build_object('sub', co, 'role', 'authenticated')::text, true);
  set local role authenticated;
  for q in select * from (values
      ('ANTES fe_sueltas_resumen', 'public.fe_sueltas_resumen()'), ('cruce (fe_pago_exactas)', 'public.fe_pago_exactas(null, true)'),
      ('inv_cola', 'public.inv_cola(null)'), ('inv_avisos_precio', 'public.inv_avisos_precio(null, 8)'), ('inv_contenido_pendientes', 'public.inv_contenido_pendientes(null)'),
      ('fe_servicios', 'public.fe_servicios(null)'), ('fe_servicio_pago_candidatos', 'public.fe_servicio_pago_candidatos(null, null)'),
      ('recetario_propuestas', 'public.recetario_propuestas(''santa-teresa'', ''enviada'')'), ('fe_ingesta_resumen', 'public.fe_ingesta_resumen(14)')) v(que, f) loop
    ms := '{}';
    begin
      for k in 1 .. 4 loop
        t := clock_timestamp(); execute 'select to_jsonb(' || q.f || ')' into r; ms := ms || round(extract(epoch from clock_timestamp() - t) * 1000);
      end loop;
      kb := round(length(r::text) / 1024.0);
      o := o || jsonb_build_object(q.que, jsonb_build_object('primera', ms[1], 'mediana', (select percentile_disc(0.5) within group (order by x) from unnest(ms[2:]) x), 'KB', kb));
      if q.que like 'cruce%' then o := o || jsonb_build_object('estados', (select jsonb_object_agg(e, n) from (select x ->> 'estado' e, count(*) n from jsonb_array_elements(r -> 'cruce' -> 'comprobantes') x group by 1) z)); end if;
      if q.que = 'inv_cola' then o := o || jsonb_build_object('grupos', jsonb_array_length(r -> 'grupos')); end if;
    exception when others then o := o || jsonb_build_object(q.que, sqlstate || ' ' || sqlerrm); end;
  end loop;
  reset role;
  raise exception 'MEDIDO %', o;
end $m$;
rollback;
