-- Vuelta atrás de la 324 (Horarios, PR 1). Va como migración NUEVA (regla 10), junto con el revert de la app.
-- Se para si hay CUALQUIER dato cargado (semanas en borrador o publicadas, puestos, plantillas, quién cubre qué) y dice cuánto: ahí no
-- se borra, se esconde la pantalla (revert de la app) y las tablas quedan.
-- Para borrar igual, con decisión del dueño: set local satori.r324_borrar = 'si';
begin;
do $r324$ declare t text; n bigint; v text := ''; begin
  if current_setting('satori.r324_borrar', true) is distinct from 'si' then
    foreach t in array array['hor_semanas', 'hor_turnos', 'hor_cambios', 'hor_plantillas', 'hor_puestos', 'empleado_puestos'] loop
      if to_regclass('public.' || t) is not null then
        execute format('select count(*) from public.%I', t) into n;
        if n > 0 then v := v || ' ' || t || '=' || n; end if;
      end if;
    end loop;
    if v <> '' then raise exception '324 rollback: hay datos cargados (%). Se para sin tocar nada', btrim(v); end if;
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
