-- 251_rollback · Saca «Ubicar productos» (mig 251). Orden inverso. Las asignaciones que se hicieron con estas
-- funciones quedan en inv_producto_lugar (son configuración real de los jefes, como las de «Lugares»); solo se pierde
-- el estado de las propuestas, las marcas «no se guarda en esta área» y el historial para deshacer.
-- Si hay propuestas decididas o marcas activas, se para (se exporta antes y se decide con el dueño).
begin;
do $r251$
begin
  if to_regclass('public.inv_ubicar_propuestas') is null then
    raise exception '251_rollback: la 251 no está aplicada';
  end if;
  if coalesce(current_setting('r251.forzar', true), '') <> 'si'
     and (exists (select 1 from public.inv_ubicar_propuestas where estado <> 'pendiente')
          or exists (select 1 from public.inv_area_fuera where activo)) then
    raise exception '251_rollback: hay decisiones de los jefes (propuestas decididas o marcas activas): exportalas y corré con set r251.forzar = si';
  end if;
end $r251$;
drop function if exists public.inv_ubicar_proponer(text,text,jsonb);
drop function if exists public.inv_ubicar_deshacer(uuid);
drop function if exists public.inv_ubicar_producto(text,text,uuid,text,uuid,uuid);
drop function if exists public.inv_ubicar_decidir(uuid,text,uuid);
drop function if exists public.inv_ubicar_estado(text,text);
drop function if exists public._inv_ubicar_previas(text,text,uuid);
drop function if exists public._inv_ubicar_guardar(text,text,uuid,text,jsonb,jsonb);
drop function if exists public._inv_ubicar_log0();
drop function if exists public._inv_ubicar_fuera(text,text,uuid,jsonb);
drop function if exists public._inv_ubicar_cerrar(uuid,text,uuid,jsonb);
drop function if exists public._inv_ubicar_quitar(uuid,uuid,jsonb);
drop function if exists public._inv_ubicar_poner(uuid,uuid,jsonb);
drop table if exists public.inv_ubicar_acciones;
drop table if exists public.inv_area_fuera;
drop table if exists public.inv_ubicar_propuestas;
commit;
