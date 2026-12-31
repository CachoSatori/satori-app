-- Vuelta atrás de la 351 (Personal, PR 6: el 10 % de servicio). Va como migración NUEVA (regla 10), junto con el revert de la app, y ANTES que la de la
-- 327 (per_servicio_participa apunta a per_fichas).
-- Se para si hay reglas o participaciones cargadas, y dice cuánto. Para borrar igual, con decisión del dueño y una copia antes: set local satori.r351_borrar = 'si';
begin;
do $r351$ declare t text; n bigint; v text := ''; begin
  if current_setting('satori.r351_borrar', true) is distinct from 'si' then
    foreach t in array array['per_reglas_servicio', 'per_servicio_participa'] loop
      if to_regclass('public.' || t) is not null then
        execute format('select count(*) from public.%I', t) into n;
        if n > 0 then v := v || ' ' || t || '=' || n; end if;
      end if;
    end loop;
    if v <> '' then raise exception '351 rollback: hay datos cargados (%). Se para sin tocar nada', btrim(v); end if;
  end if;
end $r351$;
do $f351$ declare f record; begin
  for f in select p.oid::regprocedure as sig from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'per\_servicio\_%' or p.proname like '\_per\_servicio\_%') loop
    execute format('drop function if exists %s', f.sig);
  end loop;
  drop table if exists public.per_servicio_participa, public.per_reglas_servicio;
end $f351$;
commit;
