-- 314 · Vuelta atrás: saca las funciones de «Dudas del conteo». La app sin ellas cierra el conteo igual (el bloque no aparece). No borra
-- respuestas de personas (regla de la 229): si alguien contestó, la tabla se queda, sin acceso, como rastro; si no, se va con el resto.
-- Con la 314 en el ledger de prod va como migración nueva (regla 10).
begin;
do $guarda314r$
begin
  if to_regprocedure('public._inv_dudas_calcular(text,text,date)') is null or to_regclass('public.inv_conteo_dudas') is null then
    raise exception '314 rollback: la 314 no está: se para sin tocar nada';
  end if;
end $guarda314r$;
drop function public.inv_conteo_dudas(text, text, date), public.inv_aparato_duda_responder(text, text, uuid, uuid, text, text, numeric, uuid),
  public.inv_aparato_dudas(text, text, uuid, date), public._inv_dudas_jefe(text, text, uuid), public._inv_dudas_guardar(text, text, date, jsonb),
  public._inv_duda_respuesta(public.inv_conteo_dudas), public._inv_dudas_calcular(text, text, date), public._inv_margen_medida(text, numeric, bigint);
do $rastro314$
begin
  if not exists (select 1 from public.inv_conteo_dudas where causa is not null or historia <> '[]') then drop table public.inv_conteo_dudas; end if;
end $rastro314$;
commit;
