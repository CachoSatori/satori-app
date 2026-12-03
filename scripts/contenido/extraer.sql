-- Contenido por unidad, pieza 1: lo que necesita `medir.ts` para correr la función REAL (`contenidoArticulo.ts`) sobre
-- prod. SOLO LECTURA: confirmar el ref antes (regla 7) y correr dentro de `begin read only … rollback`.
-- Devuelve UNA fila con un JSON. Trae textos reales (nombres de artículos y detalles de factura): el archivo se guarda
-- FUERA del repo (p. ej. /tmp) y se borra al terminar; `medir.ts` imprime solo conteos. La cédula del proveedor sale
-- como md5 recortado y los ids como números de orden (solo sirven para saber si dos líneas son de proveedores distintos).
-- Líneas: una por regla vigente y texto distinto (detalle, código, unidades, CABYS), con la fecha de su última FE.
begin read only;
with pr as (
  select p.*, row_number() over (order by p.id) as n from public.inv_productos p
), vig as (
  select r.id, r.location_id, r.proveedor, r.llave, r.producto_id, r.factor, row_number() over (order by r.id) as n
    from public.inv_linea_producto r where r.vigente
), lin as (
  select v.n as regla_id, l.detalle, l.codigo_comercial as codigo, l.unidad, l.unidad_comercial, l.cabys,
         max((c.fecha_emision at time zone 'America/Costa_Rica')::date) as fecha
    from public.inv_movimientos m
    join public.inv_linea_producto r0 on r0.id = m.regla_id
    join vig v on v.location_id = r0.location_id and v.proveedor = r0.proveedor and v.llave = r0.llave
    join public.fe_lineas l on l.comprobante_id = m.fe_comprobante_id and l.numero_linea = m.fe_numero_linea
    join public.fe_comprobantes c on c.id = m.fe_comprobante_id
   where m.estado = 'vigente'
   group by 1, 2, 3, 4, 5, 6
)
select json_build_object(
  'hoy', (now() at time zone 'America/Costa_Rica')::date,
  'productos', (select json_agg(json_build_object('id', p.n, 'nombre', p.nombre, 'unidad', p.unidad, 'categoria', p.categoria, 'activo', p.activo))
                  from pr p),
  'reglas', (select json_agg(json_build_object('id', v.n, 'producto_id', p.n, 'proveedor', left(md5(v.proveedor), 8), 'llave', left(md5(v.llave), 8), 'factor', v.factor))
               from vig v join pr p on p.id = v.producto_id),
  'lineas', (select json_agg(json_build_object('regla_id', regla_id, 'fecha', fecha, 'detalle', detalle, 'codigo', codigo, 'unidad', unidad,
                                               'unidad_comercial', unidad_comercial, 'cabys', cabys)) from lin)
)::text as datos;
rollback;
