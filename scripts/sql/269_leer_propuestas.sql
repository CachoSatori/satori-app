-- 269 · Cómo leer las respuestas de la «Encuesta de ubicación» para APLICARLAS (solo lectura).
-- Lo corre el coordinador en PROD en `begin read only` … `rollback`, y trae el resultado al dueño para la firma.
-- Aplicar NO es parte de la 269: con la firma, cada propuesta sin conflicto se aplica con inv_ubicar (251/265) desde una
-- sesión de owner, y después se marca aplicada (o descartada) con su nota. Todos los valores de abajo son de ejemplo.
--
-- Local de ejemplo: 'local-ejemplo'. Reemplazar antes de correr.

begin read only;

-- 1) Resumen por estado y encuesta
select encuesta_area, estado, count(*) as respuestas
  from public.inv_ubicacion_propuestas
 where location_id = 'local-ejemplo'
 group by 1, 2 order by 1, 2;

-- 2) Pendientes con su lugar y las marcas de conflicto (la misma regla que inv_encuesta_propuestas)
with x as (
  select r.*, p.nombre, p.area as area_producto
    from public.inv_ubicacion_propuestas r join public.inv_productos p on p.id = r.producto_id
   where r.location_id = 'local-ejemplo' and r.estado = 'pendiente'
)
select x.nombre, x.encuesta_area, coalesce(x.area_elegida, case when x.no_se_usa then 'no se usa' else 'no sé' end) as respuesta,
       x.presentacion || case when x.presentacion_otra then ' (otra)' else '' end as presentacion,
       (select string_agg(lg.nombre, ' + ' order by lg.orden) from public.inv_lugares lg where lg.id = any (x.lugares)) as lugares,
       exists (select 1 from x y where y.producto_id = x.producto_id and y.id <> x.id
                 and y.area_elegida is not null and x.area_elegida is not null and y.area_elegida <> x.area_elegida) as barra_y_cocina,
       x.area_elegida is not null and not public._inv_area_admite(x.area_elegida, x.area_producto) as area_no_admite,
       exists (select 1 from public.inv_producto_lugar pl join public.inv_lugares lg on lg.id = pl.lugar_id
                where pl.producto_id = x.producto_id and pl.activo and lg.baja_en is null and lg.location_id = x.location_id) as ya_tiene_lugar,
       x.id as propuesta_id, x.producto_id, x.lugares as lugar_ids
  from x
 order by barra_y_cocina desc, x.no_se desc, x.no_se_usa desc, x.nombre;

-- 3) Lo que se podría aplicar sin preguntar: una sola respuesta con área, sin conflicto, que el área admite y sin lugar
--    todavía. Una fila por (producto, lugar): cada una es un inv_ubicar(local, área, producto, 'aca', null, lugar).
with x as (
  select r.*, p.area as area_producto
    from public.inv_ubicacion_propuestas r join public.inv_productos p on p.id = r.producto_id
   where r.location_id = 'local-ejemplo' and r.estado = 'pendiente'
), limpias as (
  select x.* from x
   where x.area_elegida is not null and public._inv_area_admite(x.area_elegida, x.area_producto)
     and not exists (select 1 from x y where y.producto_id = x.producto_id and y.id <> x.id
                       and (y.area_elegida is distinct from x.area_elegida
                            or not (y.lugares @> x.lugares and x.lugares @> y.lugares)))
     and not exists (select 1 from public.inv_producto_lugar pl join public.inv_lugares lg on lg.id = pl.lugar_id
                      where pl.producto_id = x.producto_id and pl.activo and lg.baja_en is null and lg.location_id = x.location_id)
)
select distinct on (l.producto_id, lugar) l.producto_id, l.area_elegida, lugar,
       format('select public.inv_ubicar(%L, %L, %L, ''aca'', null, %L);', l.location_id, l.area_elegida, l.producto_id, lugar) as sql_con_firma
  from limpias l cross join unnest(l.lugares) as lugar
 order by l.producto_id, lugar;

rollback;

-- Después de aplicar (con firma, sesión de owner, NO en esta transacción):
--   update public.inv_ubicacion_propuestas set estado = 'aplicada', resuelto_por = '<uuid-owner-ejemplo>', resuelto_en = now(),
--          nota = 'aplicada con firma del <fecha>'
--    where id = any ('{<propuesta-ejemplo>}'::uuid[]) and estado = 'pendiente';
-- La presentación (si el producto la pregunta) NO se aplica a ningún lado: es información para el catálogo, que se
-- corrige aparte si hace falta.
-- «No se usa» y «No sé» no se aplican: se resuelven a mano (desactivar el producto en el catálogo o preguntar) y se
-- marcan descartada con su nota.
