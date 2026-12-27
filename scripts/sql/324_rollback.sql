-- Vuelta atrás de la 324 (Horarios, PR 1). Va como migración NUEVA (regla 10), junto con el revert de la app.
-- Se para si ya hay semanas publicadas: ahí no se borra, se esconde la pantalla (revert de la app) y las tablas quedan como rastro.
-- Para borrar igual, con decisión del dueño: set local satori.r324_borrar = 'si';
begin;
do $r324$ begin
  if to_regclass('public.hor_semanas') is not null and current_setting('satori.r324_borrar', true) is distinct from 'si' then
    if exists (select 1 from public.hor_semanas where estado = 'publicada') then
      raise exception '324 rollback: hay semanas publicadas. Se para sin tocar nada';
    end if;
  end if;
end $r324$;
do $f$ declare f record; begin
  drop table if exists public.hor_cambios, public.hor_turnos, public.hor_semanas, public.hor_plantilla_turnos, public.hor_plantillas,
                       public.empleado_puestos, public.hor_puestos cascade;
  for f in select p.oid::regprocedure as sig from pg_proc p where p.pronamespace = 'public'::regnamespace
             and (p.proname like 'hor\_%' or p.proname like '\_hor\_%') loop
    execute format('drop function if exists %s cascade', f.sig);
  end loop;
end $f$;
commit;
