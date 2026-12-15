-- 269 · Vuelta atrás de la «Encuesta de ubicación». Saca las cinco funciones, la tabla de propuestas y las de configuración (presentaciones y días de compra) (se pierden las
-- respuestas de la encuesta que nadie aplicó: antes de correrlo, guardar la salida de 269_leer_propuestas.sql).
-- No toca inv_producto_lugar, inv_ubicar_propuestas ni ninguna función anterior (la 269 no reemplaza ninguna).
-- La pantalla de Satori Conteo sigue andando sin la 269: el botón «Ubicar productos nuevos» no aparece (la lista da error
-- y se oculta). Con la 269 en el ledger de prod, la vuelta atrás va como migración nueva (regla 10), no borrando el .sql.
begin;
drop function if exists public.inv_encuesta_propuestas(text, text);
drop function if exists public.inv_encuesta_enviar(text, text, uuid);
drop function if exists public.inv_encuesta_responder(text, text, uuid, uuid, text, uuid[], boolean, boolean, text, boolean);
drop function if exists public.inv_encuesta_ubicacion(text, text);
drop function if exists public._inv_encuesta_area(public.inv_dispositivos, text);
drop function if exists public._inv_encuesta_productos(text, text);
drop table if exists public.inv_ubicacion_propuestas;
drop table if exists public.inv_encuesta_presentacion;
drop table if exists public.inv_encuesta_config;
commit;
