-- Contenido por unidad, pieza 2: lo que necesita `medirIngesta.ts` para repetir la cascada de «Por factura» (con y sin
-- la guarda) sobre las líneas de FE de los últimos 30 días. SOLO LECTURA: confirmar el ref antes (regla 7) y correr
-- dentro de `begin read only … rollback`. Devuelve UNA fila con un JSON COMPACTO (listas por posición; el orden de cada
-- lista está en la clave «campos»). Trae textos reales (nombres de artículos y detalles de factura) y montos: el archivo
-- se guarda FUERA del repo (p. ej. /tmp) y se borra al terminar; `medirIngesta.ts` imprime solo conteos.
-- La cédula del proveedor y la llave salen como md5 recortado (solo sirven para comparar); los ids como números de orden.
-- Las líneas se agrupan por texto igual (proveedor, código, CABYS, detalle, unidades, tarifa) con «veces».
-- `ultimo`: el costo de la última compra vigente de cada producto (la guarda ×3 del factor leído de la descripción).
begin read only;
with pr as (
  select p.id, row_number() over (order by p.id) as n, p.location_id, p.nombre, p.unidad, p.area, p.categoria, p.cuenta_pl, p.activo,
         p.unidad_base, p.contenido_base, p.contenido_origen
    from public.inv_productos p
), lin as (
  select c.location_id, left(md5(c.emisor_cedula), 8) prov, l.codigo_comercial cod, l.cabys, l.detalle, l.unidad, l.unidad_comercial uc,
         l.impuesto_tarifa tarifa, c.tipo_cambio tc,
         left(md5(public._inv_llave(l.codigo_comercial, l.cabys, l.detalle, public._inv_unidad(l.unidad, l.unidad_comercial))), 8) llave,
         l.cantidad, coalesce(l.subtotal, l.monto_total - coalesce(l.descuento, 0)) sub
    from public.fe_comprobantes_pl c join public.fe_lineas l on l.comprobante_id = c.id
   where c.tipo in ('factura','tiquete','factura_compra') and c.emisor_cedula is not null
     and c.fecha_emision >= now() - interval '30 days'
), agr as (
  select location_id, prov, cod, cabys, detalle, unidad, uc, tarifa, llave, count(*) veces,
         min(tc) tc, min(cantidad) cantidad, min(sub) sub
    from lin group by 1, 2, 3, 4, 5, 6, 7, 8, 9
), ult as (
  select distinct on (m.producto_id) m.producto_id, m.costo_crc
    from public.inv_movimientos m where m.tipo = 'compra' and m.estado = 'vigente'
   order by m.producto_id, m.fecha desc, m.creado_en desc, m.id desc
)
select json_build_object(
  'campos', json_build_object(
    'productos', '[n, location_id, nombre, unidad, area, categoria, cuenta_pl, unidad_base, contenido_base, contenido_origen]',
    'reglas', '[location_id, prov, llave, codigo, cabys, unidad, producto, factor]',
    'reglasCuenta', '[location_id, prov, llave, cuenta_pl, creado_en]',
    'emisores', '[location_id, prov, es_servicio, cuenta_pl]',
    'lineas', '[location_id, prov, codigo, cabys, detalle, unidad, uc, tarifa, llave, veces, tc, cantidad, subtotal]'),
  'servicios', exists (select 1 from public.pl_cuentas where id = 'servicios'),
  'productos', (select json_agg(json_build_array(n, location_id, nombre, unidad, area, categoria, cuenta_pl, unidad_base, contenido_base, contenido_origen) order by n)
                  from pr where activo),
  'reglas', (select json_agg(json_build_array(r.location_id, left(md5(r.proveedor), 8), left(md5(r.llave), 8), r.codigo_comercial, r.cabys, r.unidad, p.n, r.factor))
               from public.inv_linea_producto r join pr p on p.id = r.producto_id where r.vigente),
  'reglasCuenta', (select json_agg(json_build_array(location_id, left(md5(proveedor), 8), left(md5(llave), 8), cuenta_pl, creado_en))
                     from public.fe_linea_cuenta where vigente),
  'emisores', (select json_agg(json_build_array(location_id, left(md5(cedula), 8), es_servicio, cuenta_pl)) from public.fe_emisor_servicio where vigente),
  'ultimo', (select json_object_agg(p.n, u.costo_crc) from ult u join pr p on p.id = u.producto_id),
  'lineas', (select json_agg(json_build_array(location_id, prov, cod, cabys, detalle, unidad, uc, tarifa, llave, veces, tc, cantidad, sub)) from agr)
)::text as datos;
rollback;
