-- Vuelta atrás de la 327 (Personal, PR 1: ficha). Va como migración NUEVA (regla 10), junto con el revert de la app, y ANTES que la de la 324
-- (per_tarifas apunta a hor_puestos).
-- Se para si hay CUALQUIER ficha, tarifa, cuenta, baja o mínimo cargado, y dice cuánto: ahí no se borra, se esconde la pantalla (revert de la app) y
-- las tablas quedan. Lo que el alta o la baja cambiaron en employees (filas nuevas, is_active) no se deshace: son personas reales.
-- Para borrar igual, con decisión del dueño y una copia antes: set local satori.r327_borrar = 'si';
begin;
do $r327$ declare t text; n bigint; v text := ''; begin
  if current_setting('satori.r327_borrar', true) is distinct from 'si' then
    foreach t in array array['per_fichas', 'per_contratos', 'per_tarifas', 'per_banco', 'per_bajas_pedidas', 'per_cambios', 'salarios_minimos'] loop
      if to_regclass('public.' || t) is not null then
        execute format('select count(*) from public.%I', t) into n;
        if n > 0 then v := v || ' ' || t || '=' || n; end if;
      end if;
    end loop;
    if v <> '' then raise exception '327 rollback: hay datos cargados (%). Se para sin tocar nada', btrim(v); end if;
  end if;
end $r327$;
-- primero las funciones (una devuelve filas de per_tarifas); el cascade solo alcanza a los tres candados «solo inserta»
do $f$ declare f record; begin
  for f in select p.oid::regprocedure as sig from pg_proc p where p.pronamespace = 'public'::regnamespace
             and (p.proname like 'per\_%' or p.proname like '\_per\_%') loop
    execute format('drop function if exists %s cascade', f.sig);
  end loop;
  drop table if exists public.per_cambios, public.per_bajas_pedidas, public.per_banco, public.per_tarifas, public.per_contratos, public.per_ficha_empleados, public.per_fichas, public.salarios_minimos;
end $f$;
commit;
