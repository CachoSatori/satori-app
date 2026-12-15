-- 269 · Configuración de la encuesta de ubicación SIN PR (filas): «preguntar presentación» por producto (pasos 1–4) y
-- ventana de días de compra por local (paso 5).
-- En PROD es una escritura de datos: va con la firma del dueño (como las cargas), en una transacción, desde el SQL editor
-- o el conector con el ref leído (regla 7). En staging, libre. Todos los valores de abajo son de EJEMPLO (repo público):
-- el nombre real del producto se pone al correrlo, nunca acá.
--
-- Qué hace: después de elegir los lugares, la encuesta pregunta «¿En qué presentación lo guardan?» con estas opciones y
-- «Otra: ___». La respuesta queda en inv_ubicacion_propuestas.presentacion (y presentacion_otra); NO cambia el catálogo.
-- Una sola fila activa por producto (índice único): para cambiar las opciones, primero apagar la vigente (paso 3).

begin;

-- 1) Buscar el producto (local y nombre de ejemplo): debe devolver UNA fila activa
select id, nombre, unidad, area from public.inv_productos
 where location_id = 'local-ejemplo' and activo and nombre ilike '%producto de ejemplo%';

-- 2) Marcarlo (reemplazar el uuid por el del paso 1)
insert into public.inv_encuesta_presentacion (location_id, producto_id, opciones, nota)
values ('local-ejemplo', '00000000-0000-4000-8000-000000000000',
        array['Paquete 5 kg', 'Pieza 10 kg', 'Suelto, por kg'], 'pedido del dueño <fecha>');

-- 3) Apagar (o antes de cambiar las opciones): la encuesta deja de preguntar; lo ya respondido queda en las propuestas
-- update public.inv_encuesta_presentacion set activo = false
--  where producto_id = '00000000-0000-4000-8000-000000000000' and activo;

-- 4) Ver lo configurado
select c.location_id, p.nombre, c.opciones, c.activo, c.creado_en
  from public.inv_encuesta_presentacion c join public.inv_productos p on p.id = c.producto_id
 order by c.activo desc, p.nombre;

-- 5) Ventana de compras de la encuesta (por local): solo los sin lugar con una compra vigente en los últimos N días.
--    La 269 carga 90 (decisión del dueño 15-dic). null = todos los sin lugar (segunda vuelta). Sin fila = nada.
-- update public.inv_encuesta_config set dias_compra = 180, actualizado_en = now(), nota = 'segunda vuelta <fecha>'
--  where location_id = 'local-ejemplo';
-- insert into public.inv_encuesta_config (location_id, dias_compra) values ('local-ejemplo-nuevo', 90);   -- local nuevo
select location_id, dias_compra, actualizado_en from public.inv_encuesta_config order by location_id;

commit;   -- en una prueba, rollback
