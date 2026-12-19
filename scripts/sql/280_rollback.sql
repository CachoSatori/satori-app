-- 280 · Vuelta atrás de «Recetas · lo que falta». Saca las funciones y las cuatro tablas de la 280 (se pierden las
-- respuestas de los jefes que nadie pasó a las fichas: antes de correrlo, guardar la salida de
-- `select public.recetario_encuesta_respuestas('<local>')` como owner).
-- No toca inv_recetas, versiones, líneas, glosario ni inv_receta_importacion (la 280 solo los lee) ni ninguna función
-- anterior (la 280 no reemplaza ninguna). Satori Conteo sigue andando sin la 280: el botón de recetas no aparece (la lista
-- da error y se oculta). Con la 280 en el ledger de prod, la vuelta atrás va como migración nueva (regla 10).
begin;
drop function if exists public.recetario_encuesta_respuestas(text);
drop function if exists public.recetario_encuesta_saltar(text, text, uuid, uuid);
drop function if exists public.recetario_encuesta_responder(text, text, uuid, uuid, uuid, text, numeric, text, uuid, text);
drop function if exists public.recetario_encuesta(text, text);
drop function if exists public.recetario_encuesta_activar(text, boolean);
drop function if exists public.recetario_preguntas_prioridad(text, jsonb);
drop function if exists public.recetario_preguntas_generar();
drop function if exists public._recetario_encuesta_aparato(text, text, uuid);
drop function if exists public._recetario_area_jefe(text);
drop function if exists public._recetario_prioridad(text);
drop function if exists public._recetario_cierre();
drop function if exists public._recetario_usos();
alter table if exists public.inv_receta_preguntas drop constraint if exists inv_receta_preguntas_respuesta_fk;
drop table if exists public.inv_receta_respuestas;
drop table if exists public.inv_receta_preguntas;
drop table if exists public.inv_receta_pregunta_prioridad;
drop table if exists public.inv_receta_encuesta_config;
commit;
