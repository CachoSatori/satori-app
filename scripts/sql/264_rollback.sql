-- Vuelta atrás de la 264 (pago ↔ FE exacta 1 a 1). Borra las tres funciones nuevas y devuelve el check de origen de la
-- 211. Las uniones confirmadas con la 264 (fe_pago_grupos, origen 'exacta_264') son decisiones de personas: se quedan
-- como una unión común (origen null, igual que las de la 207) y se deshacen, si hace falta, con fe_pago_grupo_deshacer.
-- No toca cash_movements (I5), montos ni fe_conciliacion.
-- Regla 10: si la 264 ya está en el ledger de prod, el .sql se queda en main y esto va como migración nueva.
begin;
do $guarda264rb$
begin
  if to_regprocedure('public.fe_pago_exacta_confirmar(uuid)') is null or to_regprocedure('public.fe_pago_exactas(text,boolean)') is null
     or to_regprocedure('public._fe_pago_exactas(text,jsonb)') is null then
    raise exception '264_rollback: no están las funciones de la 264: se para sin tocar nada';
  end if;
end
$guarda264rb$;

drop function public.fe_pago_exacta_confirmar(uuid);
drop function public.fe_pago_exactas(text, boolean);
drop function public._fe_pago_exactas(text, jsonb);

update public.fe_pago_grupos set origen = null where origen = 'exacta_264';
alter table public.fe_pago_grupos drop constraint fe_pago_grupos_origen_chk;
alter table public.fe_pago_grupos add constraint fe_pago_grupos_origen_chk
  check (origen is null or origen = 'candidato_211');
commit;
