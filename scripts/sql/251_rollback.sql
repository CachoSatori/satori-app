-- 251 · Vuelta atrás de «ubicar productos». Saca las funciones y las dos tablas de la 251 (con sus decisiones y su
-- bitácora). NO toca inv_producto_lugar: lo que los jefes ubicaron queda ubicado (son asignaciones comunes de la 244).
-- Con la fila 251 en el ledger de prod, la vuelta atrás va como migración nueva (regla 10), no borrando el .sql.
begin;
drop function if exists public.inv_ubicar_propuestas_cargar(text,text,uuid,jsonb);
drop function if exists public.inv_ubicar_deshacer(uuid);
drop function if exists public.inv_ubicar(text,text,uuid,text,uuid,uuid);
drop function if exists public.inv_ubicar_buscar(text,text);
drop function if exists public.inv_ubicar_pendientes(text,text);
drop function if exists public._inv_ubicar_lugares_de(text,uuid);
drop function if exists public._inv_ubicar_lugar(text,text,uuid);
drop function if exists public._inv_ubicar_planilla_pendientes(text,text);
drop table if exists public.inv_ubicar_acciones;
drop table if exists public.inv_ubicar_propuestas;
commit;
