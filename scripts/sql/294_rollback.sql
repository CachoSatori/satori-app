-- 294 · Vuelta atrás: devuelve el EXECUTE de fábrica a las 3 funciones de trigger (ACL igual al de antes de la 294).
-- Con la 294 en el ledger de prod, la vuelta atrás va como migración nueva (regla 10).
begin;
grant execute on function public.handle_new_user(), public.log_movement_edit(), public.unif_on_cash_movement()
  to public, anon, authenticated;
commit;
