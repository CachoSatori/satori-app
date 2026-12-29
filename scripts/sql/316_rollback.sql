-- 316 · Vuelta atrás: saca las funciones de «Anotar merma». La app sin ellas no muestra el botón; lo que una tablet tenga sin mandar espera ahí.
-- No borra lo que anotó una persona (regla de la 229): si hay alguna merma, la tabla se queda, sin acceso y con su candado, como rastro; si no, se va.
-- Con la 316 en el ledger de prod va como migración nueva (regla 10).
begin;
do $guarda316r$
begin
  if to_regprocedure('public.inv_aparato_merma_anotar(text,text,jsonb)') is null or to_regclass('public.inv_mermas') is null then
    raise exception '316 rollback: la 316 no está: se para sin tocar nada';
  end if;
end $guarda316r$;
drop function public.inv_mermas(text, text, date, date), public.inv_aparato_merma_anular(text, text, uuid, uuid, text),
  public.inv_aparato_merma_anotar(text, text, jsonb), public.inv_aparato_merma_hoy(text, text);
do $rastro316$
begin
  if not exists (select 1 from public.inv_mermas) then drop table public.inv_mermas; drop function public._inv_mermas_candado(); end if;
end $rastro316$;
commit;
